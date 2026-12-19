import { batch1 } from "./batch1";
import { batch2 } from "./batch2";
import { batch3 } from "./batch3";
import type { Problem } from "./types";

export const PROBLEMS: Problem[] = [...batch1, ...batch2, ...batch3];

export function problemById(id: string): Problem | undefined {
  return PROBLEMS.find((p) => p.id === id);
}

export type { Problem } from "./types";
