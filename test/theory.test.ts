// Each component against queueing theory or an exact request-by-request
// simulation, including the awkward corners: short queues, near-full load,
// caches that expire, sources that fail, and failures that take a long time.
import { describe, expect, it } from "vitest";
import { lruHitRatio, zipfBuckets } from "../src/engine/cacheModel";
import { design } from "../src/engine/design";
import { simulate } from "../src/engine/sim";
import type { Design, ScenarioEvent, SimResult } from "../src/engine/types";
import { exactAppServer, exactCache, noRetries, scenario, singleService } from "./helpers";

const RTT = 40;
const within = (actual: number, expected: number, rel: number) => expect(Math.abs(actual - expected) / expected, `${actual} against ${expected}`).toBeLessThan(rel);
const at = (r: SimResult, t: number) => r.seconds.find((s) => s.t === t)!;
const avg = (r: SimResult, from: number, to: number, f: (s: SimResult["seconds"][number]) => number) => {
  const xs = r.seconds.filter((s) => s.t > from && s.t <= to).map(f);
  return xs.reduce((a, b) => a + b, 0) / xs.length;
};
const run = (d: Design, traffic: Parameters<typeof scenario>[0], events: ScenarioEvent[] = []) => simulate(d, scenario(traffic, events, { durationS: 200 }));

describe("app server with a limited queue (M/M/c/K)", () => {
  it("refuses some requests below capacity when nobody may wait (Erlang B)", () => {
    // 4 servers, 3.2 Erlangs offered: B(4, 3.2) = 0.2275
    let b = 1;
    for (let k = 1; k <= 4; k++) b = (3.2 * b) / (k + 3.2 * b);
    const r = run(noRetries(singleService(1, 4, 10, { maxQueue: 0 })), { rps: 320 });
    within(r.summary.errorRatePct, b * 100, 0.03);
  });
  for (const [lambda, maxQueue] of [
    [360, 5],
    [396, 20],
    [420, 5],
    [600, 20],
  ]) {
    it(`matches an exact simulation at ${lambda / 4}% load with room for ${maxQueue}`, () => {
      const exact = exactAppServer({ lambda, cores: 4, cpu: 0.01, threads: 4, maxQueue });
      const r = run(noRetries(singleService(1, 4, 10, { maxQueue })), { rps: lambda });
      within(r.summary.errorRatePct, exact.refusedPct, 0.08);
      within(r.summary.p50Ms - RTT, exact.p50, 0.08);
      within(r.summary.p99Ms - RTT, exact.p99, 0.12);
    });
  }
  it("nobody waits longer than a full queue takes, even at 99.9% load", () => {
    const exact = exactAppServer({ lambda: 399.6, cores: 4, cpu: 0.01, threads: 4, maxQueue: 200, n: 600_000 });
    const r = run(noRetries(singleService(1, 4, 10, { maxQueue: 200 })), { rps: 399.6 });
    within(r.summary.p99Ms - RTT, exact.p99, 0.12);
  });
});

describe("app server that mostly waits on calls", () => {
  const server = (threads: number, ioMs: number) =>
    noRetries(
      design()
        .add("service", "app", { instances: 1, threads, cpuMs: 10, maxQueue: 200 })
        .add("database", "db", { poolSize: 200, shards: 50, readMs: ioMs })
        .link("users", "app")
        .link("app", "db")
        .build(),
    );
  it("requests still queue for its few cores, however many threads it has", () => {
    const exact = exactAppServer({ lambda: 320, cores: 4, cpu: 0.01, threads: 100, maxQueue: 200, io: 0.05, n: 400_000 });
    const r = run(server(100, 50), { rps: 320 });
    const waitMs = r.nodes.find((n) => n.id === "app")!.avgLatencyMs - 60;
    within(waitMs, exact.meanMs - 60, 0.2);
  });
  it("its load is steady under steady traffic, not a product of sampling noise", () => {
    const r = run(server(20, 90), { rps: 190 }); // 20 threads, 100 ms each: exactly 95%
    for (const s of r.seconds.slice(20)) {
      expect(s.nodes.app.pressure).toBeGreaterThan(0.85);
      expect(s.nodes.app.pressure).toBeLessThan(1.05);
    }
  });
});

