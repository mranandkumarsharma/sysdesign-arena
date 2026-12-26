// The component catalog: what each building block is, its settings with
// defaults and limits, and a rough monthly cost.

import type { NodeType, ParamValue } from "./types";

export interface ParamSpec {
  key: string;
  label: string;
  kind: "int" | "float" | "bool" | "select";
  default: ParamValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: { value: string; label: string }[];
  help: string;
  /** Shown but not editable (set by the problem). */
  readOnly?: boolean;
}

export interface ComponentSpec {
  type: NodeType;
  label: string;
  short: string;
  summary: string;
  explain: string;
  params: ParamSpec[];
  /** Edges this component may start: true if it can have children. */
  canHaveChildren: boolean;
}

const resilienceParams: ParamSpec[] = [
  { key: "callTimeoutMs", label: "Call timeout", kind: "int", default: 0, min: 0, max: 60000, unit: "ms", help: "Give up on a downstream call after this long; 0 means wait forever. Frees threads when a dependency is slow." },
  { key: "circuitBreaker", label: "Circuit breaker", kind: "bool", default: false, help: "Stop calling a dependency for 5 s when more than half of recent calls to it failed, failing fast instead." },
];

const autoscaleParams: ParamSpec[] = [
  { key: "autoscale", label: "Autoscaling", kind: "bool", default: false, help: "Add or remove instances to keep utilisation near the target. New instances take the scale delay to start." },
  { key: "minInstances", label: "Min instances", kind: "int", default: 2, min: 1, max: 500, help: "Autoscaling never goes below this." },
  { key: "maxInstances", label: "Max instances", kind: "int", default: 20, min: 1, max: 500, help: "Autoscaling never goes above this." },
  { key: "targetUtil", label: "Target utilisation", kind: "float", default: 0.6, min: 0.2, max: 0.95, step: 0.05, help: "Utilisation autoscaling aims for. Lower leaves headroom for spikes." },
  { key: "scaleDelayS", label: "Scale-up delay", kind: "int", default: 60, min: 0, max: 600, unit: "s", help: "Time for a new instance to boot and pass health checks." },
];

