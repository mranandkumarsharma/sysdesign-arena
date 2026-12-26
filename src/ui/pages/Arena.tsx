import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { href, navigate } from "../../app/router";
import { runSimulation } from "../../app/runner";
import { decodeShare, encodeShare } from "../../app/share";
import type { RunData } from "../../app/runs";
import { designs, progress, referenceCosts } from "../../app/storage";
import { sanitizeDesign } from "../../engine/design";
import { describeTarget, METRICS } from "../../engine/grade";
import type { Design, ScenarioEvent } from "../../engine/types";
import { PROBLEMS, problemById, type Problem } from "../../problems";
import { Icon } from "../components/Icon";
import { fmtInt, fmtTime } from "../format";
import { Workspace } from "../workspace/Workspace";
import { NotFound } from "./NotFound";
import { Stars } from "./Problems";

/** Bump when the engine or problems change in a way that changes reference costs. */
export const ENGINE_VERSION = "1";

export function eventText(e: ScenarioEvent): string {
  if (e.label) return e.label;
  switch (e.type) {
    case "spike":
      return `Traffic jumps to ${e.factor}× for ${e.duration} s.`;
    case "ramp":
      return `Traffic climbs to ${e.factor}× over ${e.duration} s and stays there.`;
    case "failPrimary":
      return "The database primary fails.";
    case "flushCache":
      return "The cache is flushed and starts empty.";
    case "killInstances":
      return `${Math.round(e.fraction * 100)}% of app servers and workers die.`;
    case "slowDependency":
      return `External services become ${e.factor}× slower for ${e.duration} s.`;
    case "slowDatabase":
      return `Database queries become ${e.factor}× slower for ${e.duration} s.`;
  }
}

function trafficLine(p: Problem): string {
  const t = p.scenario.traffic;
  const parts = [`${fmtInt(t.rps)} requests a second`, `${Math.round(t.readRatio * 100)}% reads`];
  if (t.cacheableRatio > 0) parts.push(`${Math.round(t.cacheableRatio * 100)}% of reads cacheable at a CDN`);
  return parts.join(", ");
}

type Tab = "brief" | "hints" | "solution" | "interview";

