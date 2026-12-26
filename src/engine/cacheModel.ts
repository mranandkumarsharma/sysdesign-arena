// Cache hit ratio for an LRU cache under Zipf-distributed keys, using the
// Che approximation: an item stays in the cache for a "characteristic time"
// T, found from Σ (1 − e^{−λ·p_i·T}) = capacity; the hit ratio is then
// Σ p_i (1 − e^{−λ·p_i·T}).
//
// A TTL counts from when an item was stored, however often it is read, as in
// Redis. Such an item is stored once, serves λ·p_i·TTL reads on average, and
// expires, so its hit ratio is λ·p_i·TTL / (1 + λ·p_i·TTL).
//
// Keys are grouped into rank buckets so this stays fast for millions of keys.

interface Bucket {
  count: number; // keys in the bucket
  p: number; // popularity of each key in the bucket
}

const bucketCache = new Map<string, Bucket[]>();

function zipfSum(from: number, to: number, s: number): number {
  // Σ_{i=from}^{to} i^{-s}; exact for short ranges, integral otherwise.
  if (to - from < 64) {
    let sum = 0;
    for (let i = from; i <= to; i++) sum += Math.pow(i, -s);
    return sum;
  }
  const a = from - 0.5;
  const b = to + 0.5;
  if (Math.abs(s - 1) < 1e-9) return Math.log(b / a);
  return (Math.pow(b, 1 - s) - Math.pow(a, 1 - s)) / (1 - s);
}

/** Rank buckets with per-key popularity; popularities sum to 1. */
export function zipfBuckets(keys: number, s: number): Bucket[] {
  const n = Math.max(1, Math.round(keys));
  const key = `${n}:${s}`;
  const hit = bucketCache.get(key);
  if (hit) return hit;
  const out: Bucket[] = [];
  let lo = 1;
  while (lo <= n) {
    const hi = Math.min(n, lo < 32 ? lo : Math.floor(lo * 1.15));
    out.push({ count: hi - lo + 1, p: zipfSum(lo, hi, s) / (hi - lo + 1) });
    lo = hi + 1;
  }
  const total = out.reduce((t, b) => t + b.count * b.p, 0);
  for (const b of out) b.p /= total;
  bucketCache.set(key, out);
  return out;
}

/** Share of requests that go to the single most popular key. */
export function topKeyShare(keys: number, s: number): number {
  return zipfBuckets(keys, s)[0].p;
}

const hitCache = new Map<string, { hit: number; charTime: number }>();

/**
 * Steady-state hit ratio (0..1) and characteristic time (s) for an LRU cache
 * holding `capacity` items, with reads arriving at `lambda` per second.
 */
export function lruHitRatio(lambda: number, capacity: number, keys: number, s: number, ttlS: number): { hit: number; charTime: number } {
  if (lambda <= 0 || capacity <= 0) return { hit: 0, charTime: 0 };
  const lam = Number(lambda.toPrecision(2));
  const k = `${lam}:${Math.round(capacity)}:${Math.round(keys)}:${s}:${ttlS}`;
  const cached = hitCache.get(k);
  if (cached) return cached;
  const buckets = zipfBuckets(keys, s);
  const occupancy = (T: number) => buckets.reduce((sum, b) => sum + b.count * (1 - Math.exp(-lam * b.p * T)), 0);
  let T: number;
  if (capacity >= keys) {
    T = Infinity;
  } else {
    let lo = 1e-6;
    let hi = 1e9;
    for (let i = 0; i < 80; i++) {
      const mid = Math.sqrt(lo * hi);
      if (occupancy(mid) < capacity) lo = mid;
      else hi = mid;
    }
    T = Math.sqrt(lo * hi);
  }
  const hit = buckets.reduce((sum, b) => sum + b.count * b.p * present(lam * b.p, T, ttlS), 0);
  const out = { hit: Math.min(1, Math.max(0, hit)), charTime: T };
  if (hitCache.size > 5000) hitCache.clear();
  hitCache.set(k, out);
  return out;
}

