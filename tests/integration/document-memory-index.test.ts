import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrainApiServer } from "@neurosa/brain-api";
import { compileSource } from "@neurosa/compiler";
import type { MemoryMetadata } from "@neurosa/document-domain";
import { HashChainLedger } from "@neurosa/event-ledger";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { MIGRATION_1_SQL, MIGRATION_2_SQL, SqliteRuntimeRepository } from "@neurosa/storage";
import { SharedKnowledge } from "@neurosa/workspace/knowledge";
import { MIGRATION_4_SQL } from "../../packages/neurosa-storage/src/migration-4";

const query =
  "SELECT content_json FROM memory_records WHERE json_extract(content_json, '$.documentId') = ? ORDER BY updated_at DESC LIMIT 1";
const indexName = "idx_memory_records_document_latest";
const ir = compileSource(
  "brain IndexProof { region R { neuron N { threshold: 0.5 } } }",
  "index-proof.nsa",
).ir;

async function temporary(run: (path: string) => Promise<void> | void) {
  const directory = await mkdtemp(join(tmpdir(), "neurosa-memory-index-"));
  try {
    await run(join(directory, "brain.db"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function legacy(path: string) {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.exec(
    `CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
    INSERT INTO schema_migrations VALUES(1,'old'),(2,'old'),(3,'old'),(4,'old');` +
      MIGRATION_1_SQL +
      MIGRATION_2_SQL +
      "CREATE TABLE operation_receipts(operation_key TEXT PRIMARY KEY, receipt_json TEXT NOT NULL);" +
      MIGRATION_4_SQL +
      "INSERT INTO brains VALUES('IndexProof','fixture','{}',4,'old');",
  );
  db.prepare("UPDATE brains SET source_hash=?, ir_json=? WHERE brain_id='IndexProof'").run(
    ir.sourceHash,
    JSON.stringify(ir),
  );
  return db;
}

function metadata(documentId: string, projectId = "A", revision = 1): MemoryMetadata {
  return { documentId, projectId, revision, kind: "fact", agentId: "fixture" };
}

function insert(db: Database.Database, key: string, value: unknown, timestamp: string) {
  db.prepare(
    "INSERT INTO memory_records VALUES(?, 'IndexProof', 'fact', ?, 0, 0, '{}', 0, ?, ?)",
  ).run(key, JSON.stringify(value), timestamp, timestamp);
}

it("upgrades populated v4 once, uses the index without a sort and preserves aliases, latest rows and observed tie selection", () =>
  temporary((path) => {
    const raw = legacy(path);
    const first = metadata("doc-a", "A", 1);
    const latest = metadata("doc-a", "A", 2);
    insert(raw, "fact-alias-old", first, "2026-01-01");
    insert(raw, "fact-alias-new", latest, "2026-01-02");
    insert(raw, "tie-inserted-first", metadata("tied", "A"), "2026-01-03");
    insert(raw, "tie-inserted-second", metadata("tied", "B"), "2026-01-03");
    insert(raw, "upper", metadata("DOC-A", "B"), "2026-01-04");
    insert(raw, "missing-field", { unrelated: true }, "2026-01-04");
    const ids = ["doc-a", "DOC-A", "tied", "absent"];
    const before = ids.map((id) => raw.prepare(query).get(id));
    const rows = raw.prepare("SELECT * FROM memory_records ORDER BY rowid").all();
    expect(raw.prepare("EXPLAIN QUERY PLAN " + query).all("doc-a")).toEqual(
      expect.arrayContaining([expect.objectContaining({ detail: "SCAN memory_records" })]),
    );
    const repo = new SqliteRuntimeRepository(path);
    try {
      repo.initialize();
      repo.initialize();
      expect(repo.getSchemaVersion()).toBe(5);
      expect(
        raw.prepare("SELECT count(*) AS n FROM schema_migrations WHERE version=5").get(),
      ).toEqual({ n: 1 });
      expect(raw.prepare("SELECT * FROM memory_records ORDER BY rowid").all()).toEqual(rows);
      expect(ids.map((id) => raw.prepare(query).get(id))).toEqual(before);
      expect(repo.getDocumentMemory("doc-a")).toEqual(latest);
      expect(repo.getMemory("fact-alias-old")).toEqual(first);
      expect(repo.getDocumentMemory("absent")).toBeNull();
      const details = raw.prepare("EXPLAIN QUERY PLAN " + query).all("doc-a") as {
        detail: string;
      }[];
      expect(details.some(({ detail }) => detail.includes(`USING INDEX ${indexName}`))).toBe(true);
      expect(details.some(({ detail }) => /SCAN memory_records|TEMP B-TREE/.test(detail))).toBe(
        false,
      );
      expect(raw.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(raw.pragma("foreign_key_check")).toEqual([]);
    } finally {
      repo.close();
      raw.close();
    }
    const reopened = new SqliteRuntimeRepository(path);
    try {
      reopened.initialize();
      expect(reopened.getSchemaVersion()).toBe(5);
      expect(reopened.getDocumentMemory("doc-a")).toEqual(latest);
    } finally {
      reopened.close();
    }
  }));

it("maintains the expression index on alias upserts and rolls it back with the memory transaction", () =>
  temporary((path) => {
    const raw = legacy(path);
    const repo = new SqliteRuntimeRepository(path);
    try {
      repo.initialize();
      repo.saveMemory("IndexProof", "fact-alias", metadata("original"));
      repo.saveMemory("IndexProof", "fact-alias", metadata("replacement", "B", 2));
      expect(repo.getDocumentMemory("original")).toBeNull();
      expect(repo.getDocumentMemory("replacement")).toEqual(metadata("replacement", "B", 2));
      expect(repo.getMemory("fact-alias")).toEqual(metadata("replacement", "B", 2));
      expect(() =>
        repo.atomic(() => {
          repo.saveMemory("IndexProof", "fact-alias", metadata("rolled-back"));
          throw new Error("synthetic rollback");
        }),
      ).toThrow("synthetic rollback");
      expect(repo.getDocumentMemory("rolled-back")).toBeNull();
      expect(repo.getDocumentMemory("replacement")).toEqual(metadata("replacement", "B", 2));
      expect(raw.prepare(query).get("replacement")).toEqual(
        raw
          .prepare(query.replace("FROM memory_records", "FROM memory_records NOT INDEXED"))
          .get("replacement"),
      );
    } finally {
      repo.close();
      raw.close();
    }
  }));

it("leaves v4 and malformed JSON intact if index creation fails", () =>
  temporary((path) => {
    const raw = legacy(path);
    raw.exec(
      "INSERT INTO memory_records VALUES('broken','IndexProof','fact','{bad',0,0,'{}',0,'old','old')",
    );
    const repo = new SqliteRuntimeRepository(path);
    try {
      expect(() => repo.initialize()).toThrow(/malformed JSON/);
      expect(repo.getSchemaVersion()).toBe(4);
      expect(
        raw.prepare("SELECT name FROM sqlite_master WHERE name=?").get(indexName),
      ).toBeUndefined();
      expect(
        raw.prepare("SELECT content_json FROM memory_records WHERE memory_id='broken'").get(),
      ).toEqual({ content_json: "{bad" });
    } finally {
      repo.close();
      raw.close();
    }
  }));

it("fails closed on a pre-existing index with the migration's name instead of accepting an unverified definition", () =>
  temporary((path) => {
    const raw = legacy(path);
    raw.exec(`CREATE INDEX ${indexName} ON memory_records(memory_type)`);
    const repo = new SqliteRuntimeRepository(path);
    try {
      expect(() => repo.initialize()).toThrow(/already exists/);
      expect(repo.getSchemaVersion()).toBe(4);
    } finally {
      repo.close();
      raw.close();
    }
  }));

it("preserves real HTTP project and read-only grants, conflicting latest metadata, history ownership and ledger checks after v4 upgrade", () =>
  temporary(async (path) => {
    const raw = legacy(path);
    const repo = new SqliteRuntimeRepository(path);
    const knowledge = new SharedKnowledge(repo, "IndexProof");
    const input = {
      projectId: "A",
      kind: "fact" as const,
      factKey: "alias",
      title: "Synthetic",
      content: "synthetic canonical",
      expectedRevision: 0,
    };
    const saved = knowledge.write("fixture", input).document;
    expect(repo.getSchemaVersion()).toBe(4);
    const beforeEvents = repo.listEvents();
    const runtime = new NeurosaRuntime(repo);
    const tokens = { reader: randomUUID(), foreign: randomUUID() };
    runtime.load(ir);
    const api = new BrainApiServer(runtime, repo, {
      credentials: [
        {
          agentId: "reader",
          token: tokens.reader,
          scopes: ["brain:read", "memory:read"],
          projectAccess: [{ projectId: "A", read: true, write: false }],
        },
        {
          agentId: "foreign",
          token: tokens.foreign,
          scopes: ["brain:read", "memory:read"],
          projectAccess: [{ projectId: "B", read: true, write: false }],
        },
      ],
    });
    const { url } = await api.start();
    const request = (who: keyof typeof tokens, method = "GET") =>
      fetch(`${url}/api/v1/documents/${saved.documentId}`, {
        method,
        headers: { Authorization: `Bearer ${tokens[who]}`, "Content-Type": "application/json" },
        ...(method === "PATCH"
          ? { body: JSON.stringify({ content: "forbidden", expectedRevision: 1 }) }
          : {}),
      });
    try {
      expect(repo.getSchemaVersion()).toBe(5);
      expect(repo.listEvents().slice(0, beforeEvents.length)).toEqual(beforeEvents);
      const own = await request("reader");
      expect(own.status).toBe(200);
      expect(await own.json()).toMatchObject({
        documentId: saved.documentId,
        contentHash: saved.contentHash,
        content: saved.content,
      });
      expect((await request("foreign")).status).toBe(403);
      expect((await request("reader", "PATCH")).status).toBe(403);
      repo.saveMemory("IndexProof", "conflicting-alias", metadata(saved.documentId, "B"));
      raw
        .prepare("UPDATE memory_records SET updated_at='9999' WHERE memory_id='conflicting-alias'")
        .run();
      expect((await request("reader")).status).toBe(403);
      expect((await request("foreign")).status).toBe(403);
      raw.prepare("DELETE FROM memory_records WHERE memory_id='conflicting-alias'").run();
      expect((await request("reader")).status).toBe(200);
      new HashChainLedger(repo).append("SOURCE_LINKED", null, {
        documentId: saved.documentId,
        projectId: "B",
        brainId: "IndexProof",
      });
      expect(repo.verifyLedger().valid).toBe(true);
      expect((await request("reader")).status).toBe(403);
      expect((await request("foreign")).status).toBe(403);
      expect(() =>
        raw.prepare("UPDATE ledger_events SET payload_json='{}' WHERE sequence=1").run(),
      ).toThrow(/tylko do dopisywania/);
      const last = repo.listEvents().at(-1)!;
      repo.appendEvent({
        ...last,
        eventId: randomUUID(),
        sequence: last.sequence + 1,
        previousHash: last.eventHash,
        eventHash: "0".repeat(64),
      });
      expect(repo.verifyLedger().valid).toBe(false);
      expect((await request("reader")).status).toBe(403);
      expect(repo.loadDocument(saved.documentId)?.content).toBe(saved.content);
    } finally {
      await api.close();
      runtime.close();
      raw.close();
    }
  }));
