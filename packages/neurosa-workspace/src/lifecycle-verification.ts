import { canonicalJson } from "@neurosa/event-ledger";
import { identity, type Projection, type Stored } from "@neurosa/document-domain";
import { LIFECYCLE_EVENTS, type BrainEvent } from "@neurosa/runtime-domain";

export function compareLifecycle(events: readonly BrainEvent[], rows: Stored[]) {
  const expected = new Map<string, Stored>();
  for (const event of events) {
    if (!LIFECYCLE_EVENTS.some((t) => t === event.eventType)) continue;
    const { row, previous } = event.payload as { row: Projection; previous: string | null };
    if (!row || typeof row !== "object") return false;
    const key = identity(row);
    const old = expected.get(key);
    if ((old?.ledgerEventId ?? null) !== previous || row.revision !== (old?.revision ?? 0) + 1)
      return false;
    if (!old) {
      const registration = {
        alias: "SUBJECT_ALIAS_LINKED",
        subject: "SUBJECT_REGISTERED",
        restriction: "SUBJECT_EXCLUDED",
        fact: "FACT_REGISTERED",
      };
      if (
        registration[row.kind] !== event.eventType ||
        (row.kind === "fact" && row.status !== "UNKNOWN")
      )
        return false;
    } else {
      if (
        old.kind !== "fact" ||
        row.kind !== "fact" ||
        old.status === "SUPERSEDED" ||
        old.status === "EXCLUDED" ||
        old.status === row.status ||
        old.subjectId !== row.subjectId ||
        old.contentHash !== row.contentHash ||
        old.documentId !== row.documentId ||
        old.documentRevision !== row.documentRevision
      )
        return false;
      const allowed = {
        UNKNOWN: null,
        OPEN: old.status === "CLOSED" ? "FACT_REOPENED" : "FACT_OPENED",
        CLOSED: "FACT_CLOSED",
        EXCLUDED: "FACT_EXCLUDED",
        SUPERSEDED: "FACT_SUPERSEDED",
      };
      if (allowed[row.status] !== event.eventType) return false;
      if (row.status === "SUPERSEDED") {
        if (!row.supersededBy || old.status === "UNKNOWN" || row.factId === row.supersededBy)
          return false;
        const successor = expected.get(identity({ ...row, factId: row.supersededBy }));
        if (
          successor?.kind !== "fact" ||
          successor.status !== "OPEN" ||
          successor.subjectId !== row.subjectId
        )
          return false;
      }
    }
    expected.set(key, { ...row, ledgerEventId: event.eventId });
  }
  for (const row of rows) {
    const key = identity(row);
    if (canonicalJson(expected.get(key)) !== canonicalJson(row)) return false;
    expected.delete(key);
  }
  return expected.size === 0;
}
