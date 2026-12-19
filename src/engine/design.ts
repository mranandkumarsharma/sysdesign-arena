// Design helpers: validation, ordering, layout, and a small builder used to
// write problems' reference and starter designs.

import { COMPONENTS, defaultParams } from "./components";
import type { Design, DesignEdge, DesignNode, EdgeKind, NodeType, ParamValue } from "./types";

export interface Issue {
  level: "error" | "warning";
  message: string;
  nodeId?: string;
}

export function nodeLabel(n: DesignNode): string {
  return n.label || COMPONENTS[n.type].label;
}

/** Problems that stop a run (errors) or deserve attention (warnings). */
export function validate(d: Design): Issue[] {
  const issues: Issue[] = [];
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const clients = d.nodes.filter((n) => n.type === "client");
  if (clients.length !== 1) issues.push({ level: "error", message: "A design needs exactly one Users node." });
  for (const e of d.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) {
      issues.push({ level: "error", message: "A connection points to a missing component." });
      continue;
    }
    if (e.from === e.to) issues.push({ level: "error", message: `${nodeLabel(a)} is connected to itself.`, nodeId: a.id });
    if (b.type === "client") issues.push({ level: "error", message: "Nothing can send requests to Users.", nodeId: b.id });
    if (!COMPONENTS[a.type].canHaveChildren) issues.push({ level: "error", message: `${nodeLabel(a)} cannot call other components.`, nodeId: a.id });
    if (e.async && b.type !== "queue") issues.push({ level: "error", message: `Asynchronous connections must go into a queue (from ${nodeLabel(a)}).`, nodeId: a.id });
    if (a.type === "queue" && b.type !== "worker" && b.type !== "service")
      issues.push({ level: "error", message: `A queue can only feed workers (${nodeLabel(b)} is a ${COMPONENTS[b.type].label}).`, nodeId: b.id });
  }
  if (clients.length === 1 && !d.edges.some((e) => e.from === clients[0].id)) {
    issues.push({ level: "error", message: "Connect Users to something: drag from its right edge.", nodeId: clients[0].id });
  }
  if (!topoOrder(d)) issues.push({ level: "error", message: "The design has a loop; requests must flow one way." });
  if (clients.length === 1) {
    const reach = reachable(d, clients[0].id);
    for (const n of d.nodes) if (!reach.has(n.id)) issues.push({ level: "warning", message: `${nodeLabel(n)} receives no traffic.`, nodeId: n.id });
  }
  for (const n of d.nodes) {
    const outs = d.edges.filter((e) => e.from === n.id);
    if (n.type === "cache" && !outs.length) issues.push({ level: "error", message: `${nodeLabel(n)} needs a data source behind it for misses: connect it to a database or service.`, nodeId: n.id });
    if (n.type === "queue" && !outs.length) issues.push({ level: "warning", message: `${nodeLabel(n)} has no workers: messages pile up.`, nodeId: n.id });
    if ((n.type === "loadBalancer" || n.type === "rateLimiter" || n.type === "cdn") && !outs.length)
      issues.push({ level: "error", message: `${nodeLabel(n)} has nothing to send requests to.`, nodeId: n.id });
    if (n.type === "queue" && d.edges.some((e) => e.to === n.id && !e.async)) {
      const from = d.edges.find((e) => e.to === n.id && !e.async)!;
      issues.push({ level: "warning", message: `The connection into ${nodeLabel(n)} from ${nodeLabel(byId.get(from.from)!)} is synchronous; queues are normally published to asynchronously.`, nodeId: n.id });
    }
    if ((n.type === "service" || n.type === "worker") && Number(n.params.instances ?? 0) === 0 && !n.params.autoscale)
      issues.push({ level: "warning", message: `${nodeLabel(n)} has no instances.`, nodeId: n.id });
  }
  return issues;
}

export function reachable(d: Design, from: string): Set<string> {
  const seen = new Set<string>([from]);
  const stack = [from];
  while (stack.length) {
    const id = stack.pop()!;
    for (const e of d.edges) if (e.from === id && !seen.has(e.to)) {
      seen.add(e.to);
      stack.push(e.to);
    }
  }
  return seen;
}

/** Topological order of node ids, or null if there is a cycle. */
export function topoOrder(d: Design): string[] | null {
  const indeg = new Map(d.nodes.map((n) => [n.id, 0]));
  for (const e of d.edges) if (indeg.has(e.to) && indeg.has(e.from)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const queue = d.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const out: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    out.push(id);
    for (const e of d.edges) {
      if (e.from !== id || !indeg.has(e.to)) continue;
      const k = (indeg.get(e.to) ?? 0) - 1;
      indeg.set(e.to, k);
      if (k === 0) queue.push(e.to);
    }
  }
  return out.length === d.nodes.length ? out : null;
}

