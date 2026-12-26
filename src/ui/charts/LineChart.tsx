// A small SVG line chart: one y axis, recessive grid, 2px lines, a hover
// crosshair with a tooltip, event markers, an optional reference line, and a
// table view for anyone who prefers numbers.

import { useEffect, useMemo, useRef, useState } from "react";
import { fmtTime } from "../format";

export interface Series {
  name: string;
  /** CSS colour, normally a categorical slot such as var(--s1). */
  color: string;
  /** Drawn dotted, for a series that is only there for comparison. */
  dotted?: boolean;
  values: number[];
}

interface Props {
  title: string;
  subtitle?: string;
  xs: number[];
  series: Series[];
  format: (v: number) => string;
  events?: { t: number; text: string }[];
  reference?: { y: number; label: string };
  /** Highest value shown; larger values are clipped at the top. */
  yCap?: number;
  cursor?: number;
  onCursor?: (t: number | null) => void;
  height?: number;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export function LineChart({ title, subtitle, xs, series, format, events = [], reference, yCap, cursor, onCursor, height = 190 }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(240, el.clientWidth)));
    ro.observe(el);
    setWidth(Math.max(240, el.clientWidth));
    return () => ro.disconnect();
  }, []);

  const pad = { l: 52, r: 14, t: 10, b: 24 };
  const w = width - pad.l - pad.r;
  const h = height - pad.t - pad.b;
  const xMax = xs.length ? xs[xs.length - 1] : 1;
  const xMin = xs.length ? Math.min(0, xs[0]) : 0;
  const rawMax = Math.max(reference ? reference.y * 1.1 : 0, ...series.flatMap((s) => s.values));
  const yMax = niceMax(yCap !== undefined ? Math.min(yCap, rawMax) : rawMax);
  const clipped = yCap !== undefined && rawMax > yCap;
  const x = (t: number) => pad.l + ((t - xMin) / Math.max(1e-9, xMax - xMin)) * w;
  const y = (v: number) => pad.t + h - (Math.min(v, yMax) / yMax) * h;

  const paths = useMemo(
    () =>
      series.map((s) => {
        let d = "";
        s.values.forEach((v, i) => {
          d += `${i ? "L" : "M"}${x(xs[i]).toFixed(1)},${y(v).toFixed(1)}`;
        });
        return d;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, xs, width, yMax, height],
  );

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax);
  const xStep = xMax > 400 ? 120 : 60;
  const xTicks: number[] = [];
  for (let t = 0; t <= xMax; t += xStep) xTicks.push(t);

  const idxAt = (clientX: number) => {
    const rect = wrap.current!.getBoundingClientRect();
    const t = xMin + ((clientX - rect.left - pad.l) / w) * (xMax - xMin);
    let best = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - t) < Math.abs(xs[best] - t)) best = i;
    return best;
  };

  const shown = hover ?? (cursor !== undefined ? xs.findIndex((t) => t >= cursor) : -1);
  const tipEvents = hover !== null ? events.filter((e) => Math.abs(e.t - xs[hover]) <= 3) : [];

  return (
    <div className="card chart-card">
      <div className="chart-head">
        <h3>{title}</h3>
        {subtitle && <span className="sub">{subtitle}</span>}
        <button className="btn ghost" onClick={() => setTable(!table)} aria-pressed={table}>
          {table ? "Chart" : "Table"}
        </button>
      </div>
      {series.length > 1 && (
        <div className="legend">
          {series.map((s) => (
            <span key={s.name}>
              <i className={s.dotted ? "dots" : undefined} style={{ background: s.dotted ? undefined : s.color }} />
              {s.name}
            </span>
          ))}
          {reference && (
            <span>
              <i className="dash" />
              {reference.label}
            </span>
          )}
        </div>
      )}
      {table ? (
        <div className="table-scroll" role="region" aria-label={`${title}, as a table`} tabIndex={0}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                {series.map((s) => (
                  <th key={s.name}>{s.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {xs.map((t, i) =>
                i % 5 === 4 || i === 0 ? (
                  <tr key={t}>
                    <td>{fmtTime(t)}</td>
                    {series.map((s) => (
                      <td key={s.name}>{format(s.values[i])}</td>
                    ))}
                  </tr>
                ) : null,
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className="chart"
          ref={wrap}
          style={{ position: "relative" }}
          onMouseMove={(e) => {
            if (!xs.length) return;
            const i = idxAt(e.clientX);
            setHover(i);
            onCursor?.(xs[i]);
          }}
          onMouseLeave={() => {
            setHover(null);
            onCursor?.(null);
          }}
        >
          <svg height={height} role="img" aria-label={`${title}${series.length ? `: ${series.map((s) => s.name).join(", ")} over time` : ""}`}>
            {yTicks.map((v) => (
              <g key={v}>
                <line x1={pad.l} x2={pad.l + w} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--axis)" : "var(--grid)"} strokeWidth={1} />
                <text className="tick" x={pad.l - 6} y={y(v) + 3.5} textAnchor="end">
                  {format(v)}
                </text>
              </g>
            ))}
            {xTicks.map((t) => (
              <text key={t} className="tick" x={x(t)} y={height - 6} textAnchor="middle">
                {fmtTime(t)}
              </text>
            ))}
            {events.map((e, i) => (
              <line key={i} x1={x(e.t)} x2={x(e.t)} y1={pad.t} y2={pad.t + h} stroke="var(--ink-3)" strokeWidth={1} strokeDasharray="2 3" opacity={0.7} />
            ))}
            {reference && (
              <g>
                <line x1={pad.l} x2={pad.l + w} y1={y(reference.y)} y2={y(reference.y)} stroke="var(--ink-3)" strokeWidth={1.2} strokeDasharray="5 4" />
                {series.length <= 1 && (
                  <text className="tick" x={pad.l + w} y={y(reference.y) - 4} textAnchor="end">
                    {reference.label}
                  </text>
                )}
              </g>
            )}
            {paths.map((d, i) => (
              <path key={series[i].name} d={d} fill="none" stroke={series[i].color} strokeWidth={2} strokeDasharray={series[i].dotted ? "0.1 4.5" : undefined} strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {shown >= 0 && shown < xs.length && (
              <g>
                <line x1={x(xs[shown])} x2={x(xs[shown])} y1={pad.t} y2={pad.t + h} stroke="var(--ink-2)" strokeWidth={1} />
                {series.map((s) => (
                  <circle key={s.name} cx={x(xs[shown])} cy={y(s.values[shown])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                ))}
              </g>
            )}
          </svg>
          {hover !== null && (
            <div className="chart-tip" style={{ left: Math.min(x(xs[hover]) + 12, width - 190), top: 8 }}>
              <div style={{ fontWeight: 650, marginBottom: 3 }}>{fmtTime(xs[hover])}</div>
              {series.map((s) => (
                <div className="row" key={s.name}>
                  <span>
                    <i style={{ background: s.color }} />
                    {s.name}
                  </span>
                  <b>{format(s.values[hover])}</b>
                </div>
              ))}
              {tipEvents.map((e, i) => (
                <div className="ev" key={i}>
                  {e.text}
                </div>
              ))}
            </div>
          )}
          {clipped && <div className="sub small muted">Values above {format(yMax)} are drawn at the top.</div>}
        </div>
      )}
    </div>
  );
}
