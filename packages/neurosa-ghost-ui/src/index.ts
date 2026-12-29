export { mountGhostLab, type GhostLab, type GhostLabOptions } from "./lab";
export {
  mountGhostWorkspace,
  type GhostReader,
  type GhostWorkspace,
  type GhostWorkspaceOptions,
} from "./workspace";
export {
  GhostReadError,
  probeBrainMemory,
  readBrainMemory,
  readFailure,
  snapshotView,
} from "./read";
export type { GhostMode, GhostState, GhostView } from "./types";
export type { Lang } from "./strings";
