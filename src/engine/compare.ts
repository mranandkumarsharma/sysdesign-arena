// Compares two runs: what changed in the design, and what that did.

import { COMPONENTS } from "./components";
import { nodeLabel } from "./design";
import { METRICS, type Metric } from "./grade";
import { mergeParams, type FixedParams } from "./sim";
import type { Design, DesignEdge, DesignNode, NodeSummary, ParamValue, Scenario, SimResult } from "./types";

export type Change =
  | { type: "added" | "removed"; node: DesignNode }
  | { type: "setting"; of: string; setting: string; before: string; after: string }
  | { type: "connected" | "disconnected"; text: string };

/** Which component of the first design is which in the second: same id and type, or the only one of its type left on both sides. */
export function pairNodes(a: Design, b: Design): Map<string, string> {
  const pairs = new Map<string, string>();
  const inB = new Map(b.nodes.map((n) => [n.id, n]));
  for (const n of a.nodes) if (inB.get(n.id)?.type === n.type) pairs.set(n.id, n.id);
  const taken = new Set(pairs.values());
  const restA = a.nodes.filter((n) => !pairs.has(n.id));
  const restB = b.nodes.filter((n) => !taken.has(n.id));
  for (const n of restA) {
    const same = restB.filter((x) => x.type === n.type);
    if (same.length === 1 && restA.filter((x) => x.type === n.type).length === 1) pairs.set(n.id, same[0].id);
  }
  return pairs;
}

const show = (v: ParamValue, unit?: string) => (typeof v === "boolean" ? (v ? "on" : "off") : `${typeof v === "number" ? v.toLocaleString("en-US") : v}${unit ? ` ${unit}` : ""}`);

function carries(e: DesignEdge): string {
  const kind = e.kind === "reads" ? "reads only" : e.kind === "writes" ? "writes only" : "all requests";
  return e.optional ? `${kind}, optional` : kind;
}

/** What differs between two designs, ignoring names and positions. */
export function diffDesigns(before: Design, after: Design, fixed: FixedParams = {}): Change[] {
  const a = mergeParams(before, fixed);
  const b = mergeParams(after, fixed);
  const pairs = pairNodes(a, b);
  const kept = new Set(pairs.values());
  const byId = new Map(b.nodes.map((n) => [n.id, n]));
  const out: Change[] = [];
  for (const n of b.nodes) if (!kept.has(n.id)) out.push({ type: "added", node: n });
  for (const n of a.nodes) if (!pairs.has(n.id)) out.push({ type: "removed", node: n });
  for (const n of a.nodes) {
    const m = pairs.has(n.id) ? byId.get(pairs.get(n.id)!)! : undefined;
    if (!m) continue;
    const auto = Boolean(n.params.autoscale) || Boolean(m.params.autoscale);
    for (const p of COMPONENTS[n.type].params) {
      if (n.params[p.key] === m.params[p.key]) continue;
      if (!auto && ["minInstances", "maxInstances", "targetUtil", "scaleDelayS"].includes(p.key)) continue; // has no effect
      if (p.key === "replayWorkers" && !(Number(n.params.replicas) > 0) && !(Number(m.params.replicas) > 0)) continue;
      out.push({ type: "setting", of: nodeLabel(m), setting: p.label, before: show(n.params[p.key], p.unit), after: show(m.params[p.key], p.unit) });
    }
  }
  // Connections, by the pair of components they join.
  const labels = (d: Design) => new Map(d.nodes.map((n) => [n.id, nodeLabel(n)]));
  const nameA = labels(a);
  const nameB = labels(b);
  const joinB = new Map<string, DesignEdge[]>();
  for (const e of b.edges) joinB.set(`${e.from}>${e.to}`, [...(joinB.get(`${e.from}>${e.to}`) ?? []), e]);
  const joinA = new Map<string, DesignEdge[]>();
  for (const e of a.edges) {
    const key = `${pairs.get(e.from) ?? `-${e.from}`}>${pairs.get(e.to) ?? `-${e.to}`}`;
    joinA.set(key, [...(joinA.get(key) ?? []), e]);
  }
  const all = (es: DesignEdge[]) => es.map(carries).sort().join(" + ");
  for (const [key, es] of joinB) {
    const old = joinA.get(key);
    const link = `${nameB.get(es[0].from)} → ${nameB.get(es[0].to)}`;
    if (!old) out.push({ type: "connected", text: `${link} (${all(es)})` });
    else if (all(old) !== all(es)) out.push({ type: "setting", of: link, setting: "carries", before: all(old), after: all(es) });
  }
  for (const [key, es] of joinA) if (!joinB.has(key)) out.push({ type: "disconnected", text: `${nameA.get(es[0].from)} → ${nameA.get(es[0].to)} (${all(es)})` });
  return out;
}

