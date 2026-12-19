import { it, expect } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { managedReader } from "../../apps/brain-api/src/managed";
it("rechecks grants by digest and rejects missing, malformed and privileged records", () => {
  const dir = mkdtempSync(join(tmpdir(), "n6-test-"));
  try {
    const token = randomBytes(24).toString("hex");
    const path = join(dir, createHash("sha256").update(token).digest("hex"));
    const read = managedReader(dir, "demo-a");
    const id = "agent-" + randomBytes(16).toString("hex");
    expect(read(token)).toBeUndefined();
    writeFileSync(path, "{");
    expect(read(token)).toBeUndefined();
    for (const role of ["admin", "reader", "writer"]) {
      writeFileSync(
        path,
        JSON.stringify({ id, role, scopes: ["human:resume"], projectId: "demo-b" }),
      );
      const grant = read(token);
      if (role === "admin") expect(grant).toBeUndefined();
      else {
        expect(grant?.projectAccess).toEqual([
          { projectId: "demo-b", read: true, write: role === "writer" },
        ]);
        expect(grant?.scopes).not.toContain("human:resume");
        expect(grant?.scopes.includes("memory:write")).toBe(role === "writer");
      }
    }
    // Old N7 private grants remain bound to the configured default project.
    writeFileSync(path, JSON.stringify({ id, role: "reader" }));
    expect(read(token)?.projectAccess).toEqual([{ projectId: "demo-a", read: true, write: false }]);
    // Explicit N8 grants are one project only; they cannot introduce a wildcard,
    // malformed project or operator privileges through a caller-supplied scope.
    for (const projectId of [
      "",
      " ",
      "*",
      " demo-b",
      "demo-b ",
      "a\u0000b",
      "x".repeat(201),
      null,
      42,
    ]) {
      writeFileSync(path, JSON.stringify({ id, role: "writer", projectId }));
      expect(read(token)).toBeUndefined();
    }
    unlinkSync(path);
    expect(read(token)).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
