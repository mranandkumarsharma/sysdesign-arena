import { describe, expect, it } from "vitest";
import { lruHitRatio } from "../src/engine/cacheModel";
import { design } from "../src/engine/design";
import { erlangC } from "../src/engine/queueing";
import { CONSTANTS, SimError, simulate } from "../src/engine/sim";
import { exactAppServer, exactLru, exactMMc, noRetries, scenario, singleService } from "./helpers";

const RTT = CONSTANTS.originRttMs;
const within = (actual: number, expected: number, rel: number) => expect(Math.abs(actual - expected) / expected).toBeLessThan(rel);

describe("queueing maths", () => {
  it("Erlang C matches known values", () => {
    expect(erlangC(1, 0.5)).toBeCloseTo(0.5, 6); // M/M/1: P(wait) = ρ
    expect(erlangC(2, 1)).toBeCloseTo(1 / 3, 6);
    expect(erlangC(10, 8)).toBeCloseTo(0.409, 2);
    expect(erlangC(5, 5)).toBe(1);
  });
  it("large pools use a smooth approximation", () => {
    const a = erlangC(400, 380);
    const b = erlangC(401, 380.95);
    expect(Math.abs(a - b)).toBeLessThan(0.05);
  });
});

describe("one server matches M/M/1 theory", () => {
  // λ = 50/s, service 10 ms (μ = 100/s): response time is exponential with rate μ − λ.
  const r = simulate(noRetries(singleService(1, 1, 10)), scenario({ rps: 50 }));
  const rate = 50;
  it("median", () => within(r.summary.p50Ms - RTT, (Math.log(2) / rate) * 1000, 0.08));
  it("p99", () => within(r.summary.p99Ms - RTT, (Math.log(100) / rate) * 1000, 0.08));
  it("no errors below capacity", () => expect(r.summary.errorRatePct).toBe(0));
});

describe("a pool of servers matches an exact request-by-request simulation", () => {
  for (const rho of [0.5, 0.85]) {
    it(`8 servers at ${rho * 100}% load`, () => {
      const mu = 100;
      const lambda = rho * 8 * mu;
      const exact = exactMMc(lambda, mu, 8, 400_000);
      const r = simulate(noRetries(singleService(2, 4, 10)), scenario({ rps: lambda }));
      within(r.summary.p50Ms - RTT, exact.p50 * 1000, 0.1);
      within(r.summary.p99Ms - RTT, exact.p99 * 1000, 0.1);
    });
  }
});

describe("overload", () => {
  // Capacity 400/s (4 cores, 10 ms each); 600/s arrive; queue holds 1,000.
  const d = noRetries(design().add("service", "app", { instances: 1, threads: 10, cpuMs: 10, maxQueue: 1000 }).link("users", "app").build());
  const r = simulate(d, scenario({ rps: 600 }));
  it("refuses the excess once the queue is full", () => within(r.summary.errorRatePct, (200 / 600) * 100, 0.05));
  it("serves at capacity", () => within(r.summary.successRps, 400, 0.03));
  it("waits as long as a full queue takes to drain", () => within(r.summary.p50Ms - RTT, 2500, 0.06));
  it("threads beyond the cores do not add capacity", () => {
    const more = simulate(noRetries(design().add("service", "app", { instances: 1, threads: 500, cpuMs: 10, maxQueue: 1000 }).link("users", "app").build()), scenario({ rps: 600 }));
    within(more.summary.successRps, 400, 0.03);
  });
});

describe("determinism", () => {
  const d = singleService(2, 20, 5);
  it("the same seed gives the same result", () => {
    expect(simulate(d, scenario({ rps: 900 }))).toEqual(simulate(d, scenario({ rps: 900 })));
  });
  it("another seed gives a close result", () => {
    const a = simulate(d, scenario({ rps: 900 }));
    const b = simulate(d, scenario({ rps: 900 }, [], { seed: 7 }));
    within(b.summary.p99Ms, a.summary.p99Ms, 0.05);
  });
});

