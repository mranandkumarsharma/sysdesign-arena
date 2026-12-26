// Grading a run against a problem's targets.

import type { SimResult, Summary } from "./types";

export type Metric = Exclude<keyof Summary, "offeredRps">;

export interface Target {
  metric: Metric;
  op: "<=" | ">=";
  value: number;
}

export interface MetricInfo {
  label: string;
  short: string;
  format: (v: number) => string;
  better: "lower" | "higher";
  explain: string;
}

const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} s` : `${v >= 100 ? Math.round(v) : v.toFixed(1)} ms`);
const pct = (v: number) => `${v < 0.01 && v > 0 ? v.toFixed(3) : v < 1 ? v.toFixed(2) : v.toFixed(1)}%`;
export const money = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
export const rate = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k/s` : `${Math.round(v)}/s`);
const lag = (v: number) => (v > 0 && v < 1 ? `${Math.max(1, Math.round(v * 1000))} ms` : secs(v));
const secs = (v: number) => (v >= 120 ? `${(v / 60).toFixed(1)} min` : `${v.toFixed(v < 10 ? 1 : 0)} s`);

export const METRICS: Record<Metric, MetricInfo> = {
  p50Ms: { label: "Median latency", short: "p50", format: ms, better: "lower", explain: "Half of requests are faster than this." },
  p95Ms: { label: "p95 latency", short: "p95", format: ms, better: "lower", explain: "95% of requests are faster than this." },
  p99Ms: { label: "p99 latency", short: "p99", format: ms, better: "lower", explain: "99% of requests are faster than this: the slow tail users notice. Timed-out requests count at the timeout." },
  errorRatePct: { label: "Error rate", short: "errors", format: pct, better: "lower", explain: "Requests that failed for the user after all retries. Rate-limited requests are counted separately." },
  rateLimitedPct: { label: "Rate-limited", short: "429s", format: pct, better: "lower", explain: "Requests refused by a rate limiter (HTTP 429) and not retried." },
  timeoutPct: { label: "Timeouts", short: "timeouts", format: pct, better: "lower", explain: "Attempts that took longer than the users' timeout." },
  successRps: { label: "Successful requests", short: "served", format: rate, better: "higher", explain: "Requests per second that succeeded." },
  amplification: { label: "Retry amplification", short: "amplification", format: (v) => `${v.toFixed(2)}×`, better: "lower", explain: "Attempts per request: 1.00× means no retries were needed." },
  jobDelayMaxS: { label: "Longest job wait", short: "job wait", format: secs, better: "lower", explain: "The longest time a queued job waited before a worker finished it." },
  jobLossPct: { label: "Jobs lost", short: "lost jobs", format: pct, better: "lower", explain: "Messages refused because a queue was full." },
  replicaLagMaxS: { label: "Replica lag", short: "lag", format: lag, better: "lower", explain: "The furthest a read replica fell behind its primary. Reads from it miss everything written since." },
  staleReadPct: { label: "Stale reads", short: "stale", format: pct, better: "lower", explain: "Database reads that returned an old value, because the replica that answered had not yet replayed the item's latest write." },
  costPerMonth: { label: "Monthly cost", short: "cost", format: money, better: "lower", explain: "A rough estimate if this traffic ran all month. For comparing designs, not a quote." },
};

export interface TargetResult {
  target: Target;
  actual: number;
  pass: boolean;
  /** 0..1: how close a failed target came (1 = passed). */
  closeness: number;
  text: string;
}

export interface Grade {
  pass: boolean;
  results: TargetResult[];
  score: number;
  stars: 0 | 1 | 2 | 3;
}

export function describeTarget(t: Target): string {
  const m = METRICS[t.metric];
  return `${m.label} ${t.op === "<=" ? "at most" : "at least"} ${m.format(t.value)}`;
}

export function grade(targets: Target[], result: SimResult, referenceCost?: number): Grade {
  const results = targets.map((target): TargetResult => {
    const actual = result.summary[target.metric];
    const pass = target.op === "<=" ? actual <= target.value + 1e-9 : actual >= target.value - 1e-9;
    let closeness = 1;
    if (!pass) {
      closeness = target.op === "<=" ? (actual > 0 ? Math.max(0, Math.min(1, target.value / actual)) : 0) : target.value > 0 ? Math.max(0, Math.min(1, actual / target.value)) : 0;
    }
    const m = METRICS[target.metric];
    const text = `${m.label}: ${m.format(actual)} (target ${target.op === "<=" ? "≤" : "≥"} ${m.format(target.value)})`;
    return { target, actual, pass, closeness, text };
  });
  const pass = results.every((r) => r.pass);
  const score = Math.round((results.reduce((t, r) => t + (r.pass ? 1 : 0.6 * r.closeness), 0) / Math.max(1, results.length)) * 100);
  let stars: Grade["stars"] = 0;
  if (pass) {
    stars = 1;
    if (referenceCost !== undefined) {
      const cost = result.summary.costPerMonth;
      if (cost <= referenceCost * 1.25) stars = 2;
      if (cost <= referenceCost) stars = 3;
    } else stars = 3;
  }
  return { pass, results, score, stars };
}
