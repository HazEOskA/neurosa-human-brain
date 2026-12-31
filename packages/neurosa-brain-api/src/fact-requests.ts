import { actionScopes, scopes, type Change } from "@neurosa/document-domain";
import type { SharedKnowledge } from "@neurosa/workspace/knowledge";
import { z } from "zod";

const id = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => v === v.trim() && !v.includes("\0"));
const reason = z.string().trim().min(1).max(500);
const revision = z.number().int().positive();
export const reviewQuery = z
  .object({
    mode: z.enum(["HISTORY", "CURRENT", "ACTIONABLE"]).default("ACTIONABLE"),
    scope: z.enum(scopes).default("FOLLOW_UP"),
    query: z.string().trim().max(1000).default(""),
    limit: z.number().int().min(1).max(100).default(10),
    offset: z.number().int().nonnegative().default(0),
    status: z.enum(["UNKNOWN", "OPEN", "CLOSED", "EXCLUDED", "SUPERSEDED"]).optional(),
  })
  .strict();
const decision = z.object({ factId: id, expectedRevision: revision, reason });
export const factDecision = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("register"),
      subjectId: id,
      documentId: id,
      documentRevision: revision,
      reason,
    })
    .strict(),
  decision.extend({ operation: z.enum(["open", "close", "reopen", "exclude"]) }).strict(),
  decision.extend({ operation: z.literal("supersede"), successorId: id }).strict(),
  decision.extend({ operation: z.literal("exclude-subject"), scope: z.enum(scopes) }).strict(),
]);
export const factAction = z
  .object({
    actionId: id,
    subjectId: id,
    factId: id,
    factRevision: revision,
    scope: z.enum(actionScopes),
    target: z
      .string()
      .min(1)
      .max(500)
      .refine((v) => v === v.trim()),
    content: z
      .string()
      .min(1)
      .max(16000)
      .refine((v) => !!v.trim()),
  })
  .strict();
export const approveAction = z.object({ action: factAction, principalId: id, reason }).strict();
export const releaseAction = z.object({ action: factAction, authorizationId: id }).strict();
export const dispatchGrants = {
  FOLLOW_UP: "action:follow-up",
  EMAIL: "action:email",
  CALL: "action:call",
  TASK_CREATION: "action:task",
} as const;

export function decideFact(
  knowledge: SharedKnowledge,
  projectId: string,
  actorId: string,
  input: z.infer<typeof factDecision>,
) {
  const life = knowledge.lifecycle(projectId);
  if (input.operation === "register") {
    const c: Change = { actorId, reason: input.reason, expectedRevision: 0 };
    if (life.getSubjectRestrictions(input.subjectId) === null)
      life.registerSubject(input.subjectId, "OTHER", input.subjectId, c);
    return life.registerFact(
      input.subjectId,
      input.documentId + "@" + String(input.documentRevision),
      input.documentId,
      input.documentRevision,
      c,
    );
  }
  const change = { actorId, reason: input.reason, expectedRevision: input.expectedRevision };
  switch (input.operation) {
    case "open":
      return life.openFact(input.factId, change);
    case "close":
      return life.closeFact(input.factId, change);
    case "reopen":
      return life.reopenFact(input.factId, change);
    case "exclude":
      return life.excludeFact(input.factId, change);
    case "supersede":
      return life.supersedeFact(input.factId, input.successorId, change);
    case "exclude-subject":
      return life.excludeFactSubject(input.factId, input.scope, change);
  }
}
