import { type ReactNode, useMemo } from "react";
import type { RunData } from "../../app/runs";
import type { Finding } from "../../engine/analysis";
import { COMPONENTS } from "../../engine/components";
import { METRICS, type Metric, type Target } from "../../engine/grade";
import type { Design } from "../../engine/types";
import { LineChart, type Series } from "../charts/LineChart";
import { Chip } from "../components/Icon";
import { fmtCount, fmtMs, fmtPct, fmtRate, fmtTime } from "../format";

const SLOTS = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"];

function Tile({ metric, value, target }: { metric: Metric; value: number; target?: Target }) {
  const m = METRICS[metric];
  const pass = target ? (target.op === "<=" ? value <= target.value : value >= target.value) : undefined;
  return (
    <div className="card tile" title={m.explain}>
      <div className="label">
        {pass !== undefined && <span className={`mark ${pass ? "pass" : "fail"}`}>{pass ? "✓" : "✗"}</span>}
        {m.label}
      </div>
      <div className="value tabular">{m.format(value)}</div>
      {target && (
        <div className="target">
          target {target.op === "<=" ? "≤" : "≥"} {m.format(target.value)} · {pass ? "met" : "missed"}
        </div>
      )}
    </div>
  );
}

export function FindingList({ findings }: { findings: Finding[] }) {
  const word = { bad: "Problem", warn: "Watch", good: "Good", info: "Note" };
  return (
    <div className="findings">
      {findings.map((f, i) => (
        <div key={i} className={`card finding ${f.severity}`}>
          <span className="badge">{word[f.severity]}</span>
          <div>
            <h4>{f.title}</h4>
            <p>{f.detail}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

export function Results({
  run,
  design,
  targets,
  cursor,
  onCursor,
  compare,
  extra,
}: {
  run: RunData;
  design: Design;
  targets?: Target[];
  cursor?: number;
  onCursor: (t: number | null) => void;
  /** Shown under the headline numbers, given the metrics listed there. */
  compare?: (metrics: Metric[]) => ReactNode;
  extra?: ReactNode;
}) {
  const r = run.result;
  const s = r.summary;
  const tgt = (m: Metric) => targets?.find((t) => t.metric === m);
  const xs = useMemo(() => r.seconds.map((x) => x.t), [r]);
  const events = useMemo(() => r.events.map((e) => ({ t: e.t, text: `${fmtTime(e.t)} ${e.text}` })), [r]);
  const label = (id: string) => r.nodes.find((n) => n.id === id)?.label ?? id;
  const hasQueue = design.nodes.some((n) => n.type === "queue");
  const scaled = r.nodes.filter((n) => (n.type === "service" || n.type === "worker") && new Set(r.seconds.map((x) => x.nodes[n.id]?.instances)).size > 1);

  const metrics: Metric[] = ["p50Ms", "p99Ms", "errorRatePct", "successRps"];
  if (s.rateLimitedPct > 0 || tgt("rateLimitedPct")) metrics.push("rateLimitedPct");
  if (hasQueue || tgt("jobDelayMaxS")) metrics.push("jobDelayMaxS");
  if (hasQueue || tgt("jobLossPct")) metrics.push("jobLossPct");
  if (s.amplification > 1.01 || tgt("amplification")) metrics.push("amplification");
  if (s.timeoutPct > 0.01) metrics.push("timeoutPct");
  const lagging = r.nodes.filter((n) => (n.maxLagS ?? 0) >= 0.1);
  if (lagging.length || s.staleReadPct >= 0.1) metrics.push("replicaLagMaxS", "staleReadPct");
  metrics.push("costPerMonth");
  for (const t of targets ?? []) if (!metrics.includes(t.metric)) metrics.splice(metrics.length - 1, 0, t.metric);

  const busiest = [...r.nodes].filter((n) => n.type !== "client" && n.type !== "cdn" && n.type !== "objectStorage").sort((a, b) => b.maxPressure - a.maxPressure).slice(0, 4);
  const loadSeries: Series[] = busiest.map((n, i) => ({ name: n.label, color: SLOTS[i], values: r.seconds.map((x) => (x.nodes[n.id]?.pressure ?? 0) * 100) }));
  const queues = r.nodes.filter((n) => n.type === "queue");
  const p99Target = tgt("p99Ms");

  return (
    <section className="results" aria-labelledby="results-title">
      <h2 id="results-title" style={{ marginTop: 0 }}>
        Results <span className="muted small">(simulated {fmtTime(xs[xs.length - 1] ?? 0)} of traffic in {run.ms} ms; the first seconds are warm-up and not scored)</span>
      </h2>
      <div className="tiles">
        {metrics.map((m) => (
          <Tile key={m} metric={m} value={s[m]} target={tgt(m)} />
        ))}
      </div>

      {compare?.(metrics)}

      <div className="two-col" style={{ marginTop: 18 }}>
        <div>
          <h2>What happened</h2>
          <FindingList findings={run.findings} />
        </div>
        <div>
          <h2>Timeline</h2>
          <div className="card log" role="region" aria-label="Timeline" tabIndex={0}>
            <ul className="events-list">
              {r.events.length === 0 && <li className="muted">Nothing unusual happened.</li>}
              {r.events.map((e, i) => (
                <li key={i}>
                  <span className="t">{fmtTime(e.t)}</span>
                  <span>{e.text}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <h2>Over time</h2>
      <div className="charts">
        <LineChart
          title="Latency"
          subtitle="what users waited, per second"
          xs={xs}
          series={[
            { name: "Median (p50)", color: "var(--s1)", values: r.seconds.map((x) => x.p50Ms) },
            { name: "p99", color: "var(--s2)", values: r.seconds.map((x) => x.p99Ms) },
          ]}
          reference={p99Target ? { y: p99Target.value, label: "p99 target" } : undefined}
          format={fmtMs}
          events={events}
          cursor={cursor}
          onCursor={onCursor}
        />
        <LineChart
          title="Traffic"
          subtitle="requests per second"
          xs={xs}
          series={[
            { name: "Sent by users", color: "var(--s1)", values: r.seconds.map((x) => x.offeredRps) },
            { name: "Attempts incl. retries", color: "var(--s2)", values: r.seconds.map((x) => x.attemptRps) },
            { name: "Succeeded", color: "var(--s3)", values: r.seconds.map((x) => x.successRps) },
          ]}
          format={fmtRate}
          events={events}
          cursor={cursor}
          onCursor={onCursor}
        />
        <LineChart
          title="Failures"
          subtitle="share of requests sent that second"
          xs={xs}
          series={[
            { name: "Failed for users", color: "var(--s1)", values: r.seconds.map((x) => x.errorPct) },
            { name: "Rate-limited (429)", color: "var(--s2)", values: r.seconds.map((x) => x.rateLimitedPct) },
          ]}
          format={fmtPct}
          yCap={100}
          events={events}
          cursor={cursor}
          onCursor={onCursor}
        />
        {loadSeries.length > 0 && (
          <LineChart
            title="Busiest components"
            subtitle="share of capacity in use"
            xs={xs}
            series={loadSeries}
            reference={{ y: 100, label: "Full capacity" }}
            format={(v) => `${Math.round(v)}%`}
            yCap={300}
            events={events}
            cursor={cursor}
            onCursor={onCursor}
          />
        )}
        {lagging.length > 0 && (
          <LineChart
            title="Replica lag"
            subtitle="how old the data in read replicas was"
            xs={xs}
            series={lagging.slice(0, 4).map((n, i) => ({ name: n.label, color: SLOTS[i], values: r.seconds.map((x) => (x.nodes[n.id]?.lagS ?? 0) * 1000) }))}
            format={fmtMs}
            events={events}
            cursor={cursor}
            onCursor={onCursor}
          />
        )}
        {queues.length > 0 && (
          <LineChart
            title="Queue backlog"
            subtitle="messages waiting"
            xs={xs}
            series={queues.slice(0, 4).map((q, i) => ({ name: q.label, color: SLOTS[i], values: r.seconds.map((x) => x.nodes[q.id]?.backlog ?? 0) }))}
            format={fmtCount}
            events={events}
            cursor={cursor}
            onCursor={onCursor}
          />
        )}
        {queues.length > 0 && (
          <LineChart
            title="Job wait"
            subtitle="oldest waiting job plus processing time"
            xs={xs}
            series={[{ name: "Job wait", color: "var(--s1)", values: r.seconds.map((x) => x.jobDelayS) }]}
            reference={tgt("jobDelayMaxS") ? { y: tgt("jobDelayMaxS")!.value, label: "target" } : undefined}
            format={(v) => `${v >= 10 ? Math.round(v) : v.toFixed(1)} s`}
            events={events}
            cursor={cursor}
            onCursor={onCursor}
          />
        )}
        {scaled.length > 0 && (
          <LineChart
            title="Running instances"
            xs={xs}
            series={scaled.slice(0, 4).map((n, i) => ({ name: n.label, color: SLOTS[i], values: r.seconds.map((x) => x.nodes[n.id]?.instances ?? 0) }))}
            format={(v) => String(Math.round(v))}
            events={events}
            cursor={cursor}
            onCursor={onCursor}
          />
        )}
      </div>

      <h2>Components</h2>
      <div className="card" role="region" aria-label="Components" tabIndex={0} style={{ overflowX: "auto" }}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Component</th>
              <th>Peak load</th>
              <th>Average load</th>
              <th>Time per request</th>
              <th>Refused</th>
              <th>Hit ratio</th>
              <th>Instances</th>
              <th>Cost / month</th>
            </tr>
          </thead>
          <tbody>
            {r.nodes
              .filter((n) => n.type !== "client")
              .map((n) => (
                <tr key={n.id}>
                  <td>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <Chip type={n.type} size={20} />
                      {label(n.id)} <span className="muted">· {COMPONENTS[n.type].label}</span>
                    </span>
                  </td>
                  <td>{n.type === "cdn" || n.type === "objectStorage" ? "–" : `${Math.round(n.maxPressure * 100)}%`}</td>
                  <td>{n.type === "cdn" || n.type === "objectStorage" ? "–" : `${Math.round(n.avgPressure * 100)}%`}</td>
                  <td>{n.avgLatencyMs > 0 ? fmtMs(n.avgLatencyMs) : "–"}</td>
                  <td>{n.drops > 0 ? fmtCount(n.drops) : "0"}</td>
                  <td>{n.avgHitRatio !== undefined ? `${Math.round(n.avgHitRatio * 100)}%` : "–"}</td>
                  <td>{n.avgInstances !== undefined ? n.avgInstances : "–"}</td>
                  <td>{METRICS.costPerMonth.format(n.costPerMonth)}</td>
                </tr>
              ))}
            <tr>
              <td>
                <b>Total</b>
              </td>
              <td colSpan={6} />
              <td>
                <b>{METRICS.costPerMonth.format(s.costPerMonth)}</b>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted small" style={{ marginTop: 8 }}>
        Load is what arrived divided by what the component can handle; above 100% work piles up and is eventually refused. Time per request includes the calls a component makes. Costs are rough monthly estimates for comparing designs.
      </p>
      {extra}
    </section>
  );
}
