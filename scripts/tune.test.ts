// Reports how each problem's reference and starter designs do, for tuning problems.
// Run: npm run tune   (ONLY=3,7 limits it to some problems; NODES=1 adds per-component detail)
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { grade } from "../src/engine/grade";
import { simulate } from "../src/engine/sim";
import { PROBLEMS } from "../src/problems";

it("report", () => {
  const only = process.env.ONLY?.split(",");
  const lines: string[] = [];
  for (const p of PROBLEMS) {
    if (only && !only.includes(String(p.number))) continue;
    for (const kind of ["reference", "starter"] as const) {
      const t0 = performance.now();
      let line = `${String(p.number).padStart(2)} ${p.id.padEnd(26)} ${kind.padEnd(9)} `;
      try {
        const r = simulate(p[kind], p.scenario, { fixed: p.fixed });
        const g = grade(p.targets, r);
        const s = r.summary;
        line += `${g.pass ? "PASS" : "fail"} p50=${s.p50Ms} p99=${s.p99Ms} err=${s.errorRatePct}% rl=${s.rateLimitedPct}% to=${s.timeoutPct}% amp=${s.amplification} job=${s.jobDelayMaxS}s loss=${s.jobLossPct}% ok=${s.successRps}/s $${s.costPerMonth}`;
        line += ` [${g.results.filter((x) => !x.pass).map((x) => x.target.metric).join(",")}] ${Math.round(performance.now() - t0)}ms`;
        if (process.env.NODES) line += "\n      " + r.nodes.map((n) => `${n.id}:max${n.maxPressure}/avg${n.avgPressure}${n.avgHitRatio !== undefined ? ` hit${n.avgHitRatio}` : ""}${n.maxBacklog ? ` bl${n.maxBacklog}` : ""}${n.avgInstances !== undefined ? ` i${n.avgInstances}` : ""} $${n.costPerMonth}`).join("  ");
      } catch (e) {
        line += `ERROR ${(e as Error).message}`;
      }
      lines.push(line);
    }
  }
  writeFileSync(process.env.OUT ?? "tune-report.txt", lines.join("\n") + "\n");
  console.log(`Wrote ${lines.length} lines to ${process.env.OUT ?? "tune-report.txt"}`);
});
