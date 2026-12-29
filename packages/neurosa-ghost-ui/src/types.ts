export type GhostMode = "demo" | "read" | "simulation";
export type GhostState = "ready" | "loading" | "offline" | "blocked";
export type GhostOrigin = "synthetic" | "imported" | "memory";

export interface GhostMemory {
  id: string;
  title: string;
  source: string;
  content: string;
  tags: string[];
  createdAt: string;
  origin: GhostOrigin;
  provenance: string;
}

export interface GhostEdge {
  a: string;
  b: string;
  kind: "demo" | "memory" | "sim";
  score: number | null;
}

/** What an adapter hands to the Lab. Only `ready` views may carry memories. */
export interface GhostView {
  mode: GhostMode;
  state: GhostState;
  memories: GhostMemory[];
  edges: GhostEdge[];
  /** Verified origin of read data; absent for demo data. */
  meta?: { brainId: string; projectId: string | null; total: number; readAt: string };
  /** Machine-readable reason of an offline or blocked state. */
  code?: string;
}
