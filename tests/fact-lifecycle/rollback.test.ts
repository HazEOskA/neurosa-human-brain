import Database from "better-sqlite3";
import { copyFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { SqliteRuntimeRepository, MIGRATION_1_SQL, MIGRATION_2_SQL } from "@neurosa/storage";
import { SharedKnowledge } from "@neurosa/workspace/knowledge";
import { temporary, open } from "./fixture";
import { draft } from "./scenarios";

const c = { actorId: "operator", reason: "review", expectedRevision: 0 };
const digest = async (path: string) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
async function backupV3(path: string) {
  const db = new Database(path);
  try {
    db.pragma("journal_mode = WAL");
    db.exec(
      "CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL); INSERT INTO schema_migrations VALUES(1,'old'),(2,'old'),(3,'old');" +
        MIGRATION_1_SQL +
        MIGRATION_2_SQL +
        "CREATE TABLE operation_receipts(operation_key TEXT PRIMARY KEY, receipt_json TEXT NOT NULL); INSERT INTO brains VALUES('Lifecycle','v3','{}',3,'old')",
    );
    const repo = new SqliteRuntimeRepository(path);
    try {
      const k = new SharedKnowledge(repo, "Lifecycle");
      k.startSession("operator", "v3", "shared", "osa");
      const { document } = k.write("operator", { ...draft, idempotencyKey: "old" });
      const snapshot = {
        events: repo.listEvents(),
        docs: repo.listDocuments(),
        history: repo.listDocumentRevisions(document.documentId),
        session: repo.getSession("v3"),
      };
      await db.backup(path + ".bak");
      const sha = await digest(path + ".bak");
      console.info("V3 backup SHA256", sha, "head", snapshot.events.at(-1)?.eventHash);
      return { sha, snapshot };
    } finally {
      repo.close();
    }
  } finally {
    db.close();
  }
}
it("V3 upgrade preserves evidence", () =>
  temporary(async (path) => {
    const { snapshot } = await backupV3(path);
    const repo = new SqliteRuntimeRepository(path);
    try {
      repo.initialize();
      expect(repo.getSchemaVersion()).toBe(4);
      expect(repo.listEvents()).toEqual(snapshot.events);
      expect(repo.verifyLedger().valid).toBe(true);
      expect(repo.listDocuments()).toEqual(snapshot.docs);
      expect(repo.listDocumentRevisions(snapshot.docs[0]!.documentId)).toEqual(snapshot.history);
      expect(repo.getSession("v3")).toEqual(snapshot.session);
      expect(
        new SharedKnowledge(repo, "Lifecycle").write("operator", {
          ...draft,
          idempotencyKey: "old",
        }).deduplicated,
      ).toBe(true);
    } finally {
      repo.close();
    }
  }));
it("V3 restore to separate path after migration only", () =>
  temporary(async (path) => {
    const { sha, snapshot } = await backupV3(path);
    const v4 = new SqliteRuntimeRepository(path);
    v4.initialize();
    try {
      expect(v4.listEvents()).toEqual(snapshot.events);
    } finally {
      v4.close();
    }
    const target = path + ".restore";
    await copyFile(path + ".bak", target);
    expect(await digest(target)).toBe(sha);
    const db = new Database(target, { readonly: true });
    try {
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(db.pragma("foreign_key_check")).toEqual([]);
    } finally {
      db.close();
    }
    const restored = new SqliteRuntimeRepository(target);
    try {
      expect(restored.getSchemaVersion()).toBe(3);
      expect(restored.listEvents()).toEqual(snapshot.events);
      expect(restored.listDocuments()).toEqual(snapshot.docs);
      expect(restored.verifyLedger().valid).toBe(true);
    } finally {
      restored.close();
    }
  }));
it("retain V4 and identify post-migration events", () =>
  temporary(async (path) => {
    const { snapshot, sha } = await backupV3(path);
    const v4 = new SqliteRuntimeRepository(path);
    try {
      v4.initialize();
      const l = new SharedKnowledge(v4, "Lifecycle").lifecycle("shared");
      l.registerSubject("x", "COMPANY", "x", c);
      l.excludeSubject("x", "EMAIL", c);
      const events = v4.listEvents();
      expect(events.slice(0, snapshot.events.length)).toEqual(snapshot.events);
      expect(events.slice(snapshot.events.length).map((e) => e.eventType)).toEqual([
        "SUBJECT_REGISTERED",
        "SUBJECT_EXCLUDED",
      ]);
      expect(await digest(path + ".bak")).toBe(sha);
      expect(l.resolveActionEligibility("x", "EMAIL")).toBe("DENIED");
    } finally {
      v4.close();
    }
  }));
it("projection error rolls back appended event", () =>
  temporary(async (path) => {
    const lab = await open(path);
    const db = new Database(path);
    try {
      const l = lab.k.lifecycle("shared");
      l.registerSubject("x", "COMPANY", "X", c);
      const before = lab.db.listEvents();
      db.exec(
        "CREATE TRIGGER reject_test BEFORE INSERT ON memory_subject_restrictions BEGIN SELECT RAISE(ABORT,'test rejection'); END;",
      );
      expect(() => l.excludeSubject("x", "ALL_ACTIONS", c)).toThrow(/test rejection/);
      expect(lab.db.listEvents()).toEqual(before);
      expect(l.getSubjectRestrictions("x")).toEqual([]);
      expect(l.verifyLifecycleConsistency()).toBe("PASS");
    } finally {
      db.close();
      await lab.close();
    }
  }));
