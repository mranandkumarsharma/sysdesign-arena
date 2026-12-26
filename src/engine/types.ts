// Shared types for designs, scenarios and simulation results.

export type NodeType =
  | "client"
  | "cdn"
  | "loadBalancer"
  | "rateLimiter"
  | "service"
  | "cache"
  | "database"
  | "queue"
  | "worker"
  | "externalApi"
  | "objectStorage";

export type ParamValue = number | boolean | string;

export interface DesignNode {
  id: string;
  type: NodeType;
  label?: string;
  params: Record<string, ParamValue>;
  position?: { x: number; y: number };
}

/** Which requests travel along an edge. */
export type EdgeKind = "all" | "reads" | "writes";

export interface DesignEdge {
  id: string;
  from: string;
  to: string;
  kind?: EdgeKind;
  /** Async edges (into a queue) do not add to the caller's latency. */
  async?: boolean;
  /** A failed optional call does not fail the request (graceful degradation). */
  optional?: boolean;
}

export interface Design {
  nodes: DesignNode[];
  edges: DesignEdge[];
}

/** The traffic a problem sends. */
export interface Traffic {
  /** Requests per second at the start. */
  rps: number;
  /** Share of requests that are reads (0..1). */
  readRatio: number;
  /** Share of reads a CDN may cache (static or public content). */
  cacheableRatio: number;
  /** Distinct keys requests touch. */
  keys: number;
  /** Zipf skew of key popularity for reads (0 = uniform, about 1 = typical web traffic). */
  zipf: number;
  /** Zipf skew for writes; leave out for writes spread evenly over keys. */
  writeZipf?: number;
  /** Size of one cached item, in KB. */
  itemKB: number;
  /** Size of one response, in KB. */
  responseKB: number;
  /** Network round trip between users and the servers, in ms (default 40). */
  originRttMs?: number;
}

export type ScenarioEvent =
  | { type: "spike"; at: number; duration: number; factor: number; label?: string }
  | { type: "ramp"; at: number; duration: number; factor: number; label?: string }
  | { type: "failPrimary"; at: number; duration: number; label?: string }
  | { type: "flushCache"; at: number; label?: string }
  | { type: "killInstances"; at: number; duration: number; fraction: number; label?: string }
  | { type: "slowDependency"; at: number; duration: number; factor: number; label?: string }
  | { type: "slowDatabase"; at: number; duration: number; factor: number; label?: string };

export interface Scenario {
  durationS: number;
  /** Seconds at the start excluded from measurements. */
  warmupS: number;
  traffic: Traffic;
  events: ScenarioEvent[];
  seed: number;
}

export type ErrorType = "overloaded" | "down" | "timeout" | "dependency" | "rateLimited";

export interface SecondStats {
  t: number;
  offeredRps: number;
  attemptRps: number;
  successRps: number;
  errorPct: number;
  rateLimitedPct: number;
  p50Ms: number;
  p99Ms: number;
  jobDelayS: number;
  nodes: Record<string, NodeSecond>;
  /** Requests per second along each connection. */
  edges: Record<string, number>;
}

export interface NodeSecond {
  /** Offered load over capacity; above 1 means more arrives than it can serve. */
  pressure: number;
  /** Requests rejected per second (queue full, rate limit, down). */
  dropsPerS: number;
  down: boolean;
  instances?: number;
  backlog?: number;
  hitRatio?: number;
  /** How far the replicas that serve reads are behind, in seconds. */
  lagS?: number;
}

export interface NodeSummary {
  id: string;
  label: string;
  type: NodeType;
  maxPressure: number;
  avgPressure: number;
  drops: number;
  avgInstances?: number;
  maxBacklog?: number;
  avgHitRatio?: number;
  /** Furthest the replicas that serve reads fell behind, in seconds. */
  maxLagS?: number;
  /** Share of this database's reads that returned an old value. */
  staleReadPct?: number;
  /** Mean time a request spends here, including the calls it makes, in ms. */
  avgLatencyMs: number;
  costPerMonth: number;
}

export interface Summary {
  offeredRps: number;
  successRps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  /** Requests that failed for the user after all retries, as a share of requests sent. */
  errorRatePct: number;
  rateLimitedPct: number;
  timeoutPct: number;
  /** Attempts per original request (1 = no retries). */
  amplification: number;
  /** Longest time a queued job waited before it was processed, in seconds. */
  jobDelayMaxS: number;
  /** Jobs lost because a queue was full, as a share of jobs. */
  jobLossPct: number;
  /** Furthest any database's replicas were behind while serving reads, in seconds. */
  replicaLagMaxS: number;
  /** Database reads that returned an old value because the replica was behind. */
  staleReadPct: number;
  costPerMonth: number;
}

export interface SimEvent {
  t: number;
  text: string;
}

export interface SimResult {
  summary: Summary;
  seconds: SecondStats[];
  nodes: NodeSummary[];
  events: SimEvent[];
  errorsByType: Record<ErrorType, number>;
}

export const SCENARIO_LIMITS = { maxRps: 500_000, maxDurationS: 600, maxEvents: 20 };
