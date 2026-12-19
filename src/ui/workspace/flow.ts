import type { Edge, Node } from "@xyflow/react";
import { createContext } from "react";
import { COMPONENTS, defaultParams } from "../../engine/components";
import type { FixedParams } from "../../engine/sim";
import type { Design, DesignNode, EdgeKind, NodeType, SecondStats } from "../../engine/types";

export type CompNodeData = { node: DesignNode };
export type CompNode = Node<CompNodeData, "comp">;
export type FlowEdgeData = { kind: EdgeKind; async: boolean; optional: boolean };
export type FlowEdge = Edge<FlowEdgeData, "flow">;

export interface LiveState {
  second?: SecondStats;
  fixed: FixedParams;
  errorIds: Set<string>;
}

export const LiveContext = createContext<LiveState>({ fixed: {}, errorIds: new Set() });

export function toFlow(d: Design): { nodes: CompNode[]; edges: FlowEdge[] } {
  return {
    nodes: d.nodes.map((n, i) => ({
      id: n.id,
      type: "comp",
      position: n.position ?? { x: 40 + i * 220, y: 200 },
      data: { node: n },
      deletable: n.type !== "client",
    })),
    edges: d.edges.map((e) => ({
      id: e.id,
      source: e.from,
      target: e.to,
      type: "flow",
      data: { kind: e.kind ?? "all", async: Boolean(e.async), optional: Boolean(e.optional) },
    })),
  };
}

export function fromFlow(nodes: CompNode[], edges: FlowEdge[]): Design {
  return {
    nodes: nodes.map((n) => ({ ...n.data.node, id: n.id, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) } })),
    edges: edges.map((e) => ({
      id: e.id,
      from: e.source,
      to: e.target,
      kind: e.data?.kind ?? "all",
      async: e.data?.async || undefined,
      optional: e.data?.optional || undefined,
    })),
  };
}

/** A fingerprint of everything that affects a run (not positions or selection). */
export function structureKey(d: Design): string {
  return JSON.stringify([d.nodes.map((n) => [n.id, n.type, n.params]), d.edges.map((e) => [e.from, e.to, e.kind, e.async, e.optional])]);
}

export function makeNode(type: NodeType, existing: CompNode[], position: { x: number; y: number }): CompNode {
  let i = existing.length + 1;
  let id = `${type}-${i}`;
  const ids = new Set(existing.map((n) => n.id));
  while (ids.has(id)) id = `${type}-${++i}`;
  const base = COMPONENTS[type].label;
  const labels = new Set(existing.map((n) => n.data.node.label ?? COMPONENTS[n.data.node.type].label));
  let label = base;
  let k = 2;
  while (labels.has(label)) label = `${base} ${k++}`;
  return { id, type: "comp", position, data: { node: { id, type, label, params: defaultParams(type) } }, deletable: type !== "client", selected: true };
}

/** Why a connection is not allowed, or null if it is. */
export function connectionProblem(from: DesignNode | undefined, to: DesignNode | undefined, edges: FlowEdge[]): string | null {
  if (!from || !to) return "Missing component.";
  if (from.id === to.id) return "A component cannot call itself.";
  if (to.type === "client") return "Nothing can send requests to Users.";
  if (!COMPONENTS[from.type].canHaveChildren) return `${COMPONENTS[from.type].label} cannot call other components.`;
  if (from.type === "queue" && to.type !== "worker" && to.type !== "service") return "A queue can only feed workers.";
  if (edges.some((e) => e.source === from.id && e.target === to.id && (e.data?.kind ?? "all") === "all")) return "Already connected.";
  return null;
}
