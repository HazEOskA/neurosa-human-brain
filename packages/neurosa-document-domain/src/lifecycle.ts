export const subjectTypes = [
  "COMPANY",
  "PERSON",
  "PROJECT",
  "TASK",
  "AGENT",
  "SYSTEM",
  "OTHER",
] as const;
export const scopes = [
  "ALL_ACTIONS",
  "OUTREACH",
  "FOLLOW_UP",
  "EMAIL",
  "CALL",
  "TASK_CREATION",
] as const;
export type Scope = (typeof scopes)[number];
export type Status = "UNKNOWN" | "OPEN" | "CLOSED" | "EXCLUDED" | "SUPERSEDED";
export type Eligibility = "UNKNOWN" | "DENIED" | "REQUIRES_APPROVAL" | "ELIGIBLE";
export interface Change {
  actorId: string;
  reason: string;
  expectedRevision: number;
}
interface Base {
  brainId: string;
  projectId: string;
  subjectId: string;
  revision: number;
  actorId: string;
  reason: string;
  validFrom: string;
}
export interface Subject extends Base {
  kind: "subject";
  subjectType: (typeof subjectTypes)[number];
  displayName: string;
}
export interface Alias extends Base {
  kind: "alias";
  alias: string;
}
export interface Fact extends Base {
  kind: "fact";
  factId: string;
  documentId: string;
  documentRevision: number;
  contentHash: string;
  status: Status;
  validUntil: string | null;
  supersededBy: string | null;
}
export interface Restriction extends Base {
  kind: "restriction";
  scope: Scope;
  status: "EXCLUDED";
  permanent: 1;
  expiresAt: null;
}
export type Projection = Subject | Alias | Fact | Restriction;
export type Stored<T extends Projection = Projection> = T & { ledgerEventId: string };
export interface LifecycleStore {
  rows(): Stored[];
  put(row: Stored): void;
}
export function identity(row: Projection) {
  return JSON.stringify([
    row.brainId,
    row.projectId,
    row.kind,
    row.kind === "fact" ? row.factId : row.kind === "alias" ? row.alias : row.subjectId,
    row.kind === "restriction" ? row.scope : null,
  ]);
}
