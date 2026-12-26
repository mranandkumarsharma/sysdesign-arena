// Reads from a copy that is behind, against an exact write-by-write simulation.
import { describe, expect, it } from "vitest";
import { analyse } from "../src/engine/analysis";
import { defaultParams } from "../src/engine/components";
import { design } from "../src/engine/design";
import { CONSTANTS, simulate } from "../src/engine/sim";
import type { Design, ParamValue, ScenarioEvent, SimResult } from "../src/engine/types";
import { PROBLEMS } from "../src/problems";
import { exactReplica, noRetries, scenario } from "./helpers";

const db = (params: Record<string, ParamValue> = {}, cache = false): Design => {
  const b = design().add("service", "app", { instances: 100, threads: 400, cpuMs: 1 }).add("database", "db", { replicas: 2, poolSize: 200, readMs: 5, writeMs: 10, ...params }).link("users", "app");
  return noRetries((cache ? b.add("cache", "cache", { memoryGB: 1, ttlS: 0 }).link("app", "cache").link("cache", "db") : b.link("app", "db")).build());
};
const run = (d: Design, traffic: Parameters<typeof scenario>[0], events: ScenarioEvent[] = [], durationS = 120) => simulate(d, scenario(traffic, events, { durationS }));
const lag = (r: SimResult, t: number) => r.seconds.find((s) => s.t === t)!.nodes.db.lagS!;
// One replica replays this many writes a second.
const WORKERS = defaultParams("database").replayWorkers as number;
const CAPACITY = WORKERS / (0.01 * CONSTANTS.replayCost);

describe("replicas that are behind", () => {
  for (const [load, writeZipf] of [
    [0.25, 1],
    [0.8, 0.8],
    [0.95, 1.2],
  ]) {
    it(`matches an exact replica at ${load * 100}% of what it can replay (write skew ${writeZipf})`, () => {
      const writes = load * CAPACITY;
      const reads = 4 * writes;
      const exact = exactReplica({ writes, reads, seconds: 60, workers: WORKERS, replayS: 0.001, shipS: 0.005, keys: 10_000, readSkew: 1, writeSkew: writeZipf });
      const r = run(db(), { rps: writes + reads, readRatio: 0.8, keys: 10_000, zipf: 1, writeZipf });
      expect(Math.abs(lag(r, 100) - exact.delayS) / exact.delayS).toBeLessThan(0.15);
      expect(Math.abs(r.summary.staleReadPct - exact.stalePct) / exact.stalePct).toBeLessThan(0.1);
    });
  }

  it("fall further and further behind when the primary accepts more than they can replay", () => {
    // 1.5 times the replay capacity: after 100 s they have replayed the first 67 s.
    const r = run(db(), { rps: 1.5 * CAPACITY * 2, readRatio: 0.5 });
    expect(r.nodes.find((n) => n.id === "db")!.maxPressure).toBeLessThan(0.5); // the primary itself is comfortable
    expect(lag(r, 100)).toBeGreaterThan(32);
    expect(lag(r, 100)).toBeLessThan(35);
    expect(r.events.some((e) => e.text.includes("more than 1 s behind"))).toBe(true);
    expect(analyse(db(), r).find((f) => f.title.includes("behind"))).toMatchObject({ severity: "warn", nodeId: "db" });
  });

  it("catch up after a burst, as fast as their spare capacity allows", () => {
    // 40 s at 1.5 times capacity leaves 20 s of work; at half load that takes 40 s.
    const r = run(db(), { rps: 0.5 * CAPACITY * 2, readRatio: 0.5 }, [{ type: "spike", at: 30, duration: 40, factor: 3 }]);
    expect(lag(r, 29)).toBeLessThan(0.02);
    expect(lag(r, 70)).toBeGreaterThan(12);
    expect(lag(r, 105)).toBeGreaterThan(0.5);
    expect(lag(r, 115)).toBeLessThan(0.02);
    expect(r.events.some((e) => e.text.includes("caught up"))).toBe(true);
  });

  it("do not matter when reads go to the primary, and are not reported", () => {
    const traffic = { rps: 3 * CAPACITY, readRatio: 0.5, keys: 1000, writeZipf: 1 };
    expect(run(db(), traffic).summary.staleReadPct).toBeGreaterThan(50);
    for (const d of [db({ readFromReplicas: false }), db({ replicas: 0 })]) {
      const r = run(d, traffic);
      expect(r.summary).toMatchObject({ staleReadPct: 0, replicaLagMaxS: 0 });
      expect(r.nodes.find((n) => n.id === "db")!.maxLagS).toBeUndefined();
    }
  });

  it("keep up again when the writes are spread over shards", () => {
    const traffic = { rps: 3 * CAPACITY, readRatio: 0.5, keys: 1_000_000 };
    expect(run(db({ shards: 1 }), traffic).summary.replicaLagMaxS).toBeGreaterThan(20);
    expect(run(db({ shards: 3 }), traffic).summary.replicaLagMaxS).toBeLessThan(0.05);
  });

  it("keep up again with more replay workers", () => {
    const traffic = { rps: 3 * CAPACITY, readRatio: 0.5 };
    expect(run(db({ replayWorkers: 4 }), traffic).summary.replicaLagMaxS).toBeGreaterThan(20);
    expect(run(db({ replayWorkers: 8 }), traffic).summary.replicaLagMaxS).toBeLessThan(0.05);
  });

  it("one very hot item keeps its own shard's replicas behind, however many shards there are", () => {
    const r = run(db({ shards: 10 }), { rps: 6 * CAPACITY, readRatio: 0.5, keys: 10_000, writeZipf: 1.5 });
    expect(r.summary.replicaLagMaxS).toBeGreaterThan(5);
  });

  it("a cache in front hides the popular items, so fewer of the reads that do arrive are stale", () => {
    // The cache holds the most read items, which are also the most written.
    const traffic = { rps: 10_000, readRatio: 0.8, keys: 1_000_000, zipf: 1, writeZipf: 1 };
    expect(run(db({}, true), traffic).summary.staleReadPct).toBeLessThan(0.3 * run(db(), traffic).summary.staleReadPct);
  });

  it("changes nothing else: latency and errors are the same with or without it", () => {
    const writesOnly = { rps: 2 * CAPACITY, readRatio: 0 };
    const a = run(db({ readFromReplicas: true }), writesOnly).summary;
    const b = run(db({ readFromReplicas: false }), writesOnly).summary;
    expect({ ...a, replicaLagMaxS: 0 }).toEqual(b);
  });
});

describe("reference designs", () => {
  for (const p of PROBLEMS.filter((p) => p.reference.nodes.some((n) => Number(n.params.replicas) > 0))) {
    it(`${p.number}. ${p.title}: replicas keep up`, () => {
      expect(simulate(p.reference, p.scenario, { fixed: p.fixed }).summary.replicaLagMaxS).toBeLessThan(0.5);
    });
  }
});
