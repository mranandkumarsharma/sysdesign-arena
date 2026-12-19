import { design } from "../src/engine/design";
import type { Scenario, ScenarioEvent, Traffic } from "../src/engine/types";

export function scenario(traffic: Partial<Traffic>, events: ScenarioEvent[] = [], over: Partial<Scenario> = {}): Scenario {
  return {
    durationS: 300,
    warmupS: 20,
    seed: 42,
    events,
    traffic: { rps: 100, readRatio: 1, cacheableRatio: 0, keys: 1_000_000, zipf: 0.9, itemKB: 1, responseKB: 2, ...traffic },
    ...over,
  };
}

/** Users → one app server pool, no retries. */
export function singleService(instances: number, threads: number, cpuMs: number, extra: Record<string, number | boolean> = {}) {
  return design()
    .add("service", "app", { instances, threads, cpuMs, maxQueue: 100000, ...extra })
    .link("users", "app")
    .build();
}

export function noRetries(d: ReturnType<typeof singleService>, timeoutMs = 30000) {
  return {
    ...d,
    nodes: d.nodes.map((n) => (n.type === "client" ? { ...n, params: { ...n.params, retries: 0, timeoutMs } } : n)),
  };
}

/** Exact first-come-first-served M/M/c simulation, request by request. */
export function exactMMc(lambda: number, mu: number, c: number, n: number, seed = 7) {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const exp = (rate: number) => -Math.log(1 - rand()) / rate;
  const free = new Array(c).fill(0);
  const resp: number[] = [];
  let t = 0;
  for (let i = 0; i < n; i++) {
    t += exp(lambda);
    let k = 0;
    for (let j = 1; j < c; j++) if (free[j] < free[k]) k = j;
    const start = Math.max(t, free[k]);
    const done = start + exp(mu);
    free[k] = done;
    if (i > n / 10) resp.push(done - t);
  }
  resp.sort((a, b) => a - b);
  const q = (p: number) => resp[Math.floor(p * (resp.length - 1))];
  return { mean: resp.reduce((a, b) => a + b, 0) / resp.length, p50: q(0.5), p99: q(0.99) };
}

/** Exact LRU cache hit ratio for Zipf requests. */
export function exactLru(keys: number, capacity: number, s: number, requests: number, seed = 3) {
  const w = Array.from({ length: keys }, (_, i) => Math.pow(i + 1, -s));
  const total = w.reduce((a, b) => a + b, 0);
  const cdf: number[] = [];
  let acc = 0;
  for (const x of w) cdf.push((acc += x / total));
  let st = seed;
  const rand = () => ((st = (st * 1103515245 + 12345) % 2147483648) / 2147483648);
  const lru = new Map<number, true>();
  let hits = 0;
  for (let i = 0; i < requests; i++) {
    const u = rand();
    let lo = 0;
    let hi = keys - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    if (lru.has(lo)) {
      if (i > requests / 5) hits++;
      lru.delete(lo);
    } else if (lru.size >= capacity) lru.delete(lru.keys().next().value as number);
    lru.set(lo, true);
  }
  return hits / (requests - Math.floor(requests / 5) - 1);
}
