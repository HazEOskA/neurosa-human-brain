import { SqliteRuntimeRepository } from "@neurosa/storage";
import { SharedKnowledge } from "@neurosa/workspace/knowledge";
import Database from "better-sqlite3";
import { temporary, open } from "./fixture";
import { draft } from "./scenarios";
const c = { actorId: "operator", reason: "review", expectedRevision: 0 };
it.each([
  ["subject", "UPDATE memory_subjects SET displayName='altered'"],
  ["alias", "DELETE FROM memory_subject_aliases"],
  ["restriction", "DELETE FROM memory_subject_restrictions"],
  ["status", "UPDATE memory_fact_lifecycle SET status='OPEN'"],
  [
    "snapshot",
    "UPDATE document_revisions SET snapshot_json=json_set(snapshot_json,'$.content','wrong')",
  ],
  [
    "hash",
    "DROP TRIGGER ledger_events_no_update; UPDATE ledger_events SET event_hash='bad' WHERE sequence=1",
  ],
])("detects altered %s", async (name, sql) =>
  temporary(async (path) => {
    const lab = await open(path);
    try {
      const l = lab.k.lifecycle("shared");
      l.registerSubject("x", "COMPANY", "x", c);
      l.linkSubjectAlias("x", "other", c);
      l.excludeSubject("x", "ALL_ACTIONS", c);
      const doc = lab.k.write("a", draft).document;
      l.registerFact("x", "f", doc.documentId, 1, c);
      expect(l.verifyLifecycleConsistency()).toBe("PASS");
    } finally {
      await lab.close();
    }
    const db = new Database(path);
    try {
      db.exec(sql);
    } finally {
      db.close();
    }
    const repository = new SqliteRuntimeRepository(path);
    const l = new SharedKnowledge(repository, "Lifecycle").lifecycle("shared");
    try {
      expect(repository.verifyLedger().valid).toBe(name !== "hash");
      expect(l.verifyLifecycleConsistency()).toBe("FAIL");
      expect(() => l.resolveActionEligibility("x", "EMAIL", "f")).toThrow(/integrity/);
      expect(() => l.openFact("f", { ...c, expectedRevision: 1 })).toThrow(/integrity/);
    } finally {
      repository.close();
    }
  }),
);
