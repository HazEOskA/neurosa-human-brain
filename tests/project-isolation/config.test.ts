import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test, expect } from "vitest";

for (const mode of ["default", "env", "file"] as const) {
  test(
    "real Brain API startup / " + mode,
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "neurosa-grants-"));
      try {
        const token = randomUUID(),
          proof = randomUUID();
        const grants = [{ projectId: "A", read: true, write: true }];
        const env: NodeJS.ProcessEnv = {
          PATH: process.env.PATH,
          NEUROSA_API_HOST: "127.0.0.1",
          NEUROSA_API_PORT: "0",
          NEUROSA_DATABASE_PATH: join(dir, "test.db"),
          NEUROSA_API_TOKEN: token,
          NEUROSA_OSA_PROOF_TOKEN: proof,
        };
        if (mode === "env") {
          env.NEUROSA_API_SCOPES = "memory:write";
          env.NEUROSA_PROJECT_ACCESS = JSON.stringify(grants);
          env.NEUROSA_OSA_PROOF_PROJECT_ACCESS = JSON.stringify([
            { projectId: "B", read: true, write: true },
          ]);
        }
        if (mode === "file") {
          env.NEUROSA_CREDENTIALS_FILE = join(dir, "credentials.json");
          await writeFile(
            env.NEUROSA_CREDENTIALS_FILE,
            JSON.stringify([
              { token, agentId: "file", scopes: ["memory:write"], projectAccess: grants },
            ]),
            { mode: 0o600 },
          );
        }
        const child = spawn(process.execPath, ["--import", "tsx", "apps/brain-api/src/server.ts"], {
          env,
        });
        const exited = once(child, "exit");
        const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
        try {
          for await (const line of createInterface({ input: child.stdout })) {
            const url = line.match(/http:\/\/127\.0\.0\.1:\d+/u)?.[0];
            if (!url) continue;
            async function save(key: string, projectId: string) {
              const response = await fetch(url + "/api/v1/brain/remember", {
                method: "POST",
                headers: { authorization: "Bearer " + key, "content-type": "application/json" },
                body: JSON.stringify({ title: "Fixture", content: "Synthetic", projectId }),
                signal: AbortSignal.timeout(2000),
              });
              await response.text();
              return response.status;
            }
            expect(await save(token, "A")).toBe(mode === "default" ? 403 : 201);
            expect(await save(token, "B")).toBe(403);
            expect(await save(proof, "A")).toBe(mode === "file" ? 401 : 403);
            expect(await save(proof, "B")).toBe(
              mode === "file" ? 401 : mode === "default" ? 403 : 201,
            );
            const status = await fetch(url + "/api/v1/brain/status", {
              headers: { authorization: "Bearer " + token },
              signal: AbortSignal.timeout(2000),
            });
            expect(status.status).toBe(403);
            await status.text();
            return;
          }
          throw new Error("API failed to start");
        } finally {
          child.kill("SIGTERM");
          await exited;
          clearTimeout(timer);
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    15000,
  );
}
