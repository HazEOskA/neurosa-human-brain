import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { NeurosaConnect } from "@neurosa/connect";
import { open, temporary, test } from "./fixture";
import { ban, draft, pair, both, onlyDraft, reimport } from "./scenarios";
test("E01 reopen SQLite", async () => {
  await temporary(async (path) => {
    const first = await open(path);
    try {
      pair(first);
    } finally {
      await first.close();
    }
    const second = await open(path);
    try {
      both(second.k.context("DemoFirm").text);
      onlyDraft(second.k.context("DemoFirm follow-up").text);
    } finally {
      await second.close();
    }
  });
});
async function runApi(path: string, run: (client: NeurosaConnect) => Promise<void>) {
  const token = randomUUID();
  const child = spawn(process.execPath, ["--import", "tsx", "apps/brain-api/src/server.ts"], {
    stdio: process.platform === "win32" ? ["pipe", "pipe", "pipe", "ipc"] : "pipe",
    env: {
      PATH: process.env.PATH,
      NEUROSA_PROJECT_ACCESS: "legacy-all",
      NEUROSA_API_SCOPES: "brain:read,memory:read,memory:write,events:read",
      NEUROSA_API_TOKEN: token,
      NEUROSA_API_PORT: "0",
      NEUROSA_API_HOST: "127.0.0.1",
      NEUROSA_DATABASE_PATH: path,
      NEUROSA_BRAIN_SOURCE: "examples/minimal-brain/brain.nsa",
    },
  });
  const exit = once(child, "exit");
  const timer = setTimeout(() => child.kill("SIGKILL"), 12000);
  async function stop() {
    try {
      if (process.platform === "win32") {
        await new Promise<void>((done, reject) => {
          child.send({ close: true }, (error) => (error ? reject(error) : done()));
        });
      } else child.kill("SIGTERM");
      await exit;
      expect(child.exitCode).toBe(0);
    } catch (error) {
      child.kill("SIGKILL");
      await exit;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  try {
    for await (const line of createInterface({ input: child.stdout! })) {
      const url = line.match(/http:\/\/127\.0\.0\.1:\d+/u)?.[0];
      if (!url) continue;
      const client = new NeurosaConnect({
        baseUrl: url,
        token,
        brainId: "OsaBrain",
        provider: "osa",
        timeoutMs: 3000,
      });
      await client.status();
      await run(client);
      return;
    }
    throw new Error("Brain API failed to start");
  } finally {
    await stop();
  }
}
test("E02 restart Brain API", async () => {
  await temporary(async (path) => {
    await runApi(path, async (client) => {
      await client.remember(draft);
      await client.remember(ban);
      both((await client.recall("DemoFirm")).text);
    });
    await runApi(path, async (client) => {
      both((await client.recall("DemoFirm")).text);
      onlyDraft((await client.recall("DemoFirm follow-up")).text);
      expect(await client.request("brain/ledger/verify")).toMatchObject({ valid: true });
    });
  });
}, 30000);
test("E03 reimport new source", async ({ lab }) => {
  both((await reimport(lab)).text);
});
