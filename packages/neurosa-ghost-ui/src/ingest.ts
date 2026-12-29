import type { Strings } from "./strings";
import type { GhostEdge, GhostMemory } from "./types";

export const MAX_NODES = 200;
export const MAX_BYTES = 1048576;
export const MAX_CONTENT = 20000;

export type ImportFormat = "md" | "json";
export class ImportError extends Error {
  constructor(readonly code: keyof Strings["errors"]) {
    super(code);
  }
}

export function text(value: unknown, limit = 2000): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

export function norm(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ł/g, "l");
}

function isoDate(value: unknown): string {
  const date = new Date(
    typeof value === "string" || typeof value === "number" ? value : Date.now(),
  );
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

type Field =
  | ("id" | "title" | "content" | "source" | "tags" | "createdAt" | "date" | "provenance")
  | ("memories" | "connections" | "a" | "b" | "score");
type Row = Partial<Record<Field, unknown>>;
const isRow = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseMarkdown(raw: string): { rows: Row[]; links: unknown[] } {
  const rows: Row[] = [];
  let title = "";
  let lines: string[] = [];
  const flush = () => {
    const content = lines.join("\n").trim();
    if (content) rows.push({ title: title || firstLine(content), content, source: "Markdown" });
    lines = [];
  };
  let fence = "";
  for (const line of raw.split(/\r?\n/)) {
    // Only the same marker, at least as long and alone on its line, closes a code block.
    const [, marker = "", rest = ""] = /^\s*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (!fence) {
      if (!(marker.startsWith("`") && rest.includes("`"))) fence = marker;
    } else if (marker.startsWith(fence) && !rest.trim()) fence = "";
    const heading = fence ? null : /^#{1,6}\s+(\S.*)$/.exec(line);
    if (heading?.[1] !== undefined) {
      flush();
      title = heading[1].trim();
    } else lines.push(line);
  }
  flush();
  return { rows, links: [] };
}

function parseJson(raw: string): { rows: Row[]; links: unknown[] } {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new ImportError("BAD_JSON");
  }
  const rows: unknown = Array.isArray(value) ? value : isRow(value) ? value.memories : null;
  if (!Array.isArray(rows)) throw new ImportError("BAD_SHAPE");
  if (!rows.every((r): r is Row => isRow(r) && typeof r.content === "string" && !!r.content.trim()))
    throw new ImportError("BAD_CONTENT");
  const links = isRow(value) && Array.isArray(value.connections) ? value.connections : [];
  return { rows, links };
}

const firstLine = (content: string) => (content.split("\n")[0] ?? "").slice(0, 100);
const fingerprint = (m: GhostMemory) => [m.source, m.title, m.content].map(norm).join("\u0000");

export function hasEdge(edges: readonly GhostEdge[], a: string, b: string): boolean {
  return edges.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
}

export interface ImportResult {
  memories: GhostMemory[];
  edges: GhostEdge[];
  dupes: number;
  seq: number;
}

