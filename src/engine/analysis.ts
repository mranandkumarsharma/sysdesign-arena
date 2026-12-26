// Reads a finished run and explains what went wrong, most important first.

import { COMPONENTS } from "./components";
import { METRICS, type Metric } from "./grade";
import type { Design, ErrorType, SimResult } from "./types";

export interface AnalysisContext {
  /** Users' round trip to the servers, in ms. */
  originRttMs?: number;
  /** Targets the run missed. */
  failed?: Metric[];
}

export interface Finding {
  severity: "bad" | "warn" | "good" | "info";
  title: string;
  detail: string;
  nodeId?: string;
  t?: number;
}

const ERROR_WORDS: Record<ErrorType, string> = {
  overloaded: "refused because a component was full",
  down: "sent to something that was down",
  timeout: "too slow (timed out)",
  dependency: "failed by a dependency",
  rateLimited: "refused by a rate limiter",
};

export function analyse(design: Design, r: SimResult, ctx: AnalysisContext = {}): Finding[] {
  const out: Finding[] = [];
  const rtt = ctx.originRttMs ?? 40;
  const failed = new Set(ctx.failed ?? []);
  const latencyFailed = failed.has("p50Ms") || failed.has("p95Ms") || failed.has("p99Ms");
  const byId = new Map(design.nodes.map((n) => [n.id, n]));
  const s = r.summary;

  // The first component to run out of capacity.
  let first: { id: string; t: number; pressure: number } | null = null;
  for (const sec of r.seconds) {
    for (const [id, ns] of Object.entries(sec.nodes)) {
      const node = byId.get(id);
      if (!node || node.type === "rateLimiter" || node.type === "externalApi" || node.type === "client") continue;
      if (ns.pressure >= 1 && !ns.down) {
        if (!first || sec.t < first.t) first = { id, t: sec.t, pressure: ns.pressure };
      }
    }
    if (first) break;
  }
  if (first) {
    const n = r.nodes.find((x) => x.id === first!.id)!;
    const spec = COMPONENTS[n.type];
    let why = "More arrived than it could handle, so requests queued and then were refused.";
    if (n.type === "service") why = "Its threads were all busy: add instances, cut the time each request holds a thread (slow calls downstream), or put a cache in front of what it calls.";
    if (n.type === "worker") why = "Jobs arrived faster than workers could finish them, so the queue grew. Add workers, batch the writes, or accept a longer delay.";
    if (n.type === "database") why = "It ran out of connections. Cache reads, add read replicas for reads, or shard to split writes. If one shard is much hotter than the rest, a popular key is concentrated there.";
    if (n.type === "cache") why = "One cache node handled more operations than it can. A very popular key always lands on the same node.";
    if (n.type === "queue") why = "Workers could not keep up, so the backlog kept growing.";
    if (n.type === "loadBalancer") why = "Even a load balancer has a limit (200,000 requests a second).";
    out.push({
      severity: "bad",
      title: `${n.label} ran out of capacity first, at ${first.t} s`,
      detail: `${spec.label} at up to ${Math.round(n.maxPressure * 100)}% of its capacity. ${why}`,
      nodeId: n.id,
      t: first.t,
    });
  }

  // Why requests failed.
  const errTotal = Object.values(r.errorsByType).reduce((a, b) => a + b, 0);
  if (errTotal > 0 && (s.errorRatePct > 0.05 || s.timeoutPct > 0.5)) {
    const parts = (Object.entries(r.errorsByType) as [ErrorType, number][])
      .filter(([k, v]) => v > 0 && k !== "rateLimited")
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${Math.round((v / errTotal) * 100)}% ${ERROR_WORDS[k]}`);
    if (parts.length)
      out.push({
        severity: s.errorRatePct > 1 ? "bad" : "warn",
        title: `${METRICS.errorRatePct.format(s.errorRatePct)} of requests failed for users`,
        detail: `Of the failed attempts: ${parts.join("; ")}.`,
      });
  }

  // Components that were down.
  for (const n of r.nodes) {
    const downSecs = r.seconds.filter((x) => x.nodes[n.id]?.down).length;
    if (downSecs > 0 && n.type !== "client")
      out.push({ severity: "warn", title: `${n.label} was down for ${downSecs} s`, detail: "Every request that needed it failed. A replica, more instances or a fallback keeps you serving.", nodeId: n.id });
  }

  // Retries.
  if (s.amplification > 1.3) {
    out.push({
      severity: s.amplification > 2 ? "bad" : "warn",
      title: `Retries multiplied traffic by ${s.amplification.toFixed(1)}×`,
      detail: "Every failure was tried again, adding load to a system that was already struggling. Use exponential backoff with jitter and fewer retries, so a short overload does not turn into a long one.",
    });
  }
  if (s.timeoutPct > 1) {
    out.push({
      severity: "warn",
      title: `${METRICS.timeoutPct.format(s.timeoutPct)} of attempts timed out`,
      detail: "Users gave up waiting. The server usually keeps working on a request after the user has given up, so timeouts waste capacity as well.",
    });
  }

  // Caches.
  for (const n of r.nodes) {
    if (n.type === "cache" && n.avgHitRatio !== undefined && n.avgHitRatio < 0.6)
      out.push({ severity: "warn", title: `${n.label} answered only ${Math.round(n.avgHitRatio * 100)}% of reads`, detail: "Most reads still reached what is behind it. More memory, a longer TTL, or caching something more popular raises the hit ratio.", nodeId: n.id });
    if (n.type === "cache" && n.avgHitRatio !== undefined && n.avgHitRatio >= 0.9)
      out.push({ severity: "good", title: `${n.label} answered ${Math.round(n.avgHitRatio * 100)}% of reads`, detail: "Only a small share of reads reached the database.", nodeId: n.id });
  }

  // Replicas that are behind.
  for (const n of r.nodes) {
    if (n.maxLagS === undefined) continue;
    const stale = METRICS.staleReadPct.format(n.staleReadPct ?? 0);
    if (n.maxLagS > 1)
      out.push({
        severity: "warn",
        title: `${n.label}: replicas fell up to ${METRICS.replicaLagMaxS.format(n.maxLagS)} behind`,
        detail: `The primary makes many writes at once, but a replica replays them only a few at a time. ${stale} of its reads returned an old value. Give replicas more replay workers, batch the writes or shard them, and send reads that must be current to the primary.`,
        nodeId: n.id,
      });
    else if ((n.staleReadPct ?? 0) >= 0.1)
      out.push({
        severity: "info",
        title: `${stale} of reads from ${n.label} were stale`,
        detail: `Its replicas were never more than ${METRICS.replicaLagMaxS.format(n.maxLagS)} behind, but popular items are written so often that a read can still miss the latest write. Reads that must be current belong on the primary.`,
        nodeId: n.id,
      });
  }

  // Queues.
  for (const n of r.nodes) {
    if (n.type !== "queue") continue;
    const last = r.seconds[r.seconds.length - 1]?.nodes[n.id]?.backlog ?? 0;
    const mid = r.seconds[Math.floor(r.seconds.length / 2)]?.nodes[n.id]?.backlog ?? 0;
    if (last > 0 && last >= mid)
      out.push({ severity: "bad", title: `${n.label} never caught up`, detail: `${last.toLocaleString("en-US")} messages were still waiting at the end and the backlog was still growing. Workers need more capacity than the average arrival rate.`, nodeId: n.id });
    else if ((n.maxBacklog ?? 0) > 0 && s.jobDelayMaxS > 1)
      out.push({ severity: "info", title: `${n.label} absorbed a burst`, detail: `Up to ${(n.maxBacklog ?? 0).toLocaleString("en-US")} messages waited; the longest wait was ${METRICS.jobDelayMaxS.format(s.jobDelayMaxS)}. Users were not kept waiting for that work.`, nodeId: n.id });
  }

  // Autoscaling.
  for (const n of r.nodes) {
    const node = byId.get(n.id);
    if (!node || !node.params.autoscale) continue;
    const scaled = r.events.find((e) => e.text.startsWith(`Autoscaler: ${n.label} at`));
    if (scaled && s.errorRatePct > 0.1)
      out.push({ severity: "info", title: `${n.label} scaled, but new instances take time`, detail: `The autoscaler reacted at ${scaled.t} s, but instances need ${node.params.scaleDelayS ?? 60} s to start. Keep more headroom (a lower target utilisation or a higher minimum) for sudden spikes.`, nodeId: n.id });
  }

  // Waste.
  const idle = r.nodes.filter((n) => (n.type === "service" || n.type === "worker") && n.maxPressure < 0.35 && (n.avgInstances ?? 0) > 2);
  for (const n of idle)
    out.push({ severity: "info", title: `${n.label} was mostly idle`, detail: `It never went above ${Math.round(n.maxPressure * 100)}% of capacity. Fewer instances would cost less.`, nodeId: n.id });

  // Latency: distance and slow components.
  if (latencyFailed) {
    const hasCdn = design.nodes.some((n) => n.type === "cdn");
    if (!hasCdn && s.p50Ms > 0 && rtt >= 0.5 * s.p50Ms)
      out.push({
        severity: "warn",
        title: `Distance is most of the wait: ${rtt} ms of every request is the network`,
        detail: `Users are ${rtt} ms away from your servers, and the median request took ${METRICS.p50Ms.format(s.p50Ms)}. Faster servers cannot remove that; only answering from somewhere closer to users can.`,
      });
    const leaves = r.nodes.filter((n) => n.type !== "client" && n.avgLatencyMs > 0).sort((a, b) => b.avgLatencyMs - a.avgLatencyMs);
    const slow = leaves.find((n) => n.type !== "loadBalancer" && n.type !== "rateLimiter" && n.type !== "cdn");
    if (slow)
      out.push({
        severity: "warn",
        title: `Requests spend longest in ${slow.label}`,
        detail: `On average ${METRICS.p50Ms.format(slow.avgLatencyMs)} per request there, including the calls it makes. The slowest 1% of requests are usually the ones that wait on it longest: answer them from a cache, call it less, or make it optional.`,
        nodeId: slow.id,
      });
  }

  // Biggest costs.
  const costly = [...r.nodes].sort((a, b) => b.costPerMonth - a.costPerMonth).filter((n) => n.costPerMonth > 0);
  if (costly.length && s.costPerMonth > 0) {
    const top = costly[0];
    out.push({ severity: "info", title: `Biggest cost: ${top.label}`, detail: `${METRICS.costPerMonth.format(top.costPerMonth)} of ${METRICS.costPerMonth.format(s.costPerMonth)} a month.`, nodeId: top.id });
  }

  if (!out.some((f) => f.severity === "bad" || f.severity === "warn"))
    out.unshift({ severity: "good", title: "Nothing broke", detail: `Every component stayed within capacity. p99 latency was ${METRICS.p99Ms.format(s.p99Ms)}.` });
  const rank = { bad: 0, warn: 1, good: 2, info: 3 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
