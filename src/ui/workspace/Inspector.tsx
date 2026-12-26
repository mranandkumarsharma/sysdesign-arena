import { useEffect, useState } from "react";
import { COMPONENTS, type ParamSpec } from "../../engine/components";
import type { FixedParams } from "../../engine/sim";
import type { DesignNode, EdgeKind, ParamValue } from "../../engine/types";
import { Chip, Icon } from "../components/Icon";
import { effectiveParams } from "../format";
import type { FlowEdge } from "./flow";

function NumberField({ spec, value, disabled, onCommit }: { spec: ParamSpec; value: number; disabled: boolean; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const clamp = (x: number) => {
    let v = x;
    if (spec.min !== undefined) v = Math.max(spec.min, v);
    if (spec.max !== undefined) v = Math.min(spec.max, v);
    return spec.kind === "int" ? Math.round(v) : v;
  };
  const commit = () => {
    const x = Number(text);
    if (text.trim() === "" || !Number.isFinite(x)) return setText(String(value));
    const v = clamp(x);
    setText(String(v));
    if (v !== value) onCommit(v);
  };
  return (
    <div className="unit-input">
      <input
        id={`f-${spec.key}`}
        type="number"
        inputMode="decimal"
        value={text}
        min={spec.min}
        max={spec.max}
        step={spec.step ?? (spec.kind === "int" ? 1 : "any")}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          const x = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(x) && x === clamp(x) && x !== value) onCommit(x);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
      {spec.unit && <span>{spec.unit}</span>}
    </div>
  );
}

export interface ConnectionInfo {
  /** Components this one sends requests to. */
  outgoing: { edgeId: string; label: string; detail: string }[];
  /** Components it could connect to. */
  candidates: { id: string; label: string }[];
  onConnect: (toId: string) => void;
  onSelectEdge: (edgeId: string) => void;
}