/** Untrusted input to plain strings and numbers. Throws before anything reaches the session. */
export function ingest(
  raw: string,
  format: ImportFormat,
  filename: string,
  session: { memories: readonly GhostMemory[]; edges: readonly GhostEdge[]; seq: number },
  t: Strings,
): ImportResult {
  if (new TextEncoder().encode(raw).length > MAX_BYTES) throw new ImportError("TOO_BIG");
  if (!raw.trim()) throw new ImportError("EMPTY");
  const parsed = format === "json" ? parseJson(raw) : parseMarkdown(raw);
  if (!parsed.rows.length) throw new ImportError("NOTHING");
  if (parsed.rows.length > MAX_NODES) throw new ImportError("TOO_MANY");

  const known = new Map(session.memories.map((m) => [fingerprint(m), m.id]));
  const ids = new Map<string, string>();
  const memories: GhostMemory[] = [];
  let seq = session.seq;
  let dupes = 0;
  for (const row of parsed.rows) {
    const content = text(row.content, MAX_BYTES);
    if (content.length > MAX_CONTENT) throw new ImportError("TOO_LONG");
    const originalId = text(row.id, 100);
    const memory: GhostMemory = {
      id: "i" + String(++seq).padStart(3, "0"),
      title: text(row.title, 160) || firstLine(content),
      content,
      source: text(row.source, 60) || (format === "json" ? "JSON" : "Markdown"),
      tags: Array.isArray(row.tags)
        ? row.tags
            .map((tag) => text(tag, 60))
            .filter(Boolean)
            .slice(0, 20)
        : [],
      createdAt: isoDate(row.createdAt ?? row.date),
      origin: "imported",
      provenance: t.importProvenance(
        format.toUpperCase(),
        text(filename, 180) || t.pasted,
        originalId,
        text(row.provenance, 240),
      ),
    };
    const print = fingerprint(memory);
    const existing = known.get(print);
    if (existing !== undefined) dupes++;
    else {
      known.set(print, memory.id);
      memories.push(memory);
    }
    if (typeof row.id === "string") ids.set(row.id, existing ?? memory.id);
  }
  if (session.memories.length + memories.length > MAX_NODES) throw new ImportError("SESSION_FULL");

  const edges: GhostEdge[] = [];
  const present = new Set(session.edges.flatMap((e) => [`${e.a} ${e.b}`, `${e.b} ${e.a}`]));
  for (const link of parsed.links) {
    if (!isRow(link) || typeof link.a !== "string" || typeof link.b !== "string") continue;
    const a = ids.get(link.a);
    const b = ids.get(link.b);
    if (!a || !b || a === b || present.has(`${a} ${b}`)) continue;
    present.add(`${a} ${b}`).add(`${b} ${a}`);
    const score = typeof link.score === "number" && Number.isFinite(link.score) ? link.score : null;
    edges.push({
      a,
      b,
      kind: "sim",
      score: score === null ? null : Math.max(0, Math.min(100, score)),
    });
  }
  return { memories, edges, dupes, seq };
}

function tokens(m: GhostMemory): Set<string> {
  return new Set(
    norm([m.title, m.content, ...m.tags].join(" "))
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 4),
  );
}

const percent = (both: number, union: number) => Math.round((both / Math.max(1, union)) * 100);

export function similarity(a: GhostMemory, b: GhostMemory): { score: number; words: string[] } {
  const x = tokens(a);
  const y = tokens(b);
  const both = [...x].filter((word) => y.has(word));
  const union = x.size + y.size - both.length;
  return { score: percent(both.length, union), words: both.slice(0, 8) };
}

/** The strongest pairs, best first. An index of shared words keeps 200 long memories fast. */
export function strongestPairs(
  items: readonly GhostMemory[],
  skip: (a: string, b: string) => boolean,
  limit: number,
): [string, string][] {
  const n = items.length;
  const sizes: number[] = [];
  const index = new Map<string, number[]>();
  items.forEach((item, i) => {
    const words = tokens(item);
    sizes.push(words.size);
    for (const word of words) {
      const holders = index.get(word);
      if (holders) holders.push(i);
      else index.set(word, [i]);
    }
  });
  const shared = new Uint32Array(n * n);
  for (const holders of index.values())
    for (let p = 0; p < holders.length; p++) {
      const row = (holders[p] ?? 0) * n;
      for (let q = p + 1; q < holders.length; q++) {
        const cell = row + (holders[q] ?? 0);
        shared[cell] = (shared[cell] ?? 0) + 1;
      }
    }
  const pairs: { a: string; b: string; score: number }[] = [];
  items.forEach((x, i) => {
    items.slice(i + 1).forEach((y, k) => {
      const j = i + 1 + k;
      const both = shared[i * n + j] ?? 0;
      const score = percent(both, (sizes[i] ?? 0) + (sizes[j] ?? 0) - both);
      if (score > 0 && !skip(x.id, y.id)) pairs.push({ a: x.id, b: y.id, score });
    });
  });
  return pairs
    .sort((p, q) => q.score - p.score)
    .slice(0, limit)
    .map((p) => [p.a, p.b]);
}

export function matches(m: GhostMemory, query: string): boolean {
  const q = norm(query.trim());
  return !q || norm([m.title, m.content, m.source, m.provenance, ...m.tags].join(" ")).includes(q);
}
