import { randomUUID } from "node:crypto";
import { test, expect, vi } from "vitest";
import { BrainApiServer } from "@neurosa/brain-api";
import { compileSource } from "@neurosa/compiler";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";
import { SharedKnowledge, Halted } from "@neurosa/workspace/knowledge";
import { temporary } from "../fact-lifecycle/fixture";
const ir = compileSource(
  "brain Control { region R { neuron N { threshold: 0.5 } } }",
  "control.nsa",
).ir;
async function open(path = ":memory:") {
  const db = new SqliteRuntimeRepository(path),
    runtime = new NeurosaRuntime(db);
  runtime.load(ir);
  const k = new SharedKnowledge(db, "Control");
  const user = randomUUID(),
    agent = randomUUID(),
    legacy = randomUUID();
  const grant = (projectId: string) => ({ projectId, read: true, write: true });
  const api = new BrainApiServer(runtime, db, {
    credentials: [
      {
        token: user,
        agentId: "human",
        scopes: ["human:stop", "human:resume", "memory:read"],
        projectAccess: [grant("A")],
      },
      {
        token: agent,
        agentId: "agent",
        scopes: ["admin"],
        projectAccess: [grant("A"), grant("B")],
      },
      { token: legacy, agentId: "old", scopes: ["admin"], projectAccess: "legacy-all" },
    ],
  });
  const { url } = await api.start({ host: "127.0.0.1", port: 0 });
  async function req(
    route: string,
    body?: unknown,
    token = user,
    key: string = randomUUID(),
    method = body ? "POST" : "GET",
  ) {
    const r = await fetch(url + "/api/v1/" + route, {
      method,
      headers: {
        authorization: "Bearer " + token,
        "idempotency-key": key,
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: r.status,
      data: (await r.json()) as { epoch: number; halted: boolean; eventId: string },
    };
  }
  const stop = (key?: string) => req("projects/A/stop", { reason: "test" }, user, key);
  const resume = (epoch: number, key?: string) =>
    req("projects/A/resume", { reason: "review", epoch }, user, key);
  const write = (projectId = "A") =>
    req("brain/remember", { projectId, title: "Item", content: "Synthetic" }, agent);
  return {
    db,
    url,
    k,
    agent,
    legacy,
    user,
    req,
    stop,
    resume,
    write,
    close: async () => {
      await api.close();
      runtime.close();
    },
  };
}
async function run(fn: (l: Awaited<ReturnType<typeof open>>) => Promise<void>) {
  const l = await open();
  try {
    await fn(l);
    expect(l.db.verifyLedger().valid).toBe(true);
  } finally {
    await l.close();
  }
}
for (const op of ["stop", "resume"])
  test("agent cannot " + op, () =>
    run(async (l) => {
      expect((await l.req("projects/A/" + op, { reason: "x" }, l.agent)).status).toBe(403);
    }),
  );
test("human grant limited", () =>
  run(async (l) => {
    expect((await l.req("projects/B/stop", { reason: "x" })).status).toBe(403);
  }));
test("missing epoch", () =>
  run(async (l) => {
    await l.stop();
    expect((await l.req("projects/A/resume", { reason: "x" })).status).toBe(400);
  }));
test("new STOP supersedes old resume", () =>
  run(async (l) => {
    const a = await l.stop();
    expect(a.status).toBe(200);
    expect((await l.stop()).data.epoch).toBe(2);
    expect((await l.resume(a.data.epoch)).status).toBe(409);
    expect((await l.write()).status).toBe(423);
    expect((await l.resume(2)).data).toMatchObject({ halted: false, epoch: 3 });
    expect((await l.write()).status).toBe(201);
  }));
test("retry returns current state", () =>
  run(async (l) => {
    const a = await l.stop("same");
    expect(await l.stop("same")).toEqual(a);
    await l.resume(1, "resume");
    await l.stop();
    expect((await l.resume(1, "resume")).data).toMatchObject({ epoch: 3, halted: true });
    expect((await l.resume(3, "same")).status).toBe(409);
  }));
test("other project and reads continue", () =>
  run(async (l) => {
    await l.stop();
    expect((await l.write("B")).status).toBe(201);
    expect((await l.req("projects/A/state")).data.halted).toBe(true);
    expect(
      (await l.req("brain/recall", { projectId: "A", mode: "CURRENT", query: "Item" }, l.agent))
        .status,
    ).toBe(200);
  }));
test("session and lifecycle", () =>
  run(async (l) => {
    l.k.startSession("agent", "s", "A", "test");
    await l.stop();
    expect(() => l.k.completeSession("agent", "s", [])).toThrow(Halted);
    expect(() => l.k.startSession("agent", "s2", "A", "test")).toThrow(Halted);
    expect(() =>
      l.k.lifecycle("A").registerSubject("x", "COMPANY", "Demo", {
        actorId: "agent",
        reason: "test",
        expectedRevision: 0,
      }),
    ).toThrow(Halted);
  }));
for (const method of ["PATCH", "DELETE"])
  test("halt " + method, () =>
    run(async (l) => {
      await l.write();
      const d = l.db.listDocuments()[0]!;
      await l.stop();
      expect(
        (
          await l.req(
            "documents/" + d.documentId,
            method === "PATCH" ? { title: "x" } : undefined,
            l.agent,
            "key",
            method,
          )
        ).status,
      ).toBe(423);
      expect(l.db.loadDocument(d.documentId)).toEqual(d);
    }),
  );
test("global activation paused", () =>
  run(async (l) => {
    await l.stop();
    expect((await l.req("brain/activate", { seedNeuronIds: ["N"] }, l.legacy)).status).toBe(423);
  }));
test("race and concurrent resume", () =>
  run(async (l) => {
    const results = await Promise.all([l.stop(), ...Array.from({ length: 20 }, () => l.write())]);
    expect(results[0].status).toBe(200);
    expect(results.slice(1).every((r) => [201, 423].includes(r.status))).toBe(true);
    const events = l.db.listEvents();
    const i = events.findIndex((e) => e.eventType === "HUMAN_STOP");
    expect(i).toBeGreaterThan(-1);
    expect(events.slice(i + 1).some((e) => e.eventType === "MEMORY_WRITTEN")).toBe(false);
    expect((await Promise.all([l.resume(1), l.resume(1)])).map((r) => r.status).sort()).toEqual([
      200, 409,
    ]);
  }));
test("failed append rolls back", () =>
  run(async (l) => {
    const original = l.db.appendEvent.bind(l.db);
    vi.spyOn(l.db, "appendEvent").mockImplementationOnce((e) => {
      original(e);
      throw new Error("Injected");
    });
    expect((await l.stop()).status).toBe(500);
    expect((await l.req("projects/A/state")).data.epoch).toBe(0);
    expect((await l.stop()).data.epoch).toBe(1);
  }));
test("persistent halt on SQLite reopen", () =>
  temporary(async (path) => {
    const a = await open(path);
    try {
      expect((await a.stop()).status).toBe(200);
    } finally {
      await a.close();
    }
    const b = await open(path);
    try {
      expect((await b.write()).status).toBe(423);
      expect((await b.resume(1)).status).toBe(200);
      expect(b.db.verifyLedger().valid).toBe(true);
    } finally {
      await b.close();
    }
  }));

test("N5 HTTP, SDK and MCP share project state and operator boundaries", async () => {
  const { NeurosaConnect } = await import("@neurosa/connect");
  const { createMcpHandler } = await import("../../apps/neurosa-connect/src/mcp");
  await run(async (l) => {
    const client = (token: string) =>
      new NeurosaConnect({ baseUrl: l.url, brainId: "Control", provider: "osa", token });
    const human = client(l.user),
      bot = client(l.agent);
    const handle = createMcpHandler(bot);
    const rpc = async (method: string, params = {}) =>
      (
        (await handle({ method, params, id: 1, jsonrpc: "2.0" })) as {
          result: { content: { text: string }[]; tools: { name: string }[] };
        }
      ).result;
    await rpc("initialize");
    const tools = (await rpc("tools/list")).tools.map((t) => t.name);
    expect(tools.sort()).toEqual([
      "neurosa_complete_session",
      "neurosa_project_state",
      "neurosa_recall",
      "neurosa_remember",
      "neurosa_start_session",
    ]);
    const state = (projectId: string) =>
      rpc("tools/call", { name: "neurosa_project_state", arguments: { projectId } });
    expect(await state("C")).toMatchObject({
      isError: true,
      structuredContent: { httpStatus: 403 },
    });
    expect(
      await rpc("tools/call", { name: "neurosa_resume", arguments: { projectId: "A" } }),
    ).toMatchObject({ isError: true });
    await expect(bot.stopProject("A", "agent", randomUUID())).rejects.toMatchObject({
      status: 403,
    });
    const key = randomUUID();
    const sessionId = randomUUID();
    await bot.startSession("A", "N5", sessionId, 2048, { mode: "HISTORY" });
    const item = {
      sessionId,
      projectId: "A",
      title: "N5",
      content: "shared",
      kind: "decision" as const,
      idempotencyKey: randomUUID(),
    };
    const stopped = await human.stopProject("A", "operator", key);
    expect(stopped).toMatchObject({ epoch: 1, halted: true });
    expect(await human.stopProject("A", "operator", key)).toEqual(stopped);
    expect((await l.req("projects/A/state")).data).toEqual(stopped);
    expect(JSON.parse((await state("A")).content[0]!.text)).toEqual(stopped);
    expect((await l.write()).status).toBe(423);
    await expect(bot.remember(item)).rejects.toMatchObject({ status: 423 });
    expect(await rpc("tools/call", { name: "neurosa_remember", arguments: item })).toMatchObject({
      isError: true,
      structuredContent: { httpStatus: 423 },
    });
    expect(await bot.projectState("B")).toMatchObject({ halted: false });
    await expect(bot.resumeProject("A", 1, "agent", randomUUID())).rejects.toMatchObject({
      status: 403,
    });
    await expect(human.resumeProject("A", 2, "old", randomUUID())).rejects.toMatchObject({
      status: 409,
    });
    expect(await human.resumeProject("A", 1, "confirm", randomUUID())).toMatchObject({
      epoch: 2,
      halted: false,
    });
    const saved = await bot.remember(item);
    const replay = await rpc("tools/call", { name: "neurosa_remember", arguments: item });
    expect(saved).toMatchObject({ deduplicated: false });
    expect(JSON.parse(replay.content[0]!.text)).toEqual({
      ...(saved as object),
      deduplicated: true,
    });
    expect(await human.stopProject("A", "operator", key)).toMatchObject({
      epoch: 2,
      halted: false,
    });
  });
});
