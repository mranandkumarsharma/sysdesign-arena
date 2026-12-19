import type { FixedParams } from "../engine/sim";
import type { Design, Scenario, SimResult } from "../engine/types";
import type { SimResponse } from "../worker/simWorker";

export class RunError extends Error {
  constructor(public problems: string[]) {
    super(problems.join(" "));
  }
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (r: { result: SimResult; ms: number }) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("../worker/simWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<SimResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok) p.resolve({ result: e.data.result, ms: e.data.ms });
    else p.reject(new RunError(e.data.problems));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || "The simulator stopped unexpectedly."));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

export function runSimulation(design: Design, scenario: Scenario, fixed?: FixedParams): Promise<{ result: SimResult; ms: number }> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, design, scenario, fixed });
  });
}
