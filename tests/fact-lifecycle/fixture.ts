import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrainApiServer } from "@neurosa/brain-api";
import { compileSource } from "@neurosa/compiler";
import { NeurosaConnect } from "@neurosa/connect";
import { SharedKnowledge } from "@neurosa/workspace/knowledge";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";
import { test as base } from "vitest";

export async function temporary(run: (path: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "fact-life-"));
  try {
    await run(join(dir, "test.db"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export async function open(path = ":memory:") {
  const db = new SqliteRuntimeRepository(path);
  const runtime = new NeurosaRuntime(db);
  const brainId = "Lifecycle";
  const tokens = { chatgpt: randomUUID(), claude: randomUUID() };
  try {
    runtime.load(
      compileSource("brain Lifecycle { region R { neuron N { threshold: 0.5 } } }", "life.nsa").ir,
    );
    const api = new BrainApiServer(runtime, db, {
      credentials: Object.entries(tokens).map(([agentId, token]) => ({
        agentId,
        token,
        projectAccess: "legacy-all" as const,
        scopes: ["brain:read", "memory:read", "memory:write"] as const,
      })),
    });
    const { url } = await api.start({ host: "127.0.0.1", port: 0 });
    const client = (provider: keyof typeof tokens = "chatgpt") =>
      new NeurosaConnect({ provider, baseUrl: url, brainId, token: tokens[provider] });
    return {
      db,
      k: new SharedKnowledge(db, brainId),
      client,
      url,
      tokens,
      brainId,
      async close() {
        try {
          expect(runtime.verifyLedger().valid).toBe(true);
        } finally {
          try {
            await api.close();
          } finally {
            runtime.close();
          }
        }
      },
    };
  } catch (error) {
    runtime.close();
    throw error;
  }
}
export type Lab = Awaited<ReturnType<typeof open>>;
export const test = base.extend<{ lab: Lab }>({
  lab: async ({ task }, use) => {
    const lab = await open();
    try {
      await use(lab);
    } finally {
      console.info(
        task.name,
        lab.db
          .listDocuments({ includeArchived: true })
          .map((d) => [d.documentId, d.revision, d.title]),
      );
      await lab.close();
    }
  },
});
