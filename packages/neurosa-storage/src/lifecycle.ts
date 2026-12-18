import type Database from "better-sqlite3";
import type { LifecycleStore, Stored } from "@neurosa/document-domain";

const tables = {
  subject: "memory_subjects",
  alias: "memory_subject_aliases",
  fact: "memory_fact_lifecycle",
  restriction: "memory_subject_restrictions",
} as const;
const base = "brainId projectId subjectId actorId reason validFrom revision ledgerEventId ";
const columns = {
  subject: "subjectType displayName",
  alias: "alias",
  fact: "factId documentId documentRevision contentHash status validUntil supersededBy",
  restriction: "scope status permanent expiresAt",
};
export class SqlLifecycleStore implements LifecycleStore {
  constructor(private db: Database.Database) {}
  rows() {
    return Object.entries(tables).flatMap(
      ([kind, name]) =>
        this.db.prepare(`SELECT '${kind}' AS kind,* FROM ${name}`).all() as Stored[],
    );
  }
  put(row: Stored) {
    const table = tables[row.kind];
    const fields = (base + columns[row.kind]).split(" ");
    // Only the fact state is mutable. Identities, restrictions and evidence stay fixed.
    const update =
      row.kind === "fact" && row.revision > 1
        ? " ON CONFLICT(brainId,projectId,factId) DO UPDATE SET " +
          [
            "actorId",
            "reason",
            "revision",
            "ledgerEventId",
            "validFrom",
            "validUntil",
            "status",
            "supersededBy",
          ]
            .map((k) => k + "=excluded." + k)
            .join(",") +
          " WHERE excluded.revision=memory_fact_lifecycle.revision+1"
        : "";
    const sql = `INSERT INTO ${table}(${fields.join(",")}) VALUES(${fields.map((f) => "@" + f).join(",")})${update}`;
    if (this.db.prepare(sql).run(row).changes !== 1) throw new Error("Lifecycle revision conflict");
  }
}