export const COMPONENTS: Record<NodeType, ComponentSpec> = {
  client: {
    type: "client",
    label: "Users",
    short: "US",
    summary: "Where traffic comes from.",
    explain:
      "Users send requests at the problem's rate. You control how they react to failure: a timeout, how many times to retry, and how long to wait between retries. Aggressive retries can turn a small overload into a retry storm.",
    canHaveChildren: true,
    params: [
      { key: "timeoutMs", label: "Timeout", kind: "int", default: 1000, min: 50, max: 30000, unit: "ms", help: "A request slower than this counts as failed." },
      { key: "retries", label: "Retries", kind: "int", default: 2, min: 0, max: 10, help: "How many times a failed request is tried again." },
      { key: "backoffMs", label: "Backoff", kind: "int", default: 200, min: 0, max: 60000, unit: "ms", help: "Wait before the first retry." },
      { key: "exponential", label: "Exponential backoff", kind: "bool", default: true, help: "Double the wait for each further retry (with jitter)." },
      { key: "retryOn429", label: "Retry rate-limited", kind: "bool", default: false, help: "Also retry requests refused by a rate limiter." },
    ],
  },
  cdn: {
    type: "cdn",
    label: "CDN",
    short: "CD",
    summary: "Serves cacheable responses from the edge, close to users.",
    explain:
      "A content delivery network caches responses in many locations. Cacheable reads it already has are answered in a few milliseconds without reaching your servers; everything else goes on to the origin, a longer trip.",
    canHaveChildren: true,
    params: [{ key: "hitRatio", label: "Edge hit ratio", kind: "float", default: 0.9, min: 0, max: 0.99, step: 0.01, help: "Share of cacheable requests answered at the edge." }],
  },
  loadBalancer: {
    type: "loadBalancer",
    label: "Load balancer",
    short: "LB",
    summary: "Spreads requests over healthy servers.",
    explain:
      "Splits traffic evenly across the components it points to and stops sending to a component that is down once a health check notices. Handles up to 200,000 requests a second.",
    canHaveChildren: true,
    params: [
      { key: "healthCheckS", label: "Health check interval", kind: "int", default: 5, min: 1, max: 60, unit: "s", help: "How long until a dead server stops receiving traffic." },
    ],
  },
  rateLimiter: {
    type: "rateLimiter",
    label: "Rate limiter",
    short: "RL",
    summary: "Refuses requests above a set rate, to protect what is behind it.",
    explain:
      "A token bucket: tokens refill at the limit and a burst allowance lets short peaks through. Requests without a token are refused immediately with 429, which is cheap and keeps the system behind it healthy.",
    canHaveChildren: true,
    params: [
      { key: "limitRps", label: "Limit", kind: "int", default: 1000, min: 1, max: 1000000, unit: "req/s", help: "Requests per second let through." },
      { key: "burstS", label: "Burst", kind: "float", default: 1, min: 0, max: 60, step: 0.5, unit: "s of limit", help: "Extra requests allowed in a short peak, in seconds of the limit." },
    ],
  },
  service: {
    type: "service",
    label: "App server",
    short: "AP",
    summary: "Runs your code: handles each request, calling what it is connected to.",
    explain:
      "Each instance has 4 CPU cores and a number of threads. A request holds a thread for its own work plus every call it makes downstream, so a slow database ties up threads and shrinks capacity; more threads only help while the cores are idle. Requests wait in a queue when all threads are busy and are refused when the queue is full. Calls to the components it points to are made one after another.",
    canHaveChildren: true,
    params: [
      { key: "instances", label: "Instances", kind: "int", default: 2, min: 0, max: 500, help: "Servers running this code." },
      { key: "threads", label: "Threads per instance", kind: "int", default: 50, min: 1, max: 2000, help: "Requests one instance handles at the same time." },
      { key: "cpuMs", label: "Work per request", kind: "float", default: 10, min: 0.1, max: 5000, unit: "ms", help: "Time spent in your own code, not counting calls." },
      { key: "maxQueue", label: "Queue per instance", kind: "int", default: 200, min: 0, max: 100000, help: "Requests that may wait for a thread before new ones are refused." },
      ...resilienceParams,
      ...autoscaleParams,
    ],
  },
  cache: {
    type: "cache",
    label: "Cache",
    short: "CA",
    summary: "Keeps hot data in memory (read-through).",
    explain:
      "An in-memory store such as Redis. Reads it holds are answered in about a millisecond; misses go on to what the cache is connected to (usually the database) and the result is kept. How many reads hit depends on memory size, how skewed the keys are, and the TTL. Writes pass through. Each node serves about 100,000 operations a second, and one key always lives on one node.",
    canHaveChildren: true,
    params: [
      { key: "nodes", label: "Nodes", kind: "int", default: 1, min: 1, max: 100, help: "Cache servers; keys are spread across them." },
      { key: "memoryGB", label: "Memory per node", kind: "float", default: 4, min: 0.1, max: 512, step: 1, unit: "GB", help: "How much data each node holds." },
      { key: "ttlS", label: "TTL", kind: "int", default: 300, min: 0, max: 86400, unit: "s", help: "How long an item may stay, counted from when it was stored; 0 means no expiry." },
    ],
  },
  database: {
    type: "database",
    label: "Database",
    short: "DB",
    summary: "The source of truth: a primary, optional read replicas and shards.",
    explain:
      "Each node runs a limited number of queries at once (its connection pool). Writes go to the primary of their shard; reads go to replicas when enabled. Sharding splits data across primaries, but the most popular keys still land on one shard. Replicas copy the primary's writes a moment later, and fall behind when it makes more than they can replay. If a primary fails, a replica is promoted after the failover time; with no replica the shard is down until it is repaired.",
    canHaveChildren: false,
    params: [
      { key: "shards", label: "Shards", kind: "int", default: 1, min: 1, max: 256, help: "Separate primaries, each holding part of the data." },
      { key: "replicas", label: "Read replicas per shard", kind: "int", default: 0, min: 0, max: 15, help: "Copies that serve reads and can take over if the primary fails." },
      { key: "readFromReplicas", label: "Read from replicas", kind: "bool", default: true, help: "Send reads to replicas instead of the primary. A replica can be behind, so a read may return an old value." },
      { key: "replayWorkers", label: "Replay workers", kind: "int", default: 4, min: 1, max: 32, help: "Writes from the primary a replica replays at a time. Each takes a tenth of the write query time; with too few, replicas fall behind." },
      { key: "poolSize", label: "Connections per node", kind: "int", default: 50, min: 1, max: 200, help: "Queries one node runs at the same time. More than 100 needs a bigger, pricier machine." },
      { key: "readMs", label: "Read query time", kind: "float", default: 5, min: 0.1, max: 10000, unit: "ms", help: "Time a read query takes." },
      { key: "writeMs", label: "Write query time", kind: "float", default: 10, min: 0.1, max: 10000, unit: "ms", help: "Time a write query takes." },
      { key: "failoverS", label: "Failover time", kind: "int", default: 30, min: 1, max: 600, unit: "s", help: "Time to promote a replica when a primary fails." },
      { key: "maxQueue", label: "Queue per node", kind: "int", default: 500, min: 0, max: 100000, help: "Queries that may wait for a connection." },
    ],
  },
  queue: {
    type: "queue",
    label: "Queue",
    short: "QU",
    summary: "Buffers work so it can be done later, at the pace workers allow.",
    explain:
      "A message queue such as SQS or Kafka. Producers get a quick acknowledgement and move on; workers connected to the queue take messages as fast as they can. A spike becomes a backlog instead of errors, at the cost of delay. If the queue fills up, new messages are lost.",
    canHaveChildren: true,
    params: [
      { key: "maxDepth", label: "Max messages", kind: "int", default: 1000000, min: 1000, max: 100000000, help: "Messages the queue can hold." },
      { key: "ackMs", label: "Publish time", kind: "float", default: 3, min: 0.1, max: 100, unit: "ms", help: "Time to accept a message." },
    ],
  },
  worker: {
    type: "worker",
    label: "Worker",
    short: "WK",
    summary: "Processes messages from a queue.",
    explain:
      "Like an app server, but it pulls work from a queue instead of answering users. Its capacity sets how fast the backlog drains. It can combine messages into one downstream call (batching), which divides the load it puts on the database. Failed messages go back in the queue and are retried.",
    canHaveChildren: true,
    params: [
      { key: "instances", label: "Instances", kind: "int", default: 2, min: 0, max: 500, help: "Worker processes." },
      { key: "threads", label: "Threads per instance", kind: "int", default: 10, min: 1, max: 2000, help: "Messages one instance handles at the same time." },
      { key: "cpuMs", label: "Work per message", kind: "float", default: 50, min: 0.1, max: 60000, unit: "ms", help: "Time spent in your own code per message, not counting calls." },
      { key: "batchSize", label: "Batch size", kind: "int", default: 1, min: 1, max: 1000, help: "Messages combined into one call downstream (for example one database write for 100 events)." },
      ...resilienceParams,
      ...autoscaleParams,
    ],
  },
  externalApi: {
    type: "externalApi",
    label: "External API",
    short: "EX",
    summary: "A third-party service (payments, email, maps).",
    explain:
      "Someone else's service: it has its own latency, error rate and rate limit, and you pay per call. You cannot make it faster, only call it less, call it asynchronously, or cope when it is slow.",
    canHaveChildren: false,
    params: [
      { key: "latencyMs", label: "Latency", kind: "float", default: 150, min: 1, max: 30000, unit: "ms", help: "Typical response time." },
      { key: "errorPct", label: "Error rate", kind: "float", default: 0.5, min: 0, max: 100, step: 0.1, unit: "%", help: "Share of calls that fail." },
      { key: "rateLimitRps", label: "Their rate limit", kind: "int", default: 1000, min: 1, max: 1000000, unit: "req/s", help: "Calls per second they accept; more are refused." },
      { key: "costPer1k", label: "Price per 1,000 calls", kind: "float", default: 0.5, min: 0, max: 100, step: 0.1, unit: "$", help: "What each call costs you." },
    ],
  },
  objectStorage: {
    type: "objectStorage",
    label: "Object storage",
    short: "OS",
    summary: "Stores files and blobs (like S3).",
    explain: "Practically unlimited capacity and throughput, with a few tens of milliseconds of latency per request.",
    canHaveChildren: false,
    params: [{ key: "latencyMs", label: "Latency", kind: "float", default: 40, min: 1, max: 5000, unit: "ms", help: "Time per request." }],
  },
};

export const PALETTE_ORDER: NodeType[] = ["cdn", "loadBalancer", "rateLimiter", "service", "cache", "database", "queue", "worker", "externalApi", "objectStorage"];

export function defaultParams(type: NodeType): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const p of COMPONENTS[type].params) out[p.key] = p.default;
  return out;
}

/** Reads a parameter with the catalog default as fallback. */
export function param<T extends ParamValue>(params: Record<string, ParamValue>, type: NodeType, key: string): T {
  if (key in params) return params[key] as T;
  const spec = COMPONENTS[type].params.find((p) => p.key === key);
  return (spec?.default ?? 0) as T;
}

/** Rough monthly prices, in US dollars. Estimates for comparing designs, not quotes. */
export const PRICES = {
  instance: 60, // per app server or worker instance
  loadBalancer: 25,
  rateLimiter: 15,
  cacheNodeBase: 15,
  cachePerGB: 10,
  dbNode: 180, // per database node (primary or replica) with up to 100 connections
  queueBase: 30,
  queuePerMillion: 0.005,
  cdnBase: 50,
  cdnPerMillion: 0.01,
  objectStorageBase: 10,
  objectStoragePerMillion: 0.02,
};

export const SECONDS_PER_MONTH = 30 * 24 * 3600;
