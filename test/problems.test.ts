import { describe, expect, it } from "vitest";
import { analyse } from "../src/engine/analysis";
import { COMPONENTS } from "../src/engine/components";
import { validate } from "../src/engine/design";
import { METRICS, grade } from "../src/engine/grade";
import { simulate } from "../src/engine/sim";
import { PROBLEMS } from "../src/problems";

describe("problem set", () => {
  it("has 25 problems numbered 1 to 25 with unique ids", () => {
    expect(PROBLEMS.map((p) => p.number)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(new Set(PROBLEMS.map((p) => p.id)).size).toBe(25);
  });
  for (const p of PROBLEMS) {
    it(`${p.number}. ${p.title}: data is consistent`, () => {
      expect(p.brief.length).toBeGreaterThan(0);
      expect(p.hints.length).toBeGreaterThan(0);
      expect(p.followUps.length).toBeGreaterThanOrEqual(3);
      expect(p.breaks.length).toBeGreaterThan(0);
      expect(p.targets.length).toBeGreaterThan(0);
      for (const t of p.targets) expect(METRICS[t.metric]).toBeDefined();
      for (const [type, params] of Object.entries(p.fixed)) {
        const spec = COMPONENTS[type as keyof typeof COMPONENTS];
        expect(spec, type).toBeDefined();
        for (const key of Object.keys(params!)) expect(spec.params.some((s) => s.key === key), `${type}.${key}`).toBe(true);
      }
      for (const d of [p.starter, p.reference]) {
        expect(validate(d).filter((i) => i.level === "error")).toEqual([]);
        for (const n of d.nodes) for (const key of Object.keys(n.params)) expect(COMPONENTS[n.type].params.some((s) => s.key === key), `${n.id}.${key}`).toBe(true);
      }
    });
  }
});

describe("every reference design passes and every starter design fails", () => {
  for (const p of PROBLEMS) {
    it(`${p.number}. ${p.title}`, () => {
      const ref = simulate(p.reference, p.scenario, { fixed: p.fixed });
      const g = grade(p.targets, ref);
      expect(g.results.filter((r) => !r.pass).map((r) => r.text)).toEqual([]);
      const start = simulate(p.starter, p.scenario, { fixed: p.fixed });
      const sg = grade(p.targets, start);
      expect(sg.pass).toBe(false);
      const failed = sg.results.filter((r) => !r.pass).map((r) => r.target.metric);
      const findings = analyse(p.starter, start, { originRttMs: p.scenario.traffic.originRttMs, failed });
      expect(findings.some((f) => f.severity === "bad" || f.severity === "warn")).toBe(true);
    });
  }
});

describe("references are not lucky: they pass with other random seeds too", () => {
  for (const p of PROBLEMS) {
    it(`${p.number}. ${p.title}`, () => {
      for (const seed of [101, 202]) {
        const r = simulate(p.reference, { ...p.scenario, seed }, { fixed: p.fixed });
        expect(grade(p.targets, r).results.filter((x) => !x.pass).map((x) => `seed ${seed}: ${x.text}`)).toEqual([]);
      }
    });
  }
});

describe("problem 1, first Run", () => {
  // These numbers have been shown to people. A change to the engine must not move them.
  const p = PROBLEMS[0];
  const r = simulate(p.starter, p.scenario, { fixed: p.fixed });
  it("the app server shows 791% load until the campaign starts", () => {
    for (const s of r.seconds) if (s.t >= 4 && s.t <= 100) expect(Math.round(s.nodes.app.pressure * 100), `at ${s.t} s`).toBe(791);
  });
  it("73.6% of requests fail, and every other figure is unchanged", () => {
    expect(r.summary).toMatchObject({
      offeredRps: 15212,
      successRps: 4000,
      p50Ms: 143.5,
      p95Ms: 154.1,
      p99Ms: 161.6,
      errorRatePct: 73.605,
      rateLimitedPct: 0,
      timeoutPct: 0,
      amplification: 2.72,
      costPerMonth: 300,
    });
  });
});
