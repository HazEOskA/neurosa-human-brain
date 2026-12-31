import { requireRunning } from "./stop";
import { scopes, type Scope, type Eligibility } from "@neurosa/document-domain";
import { normalize, resolveSubject, restrictions, covers } from "./restrictions";
import { createHash } from "node:crypto";
import {
  KnowledgeConflict,
  subjectTypes,
  type KnowledgeRepository,
  type Stored,
  type Change,
  type Fact,
  type Projection,
  type Subject,
  type LifecycleStore,
} from "@neurosa/document-domain";
import { HashChainLedger } from "@neurosa/event-ledger";
import type { RuntimeRepository, LIFECYCLE_EVENTS } from "@neurosa/runtime-domain";
import { compareLifecycle } from "./lifecycle-verification";

function requireValue(value: string) {
  if (typeof value !== "string" || !value.trim() || value.trim() !== value || value.includes("\0"))
    throw new KnowledgeConflict("Invalid lifecycle input");
  return value;
}
type Repo = KnowledgeRepository & RuntimeRepository;
type EventName = (typeof LIFECYCLE_EVENTS)[number];
export class FactLifecycle {
  private store: LifecycleStore;
  constructor(
    private repo: Repo,
    private brainId: string,
    private projectId: string,
  ) {
    requireValue(projectId);
    requireValue(brainId);
    if (!repo.lifecycleStore) throw new KnowledgeConflict("Lifecycle unavailable");
    this.store = repo.lifecycleStore;
  }
  private verified() {
    const rows = this.store.rows();
    if (!this.repo.verifyLedger().valid || !compareLifecycle(this.repo.listEvents(), rows))
      throw new KnowledgeConflict("Lifecycle integrity");
    for (const row of rows) {
      if (row.kind !== "fact") continue;
      const source = this.repo
        .listDocumentRevisions(row.documentId)
        .find((d) => d.revision === row.documentRevision);
      if (
        !source ||
        source.contentHash !== row.contentHash ||
        source.snapshot.documentId !== row.documentId ||
        source.snapshot.revision !== row.documentRevision ||
        source.snapshot.contentHash !== row.contentHash ||
        createHash("sha256").update(source.snapshot.content).digest("hex") !== row.contentHash
      )
        throw new KnowledgeConflict("Lifecycle source integrity");
    }
    return rows.filter((r) => r.brainId === this.brainId && r.projectId === this.projectId);
  }
  verifyLifecycleConsistency() {
    try {
      return this.repo.atomic(() => {
        this.verified();
        return "PASS" as const;
      });
    } catch (e) {
      return e instanceof KnowledgeConflict ? "FAIL" : "UNKNOWN";
    }
  }
  private run<T>(fn: (rows: Stored[]) => T) {
    return this.repo.atomic(() => fn(this.verified()));
  }
  private base(change: Change, subjectId: string, current?: Stored) {
    if (change.expectedRevision !== (current?.revision ?? 0))
      throw new KnowledgeConflict("Lifecycle revision conflict", current?.revision ?? 0);
    return {
      brainId: this.brainId,
      projectId: this.projectId,
      subjectId: requireValue(subjectId),
      actorId: requireValue(change.actorId),
      reason: requireValue(change.reason),
      revision: change.expectedRevision + 1,
      validFrom: new Date().toISOString(),
    };
  }
  private save<T extends Projection>(event: EventName, row: T, current?: Stored): Stored<T> {
    requireRunning(this.repo, this.brainId, this.projectId);
    const image = { ...row };
    Reflect.deleteProperty(image, "ledgerEventId");
    const { eventId } = new HashChainLedger(this.repo).append(event, null, {
      row: image,
      previous: current?.ledgerEventId ?? null,
    });
    const stored = { ...row, ledgerEventId: eventId };
    this.store.put(stored);
    return stored;
  }
  registerSubject(id: string, subjectType: Subject["subjectType"], displayName: string, c: Change) {
    return this.run((rows) => {
      if (!subjectTypes.includes(subjectType) || resolveSubject(rows, id) !== undefined)
        throw new KnowledgeConflict("Invalid or duplicate subject");
      return this.save("SUBJECT_REGISTERED", {
        ...this.base(c, id),
        kind: "subject",
        subjectType,
        displayName: requireValue(displayName),
      });
    });
  }
  registerFact(
    subject: string,
    id: string,
    documentId: string,
    documentRevision: number,
    c: Change,
  ) {
    return this.run((rows) => {
      if (
        !rows.some((r) => r.kind === "subject" && r.subjectId === subject) ||
        rows.some(
          (r) =>
            r.kind === "fact" &&
            (r.factId === id ||
              (r.documentId === documentId && r.documentRevision === documentRevision)),
        )
      )
        throw new KnowledgeConflict("Unknown subject or duplicate fact");
      const doc = this.repo
        .listDocumentRevisions(documentId)
        .find((d) => d.revision === documentRevision);
      if (
        !doc ||
        doc.snapshot.contentHash !== doc.contentHash ||
        doc.snapshot.documentId !== documentId ||
        doc.snapshot.revision !== documentRevision ||
        doc.contentHash !== createHash("sha256").update(doc.snapshot.content).digest("hex") ||
        !this.repo.listEvents().some((e) => {
          if (e.eventType !== "MEMORY_WRITTEN" && e.eventType !== "SOURCE_LINKED") return false;
          const p = e.payload as Record<string, unknown>;
          return (
            p.brainId === this.brainId &&
            p.projectId === this.projectId &&
            p.documentId === documentId &&
            p.revision === documentRevision &&
            p.contentHash === doc.contentHash
          );
        })
      )
        throw new KnowledgeConflict("Missing scoped document evidence");
      return this.save("FACT_REGISTERED", {
        ...this.base(c, subject),
        kind: "fact",
        factId: requireValue(id),
        documentId,
        documentRevision,
        contentHash: doc.contentHash,
        status: "UNKNOWN",
        supersededBy: null,
        validUntil: null,
      });
    });
  }
  private fact(rows: Stored[], id: string) {
    return rows.find((r): r is Stored<Fact> => r.kind === "fact" && r.factId === id);
  }
  getFactLifecycle(id: string) {
    return this.run((rows) => this.fact(rows, id) ?? null);
  }
  private transition(
    id: string,
    c: Change,
    event: "FACT_OPENED" | "FACT_REOPENED" | "FACT_CLOSED" | "FACT_EXCLUDED",
  ) {
    return this.run((rows) => {
      const f = this.fact(rows, id);
      const target =
        event === "FACT_CLOSED" ? "CLOSED" : event === "FACT_EXCLUDED" ? "EXCLUDED" : "OPEN";
      if (
        !f ||
        f.status === "SUPERSEDED" ||
        f.status === "EXCLUDED" ||
        f.status === target ||
        (event === "FACT_OPENED" && f.status !== "UNKNOWN") ||
        (event === "FACT_REOPENED" && f.status !== "CLOSED")
      )
        throw new KnowledgeConflict("Forbidden lifecycle transition");
      const base = this.base(c, f.subjectId, f);
      const row: Fact = {
        ...f,
        ...base,
        status: target,
        validFrom: target === "OPEN" ? base.validFrom : f.validFrom,
        validUntil: target === "OPEN" ? null : (f.validUntil ?? base.validFrom),
      };
      return this.save(event, row, f);
    });
  }
  openFact(id: string, c: Change) {
    return this.transition(id, c, "FACT_OPENED");
  }
  reopenFact(id: string, c: Change) {
    return this.transition(id, c, "FACT_REOPENED");
  }
  closeFact(id: string, c: Change) {
    return this.transition(id, c, "FACT_CLOSED");
  }
  excludeFact(id: string, c: Change) {
    return this.transition(id, c, "FACT_EXCLUDED");
  }

