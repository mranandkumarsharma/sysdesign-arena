import { describe, expect, it } from "vitest";
import { rememberRun, runsOf } from "../src/app/runs";
import { compareMetric, compareNodes, diffDesigns, diffScenarios, pairNodes, type Change } from "../src/engine/compare";
import { design } from "../src/engine/design";
import { simulate } from "../src/engine/sim";
import { PROBLEMS } from "../src/problems";

const text = (c: Change) => (c.type === "setting" ? `${c.of}: ${c.setting} ${c.before} → ${c.after}` : "node" in c ? `${c.type} ${c.node.label}` : `${c.type} ${c.text}`);

describe("what changed between two designs", () => {
  const p = PROBLEMS[0];
  it("lists added components, settings and connections in plain words", () => {
    expect(diffDesigns(p.starter, p.reference, p.fixed).map(text)).toEqual([
      "added Load balancer",
      "added Redis",
      "App server: Instances 2 → 13",
      "connected Users → Load balancer (all requests)",
      "connected Load balancer → App server (all requests)",
      "connected App server → Redis (all requests)",
      "connected Redis → Database (all requests)",
      "disconnected Users → App server (all requests)",
      "disconnected App server → Database (all requests)",
    ]);
  });
  it("sees nothing in a design that was only moved or renamed", () => {
    const moved = { ...p.starter, nodes: p.starter.nodes.map((n) => ({ ...n, label: `My ${n.id}`, position: { x: 1, y: 2 } })) };
    expect(diffDesigns(p.starter, moved, p.fixed)).toEqual([]);
  });
  it("leaves out settings the problem decides and settings that have no effect", () => {
    const edit = (params: Record<string, number | boolean>) => ({ ...p.starter, nodes: p.starter.nodes.map((n) => (n.id === "app" ? { ...n, params: { ...n.params, ...params } } : n)) });
    expect(diffDesigns(p.starter, edit({ cpuMs: 99, maxInstances: 50 }), p.fixed)).toEqual([]);
    expect(diffDesigns(p.starter, edit({ autoscale: true, maxInstances: 50 }), p.fixed).map(text)).toEqual(["App server: Autoscaling off → on", "App server: Max instances 20 → 50"]);
  });
  it("describes a connection that now carries something else", () => {
    const d = (kind: "all" | "reads", optional = false) => design().add("service", "a", {}, "A").add("database", "b", {}, "B").link("users", "a").link("a", "b", kind, false, optional).build();
    expect(diffDesigns(d("all"), d("reads", true)).map(text)).toEqual(["A → B: carries all requests → reads only, optional"]);
  });
  it("recognises a component that was rebuilt under another id, but not one of several", () => {
    const one = design().add("cache", "c1").add("service", "s1").build();
    const two = design().add("cache", "c2").add("service", "s2").add("service", "s3").build();
    expect([...pairNodes(one, two)]).toEqual([
      ["users", "users"],
      ["c1", "c2"],
    ]);
  });
  it("lists traffic changes in the sandbox", () => {
    const s = p.scenario;
    const b = { ...s, traffic: { ...s.traffic, rps: 6000, readRatio: 0.5 }, events: [] };
    expect(diffScenarios(s, s)).toEqual([]);
    expect(diffScenarios(s, b).map(text)).toEqual(["Traffic: Requests a second 12,000 → 6,000", "Traffic: Reads 95 % → 50 %", "Traffic: events ramp at 100 s → none"]);
  });
});

describe("how a figure moved", () => {
  it("knows which direction is better", () => {
    expect(compareMetric("p99Ms", 160, 58)).toMatchObject({ verdict: "better", text: "2.8× lower" });
    expect(compareMetric("successRps", 4000, 15000)).toMatchObject({ verdict: "better", text: "3.8× higher" });
    expect(compareMetric("costPerMonth", 1000, 1250)).toMatchObject({ verdict: "worse", text: "25% higher" });
    expect(compareMetric("errorRatePct", 73.6, 0)).toMatchObject({ verdict: "better", text: "74 points lower" });
    expect(compareMetric("jobDelayMaxS", 0, 12)).toMatchObject({ verdict: "worse", text: "up from none" });
  });
  it("does not call noise a change", () => {
    expect(compareMetric("p99Ms", 58.3, 59.7).verdict).toBe("same"); // one histogram bin
    expect(compareMetric("costPerMonth", 300, 300).verdict).toBe("same");
  });
});

describe("components and run history", () => {
  const p = PROBLEMS[0];
  const of = (d: typeof p.starter) => ({ design: d, result: simulate(d, p.scenario, { fixed: p.fixed }) });
  const a = of(p.starter);
  const b = of(p.reference);
  it("puts each component next to its earlier self", () => {
    const rows = compareNodes(a, b).map((n) => [n.label, n.before?.costPerMonth, n.after?.costPerMonth]);
    expect(rows).toEqual([
      ["Load balancer", undefined, 25],
      ["App server", 120, 780],
      ["Redis", undefined, 55],
      ["Database", 180, 180],
    ]);
    expect(compareNodes(b, a).filter((n) => !n.after).map((n) => n.label)).toEqual(["Load balancer", "Redis"]);
  });
  it("numbers runs, keeps the latest eight, and does not count the same design twice", () => {
    const base = { ...a, findings: [], ms: 1, scenario: p.scenario };
    expect(rememberRun("t", { ...base, key: "1" }).n).toBe(1);
    expect(rememberRun("t", { ...base, key: "1" }).n).toBe(1);
    expect(runsOf("t").length).toBe(1);
    for (let i = 2; i <= 12; i++) rememberRun("t", { ...base, key: String(i) });
    expect(runsOf("t").map((r) => r.n)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect(runsOf("other")).toEqual([]);
  });
});
