import { useMemo } from "react";
import type { StoredRun } from "../../app/runs";
import { compareMetric, compareNodes, diffDesigns, diffScenarios, type Change } from "../../engine/compare";
import { COMPONENTS } from "../../engine/components";
import { METRICS, type Metric, type Target } from "../../engine/grade";
import type { FixedParams } from "../../engine/sim";
import type { SecondStats } from "../../engine/types";
import { LineChart, type Series } from "../charts/LineChart";
import { Chip } from "../components/Icon";
import { fmtMs, fmtPct, fmtTime, summarise } from "../format";

const met = (r: StoredRun) => r.grade?.results.filter((x) => x.pass).length ?? 0;

/** One line to recognise a run by. */
export function runName(r: StoredRun): string {
  const s = r.result.summary;
  const result = r.grade ? `${met(r)} of ${r.grade.results.length} targets` : `${METRICS.errorRatePct.format(s.errorRatePct)} errors`;
  return `Run ${r.n}: ${result}, ${METRICS.costPerMonth.format(s.costPerMonth)}`;
}

function ChangeLine({ c, fixed }: { c: Change; fixed: FixedParams }) {
  switch (c.type) {
    case "added":
    case "removed":
      return (
        <li>
          <b>{c.type === "added" ? "Added" : "Removed"}</b> {c.node.label || COMPONENTS[c.node.type].label}
          {c.type === "added" && <span className="muted"> ({summarise(c.node, fixed)})</span>}
        </li>
      );
    case "connected":
    case "disconnected":
      return (
        <li>
          <b>{c.type === "connected" ? "Connected" : "Disconnected"}</b> {c.text}
        </li>
      );
    case "setting":
      return (
        <li>
          <b>{c.of}</b>: {c.setting.charAt(0).toLowerCase() + c.setting.slice(1)} {c.before} → <b>{c.after}</b>
        </li>
      );
  }
}

