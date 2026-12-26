import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type EdgeTypes,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { analyse } from "../../engine/analysis";
import { COMPONENTS, PALETTE_ORDER } from "../../engine/components";
import { validate } from "../../engine/design";
import { grade as gradeRun, METRICS, type Target } from "../../engine/grade";
import type { FixedParams } from "../../engine/sim";
import type { Design, NodeType, Scenario } from "../../engine/types";
import type { CritiqueInput } from "../../app/critique";
import { RunError, runSimulation } from "../../app/runner";
import { rememberRun, runsOf, type RunData, type StoredRun } from "../../app/runs";
import { theme as themeStore } from "../../app/storage";
import { Chip, Icon } from "../components/Icon";
import { fmtMs, fmtPct, fmtRate, fmtTime } from "../format";
import { Critique } from "./Critique";
import { EdgeInspector, NodeInspector } from "./Inspector";
import { FlowEdgeView } from "./FlowEdgeView";
import { NodeCard } from "./NodeCard";
import { Compare } from "./Compare";
import { Results } from "./Results";
import { connectionProblem, fromFlow, LiveContext, makeNode, structureKey, toFlow, type CompNode, type FlowEdge } from "./flow";

const nodeTypes: NodeTypes = { comp: NodeCard as NodeTypes[string] };
const edgeTypes: EdgeTypes = { flow: FlowEdgeView as EdgeTypes[string] };
const defaultEdgeOptions = { type: "flow", markerEnd: { type: MarkerType.ArrowClosed, width: 9, height: 9, color: "#8a8a8a" } };

const SHORT: Record<NodeType, string> = {
  client: "Users",
  cdn: "CDN",
  loadBalancer: "Balancer",
  rateLimiter: "Limiter",
  service: "App",
  cache: "Cache",
  database: "Database",
  queue: "Queue",
  worker: "Worker",
  externalApi: "Ext. API",
  objectStorage: "Storage",
};

/** The nearest spot to `want` where a new card does not overlap an existing one. */
function freeSpot(nodes: CompNode[], want: { x: number; y: number }): { x: number; y: number } {
  const W = 180;
  const H = 110;
  const clear = (p: { x: number; y: number }) =>
    nodes.every((n) => {
      const w = n.measured?.width ?? 172;
      const h = n.measured?.height ?? 90;
      return p.x + W <= n.position.x - 12 || p.x >= n.position.x + w + 12 || p.y + H <= n.position.y - 12 || p.y >= n.position.y + h + 12;
    });
  for (let ring = 0; ring < 12; ring++) {
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const p = { x: want.x + dx * 200, y: want.y + dy * 125 };
        if (clear(p)) return p;
      }
    }
  }
  return want;
}

export interface WorkspaceProps {
  /** Runs with the same scope can be compared, even after another design was loaded. */
  scope: string;
  initialDesign: Design;
  scenario: Scenario;
  fixed: FixedParams;
  targets?: Target[];
  left: ReactNode;
  onDesignChange?: (d: Design) => void;
  getReferenceCost?: () => Promise<number | undefined>;
  onRun?: (run: RunData) => void;
  critique?: Omit<CritiqueInput, "design" | "result" | "grade" | "findings" | "fixed" | "scenario">;
  toolbarRight?: (design: Design) => ReactNode;
  gradedBanner?: (run: RunData) => ReactNode;
}

export function Workspace(props: WorkspaceProps) {
  return (
    <ReactFlowProvider>
      <WorkspaceInner {...props} />
    </ReactFlowProvider>
  );
}