export function NodeInspector({
  node,
  fixed,
  connections,
  onChange,
  onLabel,
  onDelete,
}: {
  node: DesignNode;
  fixed: FixedParams;
  connections: ConnectionInfo;
  onChange: (key: string, value: ParamValue) => void;
  onLabel: (label: string) => void;
  onDelete: () => void;
}) {
  const spec = COMPONENTS[node.type];
  const eff = effectiveParams(node, fixed);
  const fixedKeys = new Set(Object.keys(fixed[node.type] ?? {}));
  const autoscale = Boolean(eff.autoscale);
  const autoKeys = new Set(["minInstances", "maxInstances", "targetUtil", "scaleDelayS"]);
  const resilience = new Set(["callTimeoutMs", "circuitBreaker"]);
  const groups: { title?: string; specs: ParamSpec[] }[] = [
    { specs: spec.params.filter((p) => !autoKeys.has(p.key) && !resilience.has(p.key) && p.key !== "autoscale" && (p.key !== "replayWorkers" || Number(eff.replicas) > 0)) },
    { title: "Resilience", specs: spec.params.filter((p) => resilience.has(p.key)) },
    { title: "Autoscaling", specs: spec.params.filter((p) => p.key === "autoscale" || (autoscale && autoKeys.has(p.key))) },
  ].filter((g) => g.specs.length);

  return (
    <div className="side-inner inspector">
      <h3>
        <Chip type={node.type} size={26} />
        {spec.label}
      </h3>
      <div className="explain">{spec.explain}</div>
      <div className="field">
        <label htmlFor="f-label">Name</label>
        <input id="f-label" type="text" value={node.label ?? ""} maxLength={40} placeholder={spec.label} onChange={(e) => onLabel(e.target.value)} />
      </div>
      {groups.map((g, gi) => (
        <div key={gi}>
          {g.title && <div className="group-title">{g.title}</div>}
          {g.specs.map((p) => {
            const isFixed = fixedKeys.has(p.key);
            const label = p.key === "instances" && autoscale ? "Starting instances" : p.label;
            return (
              <div className="field" key={p.key}>
                {p.kind === "bool" ? (
                  <label className="switch" style={{ justifyContent: "flex-start" }}>
                    <input type="checkbox" checked={Boolean(eff[p.key])} disabled={isFixed} onChange={(e) => onChange(p.key, e.target.checked)} />
                    {label}
                    {isFixed && <FixedNote />}
                  </label>
                ) : (
                  <>
                    <label htmlFor={`f-${p.key}`}>
                      <span>{label}</span>
                      {isFixed && <FixedNote />}
                    </label>
                    {p.kind === "select" ? (
                      <select id={`f-${p.key}`} value={String(eff[p.key])} disabled={isFixed} onChange={(e) => onChange(p.key, e.target.value)}>
                        {p.options?.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <NumberField spec={p} value={Number(eff[p.key])} disabled={isFixed} onCommit={(v) => onChange(p.key, v)} />
                    )}
                  </>
                )}
                <div className="help">{p.help}</div>
              </div>
            );
          })}
        </div>
      ))}
      {spec.canHaveChildren && (
        <>
          <div className="group-title">Sends requests to</div>
          {connections.outgoing.length === 0 && <p className="muted small">Nothing yet.</p>}
          <ul className="events-list" style={{ marginBottom: 8 }}>
            {connections.outgoing.map((o) => (
              <li key={o.edgeId}>
                <button className="btn ghost small" style={{ padding: "2px 6px", minHeight: 26 }} onClick={() => connections.onSelectEdge(o.edgeId)}>
                  {o.label}
                </button>
                <span className="muted small" style={{ alignSelf: "center" }}>
                  {o.detail}
                </span>
              </li>
            ))}
          </ul>
          {connections.candidates.length > 0 && (
            <div className="field">
              <label htmlFor="f-connect">Connect to</label>
              <select
                id="f-connect"
                value=""
                onChange={(e) => {
                  if (e.target.value) connections.onConnect(e.target.value);
                }}
              >
                <option value="">Choose a component…</option>
                {connections.candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </>
      )}
      {node.type !== "client" && (
        <button className="btn danger" onClick={onDelete} style={{ marginTop: 6 }}>
          <Icon name="trash" /> Remove {spec.label.toLowerCase()}
        </button>
      )}
    </div>
  );
}

function FixedNote() {
  return (
    <span className="fixed-note" title="This is a fact of the problem, not a design choice">
      <Icon name="lock" size={11} /> set by the problem
    </span>
  );
}

export function EdgeInspector({
  edge,
  from,
  to,
  onChange,
  onDelete,
}: {
  edge: FlowEdge;
  from: DesignNode;
  to: DesignNode;
  onChange: (patch: Partial<{ kind: EdgeKind; optional: boolean }>) => void;
  onDelete: () => void;
}) {
  const kind = edge.data?.kind ?? "all";
  const canOptional = (from.type === "service" || from.type === "worker") && to.type !== "queue";
  const name = (n: DesignNode) => n.label || COMPONENTS[n.type].label;
  return (
    <div className="side-inner inspector">
      <h3>Connection</h3>
      <p className="muted small" style={{ marginTop: -4 }}>
        {name(from)} → {name(to)}
      </p>
      <div className="field">
        <label htmlFor="f-kind">Carries</label>
        <select id="f-kind" value={kind} onChange={(e) => onChange({ kind: e.target.value as EdgeKind })}>
          <option value="all">All requests</option>
          <option value="reads">Reads only</option>
          <option value="writes">Writes only</option>
        </select>
        <div className="help">
          {from.type === "service" || from.type === "worker"
            ? "An app server calls everything it is connected to that matches the request: for example reads to a cache, writes to a queue."
            : "Requests are split evenly between connections that carry them."}
        </div>
      </div>
      {to.type === "queue" && (
        <div className="notice" style={{ marginBottom: 12 }}>
          Asynchronous: the caller only waits for the queue to accept the message (a few ms). The work happens later, when a worker picks it up.
        </div>
      )}
      {canOptional && (
        <div className="field">
          <label className="switch" style={{ justifyContent: "flex-start" }}>
            <input type="checkbox" checked={Boolean(edge.data?.optional)} onChange={(e) => onChange({ optional: e.target.checked })} />
            Optional call
          </label>
          <div className="help">If this call fails or times out, the request still succeeds without it (graceful degradation). Combine with a call timeout so a slow dependency cannot hold threads.</div>
        </div>
      )}
      <button className="btn danger" onClick={onDelete}>
        <Icon name="trash" /> Remove connection
      </button>
    </div>
  );
}
