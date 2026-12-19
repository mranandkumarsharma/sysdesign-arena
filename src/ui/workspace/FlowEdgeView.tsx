import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from "@xyflow/react";
import { memo, useContext } from "react";
import { fmtRate } from "../format";
import { LiveContext, type FlowEdge } from "./flow";

function FlowEdgeImpl(props: EdgeProps<FlowEdge>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd } = props;
  const { second } = useContext(LiveContext);
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const rate = second?.edges[id];
  const parts: string[] = [];
  if (data?.kind === "reads") parts.push("reads");
  if (data?.kind === "writes") parts.push("writes");
  if (data?.async) parts.push("async");
  if (data?.optional) parts.push("optional");
  if (rate !== undefined) parts.push(rate > 0 ? fmtRate(rate) : "idle");
  const width = rate !== undefined && rate > 0 ? Math.min(3.6, 1.3 + Math.log10(rate + 1) * 0.5) : 1.6;
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={{
          stroke: selected ? "var(--accent)" : "var(--ink-3)",
          strokeWidth: selected ? width + 0.6 : width,
          strokeDasharray: data?.async ? "7 5" : data?.optional ? "2 4" : undefined,
        }}
        interactionWidth={18}
      />
      {parts.length > 0 && (
        <EdgeLabelRenderer>
          <div className={`edge-label nodrag nopan${selected ? " selected" : ""}`} style={{ transform: `translate(-50%, -100%) translate(${lx}px, ${ly - 3}px)` }}>
            {parts.join(" · ")}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const FlowEdgeView = memo(FlowEdgeImpl);
