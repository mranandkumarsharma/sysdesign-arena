import { useEffect, useMemo, useRef, useState } from "react";
import { href, navigate } from "../../app/router";
import { decodeShare, encodeShare } from "../../app/share";
import { sandbox } from "../../app/storage";
import { design as newDesign, sanitizeDesign } from "../../engine/design";
import { sanitizeScenario } from "../../engine/scenario";
import type { Design, Scenario, ScenarioEvent } from "../../engine/types";
import { PROBLEMS } from "../../problems";
import { Icon } from "../components/Icon";
import { Workspace } from "../workspace/Workspace";
import { eventText } from "./Arena";

const TEMPLATES: Record<string, { label: string; design: () => Design }> = {
  web: {
    label: "Web app with a cache",
    design: () =>
      newDesign()
        .add("loadBalancer", "lb", {}, "Load balancer")
        .add("service", "app", { instances: 4 }, "App server")
        .add("cache", "cache", {}, "Cache")
        .add("database", "db", {}, "Database")
        .link("users", "lb")
        .link("lb", "app")
        .link("app", "cache")
        .link("cache", "db")
        .build(),
  },
  async: {
    label: "API with a queue and workers",
    design: () =>
      newDesign()
        .add("loadBalancer", "lb", {}, "Load balancer")
        .add("service", "app", { instances: 2 }, "API")
        .add("database", "db", {}, "Database")
        .add("queue", "q", {}, "Queue")
        .add("worker", "w", { instances: 4 }, "Worker")
        .link("users", "lb")
        .link("lb", "app")
        .link("app", "db", "reads")
        .publish("app", "q", "writes")
        .link("q", "w")
        .link("w", "db")
        .build(),
  },
  blank: { label: "Just Users", design: () => newDesign().build() },
};

const DEFAULT_SCENARIO: Scenario = {
  durationS: 240,
  warmupS: 20,
  seed: 1,
  events: [{ type: "spike", at: 100, duration: 40, factor: 2 }],
  traffic: { rps: 2000, readRatio: 0.9, cacheableRatio: 0, keys: 1_000_000, zipf: 0.9, itemKB: 2, responseKB: 4 },
};

const EVENT_TYPES: { type: ScenarioEvent["type"]; label: string }[] = [
  { type: "spike", label: "Traffic spike" },
  { type: "ramp", label: "Traffic ramp" },
  { type: "failPrimary", label: "Database primary fails" },
  { type: "flushCache", label: "Cache flushed" },
  { type: "killInstances", label: "Instances die" },
  { type: "slowDependency", label: "External API slows" },
  { type: "slowDatabase", label: "Database slows" },
];

function newEvent(type: ScenarioEvent["type"], at: number): ScenarioEvent {
  switch (type) {
    case "spike":
      return { type, at, duration: 30, factor: 3 };
    case "ramp":
      return { type, at, duration: 60, factor: 2 };
    case "failPrimary":
      return { type, at, duration: 60 };
    case "flushCache":
      return { type, at };
    case "killInstances":
      return { type, at, duration: 60, fraction: 0.5 };
    case "slowDependency":
    case "slowDatabase":
      return { type, at, duration: 60, factor: 5 };
  }
}

function Num({ label, value, onChange, min, max, step, unit }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const x = Number(text);
    if (!Number.isFinite(x) || text.trim() === "") return setText(String(value));
    const v = Math.min(max, Math.max(min, x));
    setText(String(v));
    onChange(v);
  };
  return (
    <label>
      {label}
      {unit ? ` (${unit})` : ""}
      <input type="number" value={text} min={min} max={max} step={step ?? "any"} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
    </label>
  );
}