/** Places nodes left to right by depth from Users. */
export function autoLayout(d: Design): Design {
  const order = topoOrder(d) ?? d.nodes.map((n) => n.id);
  const depth = new Map<string, number>();
  for (const id of order) {
    const parents = d.edges.filter((e) => e.to === id).map((e) => depth.get(e.from) ?? 0);
    depth.set(id, parents.length ? Math.max(...parents) + 1 : 0);
  }
  const rows = new Map<number, string[]>();
  for (const id of order) {
    const k = depth.get(id) ?? 0;
    rows.set(k, [...(rows.get(k) ?? []), id]);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const [k, ids] of rows) {
    ids.forEach((id, i) => pos.set(id, { x: 40 + k * 215, y: 60 + (i - (ids.length - 1) / 2) * 130 + 160 }));
  }
  return { ...d, nodes: d.nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? { x: 40, y: 40 } })) };
}

let edgeCounter = 0;
export function newEdgeId(): string {
  edgeCounter += 1;
  return `e${Date.now().toString(36)}${edgeCounter}`;
}

/** A fluent builder for designs in problem files. */
export class DesignBuilder {
  private nodes: DesignNode[] = [];
  private edges: DesignEdge[] = [];

  add(type: NodeType, id: string, params: Record<string, ParamValue> = {}, label?: string): this {
    this.nodes.push({ id, type, label, params: { ...defaultParams(type), ...params } });
    return this;
  }

  /** Connect a → b (sync, all requests unless kind given). */
  link(from: string, to: string, kind: EdgeKind = "all", async = false, optional = false): this {
    this.edges.push({ id: `${from}-${to}-${kind}${async ? "-async" : ""}`, from, to, kind, async: async || undefined, optional: optional || undefined });
    return this;
  }

  /** An asynchronous connection into a queue. */
  publish(from: string, to: string, kind: EdgeKind = "all"): this {
    return this.link(from, to, kind, true);
  }

  build(): Design {
    return autoLayout({ nodes: this.nodes, edges: this.edges });
  }
}

export const design = () => new DesignBuilder().add("client", "users", {}, "Users");

const MAX_NODES = 80;
const MAX_EDGES = 240;

/** Makes a design from an untrusted source (a shared link, old storage) safe to load. */
export function sanitizeDesign(input: Design): Design {
  const nodes: DesignNode[] = [];
  const seen = new Set<string>();
  for (const n of (input.nodes ?? []).slice(0, MAX_NODES)) {
    if (!n || typeof n.id !== "string" || !(n.type in COMPONENTS) || seen.has(n.id)) continue;
    seen.add(n.id);
    const specs = COMPONENTS[n.type].params;
    const params: Record<string, ParamValue> = {};
    for (const s of specs) {
      const v = n.params?.[s.key];
      if (v === undefined) continue;
      if (s.kind === "bool") params[s.key] = Boolean(v);
      else if (s.kind === "select") params[s.key] = s.options?.some((o) => o.value === v) ? String(v) : String(s.default);
      else {
        let x = Number(v);
        if (!Number.isFinite(x)) continue;
        if (s.min !== undefined) x = Math.max(s.min, x);
        if (s.max !== undefined) x = Math.min(s.max, x);
        params[s.key] = s.kind === "int" ? Math.round(x) : x;
      }
    }
    const pos = n.position && Number.isFinite(n.position.x) && Number.isFinite(n.position.y) ? { x: n.position.x, y: n.position.y } : undefined;
    nodes.push({ id: n.id.slice(0, 64), type: n.type, label: typeof n.label === "string" ? n.label.slice(0, 40) : undefined, params, position: pos });
  }
  const ids = new Set(nodes.map((n) => n.id));
  const edges: DesignEdge[] = [];
  const pairs = new Set<string>();
  for (const e of (input.edges ?? []).slice(0, MAX_EDGES)) {
    if (!e || !ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
    const kind: EdgeKind = e.kind === "reads" || e.kind === "writes" ? e.kind : "all";
    const key = `${e.from}>${e.to}>${kind}`;
    if (pairs.has(key)) continue;
    pairs.add(key);
    edges.push({ id: String(e.id ?? key).slice(0, 100), from: e.from, to: e.to, kind, async: e.async ? true : undefined, optional: e.optional ? true : undefined });
  }
  if (!nodes.some((n) => n.type === "client")) nodes.unshift({ id: "users", type: "client", label: "Users", params: defaultParams("client"), position: { x: 40, y: 220 } });
  const d = { nodes, edges };
  return nodes.every((n) => n.position) ? d : autoLayout(d);
}
