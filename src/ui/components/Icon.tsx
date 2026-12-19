import type { NodeType } from "../../engine/types";

const paths: Record<NodeType | "lock" | "play" | "pause" | "share" | "reset" | "trash" | "panel" | "sun" | "moon" | "spark" | "check" | "x", string> = {
  client: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14c2 .8 3.5 3 3.5 6",
  cdn: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-9-9h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z",
  loadBalancer: "M4 12h6m0 0 9-6m-9 6 9 6m-9-6h9M4 12a2 2 0 1 0 0 .01",
  rateLimiter: "M4 5h16l-6 7v6l-4 2v-8L4 5Z",
  service: "M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01M12 7h4M12 17h4",
  cache: "M13 2 4 14h7l-1 8 9-12h-7l1-8Z",
  database: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3Zm-8 3v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  queue: "M3 6h12M3 12h12M3 18h12M19 6v12m0 0-2.5-2.5M19 18l2.5-2.5",
  worker: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-1.6 1.6 1-2 3.4-1.8-.7a7 7 0 0 1-2 1.2L15 21h-4l-.3-1.9a7 7 0 0 1-2-1.2l-1.8.7-2-3.4 1.6-1a7 7 0 0 1 0-2.4l-1.6-1 2-3.4 1.8.7a7 7 0 0 1 2-1.2L11 3h4l.3 1.9a7 7 0 0 1 2 1.2l1.8-.7 2 3.4-1.6 1a7 7 0 0 1 0 2.4Z",
  externalApi: "M9 7V3M15 7V3M6 7h12v4a6 6 0 0 1-12 0V7Zm6 10v4",
  objectStorage: "M4 7h16l-1.5 13h-13L4 7Zm-1-3h18v3H3V4Zm6 8h6",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5V11Z",
  play: "M7 4v16l13-8L7 4Z",
  pause: "M7 4h4v16H7zM13 4h4v16h-4z",
  share: "M8.6 13.5 15.4 17.5M15.4 6.5 8.6 10.5M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm12 7a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  reset: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5",
  trash: "M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3",
  panel: "M3 4h18v16H3zM9 4v16",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z",
  check: "M5 12.5 10 17 19 7",
  x: "M6 6l12 12M18 6 6 18",
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 16, title }: { name: IconName; size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? "img" : undefined}>
      {title && <title>{title}</title>}
      <path d={paths[name]} />
    </svg>
  );
}

export const CATEGORY_COLOR: Record<NodeType, string> = {
  client: "var(--cat-client)",
  cdn: "var(--cat-edge)",
  loadBalancer: "var(--cat-edge)",
  rateLimiter: "var(--cat-edge)",
  service: "var(--cat-compute)",
  worker: "var(--cat-compute)",
  cache: "var(--cat-cache)",
  database: "var(--cat-data)",
  objectStorage: "var(--cat-data)",
  queue: "var(--cat-async)",
  externalApi: "var(--cat-external)",
};

export function Chip({ type, size = 28 }: { type: NodeType; size?: number }) {
  return (
    <span className="chip" style={{ background: CATEGORY_COLOR[type], width: size, height: size, borderRadius: size / 4, display: "inline-grid", placeItems: "center", color: "#fff", flex: "none" }}>
      <Icon name={type} size={Math.round(size * 0.58)} />
    </span>
  );
}
