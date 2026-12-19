import { describe, expect, it } from "vitest";
import { buildPrompt } from "../src/app/critique";
import { decodeShare, encodeShare } from "../src/app/share";
import { analyse } from "../src/engine/analysis";
import { sanitizeDesign, validate } from "../src/engine/design";
import { grade } from "../src/engine/grade";
import { sanitizeScenario } from "../src/engine/scenario";
import { simulate } from "../src/engine/sim";
import type { Design, Scenario } from "../src/engine/types";
import { PROBLEMS } from "../src/problems";

describe("share links", () => {
  it("round-trip a design and scenario", async () => {
    const p = PROBLEMS[3];
    const code = await encodeShare(p.reference, p.scenario);
    expect(code[0]).toBe("z");
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    const back = await decodeShare(code);
    expect(back.scenario).toEqual(p.scenario);
    expect(back.design.nodes.map((n) => [n.id, n.type, n.params])).toEqual(p.reference.nodes.map((n) => [n.id, n.type, n.params]));
    expect(back.design.edges.map((e) => [e.from, e.to, e.kind, Boolean(e.async), Boolean(e.optional)])).toEqual(
      p.reference.edges.map((e) => [e.from, e.to, e.kind ?? "all", Boolean(e.async), Boolean(e.optional)]),
    );
    // the decoded design runs and gives the same result
    const a = simulate(p.reference, p.scenario, { fixed: p.fixed });
    const b = simulate(back.design, back.scenario!, { fixed: p.fixed });
    expect(b.summary).toEqual(a.summary);
  });
  it("stay short enough to paste", async () => {
    const code = await encodeShare(PROBLEMS[24].reference, PROBLEMS[24].scenario);
    expect(code.length).toBeLessThan(1500);
  });
  it("reject garbage", async () => {
    await expect(decodeShare("xnonsense")).rejects.toThrow();
    await expect(decodeShare("zAAAA")).rejects.toThrow();
  });
});

describe("loading untrusted designs", () => {
  it("drops unknown types, clamps settings and keeps a Users node", () => {
    const evil = {
      nodes: [
        { id: "x", type: "rocket", params: {} },
        { id: "app", type: "service", label: "A".repeat(500), params: { instances: 1e12, threads: "lots", cpuMs: -5, autoscale: "yes", bogus: 1 } },
      ],
      edges: [
        { id: "1", from: "app", to: "app" },
        { id: "2", from: "ghost", to: "app" },
      ],
    } as unknown as Design;
    const d = sanitizeDesign(evil);
    expect(d.nodes.map((n) => n.type).sort()).toEqual(["client", "service"]);
    const app = d.nodes.find((n) => n.id === "app")!;
    expect(app.params.instances).toBe(500);
    expect(app.params.cpuMs).toBe(0.1);
    expect(app.params.autoscale).toBe(true);
    expect("threads" in app.params).toBe(false);
    expect("bogus" in app.params).toBe(false);
    expect(app.label!.length).toBe(40);
    expect(d.edges).toEqual([]);
  });
  it("caps the size of a design", () => {
    const nodes = Array.from({ length: 500 }, (_, i) => ({ id: `n${i}`, type: "cache" as const, params: {} }));
    expect(sanitizeDesign({ nodes, edges: [] }).nodes.length).toBeLessThanOrEqual(81);
  });
  it("clamps scenarios", () => {
    const s = sanitizeScenario({
      durationS: 1e9,
      warmupS: -1,
      seed: NaN,
      traffic: { rps: 1e12, readRatio: 7, cacheableRatio: -1, keys: 0, zipf: 99, itemKB: 1, responseKB: 1 },
      events: [...Array(50)].map(() => ({ type: "spike", at: 10, duration: 5, factor: 1e6 })),
    } as unknown as Scenario);
    expect(s.durationS).toBe(600);
    expect(s.traffic.rps).toBe(500_000);
    expect(s.traffic.readRatio).toBe(1);
    expect(s.traffic.keys).toBe(1);
    expect(s.events.length).toBe(20);
    expect(s.events[0]).toMatchObject({ factor: 50 });
  });
});

describe("validation messages", () => {
  it("explain what is wrong in plain words", () => {
    const d: Design = {
      nodes: [
        { id: "users", type: "client", params: {} },
        { id: "c", type: "cache", params: {} },
        { id: "w", type: "worker", params: { instances: 0 } },
      ],
      edges: [{ id: "e", from: "users", to: "c" }],
    };
    const msgs = validate(d).map((i) => i.message);
    expect(msgs.some((m) => m.includes("needs a data source"))).toBe(true);
    expect(msgs.some((m) => m.includes("receives no traffic"))).toBe(true);
  });
});

describe("grading", () => {
  const p = PROBLEMS[0];
  const r = simulate(p.reference, p.scenario, { fixed: p.fixed });
  it("gives three stars at or below the reference cost", () => {
    expect(grade(p.targets, r, r.summary.costPerMonth).stars).toBe(3);
  });
  it("gives two stars within 25% and one above", () => {
    expect(grade(p.targets, r, r.summary.costPerMonth / 1.2).stars).toBe(2);
    expect(grade(p.targets, r, r.summary.costPerMonth / 2).stars).toBe(1);
  });
  it("gives no stars when a target is missed", () => {
    const s = simulate(p.starter, p.scenario, { fixed: p.fixed });
    const g = grade(p.targets, s, 1000);
    expect(g.pass).toBe(false);
    expect(g.stars).toBe(0);
    expect(g.score).toBeLessThan(100);
  });
});

describe("AI review prompt", () => {
  it("contains the problem, design, numbers and findings, and no key", () => {
    const p = PROBLEMS[1];
    const result = simulate(p.starter, p.scenario, { fixed: p.fixed });
    const g = grade(p.targets, result);
    const text = buildPrompt({ title: p.title, brief: p.brief, facts: p.facts, targets: p.targets, design: p.starter, fixed: p.fixed, scenario: p.scenario, result, grade: g, findings: analyse(p.starter, result) });
    expect(text).toContain(p.title);
    expect(text).toContain("API server");
    expect(text).toContain("Error rate");
    expect(text).toContain("Targets met:");
    expect(text).not.toMatch(/AIza/);
    expect(text.length).toBeLessThan(12000);
  });
});
