import { COMPONENTS, defaultParams } from "../engine/components";
import type { FixedParams } from "../engine/sim";
import type { DesignNode, NodeSecond, ParamValue } from "../engine/types";

export const fmtInt = (v: number) => Math.round(v).toLocaleString("en-US");
export const fmtRate = (v: number) => (v >= 10000 ? `${Math.round(v / 1000)}k/s` : v >= 1000 ? `${(v / 1000).toFixed(1)}k/s` : `${Math.round(v)}/s`);
export const fmtMs = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} s` : `${v >= 100 ? Math.round(v) : v.toFixed(1)} ms`);
export const fmtPct = (v: number) => `${v >= 10 ? Math.round(v) : v.toFixed(1)}%`;
export const fmtCount = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M` : v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `${Math.round(v)}`);
export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const fmtSecs = (s: number) => (s >= 120 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);

/** The settings a node actually runs with: defaults, then its own, then the problem's. */
export function effectiveParams(n: DesignNode, fixed: FixedParams): Record<string, ParamValue> {
  return { ...defaultParams(n.type), ...n.params, ...(fixed[n.type] ?? {}) };
}

const n = (p: Record<string, ParamValue>, k: string) => Number(p[k] ?? 0);

/** One line describing a component's key settings. */
export function summarise(node: DesignNode, fixed: FixedParams): string {
  const p = effectiveParams(node, fixed);
  switch (node.type) {
    case "client":
      return `timeout ${fmtMs(n(p, "timeoutMs"))} · ${n(p, "retries")} retr${n(p, "retries") === 1 ? "y" : "ies"}`;
    case "cdn":
      return `keeps ${Math.round(n(p, "hitRatio") * 100)}% at the edge`;
    case "loadBalancer":
      return `health check ${n(p, "healthCheckS")} s`;
    case "rateLimiter":
      return `${fmtInt(n(p, "limitRps"))}/s · burst ${n(p, "burstS")} s`;
    case "service":
    case "worker": {
      const base = p.autoscale ? `${n(p, "minInstances")}–${n(p, "maxInstances")} (auto)` : `${n(p, "instances")}`;
      const extra = node.type === "worker" && n(p, "batchSize") > 1 ? ` · batch ${n(p, "batchSize")}` : "";
      return `${base} × ${n(p, "threads")} threads · ${n(p, "cpuMs")} ms${extra}`;
    }
    case "cache":
      return `${n(p, "nodes")} × ${n(p, "memoryGB")} GB · TTL ${n(p, "ttlS") === 0 ? "none" : n(p, "ttlS") >= 3600 ? `${(n(p, "ttlS") / 3600).toFixed(n(p, "ttlS") % 3600 ? 1 : 0)} h` : `${n(p, "ttlS")} s`}`;
    case "database": {
      const sh = n(p, "shards");
      const rep = n(p, "replicas");
      return `${sh} shard${sh > 1 ? "s" : ""} · ${rep} replica${rep === 1 ? "" : "s"} · ${n(p, "poolSize")} conn`;
    }
    case "queue":
      return `holds ${fmtCount(n(p, "maxDepth"))}`;
    case "externalApi":
      return `${fmtMs(n(p, "latencyMs"))} · ${n(p, "errorPct")}% errors · ${fmtCount(n(p, "rateLimitRps"))}/s max`;
    case "objectStorage":
      return `${fmtMs(n(p, "latencyMs"))} per request`;
  }
}

export type Status = "idle" | "good" | "warning" | "serious" | "critical";

export function pressureStatus(s: NodeSecond | undefined): { status: Status; label: string } {
  if (!s) return { status: "idle", label: "" };
  if (s.down) return { status: "critical", label: "Down" };
  const p = s.pressure;
  if (p <= 0.001) return { status: "idle", label: "Idle" };
  if (p < 0.7) return { status: "good", label: "OK" };
  if (p < 0.9) return { status: "warning", label: "Busy" };
  if (p < 1) return { status: "serious", label: "Near limit" };
  return { status: "critical", label: "Overloaded" };
}

export const componentLabel = (t: DesignNode["type"]) => COMPONENTS[t].label;
