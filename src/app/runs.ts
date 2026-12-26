// The runs made since the page was opened, so two of them can be compared. Kept in memory only.
import type { Finding } from "../engine/analysis";
import type { Grade } from "../engine/grade";
import type { Design, Scenario, SimResult } from "../engine/types";

export interface RunData {
  result: SimResult;
  grade?: Grade;
  findings: Finding[];
  ms: number;
}

export interface StoredRun extends RunData {
  /** 1 for the first run of this problem, 2 for the next… */
  n: number;
  design: Design;
  scenario: Scenario;
  /** Fingerprint of everything that affects the result. */
  key: string;
}

const KEEP = 8;
const history = new Map<string, StoredRun[]>();

/** Runs of one problem (or the sandbox), oldest first. */
export const runsOf = (scope: string): StoredRun[] => history.get(scope) ?? [];

/** Remembers a run. Running the same design again gives the same result, so it is not a new run. */
export function rememberRun(scope: string, run: Omit<StoredRun, "n">): StoredRun {
  const runs = runsOf(scope);
  const last = runs[runs.length - 1];
  if (last && last.key === run.key) {
    const again = { ...run, n: last.n };
    history.set(scope, [...runs.slice(0, -1), again]);
    return again;
  }
  const stored = { ...run, n: (last?.n ?? 0) + 1 };
  history.set(scope, [...runs, stored].slice(-KEEP));
  return stored;
}
