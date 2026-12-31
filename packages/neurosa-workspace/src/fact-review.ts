import { LIFECYCLE_EVENTS, type RuntimeRepository } from "@neurosa/runtime-domain";
import type {
  Fact,
  Stored,
  Projection,
  BrainDocument,
  KnowledgeRepository,
  RecallMode,
  RecallOptions,
  Scope,
  Status,
} from "@neurosa/document-domain";
import type { SharedKnowledge } from "./knowledge";
import { HashChainLedger } from "@neurosa/event-ledger";
import { requireRunning } from "./stop";
import { covers } from "./restrictions";

export interface ReviewQuery {
  mode: RecallMode;
  scope: Scope;
  query: string;
  limit: number;
  offset: number;
  status?: Status | undefined;
}

function policyReason(
  fact: Fact | null,
  eligibility: string,
  restricted: boolean,
  sourceCurrent: boolean,
  archived: boolean,
) {
  if (restricted) return "SUBJECT_EXCLUDED";
  if (!fact) return "UNREGISTERED";
  if (fact.status !== "OPEN") return fact.status;
  if (!sourceCurrent) return archived ? "ARCHIVED" : "SOURCE_CHANGED";
  return eligibility;
}

type FactTrace = {
  brainId: string;
  projectId: string;
  actor: string;
  query: string;
  mode: RecallMode;
  scope: Scope;
  limit: number;
  maxChars: number;
  includeCore: boolean;
  focusedFactId: string;
  included: boolean;
  reason: string;
  policyReason: string;
  sourceRevision: number | null;
  factEventId: string | null;
  ledgerHead: string;
};

export function traceRecall(
  repo: KnowledgeRepository & RuntimeRepository,
  knowledge: SharedKnowledge,
  brainId: string,
  actor: string,
  query: string,
  options: RecallOptions,
  core: boolean,
  maxChars: number,
  focusedFactId: string,
) {
  return repo.atomic(() => {
    requireRunning(repo, brainId, options.projectId);
    const result = knowledge.recall(query, options, core, maxChars);
    const scope = options.scope ?? "ALL_ACTIONS";
    const snapshot = knowledge.lifecycle(options.projectId).recallSnapshot(scope);
    const entry = snapshot.facts.find((r) => r.fact.factId === focusedFactId);
    const f = entry?.fact;
    const source = f ? repo.loadDocument(f.documentId) : null;
    const current =
      !!source &&
      !source.archived &&
      !source.deletedAt &&
      source.revision === f?.documentRevision &&
      source.contentHash === f.contentHash;
    const reason = policyReason(
      f ?? null,
      entry?.eligibility ?? "UNKNOWN",
      snapshot.exclusions.some((r) => r.subjectId === f?.subjectId && covers(r.scope, scope)),
      current,
      source?.archived ?? false,
    );
    const included = result.references.some((r) => r.factId === focusedFactId);
    const trace: FactTrace = {
      brainId,
      projectId: options.projectId,
      actor,
      query,
      mode: options.mode,
      scope,
      limit: options.limit ?? 10,
      maxChars,
      includeCore: core,
      focusedFactId,
      included,
      reason: included
        ? "RETURNED"
        : options.mode !== "HISTORY" && reason !== "ELIGIBLE"
          ? reason
          : "OUTSIDE_RESULT",
      policyReason: reason,
      sourceRevision: f?.documentRevision ?? null,
      factEventId: f?.ledgerEventId ?? null,
      ledgerHead: result.ledgerHead,
    };
    const event = new HashChainLedger(repo).append("FACT_RECALL_TRACED", null, trace);
    return { ...result, traceId: event.eventId };
  });
}

