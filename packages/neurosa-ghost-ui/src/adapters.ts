import { demoEdges, demoMemories } from "./demo";
import type { Lang } from "./strings";
import type { GhostView } from "./types";
import type { GhostReadError } from "./read";

/** Demo Adapter: synthetic data only. It has no way to reach a memory service. */
export function demoView(lang: Lang): GhostView {
  return { mode: "demo", state: "ready", memories: demoMemories(lang), edges: demoEdges() };
}

/** A failed read never carries data, so nothing can look LIVE. */
export function failedView(error: GhostReadError): GhostView {
  return { mode: "read", state: error.state, memories: [], edges: [], code: error.code };
}

export function loadingView(): GhostView {
  return { mode: "read", state: "loading", memories: [], edges: [] };
}

/** Simulation Adapter: a detached copy. It receives data, never a client. */
export function simulationView(read: GhostView | null): GhostView {
  const ready = read?.state === "ready" ? read : null;
  return {
    mode: "simulation",
    state: "ready",
    memories: ready?.memories.map((m) => ({ ...m, tags: [...m.tags] })) ?? [],
    edges: ready?.edges.map((e) => ({ ...e })) ?? [],
    ...(ready?.meta ? { meta: ready.meta } : {}),
  };
}