describe("cache hit ratio", () => {
  for (const [keys, cap, s] of [
    [10_000, 1_000, 0.9],
    [20_000, 500, 1.1],
    [5_000, 2_000, 0.6],
  ]) {
    it(`matches an exact LRU cache (${keys} keys, ${cap} slots, skew ${s})`, () => {
      const exact = exactLru(keys, cap, s, 400_000);
      const model = lruHitRatio(1000, cap, keys, s, 0).hit;
      expect(Math.abs(model - exact)).toBeLessThan(0.02);
    });
  }
  it("a short TTL lowers the hit ratio", () => {
    expect(lruHitRatio(1000, 1e9, 1e6, 0.9, 5).hit).toBeLessThan(lruHitRatio(1000, 1e9, 1e6, 0.9, 3600).hit);
  });
  it("a cache in front of the database absorbs reads", () => {
    const base = design()
      .add("service", "app", { instances: 4, threads: 100, cpuMs: 2 })
      .add("database", "db", { poolSize: 20, readMs: 5 })
      .link("users", "app");
    const direct = base.link("app", "db").build();
    const cached = design()
      .add("service", "app", { instances: 4, threads: 100, cpuMs: 2 })
      .add("cache", "cache", { memoryGB: 2 })
      .add("database", "db", { poolSize: 20, readMs: 5 })
      .link("users", "app")
      .link("app", "cache")
      .link("cache", "db")
      .build();
    const sc = scenario({ rps: 6000, keys: 2_000_000, zipf: 1 });
    const a = simulate(direct, sc);
    const b = simulate(cached, sc);
    expect(a.summary.errorRatePct).toBeGreaterThan(10);
    expect(b.summary.errorRatePct).toBeLessThan(0.1);
    expect(b.nodes.find((n) => n.id === "cache")!.avgHitRatio!).toBeGreaterThan(0.7);
  });
  it("a flushed cache sends a burst to the database, then warms up", () => {
    const d = design()
      .add("service", "app", { instances: 4, threads: 100, cpuMs: 2 })
      .add("cache", "cache", { memoryGB: 2 })
      .add("database", "db", { poolSize: 20, readMs: 5 })
      .link("users", "app")
      .link("app", "cache")
      .link("cache", "db")
      .build();
    const r = simulate(d, scenario({ rps: 6000, keys: 2_000_000, zipf: 1 }, [{ type: "flushCache", at: 100 }]));
    const hit = (t: number) => r.seconds.find((s) => s.t === t)!.nodes.cache.hitRatio!;
    expect(hit(101)).toBeLessThan(0.5);
    expect(hit(200)).toBeGreaterThan(hit(105));
    expect(r.events.some((e) => e.text.includes("flushed"))).toBe(true);
  });
});

describe("retries", () => {
  // Capacity 400/s, normal load 360/s, a 10 s spike to 1.5×.
  const base = singleService(1, 10, 10, { maxQueue: 2000 });
  const withClient = (p: Record<string, number | boolean>) => ({
    ...base,
    nodes: base.nodes.map((n) => (n.type === "client" ? { ...n, params: { ...n.params, timeoutMs: 1000, ...p } } : n)),
  });
  const sc = scenario({ rps: 360 }, [{ type: "spike", at: 60, duration: 10, factor: 1.5 }]);
  const late = (r: ReturnType<typeof simulate>) => r.seconds.filter((s) => s.t > 200).reduce((t, s) => t + s.errorPct, 0) / r.seconds.filter((s) => s.t > 200).length;
  it("aggressive retries keep the system overloaded long after the spike (a retry storm)", () => {
    const storm = simulate(withClient({ retries: 3, backoffMs: 0, exponential: false }), sc);
    expect(storm.summary.amplification).toBeGreaterThan(1.5);
    expect(late(storm)).toBeGreaterThan(20);
  });
  it("without retries it recovers once the spike ends", () => {
    const calm = simulate(withClient({ retries: 0 }), sc);
    expect(late(calm)).toBeLessThan(0.5);
  });
  it("retries hide random failures: a request fails only if every attempt fails", () => {
    const d = noRetries(
      design()
        .add("service", "app", { instances: 4, threads: 50, cpuMs: 2 })
        .add("externalApi", "pay", { latencyMs: 50, errorPct: 5, rateLimitRps: 100000 })
        .link("users", "app")
        .link("app", "pay")
        .build(),
      2000,
    );
    const once = simulate(d, scenario({ rps: 500 }));
    within(once.summary.errorRatePct, 5, 0.1);
    const twice = simulate({ ...d, nodes: d.nodes.map((n) => (n.type === "client" ? { ...n, params: { ...n.params, retries: 1, backoffMs: 100 } } : n)) }, scenario({ rps: 500 }));
    within(twice.summary.errorRatePct, 0.25, 0.25);
    within(twice.summary.amplification, 1.05, 0.02);
  });
  it("retries cannot fix sustained overload: capacity is capacity", () => {
    const d = noRetries(singleService(1, 10, 10, { maxQueue: 0 }));
    const once = simulate(d, scenario({ rps: 500 }));
    const twice = simulate({ ...d, nodes: d.nodes.map((n) => (n.type === "client" ? { ...n, params: { ...n.params, retries: 1, backoffMs: 2000 } } : n)) }, scenario({ rps: 500 }));
    // 500/s into 400/s of capacity: at least 20% must fail, and a few more because arrivals are not evenly spaced.
    within(once.summary.errorRatePct, exactAppServer({ lambda: 500, cores: 4, cpu: 0.01, threads: 10, maxQueue: 0 }).refusedPct, 0.05);
    expect(twice.summary.errorRatePct).toBeGreaterThan(19.9);
    expect(twice.summary.errorRatePct).toBeLessThan(once.summary.errorRatePct + 0.5);
    expect(twice.summary.amplification).toBeGreaterThan(1.3);
  });
});

