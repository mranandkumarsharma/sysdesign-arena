import { SCENARIO_LIMITS, type Scenario, type ScenarioEvent } from "./types";

const clamp = (x: unknown, lo: number, hi: number, d: number) => {
  const n = Number(x);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

/** Makes a scenario from an untrusted source safe to run. */
export function sanitizeScenario(s: Scenario): Scenario {
  const t = s?.traffic ?? ({} as Scenario["traffic"]);
  const durationS = Math.round(clamp(s?.durationS, 30, SCENARIO_LIMITS.maxDurationS, 300));
  const events: ScenarioEvent[] = [];
  for (const e of (s?.events ?? []).slice(0, SCENARIO_LIMITS.maxEvents)) {
    const at = clamp(e?.at, 0, durationS, 60);
    const label = typeof e?.label === "string" ? e.label.slice(0, 120) : undefined;
    const duration = clamp((e as { duration?: number }).duration, 1, durationS, 30);
    switch (e?.type) {
      case "spike":
      case "ramp":
        events.push({ type: e.type, at, duration, factor: clamp(e.factor, 0.1, 50, 2), label });
        break;
      case "failPrimary":
        events.push({ type: "failPrimary", at, duration, label });
        break;
      case "flushCache":
        events.push({ type: "flushCache", at, label });
        break;
      case "killInstances":
        events.push({ type: "killInstances", at, duration, fraction: clamp(e.fraction, 0.05, 1, 0.5), label });
        break;
      case "slowDependency":
      case "slowDatabase":
        events.push({ type: e.type, at, duration, factor: clamp(e.factor, 1, 100, 5), label });
        break;
    }
  }
  return {
    durationS,
    warmupS: Math.round(clamp(s?.warmupS, 0, durationS / 2, 20)),
    seed: Math.round(clamp(s?.seed, 1, 2 ** 31 - 1, 1)),
    events,
    traffic: {
      rps: clamp(t.rps, 1, SCENARIO_LIMITS.maxRps, 1000),
      readRatio: clamp(t.readRatio, 0, 1, 0.9),
      cacheableRatio: clamp(t.cacheableRatio, 0, 1, 0),
      keys: Math.round(clamp(t.keys, 1, 1e9, 1e6)),
      zipf: clamp(t.zipf, 0, 2, 0.9),
      writeZipf: t.writeZipf === undefined ? undefined : clamp(t.writeZipf, 0, 2, 0),
      itemKB: clamp(t.itemKB, 0.01, 100_000, 1),
      responseKB: clamp(t.responseKB, 0.01, 1_000_000, 2),
      originRttMs: t.originRttMs === undefined ? undefined : clamp(t.originRttMs, 1, 1000, 40),
    },
  };
}