/** Two runs of the same problem next to each other. */
export function Compare({
  before,
  after,
  others,
  metrics: shown,
  targets,
  fixed,
  onChoose,
  cursor,
  onCursor,
}: {
  before: StoredRun;
  after: StoredRun;
  /** Runs that can stand on the "before" side. */
  others: StoredRun[];
  metrics: Metric[];
  targets?: Target[];
  fixed: FixedParams;
  onChoose: (n: number) => void;
  cursor?: number;
  onCursor: (t: number | null) => void;
}) {
  const changes = useMemo(() => [...diffScenarios(before.scenario, after.scenario), ...diffDesigns(before.design, after.design, fixed)], [before, after, fixed]);
  const nodes = useMemo(() => compareNodes(before, after), [before, after]);
  // Also what only the earlier run suffered from.
  const metrics = [...shown];
  for (const m of ["rateLimitedPct", "timeoutPct", "replicaLagMaxS", "staleReadPct"] as const) {
    if (!metrics.includes(m) && before.result.summary[m] >= (m === "timeoutPct" ? 0.01 : 0.1)) metrics.splice(metrics.length - 1, 0, m);
  }
  const rows = metrics.map((m) => compareMetric(m, before.result.summary[m], after.result.summary[m]));
  const passes = (m: Metric, v: number) => {
    const t = targets?.find((x) => x.metric === m);
    return t ? (t.op === "<=" ? v <= t.value + 1e-9 : v >= t.value - 1e-9) : undefined;
  };
  const cell = (m: Metric, v: number) => {
    const ok = passes(m, v);
    return (
      <>
        {ok !== undefined && (
          <span className={`mark ${ok ? "pass" : "fail"}`} role="img" aria-label={ok ? "target met" : "target missed"}>
            {ok ? "✓" : "✗"}
          </span>
        )}
        {METRICS[m].format(v)}
      </>
    );
  };

  // Charts share one axis, so the two runs can be read against each other.
  const a = before.result.seconds;
  const b = after.result.seconds;
  const len = Math.min(a.length, b.length);
  const xs = b.slice(0, len).map((x) => x.t);
  const events = after.result.events.map((e) => ({ t: e.t, text: `${fmtTime(e.t)} ${e.text}` }));
  const pair = (fa: (s: SecondStats) => number, fb = fa): Series[] => [
    { name: `Before (run ${before.n})`, color: "var(--ink-3)", dotted: true, values: a.slice(0, len).map(fa) },
    { name: `Now (run ${after.n})`, color: "var(--s1)", values: b.slice(0, len).map(fb) },
  ];
  const target = (m: Metric) => targets?.find((t) => t.metric === m);
  const line = (m: Metric, label: string) => (target(m) ? { y: target(m)!.value, label } : undefined);
  // The component that was in most trouble before, if it is still there.
  const worst = nodes.filter((n) => n.before && n.after && n.type !== "cdn" && n.type !== "objectStorage").sort((x, y) => y.before!.maxPressure - x.before!.maxPressure)[0];
  const load = (id: string) => (s: SecondStats) => (s.nodes[id]?.pressure ?? 0) * 100;
  const lagMs = (s: SecondStats) => 1000 * Math.max(0, ...Object.values(s.nodes).map((n) => n.lagS ?? 0));
  const hasQueue = nodes.some((n) => n.type === "queue");

  return (
    <section id="compare" aria-labelledby="compare-title" tabIndex={-1}>
      <div className="row-gap compare-head">
        <h2 id="compare-title">Before and after</h2>
        <label className="row-gap small">
          <span>Compare run {after.n} with</span>
          <select value={before.n} onChange={(e) => onChoose(Number(e.target.value))}>
            {[...others].reverse().map((r) => (
              <option key={r.n} value={r.n}>
                {runName(r)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {before.grade && after.grade && (
        <p>
          Targets met: {met(before)} of {before.grade.results.length} before, <b>{met(after)} of {after.grade.results.length} now</b>.
        </p>
      )}
      <div className="two-col">
        <div>
          <h3>What you changed</h3>
          <div className="card changes">
            {changes.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                Nothing that affects the run.
              </p>
            ) : (
              <ul>
                {changes.map((c, i) => (
                  <ChangeLine key={i} c={c} fixed={fixed} />
                ))}
              </ul>
            )}
          </div>
        </div>
        <div>
          <h3>What it did</h3>
          <div className="card table-wrap" role="region" aria-label="What it did" tabIndex={0}>
            <table className="data-table compare-table">
              <thead>
                <tr>
                  <th scope="col">Result</th>
                  <th scope="col">Before</th>
                  <th scope="col">Now</th>
                  <th scope="col">Change</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.metric}>
                    <th scope="row" title={METRICS[r.metric].explain}>
                      {METRICS[r.metric].label}
                    </th>
                    <td>{cell(r.metric, r.before)}</td>
                    <td>{cell(r.metric, r.after)}</td>
                    <td className={`verdict ${r.verdict}`}>
                      {r.text}
                      {r.verdict !== "same" && <span className="tag">{r.verdict}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div className="charts" style={{ marginTop: 14 }}>
        <LineChart title="p99 latency" subtitle="before and now" xs={xs} series={pair((s) => s.p99Ms)} reference={line("p99Ms", "p99 target")} format={fmtMs} events={events} cursor={cursor} onCursor={onCursor} />
        <LineChart title="Failed requests" subtitle="share of requests sent that second" xs={xs} series={pair((s) => s.errorPct)} format={fmtPct} yCap={100} events={events} cursor={cursor} onCursor={onCursor} />
        {worst && (
          <LineChart
            title={`Load on ${worst.label}`}
            subtitle="share of capacity in use"
            xs={xs}
            series={pair(load(worst.before!.id), load(worst.after!.id))}
            reference={{ y: 100, label: "Full capacity" }}
            format={(v) => `${Math.round(v)}%`}
            yCap={300}
            events={events}
            cursor={cursor}
            onCursor={onCursor}
          />
        )}
        {metrics.includes("replicaLagMaxS") && (
          <LineChart title="Replica lag" subtitle="how old the data in read replicas was" xs={xs} series={pair(lagMs)} format={fmtMs} events={events} cursor={cursor} onCursor={onCursor} />
        )}
        {hasQueue && (
          <LineChart title="Job wait" subtitle="oldest waiting job plus processing time" xs={xs} series={pair((s) => s.jobDelayS)} reference={line("jobDelayMaxS", "target")} format={(v) => `${v >= 10 ? Math.round(v) : v.toFixed(1)} s`} events={events} cursor={cursor} onCursor={onCursor} />
        )}
      </div>
      {a.length !== b.length && <p className="muted small">The runs differ in length; the charts show the part they share.</p>}
      <h3 style={{ marginTop: 16 }}>Each component</h3>
      <div className="card table-wrap" role="region" aria-label="Each component" tabIndex={0}>
        <table className="data-table compare-table">
          <thead>
            <tr>
              <th scope="col">Component</th>
              <th scope="col">Peak load before</th>
              <th scope="col">Peak load now</th>
              <th scope="col">Cost before</th>
              <th scope="col">Cost now</th>
            </tr>
          </thead>
          <tbody>
            {nodes.map((n, i) => {
              const unlimited = n.type === "cdn" || n.type === "objectStorage";
              const pct = (x?: { maxPressure: number }) => (!x || unlimited ? "–" : `${Math.round(x.maxPressure * 100)}%`);
              return (
                <tr key={i}>
                  <th scope="row">
                    <span className="with-chip">
                      <Chip type={n.type} size={20} />
                      {n.label}
                      {!n.before && <span className="tag">new</span>}
                      {!n.after && <span className="tag">removed</span>}
                    </span>
                  </th>
                  <td>{pct(n.before)}</td>
                  <td>{pct(n.after)}</td>
                  <td>{n.before ? METRICS.costPerMonth.format(n.before.costPerMonth) : "–"}</td>
                  <td>{n.after ? METRICS.costPerMonth.format(n.after.costPerMonth) : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
