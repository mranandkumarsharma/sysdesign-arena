// Designs travel inside the link itself: compressed JSON, no server involved.
import type { Design, Scenario } from "../engine/types";

function toB64url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** Strips a design to what matters, so links stay short. */
function slim(d: Design): unknown {
  return {
    n: d.nodes.map((n) => [n.id, n.type, n.label ?? "", n.params, n.position ? [Math.round(n.position.x), Math.round(n.position.y)] : null]),
    e: d.edges.map((e) => [e.from, e.to, e.kind ?? "all", e.async ? 1 : 0, e.optional ? 1 : 0]),
  };
}

function unslim(v: unknown): Design {
  const o = v as { n: [string, string, string, Record<string, unknown>, [number, number] | null][]; e: [string, string, string, number, number][] };
  if (!o || !Array.isArray(o.n) || !Array.isArray(o.e)) throw new Error("not a design");
  return {
    nodes: o.n.map(([id, type, label, params, pos]) => ({
      id: String(id),
      type: type as Design["nodes"][number]["type"],
      label: label || undefined,
      params: (params ?? {}) as Design["nodes"][number]["params"],
      position: pos ? { x: Number(pos[0]), y: Number(pos[1]) } : undefined,
    })),
    edges: o.e.map(([from, to, kind, async, optional], i) => ({
      id: `e${i}-${from}-${to}`,
      from: String(from),
      to: String(to),
      kind: (kind === "reads" || kind === "writes" ? kind : "all") as "all" | "reads" | "writes",
      async: async ? true : undefined,
      optional: optional ? true : undefined,
    })),
  };
}

export async function encodeShare(design: Design, scenario?: Scenario): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify({ d: slim(design), s: scenario }));
  if (typeof CompressionStream === "function") return "z" + toB64url(await pipe(json, new CompressionStream("deflate-raw")));
  return "j" + toB64url(json);
}

export async function decodeShare(text: string): Promise<{ design: Design; scenario?: Scenario }> {
  const kind = text[0];
  let bytes = fromB64url(text.slice(1));
  if (kind === "z") bytes = await pipe(bytes, new DecompressionStream("deflate-raw"));
  else if (kind !== "j") throw new Error("Unknown link format.");
  const v = JSON.parse(new TextDecoder().decode(bytes)) as { d: unknown; s?: Scenario };
  return { design: unslim(v.d), scenario: v.s };
}
