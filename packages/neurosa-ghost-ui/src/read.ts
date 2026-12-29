import type { GhostEdge, GhostMemory, GhostView } from "./types";
import { MAX_CONTENT, MAX_NODES, text } from "./ingest";
import type { Strings } from "./strings";

/**
 * Memory Read Adapter: GET requests only. `readBrainMemory` runs where the credential
 * lives (local bridge, or the tab that holds an operator token). The plugin backend
 * returns the same snapshot from Python.
 */
export const READ_SCHEMA = "neurosa.ghost-read.v1";

export class GhostReadError extends Error {
  constructor(
    readonly state: "offline" | "blocked",
    readonly code: string,
  ) {
    super(code);
  }
}

/** Denials are BLOCKED. Everything that is not an answer from the Brain API is OFFLINE. */
export function readFailure(status: number): GhostReadError {
  return [400, 401, 403, 409, 423, 429].includes(status)
    ? new GhostReadError("blocked", `HTTP_${String(status)}`)
    : new GhostReadError("offline", status === 0 ? "UNAVAILABLE" : `HTTP_${String(status)}`);
}

export interface GhostReadDocument {
  documentId: string;
  title: string;
  content: string;
  tags: string[];
  path: string;
  sourceType: string;
  revision: number;
  updatedAt: string;
  links: string[];
}
export interface GhostReadSnapshot {
  schema: typeof READ_SCHEMA;
  brainId: string;
  projectId: string | null;
  total: number;
  documents: GhostReadDocument[];
}

type Get = (path: string) => Promise<unknown>;
type Field =
  | ("brainId" | "documents" | "schema" | "total" | "projectId" | "resolvedDocumentId")
  | ("documentId" | "title" | "content" | "tags" | "path" | "sourceType" | "revision")
  | ("updatedAt" | "links" | "archived" | "deletedAt" | "documentIds");
const record = (value: unknown): Partial<Record<Field, unknown>> => {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new GhostReadError("offline", "BAD_RESPONSE");
  return value;
};

async function listActive(get: Get) {
  const list = record(await get("documents")).documents;
  if (!Array.isArray(list)) throw new GhostReadError("offline", "BAD_RESPONSE");
  return list
    .map(record)
    .filter((d) => d.archived !== true && d.deletedAt === null && typeof d.documentId === "string");
}

/**
 * Checks the same access as the snapshot. `brain/status` alone would still answer after the
 * project grant or `memory:read` is withdrawn. The ids show what may still be displayed.
 */
export async function probeBrainMemory(get: Get, projectId: string | null = null) {
  if (projectId !== null) await get(`projects/${encodeURIComponent(projectId)}/state`);
  return { documentIds: (await listActive(get)).map((d) => d.documentId as string) };
}

/** Whether every displayed memory is still in the answer of `probeBrainMemory`. */
export function stillReadable(probe: unknown, memories: readonly GhostMemory[]): boolean {
  const ids = record(probe).documentIds;
  if (!Array.isArray(ids)) throw new GhostReadError("offline", "BAD_RESPONSE");
  const readable = new Set<unknown>(ids);
  return memories.every((m) => readable.has(m.id));
}

/** Reserved name. A credential that may read it is not limited to the user's own project. */
const PROBE_PROJECT = "ghost-isolation-probe";

export async function readBrainMemory(
  get: Get,
  projectId: string | null = null,
): Promise<GhostReadSnapshot> {
  // Fail closed: an unrestricted token would mix projects in one graph.
  let isolated = false;
  try {
    await get(`projects/${PROBE_PROJECT}/state`);
  } catch (error) {
    if (!(error instanceof GhostReadError) || error.code !== "HTTP_403") throw error;
    isolated = true;
  }
  if (!isolated) throw new GhostReadError("blocked", "UNSCOPED_TOKEN");
  if (projectId !== null) await get(`projects/${encodeURIComponent(projectId)}/state`);

  const status = record(await get("brain/status"));
  if (typeof status.brainId !== "string") throw new GhostReadError("offline", "BAD_RESPONSE");
  const active = (await listActive(get)).sort((a, b) =>
    text(b.updatedAt).localeCompare(text(a.updatedAt)),
  );

  const queue = active.slice(0, MAX_NODES).map((d) => d.documentId as string);
  const documents = new Array<GhostReadDocument>(queue.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < queue.length; i = next++) {
      const d = record(await get("documents/" + encodeURIComponent(queue[i] ?? "")));
      documents[i] = {
        documentId: queue[i] ?? "",
        title: text(d.title, 500),
        content: typeof d.content === "string" ? d.content.slice(0, MAX_CONTENT + 1) : "",
        tags: Array.isArray(d.tags) ? d.tags.filter((t) => typeof t === "string") : [],
        path: text(d.path, 500),
        sourceType: text(d.sourceType, 60),
        revision: typeof d.revision === "number" ? d.revision : 0,
        updatedAt: text(d.updatedAt, 40),
        links: (Array.isArray(d.links) ? d.links : [])
          .map((l) => record(l).resolvedDocumentId)
          .filter((id) => typeof id === "string"),
      };
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return {
    schema: READ_SCHEMA,
    brainId: status.brainId,
    projectId,
    total: active.length,
    documents,
  };
}

/** Validates a snapshot from any transport and turns it into the view the Lab draws. */
export function snapshotView(value: unknown, t: Strings): GhostView {
  const snapshot = record(value);
  if (
    snapshot.schema !== READ_SCHEMA ||
    typeof snapshot.brainId !== "string" ||
    typeof snapshot.total !== "number" ||
    !Array.isArray(snapshot.documents)
  )
    throw new GhostReadError("offline", "BAD_RESPONSE");
  const project = typeof snapshot.projectId === "string" ? snapshot.projectId : null;
  const links: [string, string][] = [];
  const memories = snapshot.documents.slice(0, MAX_NODES).map((row): GhostMemory => {
    const d = record(row);
    const id = text(d.documentId, 200);
    const content = typeof d.content === "string" ? d.content : "";
    const updated = new Date(text(d.updatedAt, 40));
    if (!id || !Number.isFinite(updated.getTime()))
      throw new GhostReadError("offline", "BAD_RESPONSE");
    for (const target of Array.isArray(d.links) ? d.links : [])
      if (typeof target === "string") links.push([id, target]);
    return {
      id,
      title: text(d.title, 160) || id,
      content: content.slice(0, MAX_CONTENT),
      source: text(d.sourceType, 60) || "UNKNOWN",
      tags: (Array.isArray(d.tags) ? d.tags : [])
        .map((tag) => text(tag, 60))
        .filter(Boolean)
        .slice(0, 20),
      createdAt: updated.toISOString(),
      origin: "memory",
      provenance: [
        "Brain API",
        text(d.path, 240),
        `${t.revision} ${String(d.revision)}`,
        content.length > MAX_CONTENT ? t.truncated : "",
      ]
        .filter(Boolean)
        .join(" · "),
    };
  });
  const ids = new Set(memories.map((m) => m.id));
  const seen = new Set<string>();
  const edges: GhostEdge[] = [];
  for (const [a, b] of links) {
    const key = [a, b].sort().join(" ");
    if (a === b || !ids.has(b) || seen.has(key)) continue;
    seen.add(key);
    edges.push({ a, b, kind: "memory", score: null });
  }
  return {
    mode: "read",
    state: "ready",
    memories,
    edges,
    meta: {
      brainId: snapshot.brainId,
      projectId: project,
      total: snapshot.total,
      readAt: new Date().toISOString(),
    },
  };
}
