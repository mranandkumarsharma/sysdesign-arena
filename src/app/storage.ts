// Everything is kept in this browser's localStorage; nothing is sent anywhere.
import type { Design, Scenario } from "../engine/types";

const PREFIX = "sda:v1:";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === undefined || value === null) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the app still works, it just forgets */
  }
}

export interface ProblemProgress {
  solved: boolean;
  stars: number;
  bestCost?: number;
  runs: number;
  solvedAt?: string;
}

export const progress = {
  all: () => read<Record<string, ProblemProgress>>("progress", {}),
  get: (id: string): ProblemProgress => progress.all()[id] ?? { solved: false, stars: 0, runs: 0 },
  record(id: string, pass: boolean, stars: number, cost: number): ProblemProgress {
    const all = progress.all();
    const p = all[id] ?? { solved: false, stars: 0, runs: 0 };
    p.runs += 1;
    if (pass) {
      if (!p.solved) p.solvedAt = new Date().toISOString();
      p.solved = true;
      p.stars = Math.max(p.stars, stars);
      p.bestCost = p.bestCost === undefined ? cost : Math.min(p.bestCost, cost);
    }
    all[id] = p;
    write("progress", all);
    return p;
  },
  reset: () => write("progress", null),
};

export const designs = {
  get: (id: string) => read<Design | null>(`design:${id}`, null),
  set: (id: string, d: Design) => write(`design:${id}`, d),
  clear: (id: string) => write(`design:${id}`, null),
};

export const sandbox = {
  get: () => read<{ design: Design; scenario: Scenario } | null>("sandbox", null),
  set: (v: { design: Design; scenario: Scenario }) => write("sandbox", v),
};

export const referenceCosts = {
  get: (id: string, version: string) => read<Record<string, number>>(`refcost:${version}`, {})[id],
  set(id: string, version: string, cost: number) {
    const all = read<Record<string, number>>(`refcost:${version}`, {});
    all[id] = cost;
    write(`refcost:${version}`, all);
  },
};

export interface AiSettings {
  key: string;
  model: string;
  remember: boolean;
}

export const ai = {
  get: (): AiSettings => ({ key: "", model: "gemini-2.5-flash", remember: false, ...read<Partial<AiSettings>>("ai", {}) }),
  set(s: AiSettings) {
    write("ai", s.remember ? s : { model: s.model, remember: false });
  },
};

export type Theme = "system" | "light" | "dark";
export const theme = {
  get: (): Theme => {
    try {
      const t = localStorage.getItem(PREFIX + "theme");
      return t === "light" || t === "dark" ? t : "system";
    } catch {
      return "system";
    }
  },
  set(t: Theme) {
    try {
      if (t === "system") localStorage.removeItem(PREFIX + "theme");
      else localStorage.setItem(PREFIX + "theme", t);
    } catch {
      /* ignore */
    }
    if (t === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
  },
};