function WorkspaceInner({ scope, initialDesign, scenario, fixed, targets, left, onDesignChange, getReferenceCost, onRun, critique, toolbarRight, gradedBanner }: WorkspaceProps) {
  const init = useMemo(() => toFlow(initialDesign), [initialDesign]);
  const [nodes, setNodes, onNodesChange] = useNodesState<CompNode>(init.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(init.edges);
  const { screenToFlowPosition, deleteElements, fitView } = useReactFlow<CompNode, FlowEdge>();
  const design = useMemo(() => fromFlow(nodes, edges), [nodes, edges]);
  const key = useMemo(() => structureKey(design), [design]);
  const issues = useMemo(() => validate(design), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const errors = issues.filter((i) => i.level === "error");
  const [leftOpen, setLeftOpen] = useState(true);
  const [running, setRunning] = useState(false);
  const [runErrors, setRunErrors] = useState<string[]>([]);
  const [run, setRun] = useState<StoredRun | null>(null);
  const [against, setAgainst] = useState<number | null>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [toast, setToast] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  const stale = run !== null && structureKey(run.design) !== key;
  const seconds = run?.result.seconds ?? [];

  // save (debounced, includes positions)
  const unsaved = useRef<(() => void) | null>(null);
  const loaded = useRef(design);
  useEffect(() => {
    if (!onDesignChange) return;
    const save = () => {
      unsaved.current = null;
      onDesignChange(design);
    };
    // An edit belongs to the page it was made on, even if another one opens before it is saved.
    if (design !== loaded.current) unsaved.current = save;
    loaded.current = design;
    const h = setTimeout(save, 400);
    return () => clearTimeout(h);
  }, [design, onDesignChange]);
  // Leaving, closing or switching tabs must not lose the last edit.
  useEffect(() => {
    const flush = () => unsaved.current?.();
    addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      flush();
    };
  }, []);

  // playback
  useEffect(() => {
    if (!playing || !seconds.length) return;
    const h = setInterval(() => {
      setT((x) => {
        if (x >= seconds.length - 1) {
          setPlaying(false);
          return x;
        }
        return x + 1;
      });
    }, 50);
    return () => clearInterval(h);
  }, [playing, seconds.length]);

  useEffect(() => {
    if (!toast) return;
    const h = setTimeout(() => setToast(""), 2600);
    return () => clearTimeout(h);
  }, [toast]);

  const selectedNode = nodes.find((n) => n.selected);
  const selectedEdge = selectedNode ? undefined : edges.find((e) => e.selected);

  const doRun = useCallback(async () => {
    if (running) return;
    if (errors.length) {
      setRunErrors(errors.map((e) => e.message));
      return;
    }
    setRunning(true);
    setRunErrors([]);
    setPlaying(false);
    const runKey = JSON.stringify([structureKey(design), scenario]);
    try {
      const { result, ms } = await runSimulation(design, scenario, fixed);
      let g;
      if (targets) {
        const refCost = getReferenceCost ? await getReferenceCost().catch(() => undefined) : undefined;
        g = gradeRun(targets, result, refCost);
      }
      const failed = g?.results.filter((r) => !r.pass).map((r) => r.target.metric);
      const findings = analyse(design, result, { originRttMs: scenario.traffic.originRttMs, failed });
      const data: RunData = { result, grade: g, findings, ms };
      setRun(rememberRun(scope, { ...data, design, scenario, key: runKey }));
      setAgainst(null);
      // On a narrow screen the verdict is below the canvas, out of sight.
      if (data.grade && matchMedia("(max-width: 1100px)").matches) {
        const met = data.grade.results.filter((r) => r.pass).length;
        setToast(`${data.grade.pass ? "Solved" : "Not yet"}: ${met} of ${data.grade.results.length} targets met. Details are below the canvas.`);
      }
      setT(0);
      setPlaying(true);
      onRun?.(data);
    } catch (e) {
      setRunErrors(e instanceof RunError ? e.problems : [(e as Error).message]);
    } finally {
      setRunning(false);
    }
  }, [running, errors, design, scenario, fixed, targets, getReferenceCost, onRun, scope]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void doRun();
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [doRun]);

  const addNode = (type: NodeType, at?: { x: number; y: number }) => {
    let pos = at;
    if (!pos) {
      const r = wrap.current!.getBoundingClientRect();
      const c = screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      pos = freeSpot(nodes, { x: c.x - 86, y: c.y - 45 });
    }
    const n = makeNode(type, nodes, pos);
    setNodes((ns) => [...ns.map((x) => ({ ...x, selected: false })), n]);
    setEdges((es) => es.map((e) => ({ ...e, selected: false })));
  };

  const onConnect = useCallback(
    (c: Connection) => {
      const from = nodes.find((n) => n.id === c.source)?.data.node;
      const to = nodes.find((n) => n.id === c.target)?.data.node;
      const problem = connectionProblem(from, to, edges);
      if (problem) {
        setToast(problem);
        return;
      }
      const id = `e-${c.source}-${c.target}-${Date.now().toString(36)}`;
      setEdges((es) => [...es, { id, source: c.source!, target: c.target!, type: "flow", data: { kind: "all", async: to!.type === "queue", optional: false } }]);
    },
    [nodes, edges, setEdges],
  );

  const connectionInfo = (id: string) => {
    const nameOf = (nid: string) => {
      const n = nodes.find((x) => x.id === nid)?.data.node;
      return n ? n.label || COMPONENTS[n.type].label : nid;
    };
    const from = nodes.find((n) => n.id === id)?.data.node;
    return {
      outgoing: edges
        .filter((e) => e.source === id)
        .map((e) => ({
          edgeId: e.id,
          label: nameOf(e.target),
          detail: [e.data?.kind !== "all" ? `${e.data?.kind} only` : "", e.data?.async ? "async" : "", e.data?.optional ? "optional" : ""].filter(Boolean).join(", "),
        })),
      candidates: nodes.filter((n) => connectionProblem(from, n.data.node, edges) === null && !edges.some((e) => e.source === id && e.target === n.id)).map((n) => ({ id: n.id, label: nameOf(n.id) })),
      onConnect: (to: string) => onConnect({ source: id, target: to, sourceHandle: null, targetHandle: null }),
      onSelectEdge: (edgeId: string) => {
        setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
        setEdges((es) => es.map((e) => ({ ...e, selected: e.id === edgeId })));
      },
    };
  };

  const isValidConnection = useCallback(
    (c: Connection | FlowEdge) => {
      const from = nodes.find((n) => n.id === c.source)?.data.node;
      const to = nodes.find((n) => n.id === c.target)?.data.node;
      return connectionProblem(from, to, edges) === null;
    },
    [nodes, edges],
  );

  const updateNode = (id: string, fn: (n: CompNode["data"]["node"]) => CompNode["data"]["node"]) => setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { node: fn(n.data.node) } } : n)));

  const colorMode = themeStore.get();
  const errorIds = useMemo(() => new Set(errors.map((e) => e.nodeId).filter(Boolean) as string[]), [errors]);
  const live = useMemo(() => ({ second: run && !stale ? seconds[Math.min(t, seconds.length - 1)] : undefined, fixed, errorIds }), [run, stale, seconds, t, fixed, errorIds]);
  const now = live.second;

  // The run before this one, or whichever the visitor picked.
  const others = run ? runsOf(scope).filter((r) => r.n < run.n) : [];
  const before = others.find((r) => r.n === against) ?? others[others.length - 1];
  const onCursor = (x: number | null) => {
    if (x === null) return;
    setPlaying(false);
    const i = seconds.findIndex((s) => s.t >= x);
    if (i >= 0) setT(i);
  };

  const critiqueInput: CritiqueInput | null = run && critique ? { ...critique, design, fixed, scenario, result: run.result, grade: run.grade, findings: run.findings } : null;

  return (
    <LiveContext.Provider value={live}>
      <div className={`workspace${leftOpen ? "" : " left-closed"}`}>
        <aside className="side left" aria-label="Problem">
          {left}
        </aside>
        <div className="center">
          <div className="toolbar">
            <button className="btn icon ghost" onClick={() => setLeftOpen(!leftOpen)} aria-label={leftOpen ? "Hide side panel" : "Show side panel"} title={leftOpen ? "Hide side panel" : "Show side panel"}>
              <Icon name="panel" />
            </button>
            <span className="muted small toolbar-hint">Add components from the left rail · connect right edge → left edge</span>
            <div style={{ flex: 1 }} />
            {toolbarRight?.(design)}
            <button className="btn primary" onClick={() => void doRun()} disabled={running} title="Run the simulation (Ctrl or ⌘ + Enter)">
              {running ? <span className="spinner" /> : <Icon name="play" />} {running ? "Running…" : "Run"}
            </button>
          </div>
          <div
            className="canvas-wrap"
            ref={wrap}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("application/x-sda-node")) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "copy";
              }
            }}
            onDrop={(e) => {
              const type = e.dataTransfer.getData("application/x-sda-node") as NodeType;
              if (!type || !(type in COMPONENTS)) return;
              e.preventDefault();
              const p = screenToFlowPosition({ x: e.clientX, y: e.clientY });
              addNode(type, { x: p.x - 94, y: p.y - 30 });
            }}
          >
            <div className="palette-rail card" role="toolbar" aria-label="Add a component" aria-orientation="vertical">
              {PALETTE_ORDER.map((type) => (
                <button
                  key={type}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/x-sda-node", type);
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => addNode(type)}
                  title={`${COMPONENTS[type].label}: ${COMPONENTS[type].summary} Click or drag onto the canvas.`}
                  aria-label={`Add ${COMPONENTS[type].label}`}
                >
                  <Chip type={type} size={24} />
                  <span>{SHORT[type]}</span>
                </button>
              ))}
            </div>
            {(runErrors.length > 0 || stale) && (
              <div className="issues" role="status">
                {runErrors.map((m, i) => (
                  <div className="issue error" key={i}>
                    {m}
                  </div>
                ))}
                {stale && <div className="issue warning">The design changed since the last run. Run again to see its effect.</div>}
              </div>
            )}
            <ReactFlow<CompNode, FlowEdge>
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              isValidConnection={isValidConnection}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              defaultEdgeOptions={defaultEdgeOptions}
              forceColorMode={colorMode === "system" ? undefined : colorMode}
              fitView
              fitViewOptions={{ padding: canvasPadding(), maxZoom: 1.1 }}
              minZoom={0.2}
              maxZoom={1.8}
              deleteKeyCode={["Backspace", "Delete"]}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={22} size={1.2} />
              <Controls showInteractive={false} position="bottom-right" />
            </ReactFlow>
          </div>
          {run && !stale && seconds.length > 0 && (
            <div className="timeline">
              <button className="btn icon" onClick={() => (t >= seconds.length - 1 ? (setT(0), setPlaying(true)) : setPlaying(!playing))} aria-label={playing ? "Pause replay" : "Play replay"}>
                <Icon name={playing ? "pause" : "play"} />
              </button>
              <span className="time">
                {fmtTime(seconds[t]?.t ?? 0)} / {fmtTime(seconds[seconds.length - 1].t)}
              </span>
              <div className="track">
                {run.result.events.map((e, i) => (
                  <span key={i} className="ev" style={{ left: `${(e.t / seconds[seconds.length - 1].t) * 100}%` }} title={`${fmtTime(e.t)} ${e.text}`} />
                ))}
                <input
                  type="range"
                  min={0}
                  max={seconds.length - 1}
                  value={t}
                  onChange={(e) => {
                    setPlaying(false);
                    setT(Number(e.target.value));
                  }}
                  aria-label="Replay position"
                />
              </div>
              {now && (
                <div className="now-stats" aria-live="off">
                  <span>
                    <b>{fmtRate(now.offeredRps)}</b> sent
                  </span>
                  <span>
                    p99 <b>{fmtMs(now.p99Ms)}</b>
                  </span>
                  <span>
                    errors <b>{fmtPct(now.errorPct)}</b>
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
        <aside className="side right" aria-label="Settings and results">
          {selectedNode ? (
            <NodeInspector
              key={selectedNode.id}
              node={selectedNode.data.node}
              fixed={fixed}
              connections={connectionInfo(selectedNode.id)}
              onChange={(k, v) => updateNode(selectedNode.id, (n) => ({ ...n, params: { ...n.params, [k]: v } }))}
              onLabel={(label) => updateNode(selectedNode.id, (n) => ({ ...n, label }))}
              onDelete={() => void deleteElements({ nodes: [{ id: selectedNode.id }] })}
            />
          ) : selectedEdge ? (
            <EdgeInspector
              key={selectedEdge.id}
              edge={selectedEdge}
              from={nodes.find((n) => n.id === selectedEdge.source)!.data.node}
              to={nodes.find((n) => n.id === selectedEdge.target)!.data.node}
              onChange={(patch) => setEdges((es) => es.map((e) => (e.id === selectedEdge.id ? { ...e, data: { ...e.data!, ...patch } } : e)))}
              onDelete={() => void deleteElements({ edges: [{ id: selectedEdge.id }] })}
            />
          ) : (
            <RunPanel run={run} canCompare={Boolean(before)} stale={stale} running={running} targets={targets} issues={issues} onRun={() => void doRun()} gradedBanner={gradedBanner} onFit={() => void fitView({ padding: canvasPadding(), duration: 300 })} />
          )}
        </aside>
      </div>
      {run && (
        <div id="results" tabIndex={-1}>
          <Results
            run={run}
            design={design}
            targets={targets}
            cursor={seconds[t]?.t}
            onCursor={onCursor}
            compare={before && ((metrics) => <Compare before={before} after={run} others={others} metrics={metrics} targets={targets} fixed={fixed} onChoose={setAgainst} cursor={seconds[t]?.t} onCursor={onCursor} />)}
            extra={critiqueInput ? <Critique input={critiqueInput} /> : undefined}
          />
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </LiveContext.Provider>
  );
}

/** Room around the design: the component rail is on the left, or along the top on a phone. */
const canvasPadding = () =>
  matchMedia("(max-width: 760px)").matches ? ({ top: "90px", bottom: "20px", left: "14px", right: "14px" } as const) : ({ top: "30px", bottom: "30px", left: "96px", right: "30px" } as const);

/** Scrolls to a part of the page and moves the keyboard there too. */
function goTo(id: string): void {
  const el = document.getElementById(id);
  el?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  el?.focus({ preventScroll: true });
}

function RunPanel({
  run,
  canCompare,
  stale,
  running,
  targets,
  issues,
  onRun,
  gradedBanner,
  onFit,
}: {
  run: RunData | null;
  canCompare: boolean;
  stale: boolean;
  running: boolean;
  targets?: Target[];
  issues: ReturnType<typeof validate>;
  onRun: () => void;
  gradedBanner?: (run: RunData) => ReactNode;
  onFit: () => void;
}) {
  const results = run?.grade?.results;
  return (
    <div className="side-inner">
      {run && !stale && (run.grade ? gradedBanner?.(run) : null)}
      {stale && <div className="stale">You changed the design after this run. The numbers below are from the previous version.</div>}
      {targets && (
        <>
          <div className="group-title" style={{ marginTop: 0 }}>
            Targets
          </div>
          <ul className="targets">
            {targets.map((tg, i) => {
              const r = results?.[i];
              const m = METRICS[tg.metric];
              return (
                <li key={i} className={r ? (r.pass ? "pass" : "fail") : ""}>
                  <span className={`mark ${r ? (r.pass ? "pass" : "fail") : "none"}`} role="img" aria-label={r ? (r.pass ? "met" : "missed") : "not run yet"}>
                    {r ? (r.pass ? "✓" : "✗") : "·"}
                  </span>
                  <span title={m.explain}>
                    {m.label} {tg.op === "<=" ? "≤" : "≥"} {m.format(tg.value)}
                  </span>
                  {r && <span className="v">{m.format(r.actual)}</span>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {run && !targets && (
        <ul className="targets">
          {(["p50Ms", "p99Ms", "errorRatePct", "successRps", "costPerMonth"] as const).map((m) => (
            <li key={m}>
              <span>{METRICS[m].label}</span>
              <span className="v">{METRICS[m].format(run.result.summary[m])}</span>
            </li>
          ))}
        </ul>
      )}
      <button className="btn primary big" style={{ width: "100%" }} onClick={onRun} disabled={running}>
        {running ? <span className="spinner" /> : <Icon name="play" size={18} />} {running ? "Running…" : run ? "Run again" : "Run the simulation"}
      </button>
      <p className="muted small" style={{ textAlign: "center", marginTop: 6 }}>
        <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>Enter</kbd>
      </p>
      {run && (
        <a className="btn" style={{ width: "100%", marginBottom: 12 }} href="#" onClick={(e) => {
          e.preventDefault();
          goTo("results");
        }}>
          Charts and explanation ↓
        </a>
      )}
      {run && canCompare && (
        <button className="btn" style={{ width: "100%", marginBottom: 12 }} onClick={() => goTo("compare")}>
          Before and after ↓
        </button>
      )}
      {issues.length > 0 && (
        <>
          <div className="group-title">Check your design</div>
          <div style={{ display: "grid", gap: 6 }}>
            {issues.map((i, k) => (
              <div key={k} className={`issue ${i.level}`}>
                {i.message}
              </div>
            ))}
          </div>
        </>
      )}
      <div className="group-title">How to build</div>
      <ul className="facts muted small">
        <li>Add components from the rail beside the canvas: click, or drag onto the canvas.</li>
        <li>Connect them by dragging from a component's right edge to another's left edge, or select one and use “Connect to”.</li>
        <li>Select a component or connection to change its settings. <kbd>Delete</kbd> removes it.</li>
        <li>After a run, replay it with the timeline under the canvas and watch each component's load.</li>
      </ul>
      <button className="btn ghost small" onClick={onFit}>
        Fit the design to the screen
      </button>
    </div>
  );
}
