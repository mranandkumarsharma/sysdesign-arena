import type { Scenario, ScenarioEvent, Traffic } from "../engine/types";

export { design } from "../engine/design";

export function sc(seed: number, traffic: Partial<Traffic> & { rps: number }, events: ScenarioEvent[] = [], over: Partial<Scenario> = {}): Scenario {
  return {
    durationS: 300,
    warmupS: 20,
    seed,
    events,
    traffic: { readRatio: 0.9, cacheableRatio: 0, keys: 1_000_000, zipf: 0.9, itemKB: 1, responseKB: 2, ...traffic },
    ...over,
  };
}
