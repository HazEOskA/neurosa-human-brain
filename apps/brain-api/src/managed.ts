import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BrainApiCredential } from "@neurosa/brain-api";

// Only the local parent process writes this private directory. No bearer values on disk here.
export function managedReader(directory: string, projectId: string) {
  return (token: string): BrainApiCredential | undefined => {
    if (!/^[a-f0-9]{48}$/.test(token)) return undefined;
    const digest = createHash("sha256").update(token).digest("hex");
    try {
      const raw = readFileSync(join(directory, digest), "utf8");
      const row: unknown = JSON.parse(raw);
      if (
        !row ||
        typeof row !== "object" ||
        !("id" in row) ||
        typeof row.id !== "string" ||
        !/^agent-[a-f0-9]{32}$/.test(row.id) ||
        !("role" in row) ||
        (row.role !== "reader" && row.role !== "writer")
      )
        return undefined;
      const write = row.role === "writer";
      const grantedProject = "projectId" in row ? row.projectId : projectId;
      if (
        typeof grantedProject !== "string" ||
        !grantedProject.trim() ||
        grantedProject === "*" ||
        grantedProject !== grantedProject.trim() ||
        grantedProject.length > 200 ||
        Array.from(grantedProject).some(
          (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
        )
      )
        return undefined;
      return {
        agentId: row.id,
        token,
        scopes: write
          ? ["brain:read", "memory:read", "memory:write"]
          : ["brain:read", "memory:read"],
        projectAccess: [{ projectId: grantedProject, read: true, write }],
      };
    } catch {
      return undefined;
    }
  };
}
