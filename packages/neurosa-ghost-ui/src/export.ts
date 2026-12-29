import { MAX_BYTES } from "./ingest";
import type { GhostEdge, GhostMemory } from "./types";

interface Snapshot {
  memories: readonly GhostMemory[];
  connections: readonly GhostEdge[];
  history: readonly unknown[];
}
interface Part {
  memories: GhostMemory[];
  connections: GhostEdge[];
  history: unknown[];
  ids: Set<string>;
  size: number;
}

const bytes = (value: string) => new TextEncoder().encode(value).length;
/** Size of one row inside an indented array, with its indentation, comma and line break. */
const rowSize = (row: unknown) => bytes(JSON.stringify(row, null, 2).replace(/\n/g, "\n    ")) + 6;

/**
 * One file, or several when the session exceeds the import limit. Every file can be imported
 * on its own and in any order. A relation between memories of different files gets a file that
 * repeats both memories: the import skips the repeated ones and keeps the relation.
 */
export function exportFiles(snapshot: Snapshot): string[] {
  const whole = JSON.stringify(snapshot, null, 2);
  if (bytes(whole) <= MAX_BYTES) return [whole];

  const empty = { memories: [], connections: [], history: [] };
  const base = bytes(JSON.stringify({ ...snapshot, part: 99999, parts: 99999, ...empty }, null, 2));
  const parts: Part[] = [];
  const open = (): Part => {
    const part = { ...structuredClone(empty), ids: new Set<string>(), size: base + 100 };
    parts.push(part);
    return part;
  };
  const sizes = new Map(snapshot.memories.map((m) => [m.id, rowSize(m)]));
  const byId = new Map(snapshot.memories.map((m) => [m.id, m]));
  const missing = (part: Part, ids: readonly string[]) => ids.filter((id) => !part.ids.has(id));
  const cost = (part: Part, ids: readonly string[]) =>
    missing(part, ids).reduce((sum, id) => sum + (sizes.get(id) ?? 0), 0);
  /** Picks a part with room for the row and the memories it needs, or opens one. */
  const place = (candidates: readonly Part[], ids: readonly string[], size: number): Part => {
    const part = candidates.find((p) => p.size + cost(p, ids) + size <= MAX_BYTES) ?? open();
    part.size += cost(part, ids) + size;
    for (const id of missing(part, ids)) {
      const memory = byId.get(id);
      if (memory) part.memories.push(memory);
      part.ids.add(id);
    }
    return part;
  };

  for (const m of snapshot.memories) place(parts.slice(-1), [m.id], 0);
  const homes = parts.length;
  const home = new Map(parts.flatMap((p, i) => [...p.ids].map((id) => [id, i] as const)));
  const key = (e: GhostEdge) => {
    const [a = 0, b = 0] = [home.get(e.a), home.get(e.b)];
    return Math.min(a, b) * homes + Math.max(a, b);
  };
  // Neighbouring relations share files, so few memories are repeated.
  for (const edge of [...snapshot.connections].sort((x, y) => key(x) - key(y))) {
    const ids = [edge.a, edge.b];
    const complete = parts.filter((p) => !missing(p, ids).length);
    place([...complete, ...parts.slice(homes)], ids, rowSize(edge)).connections.push(edge);
  }
  // Every file needs a memory, because an import without one is rejected.
  const first = snapshot.memories.slice(0, 1).map((m) => m.id);
  for (const event of snapshot.history) {
    const size = rowSize(event);
    const room = parts.find((p) => p.size + size <= MAX_BYTES);
    place(room ? [room] : [], room ? [] : first, size).history.push(event);
  }

  return parts.map(({ memories, connections, history }, i) =>
    JSON.stringify(
      { ...snapshot, part: i + 1, parts: parts.length, memories, connections, history },
      null,
      2,
    ),
  );
}
