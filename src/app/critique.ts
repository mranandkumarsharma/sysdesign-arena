// Optional AI review. The visitor's own Gemini key goes straight from their
// browser to Google; this site has no server and never sees it.

import type { Finding } from "../engine/analysis";
import { COMPONENTS, defaultParams } from "../engine/components";
import { describeTarget, METRICS, type Grade, type Target } from "../engine/grade";
import type { FixedParams } from "../engine/sim";
import type { Design, Scenario, SimResult } from "../engine/types";

export interface CritiqueInput {
  title: string;
  brief: string[];
  facts: string[];
  targets: Target[];
  design: Design;
  fixed: FixedParams;
  scenario: Scenario;
  result: SimResult;
  grade?: Grade;
  findings: Finding[];
}

export function buildPrompt(c: CritiqueInput): string {
  const name = (id: string) => {
    const n = c.design.nodes.find((x) => x.id === id);
    return n ? n.label || COMPONENTS[n.type].label : id;
  };
  const comps = c.design.nodes.map((n) => {
    const p = { ...defaultParams(n.type), ...n.params, ...(c.fixed[n.type] ?? {}) };
    const settings = COMPONENTS[n.type].params.map((s) => `${s.label}: ${String(p[s.key])}${s.unit ? " " + s.unit : ""}`).join("; ");
    return `- ${n.label || COMPONENTS[n.type].label} (${COMPONENTS[n.type].label}). ${settings}`;
  });
  const links = c.design.edges.map((e) => `- ${name(e.from)} → ${name(e.to)}${e.kind && e.kind !== "all" ? ` (${e.kind} only)` : ""}${e.async ? " (asynchronous)" : ""}${e.optional ? " (optional)" : ""}`);
  const s = c.result.summary;
  const numbers = (Object.keys(METRICS) as (keyof typeof METRICS)[]).map((m) => `- ${METRICS[m].label}: ${METRICS[m].format(s[m])}`);
  const perNode = c.result.nodes
    .filter((n) => n.type !== "client")
    .map((n) => `- ${n.label}: peak load ${Math.round(n.maxPressure * 100)}% of capacity, average ${Math.round(n.avgPressure * 100)}%, refused ${n.drops}, cost $${n.costPerMonth}/month${n.avgHitRatio !== undefined ? `, hit ratio ${Math.round(n.avgHitRatio * 100)}%` : ""}`);
  return [
    "You are a senior engineer running a system design interview. A candidate built the design below in a simulator and ran it. Review it like a fair, direct interviewer.",
    "",
    `Problem: ${c.title}`,
    ...c.brief,
    "Facts:",
    ...c.facts.map((f) => `- ${f}`),
    "Targets:",
    ...c.targets.map((t) => `- ${describeTarget(t)}`),
    "",
    "Design components:",
    ...comps,
    "Connections:",
    ...links,
    "",
    "Simulation results:",
    ...numbers,
    c.grade ? `Targets met: ${c.grade.results.filter((r) => r.pass).length} of ${c.grade.results.length}.` : "",
    "Per component:",
    ...perNode,
    "Automatic findings:",
    ...c.findings.map((f) => `- ${f.title}: ${f.detail}`),
    "Timeline:",
    ...c.result.events.slice(0, 30).map((e) => `- ${e.t} s: ${e.text}`),
    "",
    "Write the review in markdown with these headings: ### Verdict (one or two sentences), ### What works, ### What breaks or is risky, ### Changes to try (at most three, concrete, with numbers where useful), ### What an interviewer would ask next (two questions).",
    "Use only the numbers given above; do not invent measurements. The simulator is simplified (no network partitions, one region, approximate costs), so say so if a point depends on that. Keep it under 350 words.",
  ]
    .filter((l) => l !== undefined)
    .join("\n");
}

export async function askGemini(prompt: string, key: string, model: string, signal?: AbortSignal): Promise<string> {
  const safeModel = model.trim().replace(/[^a-zA-Z0-9._-]/g, "");
  if (!safeModel) throw new Error("Enter a model name, for example gemini-2.5-flash.");
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key.trim() },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, maxOutputTokens: 2048 } }),
    signal,
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
  };
  if (!res.ok) throw new Error(data.error?.message ?? `Gemini answered ${res.status}.`);
  if (data.promptFeedback?.blockReason) throw new Error(`Gemini declined the request (${data.promptFeedback.blockReason}).`);
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  if (!text.trim()) throw new Error("Gemini returned an empty answer. Try again or pick another model.");
  return text;
}