  private sourceEligibility(f: Fact): Eligibility {
    const doc = this.repo.loadDocument(f.documentId);
    if (!doc || doc.archived || doc.deletedAt !== null) return "DENIED";
    if (
      doc.revision !== f.documentRevision ||
      doc.contentHash !== f.contentHash ||
      createHash("sha256").update(doc.content).digest("hex") !== f.contentHash
    )
      return "REQUIRES_APPROVAL";
    return "ELIGIBLE";
  }
  // A successor must be a live leaf in the same project and subject.
  // A superseded node can never become a target again.
  supersedeFact(id: string, nextId: string, c: Change) {
    return this.run((rows) => {
      const f = this.fact(rows, id),
        next = this.fact(rows, nextId);
      if (
        !f ||
        !next ||
        id === nextId ||
        next.status !== "OPEN" ||
        next.supersededBy !== null ||
        next.subjectId !== f.subjectId ||
        this.sourceEligibility(next) !== "ELIGIBLE" ||
        (f.status !== "OPEN" && f.status !== "CLOSED")
      )
        throw new KnowledgeConflict("Invalid successor");
      const base = this.base(c, f.subjectId, f);
      const row: Fact = {
        ...f,
        ...base,
        validFrom: f.validFrom,
        status: "SUPERSEDED",
        supersededBy: nextId,
        validUntil: f.validUntil ?? base.validFrom,
      };
      return this.save("FACT_SUPERSEDED", row, f);
    });
  }