describe("database failover", () => {
  const mk = (replicas: number) =>
    noRetries(
      design()
        .add("service", "app", { instances: 4, threads: 50, cpuMs: 2 })
        .add("database", "db", { replicas, failoverS: 30 })
        .link("users", "app")
        .link("app", "db")
        .build(),
    );
  const sc = scenario({ rps: 1000, readRatio: 0.9 }, [{ type: "failPrimary", at: 60, duration: 120 }]);
  const errAt = (r: ReturnType<typeof simulate>, from: number, to: number) => {
    const xs = r.seconds.filter((s) => s.t > from && s.t <= to);
    return xs.reduce((t, s) => t + s.errorPct, 0) / xs.length;
  };
  it("with a replica, only writes fail, and only until the replica is promoted", () => {
    const r = simulate(mk(1), sc);
    within(errAt(r, 62, 88), 10, 0.15);
    expect(errAt(r, 95, 170)).toBeLessThan(0.01);
    expect(r.events.some((e) => e.text.includes("promoted"))).toBe(true);
  });
  it("without a replica everything fails until the repair", () => {
    const r = simulate(mk(0), sc);
    expect(errAt(r, 65, 175)).toBeGreaterThan(95);
    expect(errAt(r, 190, 290)).toBeLessThan(0.01);
  });
});

describe("rate limiter", () => {
  it("refuses traffic above the limit and protects the server", () => {
    const d = noRetries(
      design()
        .add("rateLimiter", "rl", { limitRps: 500, burstS: 1 })
        .add("service", "app", { instances: 1, threads: 10, cpuMs: 5, maxQueue: 100 })
        .link("users", "rl")
        .link("rl", "app")
        .build(),
    );
    const r = simulate(d, scenario({ rps: 1000 }));
    within(r.summary.rateLimitedPct, 50, 0.04);
    expect(r.summary.errorRatePct).toBeLessThan(0.1);
  });
});

describe("queues and workers", () => {
  const d = noRetries(
    design()
      .add("service", "api", { instances: 2, threads: 50, cpuMs: 2 })
      .add("queue", "q")
      .add("worker", "wk", { instances: 1, threads: 4, cpuMs: 40 })
      .link("users", "api")
      .link("api", "q", "all", true)
      .link("q", "wk")
      .build(),
  );
  // Workers handle 100/s; a 20 s spike sends 200/s.
  const r = simulate(d, scenario({ rps: 50, readRatio: 0 }, [{ type: "spike", at: 60, duration: 20, factor: 4 }]));
  it("users are answered quickly; the spike becomes a backlog", () => {
    expect(r.summary.errorRatePct).toBe(0);
    expect(r.summary.p99Ms).toBeLessThan(80);
    const peak = Math.max(...r.seconds.map((s) => s.nodes.q.backlog ?? 0));
    within(peak, 2000, 0.1);
  });
  it("the longest wait is about how long the backlog takes to clear", () => {
    expect(r.summary.jobDelayMaxS).toBeGreaterThan(15);
    expect(r.summary.jobDelayMaxS).toBeLessThan(45);
  });
  it("the backlog drains after the spike", () => {
    expect(r.seconds.find((s) => s.t === 200)!.nodes.q.backlog).toBe(0);
  });
});