function ProblemPanel({ p, solved, onLoadReference }: { p: Problem; solved: boolean; onLoadReference: () => void }) {
  const [tab, setTab] = useState<Tab>("brief");
  const [hints, setHints] = useState(0);
  const [reveal, setReveal] = useState(false);
  const i = PROBLEMS.indexOf(p);
  const prev = PROBLEMS[i - 1];
  const next = PROBLEMS[i + 1];
  useEffect(() => {
    setTab("brief");
    setHints(0);
    setReveal(false);
  }, [p.id]);
  const tabs: { id: Tab; label: string }[] = [
    { id: "brief", label: "Brief" },
    { id: "hints", label: "Hints" },
    { id: "solution", label: "Solution" },
    { id: "interview", label: "Interview" },
  ];
  return (
    <>
      <div
        className="tabs"
        role="tablist"
        aria-label="Problem"
        onKeyDown={(e) => {
          const at = tabs.findIndex((t) => t.id === tab);
          const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
          if (to === undefined) return;
          e.preventDefault();
          const t = tabs[(to + tabs.length) % tabs.length];
          setTab(t.id);
          document.getElementById(`tab-${t.id}`)?.focus();
        }}
      >
        {tabs.map((t) => (
          <button key={t.id} id={`tab-${t.id}`} role="tab" aria-selected={tab === t.id} aria-controls="tab-panel" tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="side-inner brief" role="tabpanel" id="tab-panel" aria-labelledby={`tab-${tab}`}>
        {tab === "brief" && (
          <>
            <div className="row-gap" style={{ marginBottom: 6 }}>
              <span className="tag">#{p.number}</span>
              <span className={`tag level-${p.level}`}>{p.level}</span>
              {solved && <span className="solved-badge">Solved</span>}
            </div>
            <h1 style={{ fontSize: "1.25rem" }}>{p.title}</h1>
            {p.brief.map((x, k) => (
              <p key={k}>{x}</p>
            ))}
            <div className="group-title">Facts</div>
            <ul className="facts">
              <li>{trafficLine(p)}.</li>
              {p.facts.map((f, k) => (
                <li key={k}>{f}</li>
              ))}
            </ul>
            <div className="group-title">What happens during the run</div>
            <ul className="events-list">
              <li>
                <span className="t">0:00</span>
                <span>
                  Traffic starts. The first {p.scenario.warmupS} s are warm-up and not scored; the run lasts {fmtTime(p.scenario.durationS)}.
                </span>
              </li>
              {p.scenario.events.map((e, k) => (
                <li key={k}>
                  <span className="t">{fmtTime(e.at)}</span>
                  <span>{eventText(e)}</span>
                </li>
              ))}
            </ul>
            <div className="group-title">To pass</div>
            <ul className="facts">
              {p.targets.map((t, k) => (
                <li key={k} title={METRICS[t.metric].explain}>
                  {describeTarget(t)}
                </li>
              ))}
            </ul>
            <div className="row-gap" style={{ marginTop: 16 }}>
              {prev && (
                <a className="btn ghost small" href={href("p", prev.id)}>
                  ← {prev.number}. {prev.title}
                </a>
              )}
              {next && (
                <a className="btn ghost small" href={href("p", next.id)}>
                  {next.number}. {next.title} →
                </a>
              )}
            </div>
          </>
        )}
        {tab === "hints" && (
          <>
            <p className="muted small">Reveal one hint at a time; try a run between them.</p>
            {p.hints.slice(0, hints).map((h, k) => (
              <div key={k} className="hint">
                <b>Hint {k + 1}.</b> {h}
              </div>
            ))}
            {hints < p.hints.length ? (
              <button className="btn" onClick={() => setHints(hints + 1)}>
                Show hint {hints + 1} of {p.hints.length}
              </button>
            ) : (
              <>
                <div className="group-title">What breaks in the starting design</div>
                {p.breaks.map((b, k) => (
                  <p key={k} className="small">
                    {b}
                  </p>
                ))}
              </>
            )}
          </>
        )}
        {tab === "solution" &&
          (solved || reveal ? (
            <>
              <p className="muted small">One design that meets every target. It is not the only one; yours may be better or cheaper.</p>
              {p.referenceNotes.map((n, k) => (
                <p key={k}>{n}</p>
              ))}
              <div className="group-title">Why the starting design fails</div>
              {p.breaks.map((b, k) => (
                <p key={k} className="small">
                  {b}
                </p>
              ))}
              <button className="btn" onClick={onLoadReference}>
                Load the reference design
              </button>
              <p className="muted small" style={{ marginTop: 6 }}>
                This replaces your design on the canvas. Share yours first if you want to keep it.
              </p>
            </>
          ) : (
            <div className="spoiler">
              <p>The reference solution is hidden until you solve the problem.</p>
              <button className="btn" onClick={() => setReveal(true)}>
                Show it anyway
              </button>
            </div>
          ))}
        {tab === "interview" && (
          <>
            <p className="muted small">In an interview, passing the numbers is the start. These are the questions that usually follow.</p>
            <ol className="facts">
              {p.followUps.map((q, k) => (
                <li key={k} style={{ marginBottom: 8 }}>
                  {q}
                </li>
              ))}
            </ol>
            <div className="group-title">Concepts</div>
            <div className="row-gap">
              {p.concepts.map((c) => (
                <span key={c} className="tag">
                  {c}
                </span>
              ))}
            </div>
            <p className="small" style={{ marginTop: 12 }}>
              <a href={href("learn")}>Read about the concepts →</a>
            </p>
          </>
        )}
      </div>
    </>
  );
}

export function Arena({ id, share }: { id: string; share: string | null }) {
  const p = problemById(id);
  const [version, setVersion] = useState(0);
  const [initial, setInitial] = useState<Design | null>(null);
  const [shareError, setShareError] = useState("");
  const [toast, setToast] = useState("");
  const [solved, setSolved] = useState(() => (p ? progress.get(p.id).solved : false));
  const lastDesign = useRef<Design | null>(null);

  useEffect(() => {
    if (!p) return;
    let cancelled = false;
    setSolved(progress.get(p.id).solved);
    (async () => {
      if (share) {
        try {
          const { design } = await decodeShare(share);
          if (!cancelled) {
            setInitial(sanitizeDesign(design));
            setVersion((v) => v + 1);
          }
          return;
        } catch {
          if (!cancelled) setShareError("That shared link could not be read, so your own design is shown instead.");
        }
      }
      const saved = designs.get(p.id);
      if (!cancelled) {
        setInitial(saved ? sanitizeDesign(saved) : p.starter);
        setVersion((v) => v + 1);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [p, share]);

  useEffect(() => {
    if (!toast) return;
    const h = setTimeout(() => setToast(""), 2600);
    return () => clearTimeout(h);
  }, [toast]);

  useEffect(() => {
    if (p) document.title = `${p.number}. ${p.title} · SysDesign Arena`;
    return () => {
      document.title = "SysDesign Arena: learn system design by breaking things";
    };
  }, [p]);

  const getReferenceCost = useCallback(async () => {
    if (!p) return undefined;
    const cached = referenceCosts.get(p.id, ENGINE_VERSION);
    if (cached !== undefined) return cached;
    const { result } = await runSimulation(p.reference, p.scenario, p.fixed);
    referenceCosts.set(p.id, ENGINE_VERSION, result.summary.costPerMonth);
    return result.summary.costPerMonth;
  }, [p]);

  // A shared design is only a preview until the visitor chooses to keep it.
  const viewingShare = Boolean(share) && !shareError;
  const onDesignChange = useCallback((d: Design) => {
    if (p && !viewingShare) designs.set(p.id, d);
  }, [p, viewingShare]);
  const onRun = useCallback(
    (run: RunData) => {
      if (!p || !run.grade) return;
      const pr = progress.record(p.id, run.grade.pass, run.grade.stars, run.result.summary.costPerMonth);
      setSolved(pr.solved);
    },
    [p],
  );

  const critique = useMemo(() => (p ? { title: p.title, brief: p.brief, facts: p.facts, targets: p.targets } : undefined), [p]);

  if (!p) return <NotFound />;
  if (!initial) return <div className="page muted">Loading…</div>;

  const next = PROBLEMS[PROBLEMS.indexOf(p) + 1];

  return (
    <>
      {shareError && (
        <div className="notice" role="alert" style={{ borderRadius: 0 }}>
          {shareError}
        </div>
      )}
      {viewingShare && (
        <div className="notice row-gap" role="status" style={{ borderRadius: 0 }}>
          <span>You are looking at a shared design. Your own saved design for this problem is untouched.</span>
          <button
            className="btn small"
            onClick={() => {
              const d = lastDesign.current ?? initial;
              if (d) designs.set(p.id, d);
              navigate(href("p", p.id));
            }}
          >
            Keep this design as mine
          </button>
          <a className="btn ghost small" href={href("p", p.id)}>
            Back to my design
          </a>
        </div>
      )}
      <Workspace
        key={`${p.id}-${version}`}
        scope={`p:${p.id}`}
        initialDesign={initial}
        scenario={p.scenario}
        fixed={p.fixed}
        targets={p.targets}
        left={
          <ProblemPanel
            p={p}
            solved={solved}
            onLoadReference={() => {
              setInitial(p.reference);
              setVersion((v) => v + 1);
              designs.set(p.id, p.reference);
            }}
          />
        }
        onDesignChange={(d) => {
          lastDesign.current = d;
          onDesignChange(d);
        }}
        getReferenceCost={getReferenceCost}
        onRun={onRun}
        critique={critique}
        toolbarRight={(design) => (
          <>
            <button
              className="btn ghost"
              title="Copy a link to this design"
              onClick={async () => {
                onDesignChange(design);
                const code = await encodeShare(design);
                const url = `${location.origin}${location.pathname}#/p/${p.id}?d=${code}`;
                try {
                  await navigator.clipboard.writeText(url);
                  setToast("Link copied. Anyone with it sees this design.");
                } catch {
                  prompt("Copy this link:", url);
                }
              }}
            >
              <Icon name="share" /> Share
            </button>
            <button
              className="btn ghost"
              title="Start again from the starting design"
              onClick={() => {
                if (!confirm("Replace your design with the starting design?")) return;
                designs.clear(p.id);
                setInitial(p.starter);
                setVersion((v) => v + 1);
                if (share) navigate(href("p", p.id));
              }}
            >
              <Icon name="reset" /> Reset
            </button>
          </>
        )}
        gradedBanner={(run) => {
          const g = run.grade!;
          const met = g.results.filter((r) => r.pass).length;
          return g.pass ? (
            <div className="grade-banner pass" role="status">
              <h3>
                Solved <Stars n={g.stars} />
              </h3>
              <p className="small" style={{ margin: 0 }}>
                {g.stars === 3 ? "As cheap as the reference design or cheaper." : g.stars === 2 ? "Within 25% of the reference design's cost." : "More than 25% above the reference design's cost: can you trim it?"}
              </p>
              {next && (
                <a className="btn small" style={{ marginTop: 8 }} href={href("p", next.id)}>
                  Next: {next.title} →
                </a>
              )}
            </div>
          ) : (
            <div className="grade-banner fail" role="status">
              <h3>Not yet</h3>
              <p className="small" style={{ margin: 0 }}>
                {met} of {g.results.length} targets met. See “What happened” below the canvas.
              </p>
            </div>
          );
        }}
      />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
