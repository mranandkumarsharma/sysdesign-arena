// Cache hit ratio for an LRU cache under Zipf-distributed keys, using the
// Che approximation: an item stays in the cache for a "characteristic time"
// T, found from Σ (1 − e^{−λ·p_i·T}) = capacity; the hit ratio is then
// Σ p_i (1 − e^{−λ·p_i·T}). A TTL caps how long an item can stay.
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
  const eff = ttlS > 0 ? Math.min(T, ttlS) : T;
  const hit = !isFinite(eff) ? 1 : buckets.reduce((sum, b) => sum + b.count * b.p * (1 - Math.exp(-lam * b.p * eff)), 0);
  const out = { hit: Math.min(1, Math.max(0, hit)), charTime: isFinite(T) ? T : ttlS > 0 ? ttlS : 3600 };
  if (hitCache.size > 5000) hitCache.clear();
  hitCache.set(k, out);
  return out;
}