export function reviewFacts(
  repo: KnowledgeRepository & RuntimeRepository,
  knowledge: SharedKnowledge,
  brainId: string,
  projectId: string,
  input: ReviewQuery,
) {
  return repo.atomic(() => {
    const { facts } = knowledge.lifecycle(projectId).recallSnapshot(input.scope);
    const owners = knowledge.owners();
    const documents = repo
      .listDocuments({ includeArchived: true })
      .filter((d) => owners.get(d.documentId) === projectId && d.deletedAt === null);
    const byId = new Map(documents.map((d) => [d.documentId, d]));
    type Row = { doc: BrainDocument; fact: Stored<Fact> | null; eligibility: string };
    const rows: Row[] = [];
    const classified = new Set<string>();
    for (const { fact, eligibility } of facts) {
      const doc = byId.get(fact.documentId);
      if (!doc) continue;
      rows.push({ doc, fact, eligibility });
      if (doc.revision === fact.documentRevision) classified.add(doc.documentId);
    }
    for (const doc of documents) {
      if (!classified.has(doc.documentId)) rows.push({ doc, fact: null, eligibility: "UNKNOWN" });
    }
    const filtered = rows.filter(
      (r) => !input.status || (r.fact?.status ?? "UNKNOWN") === input.status,
    );
    filtered.sort(
      (a, b) =>
        a.doc.documentId.localeCompare(b.doc.documentId) ||
        (b.fact?.documentRevision ?? b.doc.revision) - (a.fact?.documentRevision ?? a.doc.revision),
    );
    // Run the same recall as the agent, including ranking, limit and context budget.
    const context = input.query
      ? knowledge.recall(
          input.query,
          {
            mode: input.mode,
            scope: input.scope,
            projectId,
            limit: input.limit,
          },
          true,
        )
      : null;
    const refs = new Set(
      context?.references.map((r) => JSON.stringify([r.documentId, r.revision])),
    );
    const events = repo.listEvents();
    const decisions = events.flatMap((e) => {
      if (!LIFECYCLE_EVENTS.some((t) => t === e.eventType)) return [];
      const { row } = e.payload as { row: Projection };
      if (row.brainId !== brainId || row.projectId !== projectId) return [];
      return [{ row, id: e.eventId, time: e.timestamp, type: e.eventType }];
    });
    const records = filtered
      .slice(input.offset, input.offset + 25)
      .map(({ doc, fact, eligibility }) => {
        const revision = fact?.documentRevision ?? doc.revision;
        const restrictions = decisions.filter(
          (d) =>
            d.row.kind === "restriction" &&
            d.row.subjectId === fact?.subjectId &&
            covers(d.row.scope, input.scope),
        );
        const history = decisions
          .filter(
            (d) =>
              (d.row.kind === "fact" && fact && d.row.factId === fact.factId) ||
              restrictions.includes(d),
          )
          .map((d) => ({
            id: d.id,
            at: d.time,
            event: d.type,
            actor: d.row.actorId,
            reason: d.row.reason,
            revision: d.row.revision,
            scope: d.row.kind === "restriction" ? d.row.scope : null,
          }));
        const sourceCurrent =
          !doc.archived &&
          revision === doc.revision &&
          (!fact || fact.contentHash === doc.contentHash);
        const reason = policyReason(
          fact,
          eligibility,
          restrictions.length > 0,
          sourceCurrent,
          doc.archived,
        );
        const source =
          revision === doc.revision
            ? doc
            : repo.listDocumentRevisions(doc.documentId).find((r) => r.revision === revision)
                ?.snapshot;
        return {
          title: source?.title ?? doc.documentId,
          documentId: doc.documentId,
          documentRevision: revision,
          sourceCurrent,
          subjectId: fact?.subjectId ?? null,
          factId: fact?.factId ?? null,
          status: fact?.status ?? "UNKNOWN",
          revision: fact?.revision ?? 0,
          eligibility,
          reason,
          supersededBy: fact?.supersededBy ?? null,
          predecessors: facts
            .filter(({ fact: f }) => fact && f.supersededBy === fact.factId)
            .map(({ fact: f }) => f.factId),
          included: context ? refs.has(JSON.stringify([doc.documentId, revision])) : null,
          history,
        };
      });
    const recent = [...events]
      .reverse()
      .filter((e) => {
        if (
          !["FACT_RECALL_TRACED", "FACT_ACTION_APPROVED", "FACT_ACTION_RELEASED"].includes(
            e.eventType,
          )
        )
          return false;
        const row = e.payload as { brainId: string; projectId: string };
        return row.brainId === brainId && row.projectId === projectId;
      })
      .slice(0, 30)
      .map((e) => ({ id: e.eventId, at: e.timestamp, type: e.eventType, data: e.payload }));
    return {
      recent,
      brainId,
      projectId,
      mode: input.mode,
      scope: input.scope,
      query: input.query,
      limit: input.limit,
      offset: input.offset,
      total: filtered.length,
      ledgerHead: events.at(-1)?.eventHash ?? "",
      records,
    };
  });
}