describe("cache with a TTL", () => {
  for (const [keys, s, lambda, ttlS] of [
    [1000, 1.2, 4000, 5],
    [10_000, 0.9, 500, 30],
  ]) {
    it(`matches an exact cache (${keys} keys, skew ${s}, ${lambda}/s, TTL ${ttlS} s)`, () => {
      const seconds = Math.max(60, 6 * ttlS);
      const exact = exactCache({ keys, capacity: keys, s, lambda, ttlS, seconds }).slice(2 * ttlS);
      const expected = exact.reduce((a, b) => a + b, 0) / exact.length;
      expect(Math.abs(lruHitRatio(lambda, keys, keys, s, ttlS).hit - expected)).toBeLessThan(0.01);
    });
  }

  const cached = (ttlS: number, db: Record<string, number>) =>
    noRetries(
      design()
        .add("service", "app", { instances: 20, threads: 200, cpuMs: 1 })
        .add("cache", "cache", { memoryGB: 16, ttlS })
        .add("database", "db", db)
        .link("users", "app")
        .link("app", "cache")
        .link("cache", "db")
        .build(),
    );
  it("runs empty when the database behind it stays down", () => {
    const r = run(cached(5, { replicas: 0 }), { rps: 2000, keys: 1000, zipf: 1.2 }, [{ type: "failPrimary", at: 60, duration: 60 }]);
    expect(at(r, 59).nodes.cache.hitRatio!).toBeGreaterThan(0.9);
    expect(at(r, 62).nodes.cache.hitRatio!).toBeGreaterThan(0.3); // items stored just before still serve
    expect(avg(r, 67, 119, (s) => s.nodes.cache.hitRatio!)).toBeLessThan(0.02);
    expect(avg(r, 67, 119, (s) => s.errorPct)).toBeGreaterThan(97);
    expect(at(r, 130).nodes.cache.hitRatio!).toBeGreaterThan(0.9);
  });
  it("warms up more slowly when the database refuses most of the misses", () => {
    const traffic = { rps: 10000, keys: 1_000_000, zipf: 0.8 };
    const flush: ScenarioEvent[] = [{ type: "flushCache", at: 50 }];
    const healthy = run(cached(0, { poolSize: 200, replicas: 5, readMs: 10 }), traffic, flush);
    const swamped = run(cached(0, { poolSize: 10, replicas: 0, readMs: 10, maxQueue: 20 }), traffic, flush);
    expect(at(swamped, 70).nodes.cache.hitRatio!).toBeLessThan(at(healthy, 70).nodes.cache.hitRatio! - 0.15);
  });
  it("expires together what was stored together after a flush", () => {
    const r = run(cached(20, { poolSize: 200, replicas: 5 }), { rps: 1000, keys: 2000, zipf: 1 }, [{ type: "flushCache", at: 50 }]);
    const exact = exactCache({ keys: 2000, capacity: 1e9, s: 1, lambda: 1000, ttlS: 20, seconds: 25 });
    expect(Math.abs(at(r, 69).nodes.cache.hitRatio! - exact[18])).toBeLessThan(0.03);
    expect(Math.abs(at(r, 71).nodes.cache.hitRatio! - exact[20])).toBeLessThan(0.05);
    expect(at(r, 71).nodes.cache.hitRatio!).toBeLessThan(at(r, 69).nodes.cache.hitRatio! - 0.03);
  });
  it("a second cache holding the same keys adds almost nothing", () => {
    const d = (two: boolean) => {
      const b = design().add("cache", "a", { memoryGB: 1, ttlS: 0 }).add("database", "db", { poolSize: 200 }).link("users", "a");
      return noRetries((two ? b.add("cache", "b", { memoryGB: 1, ttlS: 0 }).link("a", "b").link("b", "db") : b.link("a", "db")).build());
    };
    const db = (r: SimResult) => r.nodes.find((n) => n.id === "db")!.avgPressure;
    const traffic = { rps: 5000, keys: 4_000_000, zipf: 0.9 };
    expect(db(run(d(true), traffic))).toBeGreaterThan(0.9 * db(run(d(false), traffic)));
  });
});

describe("failures that take time", () => {
  it("a call that times out holds the threads of everyone waiting for it", () => {
    // 500/s, each held for the 1 s timeout: 500 threads needed, the gateway has 100.
    const d = noRetries(
      design()
        .add("service", "gateway", { instances: 2, threads: 50, cpuMs: 1 })
        .add("service", "app", { instances: 20, threads: 200, cpuMs: 1, callTimeoutMs: 1000 })
        .add("externalApi", "api", { latencyMs: 50, errorPct: 0, rateLimitRps: 1_000_000 })
        .link("users", "gateway")
        .link("gateway", "app")
        .link("app", "api")
        .build(),
    );
    const r = run(d, { rps: 500 }, [{ type: "slowDependency", at: 60, duration: 60, factor: 100 }]);
    within(avg(r, 80, 110, (s) => s.nodes.gateway.pressure), 5, 0.05);
  });
  it("a user who gives up before the failure arrives counts as timed out", () => {
    const d = noRetries(
      design()
        .add("service", "app", { instances: 20, threads: 500, cpuMs: 1, callTimeoutMs: 2000 })
        .add("externalApi", "api", { latencyMs: 5000, errorPct: 0, rateLimitRps: 1_000_000 })
        .link("users", "app")
        .link("app", "api")
        .build(),
      1000,
    );
    const r = run(d, { rps: 100 });
    expect(r.summary.timeoutPct).toBeGreaterThan(99);
    expect(r.summary.p50Ms).toBeGreaterThan(950);
  });
});

