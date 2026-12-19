import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrainApiServer, type BrainApiCredential } from "@neurosa/brain-api";
import { compileSource } from "@neurosa/compiler";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";

type Json = Record<string, unknown>;
const ir = compileSource(
  "brain SourcePolicy { region R { neuron N { threshold: 0.5 } } }",
  "source-policy.nsa",
).ir;

it("real HTTP recall filters automatic audit context before limit, keeps scoped history after restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "neurosa-source-policy-"));
  const database = join(directory, "brain.db");
  const tokens = {
    writer: randomUUID(),
    reader: randomUUID(),
    other: randomUUID(),
    multi: randomUUID(),
  };
  const credentials: BrainApiCredential[] = [
    {
      agentId: "writer",
      token: tokens.writer,
      scopes: ["brain:read", "memory:read", "memory:write"],
      projectAccess: [{ projectId: "A", read: true, write: true }],
    },
    {
      agentId: "reader",
      token: tokens.reader,
      scopes: ["brain:read", "memory:read"],
      projectAccess: [{ projectId: "A", read: true, write: false }],
    },
    {
      agentId: "other",
      token: tokens.other,
      scopes: ["brain:read", "memory:read", "memory:write"],
      projectAccess: [{ projectId: "B", read: true, write: true }],
    },
    {
      agentId: "multi",
      token: tokens.multi,
      scopes: ["brain:read", "memory:read"],
      projectAccess: [
        { projectId: "A", read: true, write: false },
        { projectId: "B", read: true, write: false },
      ],
    },
  ];
  async function start() {
    const repository = new SqliteRuntimeRepository(database);
    const runtime = new NeurosaRuntime(repository);
    runtime.load(ir);
    const server = new BrainApiServer(runtime, repository, {
      credentials,
      rateLimitPerMinute: 10000,
    });
    const { url } = await server.start({ host: "127.0.0.1", port: 0 });
    return {
      async request(actor: keyof typeof tokens, path: string, body?: Json) {
        const response = await fetch(url + "/api/v1/" + path, {
          method: body === undefined ? "GET" : "POST",
          headers: { authorization: "Bearer " + tokens[actor], "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        return { status: response.status, data: (await response.json()) as Json };
      },
      async close() {
        try {
          expect(runtime.verifyLedger().valid).toBe(true);
        } finally {
          await server.close();
          runtime.close();
        }
      },
    };
  }
  let live: Awaited<ReturnType<typeof start>> | undefined;
  try {
    live = await start();
    const content = "Canaryneedle " + "literal source statement ".repeat(100);
    const saved = await live.request("writer", "brain/observe", {
      projectId: "A",
      title: "Source",
      content,
      idempotencyKey: "source-policy-canary",
    });
    expect(saved.status).toBe(201);
    const document = saved.data.document as Json;
    let auditId = "";
    for (let index = 0; index < 30; index++) {
      const audit = await live.request("writer", "brain/observe", {
        projectId: "A",
        title: "Canaryneedle",
        pinned: index === 0,
        content: JSON.stringify({
          schema: "osa.memory_event.v1",
          kind: ["CHAT_PROVENANCE", "VERIFIED_RUNTIME", "DIAGNOSTIC_TEST"][index % 3],
        }),
      });
      expect(audit.status).toBe(201);
      if (index === 0) auditId = String((audit.data.document as Json).documentId);
    }
    expect(
      (
        await live.request("other", "brain/observe", {
          projectId: "B",
          title: "Canaryneedle",
          content: "Canaryneedle forbidden cross-project content",
        })
      ).status,
    ).toBe(201);
    const input = { query: "Canaryneedle", includeCore: true, limit: 1 };
    const verifyLegacy = async () => {
      const result = await live!.request("reader", "brain/recall", input);
      expect(result.status).toBe(200);
      expect(result.data).toMatchObject({ mode: "HISTORY", legacy: true, ledgerValid: true });
      expect(result.data.references).toEqual([
        expect.objectContaining({
          documentId: document.documentId,
          revision: 1,
          contentHash: document.contentHash,
        }),
      ]);
      expect(result.data.text).toContain("literal source statement");
      expect(result.data.text).not.toContain("forbidden cross-project");
    };
    await verifyLegacy();
    const auditRead = await live.request("reader", "documents/" + auditId);
    expect(auditRead.status).toBe(200);
    expect(auditRead.data.content).toContain("CHAT_PROVENANCE");
    // Explicit HISTORY deliberately retains audit records as historical source material.
    const history = await live.request("reader", "brain/recall", {
      ...input,
      projectId: "A",
      mode: "HISTORY",
      limit: 100,
    });
    expect(history.status).toBe(200);
    expect(history.data.references).toEqual(
      expect.arrayContaining([expect.objectContaining({ documentId: auditId })]),
    );
    expect(
      (
        await live.request("reader", "brain/observe", {
          projectId: "A",
          title: "Denied",
          content: "Denied",
        })
      ).status,
    ).toBe(403);
    expect(
      (await live.request("reader", "brain/recall", { ...input, projectId: "B", mode: "HISTORY" }))
        .status,
    ).toBe(403);
    expect((await live.request("multi", "brain/recall", input)).status).toBe(403);
    expect(
      (await live.request("multi", "brain/recall", { ...input, projectId: "A", mode: "HISTORY" }))
        .status,
    ).toBe(200);
    await live.close();
    live = undefined;
    live = await start();
    await verifyLegacy();
    const after = await live.request("reader", "documents/" + String(document.documentId));
    expect(after.status).toBe(200);
    expect(after.data).toMatchObject({ content, revision: 1, contentHash: document.contentHash });
  } finally {
    if (live) await live.close();
    await rm(directory, { recursive: true, force: true });
  }
});
