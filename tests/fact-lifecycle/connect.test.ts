import { action, setup, clean } from "./mode-fixture";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { z } from "zod";
import { test } from "./fixture";
import { pair, draft, ban, both, onlyDraft } from "./scenarios";
test("D01 two agents", async ({ lab }) => {
  await lab.client().remember(draft);
  await lab.client("claude").remember(ban);
  expect(
    lab.db
      .listDocuments()
      .map((d) => lab.db.getDocumentMemory(d.documentId)?.agentId)
      .sort(),
  ).toEqual(["chatgpt", "claude"]);
  both((await lab.client().recall("DemoFirm")).text);
});
test("D02 new session", async ({ lab }) => {
  const first = await lab.client().startSession("osa", "DemoFirm", "first");
  await first.complete([draft, ban]);
  expect(lab.db.getSession("first")?.status).toBe("COMPLETED");
  const second = await lab.client("claude").startSession("osa", "DemoFirm", "second");
  both(second.context.text);
  await second.complete([]);
});
test("D03 SDK context", async ({ lab }) => {
  pair(lab);
  const c = await lab.client().recall("DemoFirm follow-up");
  onlyDraft(c.text);
  expect(c.ledgerValid).toBe(true);
});
test("D04 MCP stdio", async ({ lab }) => {
  const { exclude, control } = setup(lab, true);
  exclude();
  control();
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "apps/neurosa-connect/src/cli.ts", "mcp"],
    {
      env: {
        PATH: process.env.PATH,
        NEUROSA_API_URL: lab.url,
        NEUROSA_API_TOKEN: lab.tokens.claude,
        NEUROSA_PROVIDER: "claude",
        NEUROSA_BRAIN_ID: lab.brainId,
      },
    },
  );
  const exit = once(child, "exit");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
  function send(method: string, params: object, id?: number) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n");
  }
  async function read(id: number) {
    const line = await lines.next();
    if (line.done) throw new Error("Missing MCP response");
    const reply = z
      .object({ id: z.literal(id), result: z.unknown() })
      .parse(JSON.parse(line.value));
    console.info("MCP", JSON.stringify(reply));
    return reply.result;
  }
  try {
    send(
      "initialize",
      {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "audit", version: "1" },
      },
      1,
    );
    expect(await read(1)).toMatchObject({ serverInfo: { name: "neurosa-connect" } });
    send("notifications/initialized", {});
    send("tools/call", { name: "neurosa_recall", arguments: { query: "DemoFirm follow-up" } }, 2);
    const result = z
      .object({
        content: z.array(z.object({ text: z.string() })),
        isError: z.literal(false).optional(),
      })
      .parse(await read(2));
    const c = z
      .object({ ledgerValid: z.literal(true), text: z.string() })
      .parse(JSON.parse(result.content[0]!.text));
    onlyDraft(c.text);
    send(
      "tools/call",
      { name: "neurosa_recall", arguments: { query: "follow-up", ...action, limit: 1 } },
      3,
    );
    const scoped = await read(3);
    clean(scoped);
    expect(JSON.stringify(scoped)).toContain("Firma kontrolna");
    send(
      "tools/call",
      {
        name: "neurosa_start_session",
        arguments: { query: "follow-up", sessionId: "scoped", ...action },
      },
      4,
    );
    const started = await read(4);
    clean(started);
    expect(JSON.stringify(started)).toContain("Firma kontrolna");
    send(
      "tools/call",
      {
        name: "neurosa_recall",
        arguments: { query: "DemoFirm", mode: "ACTIONABLE", projectId: "shared" },
      },
      5,
    );
    expect(await read(5)).toMatchObject({ isError: true });
  } finally {
    child.stdin.end();
    child.kill();
    await exit;
    clearTimeout(timer);
  }
}, 15000);