const TRAFFIC: [keyof Scenario["traffic"], string, number, string?][] = [
  ["rps", "Requests a second", 1],
  ["readRatio", "Reads", 100, "%"],
  ["cacheableRatio", "Reads a CDN may cache", 100, "%"],
  ["keys", "Distinct keys", 1],
  ["zipf", "Read skew", 1],
  ["writeZipf", "Write skew", 1],
  ["itemKB", "Cached item size", 1, "KB"],
  ["originRttMs", "Network round trip", 1, "ms"],
];

/** What differs between two scenarios (only the sandbox lets people change them). */
export function diffScenarios(a: Scenario, b: Scenario): Change[] {
  const out: Change[] = [];
  const add = (setting: string, before: string, after: string) => before !== after && out.push({ type: "setting", of: "Traffic", setting, before, after });
  const fallback = (k: string) => (k === "originRttMs" ? 40 : 0);
  for (const [k, label, scale, unit] of TRAFFIC) {
    const v = (s: Scenario) => show(Math.round((s.traffic[k] ?? fallback(k)) * scale * 100) / 100, unit);
    add(label, v(a), v(b));
  }
  add("Run length", `${a.durationS} s`, `${b.durationS} s`);
  add("Random seed", String(a.seed), String(b.seed));
  const events = (s: Scenario) => (s.events.length ? s.events.map((e) => `${e.type} at ${e.at} s`).join(", ") : "none");
  if (JSON.stringify(a.events) !== JSON.stringify(b.events)) out.push({ type: "setting", of: "Traffic", setting: "events", before: events(a), after: events(b) === events(a) ? `${events(b)}, changed` : events(b) });
  return out;
}

export interface MetricChange {
  metric: Metric;
  before: number;
  after: number;
  verdict: "better" | "worse" | "same";
  /** How much it moved, in words. */
  text: string;
}

export function compareMetric(metric: Metric, before: number, after: number): MetricChange {
  const m = METRICS[metric];
  // Latencies are read from a histogram whose bins are 2.4% wide, so a step of one bin says nothing.
  const noise = metric === "p50Ms" || metric === "p95Ms" || metric === "p99Ms" ? 0.03 * Math.max(before, after) : 0;
  if (m.format(before) === m.format(after) || Math.abs(after - before) <= noise) return { metric, before, after, verdict: "same", text: "about the same" };
  const up = after > before;
  const word = up ? "higher" : "lower";
  let text: string;
  if (metric.endsWith("Pct")) {
    const points = Math.abs(after - before);
    text = `${points >= 10 ? points.toFixed(0) : points >= 1 ? points.toFixed(1) : points.toFixed(2)} points ${word}`;
  } else if (before <= 0 || after <= 0) text = up ? "up from none" : "down to none";
  else {
    const times = up ? after / before : before / after;
    text = times >= 2 ? `${times >= 10 ? Math.round(times) : times.toFixed(1)}× ${word}` : `${Math.max(1, Math.round((Math.abs(after - before) / before) * 100))}% ${word}`;
  }
  return { metric, before, after, verdict: up === (m.better === "higher") ? "better" : "worse", text };
}

export interface NodeChange {
  label: string;
  type: NodeSummary["type"];
  before?: NodeSummary;
  after?: NodeSummary;
}

/** Each component's figures in both runs, in the second design's order, removed ones last. */
export function compareNodes(before: { design: Design; result: SimResult }, after: { design: Design; result: SimResult }): NodeChange[] {
  const pairs = pairNodes(before.design, after.design);
  const back = new Map([...pairs].map(([a, b]) => [b, a]));
  const find = (r: SimResult, id?: string) => r.nodes.find((n) => n.id === id);
  const out: NodeChange[] = after.result.nodes.filter((n) => n.type !== "client").map((n) => ({ label: n.label, type: n.type, before: find(before.result, back.get(n.id)), after: n }));
  for (const n of before.result.nodes) if (!pairs.has(n.id)) out.push({ label: n.label, type: n.type, before: n });
  return out;
}
