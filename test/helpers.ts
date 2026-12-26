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

export const seeded = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * Exact app server, request by request: a waiting line of limited length, a
 * pool of threads, CPU cores shared by those threads, then I/O that holds the
 * thread but no core. Times in seconds.
 */
export function exactAppServer(o: { lambda: number; cores: number; cpu: number; threads: number; maxQueue: number; io?: number; n?: number; seed?: number }) {
  const n = o.n ?? 200_000;
  const rand = seeded(o.seed ?? 5);
  const exp = (mean: number) => -Math.log(1 - rand()) * mean;
  type Ev = { t: number; kind: 0 | 1 | 2; t0: number };
  const heap: Ev[] = [];
  const push = (e: Ev) => {
    let i = heap.push(e) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].t <= heap[i].t) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = (): Ev => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1].t < heap[c].t) c++;
        if (heap[i].t <= heap[c].t) break;
        [heap[i], heap[c]] = [heap[c], heap[i]];
        i = c;
      }
    }
    return top;
  };
  const line: number[] = [];
  const forCore: number[] = [];
  let lineHead = 0;
  let coreHead = 0;
  let inThreads = 0;
  let busy = 0;
  let arrivals = 0;
  let refused = 0;
  const resp: number[] = [];
  const startCpu = (t: number, t0: number) => {
    if (busy < o.cores) {
      busy++;
      push({ t: t + exp(o.cpu), kind: 1, t0 });
    } else forCore.push(t0);
  };
  push({ t: exp(1 / o.lambda), kind: 0, t0: 0 });
  while (arrivals < n) {
    const { t, kind, t0 } = pop();
    if (kind === 0) {
      arrivals++;
      push({ t: t + exp(1 / o.lambda), kind: 0, t0: 0 });
      if (inThreads < o.threads) {
        inThreads++;
        startCpu(t, t);
      } else if (line.length - lineHead < o.maxQueue) line.push(t);
      else if (arrivals > n / 10) refused++;
    } else if (kind === 1) {
      if (coreHead < forCore.length) push({ t: t + exp(o.cpu), kind: 1, t0: forCore[coreHead++] });
      else busy--;
      push({ t: t + (o.io ? exp(o.io) : 0), kind: 2, t0 });
    } else {
      if (arrivals > n / 10) resp.push(t - t0);
      if (lineHead < line.length) startCpu(t, line[lineHead++]);
      else inThreads--;
    }
  }
  resp.sort((a, b) => a - b);
  const q = (p: number) => resp[Math.floor(p * (resp.length - 1))] * 1000;
  return { refusedPct: (100 * refused) / (0.9 * n), meanMs: (resp.reduce((a, b) => a + b, 0) / resp.length) * 1000, p50: q(0.5), p99: q(0.99) };
}

/**
 * Exact cache, read by read: LRU eviction, a TTL that counts from when an item
 * was stored, and a source that may fail. Returns the hit ratio per second.
 */
export function exactCache(o: { keys: number; capacity: number; s: number; lambda: number; ttlS: number; seconds: number; sourceOk?: (t: number) => number; seed?: number }): number[] {
  const rand = seeded(o.seed ?? 3);
  const cdf = new Float64Array(o.keys);
  let acc = 0;
  for (let i = 0; i < o.keys; i++) cdf[i] = acc += Math.pow(i + 1, -o.s);
  const items = new Map<number, number>();
  const hits = new Array<number>(o.seconds).fill(0);
  const reads = new Array<number>(o.seconds).fill(0);
  for (let t = -Math.log(1 - rand()) / o.lambda; t < o.seconds; t += -Math.log(1 - rand()) / o.lambda) {
    const u = rand() * acc;
    let lo = 0;
    let hi = o.keys - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    const at = items.get(lo);
    const hit = at !== undefined && (o.ttlS <= 0 || t - at < o.ttlS);
    if (at !== undefined) items.delete(lo);
    if (hit) items.set(lo, at);
    else if (!o.sourceOk || rand() < o.sourceOk(t)) {
      if (items.size >= o.capacity) items.delete(items.keys().next().value as number);
      items.set(lo, t);
    }
    const sec = Math.floor(t);
    reads[sec]++;
    if (hit) hits[sec]++;
  }
  return hits.map((h, i) => (reads[i] ? h / reads[i] : 0));
}

/**
 * Exact replica, write by write: each write reaches it `shipS` later and is
 * replayed by one of `workers`, in order. Reads ask for an item and are stale
 * when a write to it has not been replayed. Returns the mean time a write takes
 * to show and the share of stale reads, over the second half of the run.
 */
export function exactReplica(o: { writes: number; reads: number; seconds: number; workers: number; replayS: number; shipS: number; keys: number; readSkew: number; writeSkew: number; seed?: number }) {
  const rand = seeded(o.seed ?? 11);
  const exp = (mean: number) => -Math.log(1 - rand()) * mean;
  const cdf = (s: number) => {
    const c = new Float64Array(o.keys);
    let acc = 0;
    for (let i = 0; i < o.keys; i++) c[i] = acc += Math.pow(i + 1, -s);
    return c;
  };
  const pick = (c: Float64Array) => {
    const u = rand() * c[c.length - 1];
    let lo = 0;
    let hi = c.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (c[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const cw = cdf(o.writeSkew);
  const cr = cdf(o.readSkew);
  const free = new Array<number>(o.workers).fill(0);
  const shownAt = new Float64Array(o.keys); // when the latest write of each item becomes visible
  let stale = 0;
  let reads = 0;
  let delay = 0;
  let count = 0;
  let w = exp(1 / o.writes);
  let r = exp(1 / o.reads);
  while (Math.min(w, r) < o.seconds) {
    if (w < r) {
      let k = 0;
      for (let i = 1; i < free.length; i++) if (free[i] < free[k]) k = i;
      free[k] = Math.max(free[k], w + o.shipS) + exp(o.replayS);
      const key = pick(cw);
      shownAt[key] = Math.max(shownAt[key], free[k]);
      if (w > o.seconds / 2) {
        delay += free[k] - w;
        count++;
      }
      w += exp(1 / o.writes);
    } else {
      if (r > o.seconds / 2) {
        reads++;
        if (shownAt[pick(cr)] > r) stale++;
      } else pick(cr);
      r += exp(1 / o.reads);
    }
  }
  return { delayS: delay / count, stalePct: (100 * stale) / reads };
}