describe("autoscaling", () => {
  it("adds instances as traffic grows and keeps errors low", () => {
    const d = noRetries(singleService(2, 50, 10, { autoscale: true, minInstances: 2, maxInstances: 30, targetUtil: 0.6, scaleDelayS: 30, maxQueue: 500 }), 2000);
    const r = simulate(d, scenario({ rps: 500 }, [{ type: "ramp", at: 30, duration: 200, factor: 6 }]));
    const inst = r.seconds.map((s) => s.nodes.app.instances!);
    expect(Math.max(...inst)).toBeGreaterThan(10);
    expect(r.summary.errorRatePct).toBeLessThan(1);
    expect(r.events.some((e) => e.text.startsWith("Autoscaler"))).toBe(true);
  });
  it("a sudden spike outruns a slow autoscaler", () => {
    const d = noRetries(singleService(2, 50, 10, { autoscale: true, minInstances: 2, maxInstances: 30, scaleDelayS: 90, maxQueue: 200 }), 2000);
    const r = simulate(d, scenario({ rps: 400 }, [{ type: "spike", at: 60, duration: 60, factor: 4 }]));
    expect(r.summary.errorRatePct).toBeGreaterThan(5);
  });
});

describe("hot keys and shards", () => {
  it("the shard holding the most popular key runs hotter than the rest", () => {
    const d = noRetries(
      design()
        .add("service", "app", { instances: 10, threads: 100, cpuMs: 1 })
        .add("database", "db", { shards: 8, poolSize: 50, writeMs: 10 })
        .link("users", "app")
        .link("app", "db")
        .build(),
    );
    // The top key gets about 23% of writes: its shard sees 6,600/s against a capacity of 5,000.
    const sc = scenario({ rps: 20000, readRatio: 0, keys: 1000, zipf: 1.2, writeZipf: 1.2 });
    const r = simulate(d, sc);
    expect(r.nodes.find((n) => n.id === "db")!.maxPressure).toBeGreaterThan(1);
    const even = simulate(d, { ...sc, traffic: { ...sc.traffic, writeZipf: undefined } });
    expect(even.nodes.find((n) => n.id === "db")!.maxPressure).toBeLessThan(0.7);
  });
});

describe("resilience settings", () => {
  const mk = (p: Record<string, number | boolean>, optional = false) => {
    const d = noRetries(
      design()
        .add("service", "app", { instances: 4, threads: 50, cpuMs: 5, maxQueue: 200, ...p })
        .add("externalApi", "recs", { latencyMs: 50, errorPct: 0, rateLimitRps: 100000 })
        .link("users", "app")
        .link("app", "recs")
        .build(),
      2000,
    );
    if (optional) d.edges = d.edges.map((e) => (e.to === "recs" ? { ...e, optional: true } : e));
    return d;
  };
  // 2,000/s; the dependency becomes 40× slower (2 s) for a minute.
  const sc = scenario({ rps: 2000 }, [{ type: "slowDependency", at: 60, duration: 60, factor: 40 }]);
  it("a slow dependency ties up every thread", () => {
    expect(simulate(mk({}), sc).summary.errorRatePct).toBeGreaterThan(20);
  });
  it("a timeout helps, but each call still holds a thread until it gives up", () => {
    const none = simulate(mk({}), sc).summary.errorRatePct;
    const timeout = simulate(mk({ callTimeoutMs: 150 }, true), sc).summary.errorRatePct;
    expect(timeout).toBeLessThan(none / 2);
    expect(timeout).toBeGreaterThan(1);
  });
  it("timeout, circuit breaker and an optional call keep serving, degraded", () => {
    const r = simulate(mk({ callTimeoutMs: 150, circuitBreaker: true }, true), sc);
    expect(r.summary.errorRatePct).toBeLessThan(1);
    expect(r.events.some((e) => e.text.includes("opens"))).toBe(true);
    expect(r.events.some((e) => e.text.includes("closes"))).toBe(true);
  });
});

describe("validation", () => {
  it("refuses a design with no connections", () => {
    expect(() => simulate(design().add("service", "app").build(), scenario({}))).toThrow(SimError);
  });
  it("refuses a loop", () => {
    const d = design().add("service", "a").add("service", "b").link("users", "a").link("a", "b").link("b", "a").build();
    expect(() => simulate(d, scenario({}))).toThrow(/loop/);
  });
});

describe("cost", () => {
  it("adds up the parts", () => {
    const r = simulate(singleService(3, 50, 5), scenario({ rps: 100 }));
    expect(r.summary.costPerMonth).toBe(180);
  });
});