describe("circuit breaker", () => {
  const d = noRetries(
    design()
      .add("service", "app", { instances: 4, threads: 50, cpuMs: 1, circuitBreaker: true })
      .add("database", "db", { replicas: 1, failoverS: 60 })
      .link("users", "app")
      .link("app", "db")
      .build(),
  );
  const opened = (readRatio: number) => run(d, { rps: 500, readRatio }, [{ type: "failPrimary", at: 60, duration: 100 }]).events.some((e) => e.text.includes("opens"));
  it("judges the calls really made: opens when all traffic is writes and writes fail", () => expect(opened(0)).toBe(true));
  it("stays closed when only one call in twenty fails", () => expect(opened(0.95)).toBe(false));
});

describe("a server that answers users and also takes jobs from a queue", () => {
  it("gives jobs only the capacity users leave free, and never pretends to have both", () => {
    // 400/s of capacity; users need 300, jobs would need another 300.
    const d = noRetries(
      design()
        .add("service", "api", { instances: 4, cpuMs: 1 })
        .add("queue", "q")
        .add("service", "shared", { instances: 1, threads: 10, cpuMs: 10, maxQueue: 100 })
        .link("users", "api")
        .link("api", "shared", "reads")
        .publish("api", "q", "writes")
        .link("q", "shared")
        .build(),
    );
    const r = run(d, { rps: 600, readRatio: 0.5 });
    expect(at(r, 190).nodes.shared.backlog!).toBeLessThanOrEqual(100);
    within(at(r, 190).nodes.q.backlog! - at(r, 90).nodes.q.backlog!, 100 * 200, 0.1);
  });
});

describe("why requests failed", () => {
  it("failures of an optional call are not blamed for what the rate limiter refused", () => {
    const d = noRetries(
      design()
        .add("rateLimiter", "rl", { limitRps: 500, burstS: 0 })
        .add("service", "app", { instances: 4, cpuMs: 1, threads: 200 })
        .add("externalApi", "recs", { latencyMs: 20, errorPct: 60, rateLimitRps: 1_000_000 })
        .link("users", "rl")
        .link("rl", "app")
        .link("app", "recs", "all", false, true)
        .build(),
    );
    const r = run(d, { rps: 1000 });
    within(r.summary.rateLimitedPct, 50, 0.02);
    expect(r.summary.errorRatePct).toBeLessThan(0.1);
  });
});

describe("hot keys where two streams meet", () => {
  it("each stream brings its own share of the hot key", () => {
    // Reads that missed a cache hold almost none of the hot key; a small stream of batched jobs does.
    const d = noRetries(
      design()
        .add("service", "api", { instances: 10, cpuMs: 1 })
        .add("cache", "cache", { memoryGB: 0.1, ttlS: 60 })
        .add("queue", "q")
        .add("worker", "w", { instances: 10, threads: 200, cpuMs: 0.2, batchSize: 20 })
        .add("database", "db", { shards: 10, poolSize: 50, readMs: 5 })
        .link("users", "api")
        .link("api", "cache")
        .link("cache", "db")
        .publish("api", "q")
        .link("q", "w")
        .link("w", "db")
        .build(),
    );
    const r = run(d, { rps: 10000, keys: 1_000_000, zipf: 1.2 });
    const s = at(r, 150);
    const edge = (end: string) => s.edges[Object.keys(s.edges).find((k) => k.startsWith(end))!];
    const hot = zipfBuckets(1_000_000, 1.2)[0].p;
    const hottest = edge("w-db") * hot + (edge("w-db") * (1 - hot) + edge("cache-db")) / 10;
    within(s.nodes.db.pressure, hottest / (50 / 0.005), 0.1);
  });
});

describe("events that overlap", () => {
  const d = noRetries(design().add("service", "app", { instances: 8, cpuMs: 2 }).add("database", "db").link("users", "app").link("app", "db").build());
  it("the end of one slowdown does not end the other", () => {
    const r = run(d, { rps: 500 }, [
      { type: "slowDatabase", at: 40, duration: 40, factor: 4 },
      { type: "slowDatabase", at: 60, duration: 100, factor: 4 },
    ]);
    const p50 = (t: number) => at(r, t).p50Ms;
    expect(p50(120)).toBeGreaterThan(p50(30) + 8);
    expect(p50(180)).toBeLessThan(p50(30) + 3);
  });
  it("instances lost twice come back when their own outage ends", () => {
    const r = run(d, { rps: 500 }, [
      { type: "killInstances", at: 40, duration: 40, fraction: 0.5 },
      { type: "killInstances", at: 60, duration: 100, fraction: 0.5 },
    ]);
    expect([30, 50, 70, 100, 180].map((t) => at(r, t).nodes.app.instances)).toEqual([8, 4, 2, 6, 8]);
  });
});
