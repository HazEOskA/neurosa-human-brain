import Database from "better-sqlite3";
import { MIGRATION_1_SQL, MIGRATION_2_SQL, SqliteRuntimeRepository } from "@neurosa/storage";
import { temporary } from "./fixture";
import { MIGRATION_4_SQL } from "../../packages/neurosa-storage/src/migration-4";
function legacy(path: string, version: number) {
  const db = new Database(path);
  try {
    db.exec(
      "CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
    );
    if (version >= 1) db.exec(MIGRATION_1_SQL);
    if (version >= 2) db.exec(MIGRATION_2_SQL);
    if (version >= 3)
      db.exec(
        "CREATE TABLE operation_receipts(operation_key TEXT PRIMARY KEY,receipt_json TEXT NOT NULL)",
      );
    if (version >= 4) db.exec(MIGRATION_4_SQL);
    for (let i = 1; i <= version; i++)
      db.prepare("INSERT INTO schema_migrations VALUES(?, 'old')").run(i);
    if (version >= 3) db.exec("INSERT INTO operation_receipts VALUES('legacy','{}')");
  } finally {
    db.close();
  }
}
it.each([0, 1, 2, 3, 4])("migration from v%i", async (version) => {
  await temporary(async (path) => {
    legacy(path, version);
    const repo = new SqliteRuntimeRepository(path);
    try {
      repo.initialize();
      expect(repo.getSchemaVersion()).toBe(5);
      expect(repo.lifecycleStore.rows()).toEqual([]);
      if (version >= 3) expect(repo.getReceipt("legacy")).toEqual({});
    } finally {
      repo.close();
    }
    await Promise.resolve();
  });
});
it("repeat migration", () => {
  const r = new SqliteRuntimeRepository(":memory:");
  try {
    r.initialize();
    r.initialize();
    expect(r.getSchemaVersion()).toBe(5);
    expect(r.lifecycleStore.rows()).toEqual([]);
  } finally {
    r.close();
  }
});
it("reject future schema", () =>
  temporary((path) => {
    legacy(path, 6);
    const r = new SqliteRuntimeRepository(path);
    try {
      expect(() => r.initialize()).toThrow(/migracji 6/);
    } finally {
      r.close();
    }
    return Promise.resolve();
  }));
it("migration error leaves no partial tables", () =>
  temporary((path) => {
    legacy(path, 3);
    const db = new Database(path);
    db.exec("CREATE TABLE memory_fact_lifecycle (test TEXT)");
    db.close();
    const r = new SqliteRuntimeRepository(path);
    try {
      expect(() => r.initialize()).toThrow(/already exists/);
      expect(r.getSchemaVersion()).toBe(3);
    } finally {
      r.close();
    }
    const check = new Database(path);
    try {
      expect(
        check.prepare("SELECT name FROM sqlite_master WHERE name='memory_subjects'").get(),
      ).toBeUndefined();
    } finally {
      check.close();
    }
    return Promise.resolve();
  }));
it("schema integrity after upgrade", () =>
  temporary((path) => {
    legacy(path, 3);
    const r = new SqliteRuntimeRepository(path);
    r.initialize();
    r.close();
    const db = new Database(path);
    try {
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(db.pragma("foreign_key_check")).toEqual([]);
    } finally {
      db.close();
    }
    return Promise.resolve();
  }));
