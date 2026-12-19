// Runs simulations off the main thread so the page stays responsive.
import { SimError, simulate, type FixedParams } from "../engine/sim";
import type { Design, Scenario } from "../engine/types";

export interface SimRequest {
  id: number;
  design: Design;
  scenario: Scenario;
  fixed?: FixedParams;
}

export type SimResponse = { id: number; ok: true; result: ReturnType<typeof simulate>; ms: number } | { id: number; ok: false; problems: string[] };

self.onmessage = (e: MessageEvent<SimRequest>) => {
  const { id, design, scenario, fixed } = e.data;
  const t0 = performance.now();
  try {
    const result = simulate(design, scenario, { fixed });
    (self as unknown as Worker).postMessage({ id, ok: true, result, ms: Math.round(performance.now() - t0) } satisfies SimResponse);
  } catch (err) {
    const problems = err instanceof SimError ? err.problems : [err instanceof Error ? err.message : String(err)];
    (self as unknown as Worker).postMessage({ id, ok: false, problems } satisfies SimResponse);
  }
};
