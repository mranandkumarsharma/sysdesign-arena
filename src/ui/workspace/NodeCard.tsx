import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo, useContext } from "react";
import { COMPONENTS } from "../../engine/components";
import { Chip, Icon } from "../components/Icon";
import { fmtCount, fmtInt, fmtMs, pressureStatus, summarise } from "../format";
import { LiveContext, type CompNode } from "./flow";

function NodeCardImpl({ id, data, selected }: NodeProps<CompNode>) {
  const { second, fixed, errorIds } = useContext(LiveContext);
  const node = data.node;
  const spec = COMPONENTS[node.type];
  const live = second?.nodes[id];
  const st = pressureStatus(live);
  const showMeter = live && node.type !== "client" && node.type !== "cdn" && node.type !== "objectStorage";
  const pct = live ? Math.min(100, Math.round(live.pressure * 100)) : 0;
  const locked = Boolean(fixed[node.type] && Object.keys(fixed[node.type]!).length);

  return (
    <div className={`node node-${node.type} status-${st.status}${selected ? " selected" : ""}${live && node.type !== "client" ? " live-on" : ""}${errorIds.has(id) ? " has-error" : ""}`} aria-label={`${node.label ?? spec.label}, ${spec.label}`}>
      {node.type !== "client" && <Handle type="target" position={Position.Left} aria-label="Connect into" />}
      <div className="head">
        <Chip type={node.type} />
        <div style={{ minWidth: 0 }}>
          <div className="title">{node.label || spec.label}</div>
          {node.label && node.label !== spec.label && <div className="kind">{spec.label}</div>}
        </div>
        {locked && (
          <span className="lock" title="Some settings are fixed by the problem">
            <Icon name="lock" size={12} />
          </span>
        )}
      </div>
      <div className="sub">{summarise(node, fixed)}</div>
      {live && node.type !== "client" && (
        <div className="live">
          {showMeter && (
            <>
              <div className="live-row">
                <span>
                  <span className="st-dot" />
                  <span className="st-label">{st.label}</span>
                </span>
                <span>{live.down ? "" : `${live.pressure >= 9.99 ? ">999" : Math.round(live.pressure * 100)}% load`}</span>
              </div>
              <div className="meter" role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Load">
                <div style={{ width: `${pct}%`, background: "var(--st)" }} />
              </div>
            </>
          )}
          {(live.instances !== undefined || (live.backlog ?? 0) > 0 || live.hitRatio !== undefined || (live.lagS ?? 0) >= 0.1 || live.dropsPerS > 0) && (
            <div className="live-row muted">
              {live.instances !== undefined && <span>{live.instances} running</span>}
              {live.hitRatio !== undefined && <span>{Math.round(live.hitRatio * 100)}% hits</span>}
              {(live.lagS ?? 0) >= 0.1 && <span>replicas {fmtMs(live.lagS! * 1000)} behind</span>}
              {(live.backlog ?? 0) > 0 && <span>{fmtCount(live.backlog!)} waiting</span>}
              {live.dropsPerS > 0 && <span style={{ color: "var(--critical-ink)" }}>{fmtInt(live.dropsPerS)}/s refused</span>}
            </div>
          )}
        </div>
      )}
      {spec.canHaveChildren && <Handle type="source" position={Position.Right} aria-label="Connect from" />}
    </div>
  );
}

export const NodeCard = memo(NodeCardImpl);