/** Chance that a key read `rate` times a second is in the cache. */
function present(rate: number, charTime: number, ttlS: number): number {
  const lru = isFinite(charTime) ? 1 - Math.exp(-rate * charTime) : 1;
  return ttlS > 0 ? Math.min(lru, (rate * ttlS) / (1 + rate * ttlS)) : lru;
}

/**
 * What a cache holds as a run goes on. Each group of equally popular keys has
 * a probability of being in the cache. It rises as misses are read from the
 * source and stored, falls when items stored one TTL ago expire, and is limited
 * by what an LRU cache of this size keeps. In steady state this gives
 * lruHitRatio(); after a flush it starts at zero, and while the source fails
 * nothing new is stored, so a cache with a TTL runs empty.
 */
export class CacheContents {
  private readonly buckets: Bucket[];
  /** Probability that a key is present at the end of the step, and its average over the step. */
  private readonly end: Float64Array;
  private readonly mean: Float64Array;
  private readonly keep: Float64Array;
  private keepFor = NaN;
  /** Share stored in each step so far, to know what expires one TTL later. */
  private stored: Float32Array[] = [];
  /** Share stored per step before the run started, when it starts warm. */
  private before: Float64Array;
  private started = false;

  constructor(
    private readonly keys: number,
    private readonly s: number,
    private readonly dt: number,
  ) {
    this.buckets = zipfBuckets(keys, s);
    const zeros = () => new Float64Array(this.buckets.length);
    this.end = zeros();
    this.mean = zeros();
    this.before = zeros();
    this.keep = zeros().fill(1);
  }

  flush(): void {
    this.started = true;
    this.end.fill(0);
    this.before.fill(0);
    this.stored = [];
  }

  /** Advance one step with `reads` a second, of which misses are stored with probability `ok`. */
  step(reads: number, capacity: number, ttlS: number, ok: number): void {
    const { dt, end, mean, keep, before, buckets } = this;
    const T = reads > 0 ? lruHitRatio(reads, capacity, this.keys, this.s, 0).charTime : Infinity;
    const reach = isFinite(T) ? reads * T : Infinity;
    if (reach !== this.keepFor) {
      this.keepFor = reach;
      for (let i = 0; i < keep.length; i++) keep[i] = isFinite(reach) ? 1 - Math.exp(-buckets[i].p * reach) : 1;
    }
    if (!this.started && reads > 0) {
      // Start warm: as if this traffic had been arriving for a long time.
      this.started = true;
      for (let i = 0; i < end.length; i++) {
        const x = reads * buckets[i].p * dt;
        const steady = present(reads * buckets[i].p, T, ttlS);
        before[i] = ttlS > 0 ? (steady * dt) / ttlS : 0;
        end[i] = ttlS > 0 ? Math.max(0, 1 - before[i] / Math.expm1(x)) : steady;
      }
    }
    const ttlSteps = ttlS > 0 ? Math.max(1, Math.round(ttlS / dt)) : Infinity;
    const now = this.stored.length;
    const expiring = now >= ttlSteps ? this.stored[now - ttlSteps] : before;
    const added = new Float32Array(end.length);
    for (let i = 0; i < end.length; i++) {
      const left = Math.max(0, end[i] - (ttlS > 0 ? expiring[i] : 0));
      const x = reads * buckets[i].p * dt * ok; // successful reads of this key, were it always missing
      const fill = (1 - left) * -Math.expm1(-x);
      added[i] = fill;
      // Every successful miss stores the key, so stores ÷ x is the share of the step it was missing.
      mean[i] = Math.min(keep[i], x > 1e-9 ? 1 - fill / x : left);
      end[i] = Math.min(keep[i], left + fill);
    }
    this.stored.push(added);
  }

  /** Reads of each popularity group (see zipfBuckets) that find nothing, for one read in total. */
  misses(): Float64Array {
    return this.mean.map((m, i) => this.buckets[i].count * this.buckets[i].p * Math.max(0, 1 - m));
  }

  /** Share of reads answered from the cache. */
  hitRatio(): number {
    let h = 0;
    for (let i = 0; i < this.mean.length; i++) h += this.buckets[i].count * this.buckets[i].p * this.mean[i];
    return Math.min(1, h);
  }

  /** Chance that the most popular key is in the cache. */
  topKey(): number {
    return this.mean[0];
  }
}