function ScenarioEditor({ scenario, onChange, onTemplate, onProblem }: { scenario: Scenario; onChange: (s: Scenario) => void; onTemplate: (k: string) => void; onProblem: (id: string) => void }) {
  const t = scenario.traffic;
  const setT = (patch: Partial<Scenario["traffic"]>) => onChange({ ...scenario, traffic: { ...t, ...patch } });
  const setEv = (i: number, e: ScenarioEvent) => onChange({ ...scenario, events: scenario.events.map((x, k) => (k === i ? e : x)) });
  return (
    <div className="side-inner">
      <h2 style={{ fontSize: "1.2rem" }}>Sandbox</h2>
      <p className="muted small">No targets, no grading: set your own traffic and failures, then see what your design does. Everything is editable here, including the work each request takes.</p>
      <div className="field">
        <label htmlFor="tpl">Start from</label>
        <select
          id="tpl"
          value=""
          onChange={(e) => {
            const v = e.target.value;
            if (v.startsWith("p:")) onProblem(v.slice(2));
            else if (v) onTemplate(v);
          }}
        >
          <option value="">Choose a template…</option>
          {Object.entries(TEMPLATES).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
          <optgroup label="A problem's starting design and traffic">
            {PROBLEMS.map((p) => (
              <option key={p.id} value={`p:${p.id}`}>
                {p.number}. {p.title}
              </option>
            ))}
          </optgroup>
        </select>
      </div>
      <div className="group-title">Traffic</div>
      <div className="ev-row" style={{ border: "none", padding: 0 }}>
        <div className="grid2">
          <Num label="Requests a second" value={t.rps} min={1} max={500000} onChange={(v) => setT({ rps: v })} />
          <Num label="Reads" unit="%" value={Math.round(t.readRatio * 100)} min={0} max={100} onChange={(v) => setT({ readRatio: v / 100 })} />
          <Num label="Reads a CDN may cache" unit="%" value={Math.round(t.cacheableRatio * 100)} min={0} max={100} onChange={(v) => setT({ cacheableRatio: v / 100 })} />
          <Num label="Distinct keys" value={t.keys} min={1} max={1e9} onChange={(v) => setT({ keys: Math.round(v) })} />
          <Num label="Read skew (Zipf)" value={t.zipf} min={0} max={2} step={0.1} onChange={(v) => setT({ zipf: v })} />
          <Num label="Write skew (Zipf)" value={t.writeZipf ?? 0} min={0} max={2} step={0.1} onChange={(v) => setT({ writeZipf: v || undefined })} />
          <Num label="Cached item size" unit="KB" value={t.itemKB} min={0.01} max={100000} onChange={(v) => setT({ itemKB: v })} />
          <Num label="Network round trip" unit="ms" value={t.originRttMs ?? 40} min={1} max={1000} onChange={(v) => setT({ originRttMs: v })} />
          <Num label="Run length" unit="s" value={scenario.durationS} min={30} max={600} onChange={(v) => onChange({ ...scenario, durationS: Math.round(v) })} />
          <Num label="Random seed" value={scenario.seed} min={1} max={2147483647} step={1} onChange={(v) => onChange({ ...scenario, seed: Math.round(v) })} />
        </div>
        <p className="help muted small" style={{ margin: 0 }}>
          Skew 0 spreads requests evenly over keys; around 1 is typical web traffic, where a few keys get most requests.
        </p>
      </div>
      <div className="group-title">Events</div>
      {scenario.events.map((e, i) => (
        <div className="ev-row" key={i}>
          <div className="row-gap" style={{ justifyContent: "space-between" }}>
            <b className="small">{EVENT_TYPES.find((x) => x.type === e.type)?.label}</b>
            <button className="btn ghost icon" aria-label="Remove event" onClick={() => onChange({ ...scenario, events: scenario.events.filter((_, k) => k !== i) })}>
              <Icon name="trash" size={14} />
            </button>
          </div>
          <div className="grid3">
            <Num label="At" unit="s" value={e.at} min={0} max={scenario.durationS} onChange={(v) => setEv(i, { ...e, at: v })} />
            {"duration" in e && <Num label="For" unit="s" value={e.duration} min={1} max={scenario.durationS} onChange={(v) => setEv(i, { ...e, duration: v } as ScenarioEvent)} />}
            {"factor" in e && <Num label="Factor" unit="×" value={e.factor} min={e.type === "slowDependency" || e.type === "slowDatabase" ? 1 : 0.1} max={100} onChange={(v) => setEv(i, { ...e, factor: v } as ScenarioEvent)} />}
            {"fraction" in e && <Num label="Share" unit="%" value={Math.round(e.fraction * 100)} min={5} max={100} onChange={(v) => setEv(i, { ...e, fraction: v / 100 } as ScenarioEvent)} />}
          </div>
          <span className="muted small">{eventText({ ...e, label: undefined })}</span>
        </div>
      ))}
      <select
        aria-label="Add an event"
        value=""
        onChange={(e) => {
          if (!e.target.value) return;
          onChange({ ...scenario, events: [...scenario.events, newEvent(e.target.value as ScenarioEvent["type"], Math.round(scenario.durationS / 2))] });
        }}
      >
        <option value="">Add an event…</option>
        {EVENT_TYPES.map((x) => (
          <option key={x.type} value={x.type}>
            {x.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Sandbox({ share }: { share: string | null }) {
  const [state, setState] = useState<{ design: Design; scenario: Scenario; version: number } | null>(null);
  const [toast, setToast] = useState("");
  const current = useRef<Design | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (share) {
        try {
          const { design, scenario } = await decodeShare(share);
          if (!cancelled) setState((s) => ({ design: sanitizeDesign(design), scenario: sanitizeScenario(scenario ?? DEFAULT_SCENARIO), version: (s?.version ?? 0) + 1 }));
          return;
        } catch {
          if (!cancelled) setToast("That shared link could not be read.");
        }
      }
      const saved = sandbox.get();
      if (!cancelled)
        setState((s) => ({
          design: saved ? sanitizeDesign(saved.design) : TEMPLATES.web.design(),
          scenario: saved ? sanitizeScenario(saved.scenario) : DEFAULT_SCENARIO,
          version: (s?.version ?? 0) + 1,
        }));
    })();
    return () => {
      cancelled = true;
    };
  }, [share]);

  useEffect(() => {
    if (!toast) return;
    const h = setTimeout(() => setToast(""), 2600);
    return () => clearTimeout(h);
  }, [toast]);

  const scenario = useMemo(() => (state ? sanitizeScenario(state.scenario) : DEFAULT_SCENARIO), [state]);
  if (!state) return <div className="page muted">Loading…</div>;

  const replace = (design: Design, sc?: Scenario) => {
    setState((s) => ({ design, scenario: sc ?? s!.scenario, version: s!.version + 1 }));
    sandbox.set({ design, scenario: sc ?? state.scenario });
    if (share) navigate(href("sandbox"));
  };

  return (
    <>
      <Workspace
        key={state.version}
        scope="sandbox"
        initialDesign={state.design}
        scenario={scenario}
        fixed={{}}
        left={
          <ScenarioEditor
            scenario={state.scenario}
            onChange={(sc) => {
              setState((s) => ({ ...s!, scenario: sc }));
              sandbox.set({ design: current.current ?? state.design, scenario: sc });
            }}
            onTemplate={(k) => replace(TEMPLATES[k].design())}
            onProblem={(id) => {
              const p = PROBLEMS.find((x) => x.id === id)!;
              const starter = { ...p.starter, nodes: p.starter.nodes.map((n) => ({ ...n, params: { ...n.params, ...(p.fixed[n.type] ?? {}) } })) };
              replace(starter, p.scenario);
            }}
          />
        }
        onDesignChange={(d) => {
          current.current = d;
          sandbox.set({ design: d, scenario: state.scenario });
        }}
        toolbarRight={(design) => (
          <button
            className="btn ghost"
            onClick={async () => {
              const code = await encodeShare(design, state.scenario);
              const url = `${location.origin}${location.pathname}#/sandbox?d=${code}`;
              try {
                await navigator.clipboard.writeText(url);
                setToast("Link copied: it includes the design and the traffic.");
              } catch {
                prompt("Copy this link:", url);
              }
            }}
          >
            <Icon name="share" /> Share
          </button>
        )}
      />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