  linkSubjectAlias(id: string, alias: string, c: Change) {
    return this.run((rows) => {
      const key = requireValue(normalize(alias));
      if (
        resolveSubject(rows, key) ||
        !rows.some((r) => r.kind === "subject" && r.subjectId === id)
      )
        throw new KnowledgeConflict("Alias conflict");
      return this.save("SUBJECT_ALIAS_LINKED", { ...this.base(c, id), kind: "alias", alias: key });
    });
  }
  excludeSubject(value: string, scope: Scope, c: Change) {
    return this.run((rows) => {
      const id = resolveSubject(rows, value);
      if (!id || !scopes.includes(scope) || restrictions(rows, id).some((r) => r.scope === scope))
        throw new KnowledgeConflict("Invalid or duplicate exclusion");
      return this.save("SUBJECT_EXCLUDED", {
        ...this.base(c, id),
        kind: "restriction",
        scope,
        status: "EXCLUDED",
        permanent: 1,
        expiresAt: null,
      });
    });
  }
  excludeFactSubject(factId: string, scope: Scope, c: Change) {
    return this.run((rows) => {
      const fact = this.fact(rows, factId);
      if (!fact || fact.revision !== c.expectedRevision)
        throw new KnowledgeConflict("Lifecycle revision conflict");
      return this.excludeSubject(fact.subjectId, scope, { ...c, expectedRevision: 0 });
    });
  }
  getSubjectRestrictions(value: string) {
    return this.run((rows) => {
      const id = resolveSubject(rows, value);
      return id ? restrictions(rows, id) : null;
    });
  }

  private evaluate(id: string | undefined, blocked: boolean, f?: Stored<Fact>): Eligibility {
    if (!id) return "UNKNOWN";
    if (blocked) return "DENIED";
    if (!f || f.subjectId !== id || f.status === "UNKNOWN") return "UNKNOWN";
    if (f.status !== "OPEN" || f.validUntil !== null) return "DENIED";
    return this.sourceEligibility(f);
  }
  resolveActionEligibility(value: string, scope: Scope, factId?: string): Eligibility {
    return this.run((rows) => {
      const id = resolveSubject(rows, value);
      if (!id || !scopes.includes(scope)) return "UNKNOWN";
      return this.evaluate(
        id,
        restrictions(rows, id).some((r) => covers(r.scope, scope)),
        factId ? this.fact(rows, factId) : undefined,
      );
    });
  }
  // One verified snapshot per query, independent of FTS hit count.
  recallSnapshot(scope: Scope, subject?: string, query?: string) {
    return this.run((rows) => {
      const selected = subject === undefined ? undefined : resolveSubject(rows, subject);
      const targets = rows.filter((r) => subject === undefined || r.subjectId === selected);
      const denied = new Set(
        targets.flatMap((r) =>
          r.kind === "restriction" && covers(r.scope, scope) ? [r.subjectId] : [],
        ),
      );
      const facts = targets.flatMap((r) =>
        r.kind === "fact"
          ? [{ fact: r, eligibility: this.evaluate(r.subjectId, denied.has(r.subjectId), r) }]
          : [],
      );
      const exclusions = targets.flatMap((r) =>
        r.kind === "restriction"
          ? [{ subjectId: r.subjectId, scope: r.scope, ledgerEventId: r.ledgerEventId }]
          : [],
      );
      return {
        facts,
        exclusions,
        selected: subject === undefined && query ? resolveSubject(rows, query) : selected,
      };
    });
  }
}
