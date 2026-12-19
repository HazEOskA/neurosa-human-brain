import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrainApiServer, type BrainApiCredential } from "@neurosa/brain-api";
import { compileSource } from "@neurosa/compiler";
import { NeurosaConnect } from "@neurosa/connect";
import type { MemoryWrite } from "@neurosa/document-domain";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";

type Saved = {
  document: { documentId: string; revision: number; contentHash: string; content: string };
};
type SourceState = {
  projectId: string;
  source: { type: "CHAT_EXPORT"; id: string };
  documentId: string | null;
  revision: number;
  contentHash: string | null;
};
const hash = (content: string) => createHash("sha256").update(content).digest("hex");
const ir = compileSource(
  "brain CheckpointProof { region R { neuron N { threshold: 0.5 } } }",
  "checkpoint.nsa",
).ir;

it("reads the authorized current source revision without writes and uses it for conflict-safe HTTP import after dedup, edits, split and restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "neurosa-source-checkpoint-"));
  const database = join(directory, "brain.db");
  const tokens = {
    writer: randomUUID(),
    reader: randomUUID(),
    foreign: randomUUID(),
    noRead: randomUUID(),
    noGrant: randomUUID(),
  };
  const credentials: BrainApiCredential[] = [
    {
      agentId: "writer",
      token: tokens.writer,
      scopes: ["brain:read", "memory:read", "memory:write", "human:stop"],
      projectAccess: [{ projectId: "A", read: true, write: true }],
    },
    {
      agentId: "reader",
      token: tokens.reader,
      scopes: ["brain:read", "memory:read"],
      projectAccess: [{ projectId: "A", read: true, write: false }],
    },
    {
      agentId: "foreign",
      token: tokens.foreign,
      scopes: ["brain:read", "memory:read", "memory:write"],
      projectAccess: [{ projectId: "B", read: true, write: true }],
    },
    {
      agentId: "noRead",
      token: tokens.noRead,
      scopes: ["memory:write"],
      projectAccess: [{ projectId: "A", read: true, write: true }],
    },
    { agentId: "noGrant", token: tokens.noGrant, scopes: ["memory:read"], projectAccess: [] },
  ];
  async function start() {
    const repository = new SqliteRuntimeRepository(database);
    const runtime = new NeurosaRuntime(repository);
    runtime.load(ir);
    const api = new BrainApiServer(runtime, repository, { credentials, rateLimitPerMinute: 10000 });
    const { url } = await api.start();
    const client = (actor: keyof typeof tokens) =>
      new NeurosaConnect({
        baseUrl: url,
        token: tokens[actor],
        brainId: "CheckpointProof",
        provider: "other",
      });
    return {
      repository,
      runtime,
      url,
      client,
      async close() {
        await api.close();
        runtime.close();
      },
    };
  }
  let live: Awaited<ReturnType<typeof start>> | undefined;
  const sourceId = "chatgpt:synthetic/correction?part=1&branch=main";
  const path = (id = sourceId, projectId = "A") =>
    "brain/source?" + new URLSearchParams({ projectId, type: "CHAT_EXPORT", id }).toString();
  const input = (id: string, content: string, expectedRevision: number): MemoryWrite => ({
    projectId: "A",
    kind: "observation",
    title: "Synthetic import",
    content,
    expectedRevision,
    source: { type: "CHAT_EXPORT", id, version: hash(content) },
  });
  try {
    live = await start();
    const read = async (id = sourceId) =>
      (await live!.client("reader").request(path(id))) as SourceState;
    const before = live.runtime.listEvents().length;
    expect(await read()).toEqual({
      projectId: "A",
      source: { type: "CHAT_EXPORT", id: sourceId },
      documentId: null,
      revision: 0,
      contentHash: null,
    });
    expect(live.runtime.listEvents()).toHaveLength(before);
    expect(live.repository.listDocuments()).toHaveLength(0);
    // Both scope and project grant are required, even for an absent source.
    for (const actor of ["foreign", "noRead", "noGrant"] as const)
      await expect(live.client(actor).request(path())).rejects.toMatchObject({ status: 403 });
    for (const query of [
      "type=CHAT_EXPORT&id=x",
      "projectId=*&type=CHAT_EXPORT&id=x",
      "projectId=A&type=UNKNOWN&id=x",
      "projectId=A&type=CHAT_EXPORT&id=",
    ])
      await expect(live.client("reader").request("brain/source?" + query)).rejects.toMatchObject({
        status: 400,
      });
    expect((await fetch(live.url + "/api/v1/" + path())).status).toBe(401);
    await expect(
      live.client("writer").observe({
        projectId: "A",
        title: "Invalid",
        content: "Missing source",
        expectedSourceDocumentId: null,
      }),
    ).rejects.toMatchObject({ status: 400 });
    const first = (await live.client("writer").observe({
      ...input(sourceId, "Checkpointcanary budget 1000", 0),
      expectedSourceDocumentId: null,
    })) as Saved;
    const same = (await live
      .client("writer")
      .observe(input("second-source", first.document.content, 0))) as Saved;
    expect(same.document.documentId).toBe(first.document.documentId);
    const revision1 = await read();
    expect(revision1).toEqual({
      projectId: "A",
      source: { type: "CHAT_EXPORT", id: sourceId },
      documentId: first.document.documentId,
      revision: 1,
      contentHash: first.document.contentHash,
    });
    expect(await read("second-source")).toMatchObject({
      documentId: first.document.documentId,
      revision: 1,
    });
    const readEventCount = live.runtime.listEvents().length;
    await read();
    expect(live.runtime.listEvents()).toHaveLength(readEventCount);
    // A native edit advances the canonical revision without changing the import checkpoint.
    const patched = (await live
      .client("writer")
      .request("documents/" + first.document.documentId, "PATCH", {
        content: "Checkpointcanary manual correction",
        expectedRevision: 1,
      })) as Saved["document"];
    expect(patched.revision).toBe(2);
    expect(await read()).toMatchObject({ revision: 2, contentHash: hash(patched.content) });
    const changed = input(
      sourceId,
      "Checkpointcanary budget 800; deployment forbidden",
      revision1.revision,
    );
    await expect(live.client("writer").observe(changed)).rejects.toMatchObject({ status: 409 });
    expect(live.repository.loadDocument(first.document.documentId)?.content).toBe(patched.content);
    const preview = await read();
    const corrected = (await live.client("writer").observe({
      ...changed,
      expectedRevision: preview.revision,
      expectedSourceDocumentId: preview.documentId,
    })) as Saved;
    expect(corrected.document.documentId).not.toBe(first.document.documentId);
    expect(corrected.document.revision).toBe(1);
    expect(await read()).toMatchObject({
      documentId: corrected.document.documentId,
      revision: 1,
      contentHash: corrected.document.contentHash,
    });
    expect(await read("second-source")).toMatchObject({
      documentId: first.document.documentId,
      revision: 2,
      contentHash: patched.contentHash,
    });
    // Two previews of the split source cannot silently overwrite one another.
    const stale = await read();
    const newer = (await live
      .client("writer")
      .observe(input(sourceId, "Checkpointcanary corrected again: 750", stale.revision))) as Saved;
    await expect(
      live
        .client("writer")
        .observe(input(sourceId, "Checkpointcanary stale overwrite", stale.revision)),
    ).rejects.toMatchObject({ status: 409 });
    expect(await read()).toMatchObject({ revision: 2, contentHash: newer.document.contentHash });
    // Both old and new targets now have revision 2: the document ID guard catches this ABA case.
    await expect(
      live.client("writer").observe({
        ...input(sourceId, "Checkpointcanary stale target overwrite", 2),
        expectedSourceDocumentId: first.document.documentId,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await read()).toMatchObject({
      documentId: newer.document.documentId,
      revision: 2,
      contentHash: newer.document.contentHash,
    });
    const foreign = (await live.client("foreign").observe({
      ...input(sourceId, "Foreign source remains separate", 0),
      projectId: "B",
    })) as Saved;
    expect(foreign.document.documentId).not.toBe(newer.document.documentId);
    await expect(live.client("reader").request(path(sourceId, "B"))).rejects.toMatchObject({
      status: 403,
    });
    expect(await live.client("foreign").request(path(sourceId, "B"))).toMatchObject({
      documentId: foreign.document.documentId,
      contentHash: foreign.document.contentHash,
    });
    const history = await live
      .client("reader")
      .recall("Checkpointcanary", 12000, { mode: "HISTORY", projectId: "A" });
    expect(history.text).toContain("budget 1000");
    expect(history.text).toContain("budget 800");
    expect(history.text).toContain("750");
    expect(
      (
        await live
          .client("reader")
          .recall("Checkpointcanary", 12000, { mode: "CURRENT", projectId: "A" })
      ).references,
    ).toEqual([]);
    await live.client("writer").stopProject("A", "Synthetic STOP control", "checkpoint-stop");
    expect(await read()).toMatchObject({ revision: 2, contentHash: newer.document.contentHash });
    await expect(
      live.client("writer").observe(input(sourceId, "Stopped overwrite", 2)),
    ).rejects.toMatchObject({ status: 423 });
    expect(live.runtime.verifyLedger().valid).toBe(true);
    await live.close();
    live = undefined;
    live = await start();
    expect(await read()).toMatchObject({
      documentId: newer.document.documentId,
      revision: 2,
      contentHash: newer.document.contentHash,
    });
    expect(
      await live.client("reader").request("documents/" + newer.document.documentId),
    ).toMatchObject(newer.document);
    expect((await live.client("reader").projectState("A")).halted).toBe(true);
    const nativeEdit = await live
      .client("reader")
      .recall("Checkpointcanary manual correction", 12000, { mode: "HISTORY", projectId: "A" });
    expect(nativeEdit.text).toContain(patched.content);
    expect(nativeEdit.references).toMatchObject([
      {
        documentId: first.document.documentId,
        revision: 2,
        contentHash: patched.contentHash,
        actionable: false,
      },
    ]);
    const explicitEdit = await live.client("reader").recall("unrelated", 12000, {
      mode: "HISTORY",
      projectId: "A",
      sourceRevision: { documentId: first.document.documentId, revision: 2 },
    });
    expect(explicitEdit.text).toContain(patched.content);
    expect(live.runtime.verifyLedger().valid).toBe(true);
  } finally {
    if (live) await live.close();
    await rm(directory, { recursive: true, force: true });
  }
});
