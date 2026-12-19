import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrainApiServer } from "@neurosa/brain-api";
import { compileSource } from "@neurosa/compiler";
import type { BrainDocument } from "@neurosa/document-domain";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";
import { NativeBrainWorkspace } from "@neurosa/workspace";

const projectId = "synthetic-relations";
const hash = (content: string) => createHash("sha256").update(content).digest("hex");
const ir = compileSource(
  "brain Relations { region R { neuron N { threshold: 0.5 } } }",
  "synthetic-relations.nsa",
).ir;

async function open(path: string) {
  const repository = new SqliteRuntimeRepository(path);
  const runtime = new NeurosaRuntime(repository);
  runtime.load(ir);
  const token = randomUUID();
  const api = new BrainApiServer(runtime, repository, {
    credentials: [
      {
        agentId: "synthetic",
        token,
        scopes: ["brain:read", "memory:read", "memory:write"],
        projectAccess: [{ projectId, read: true, write: true }],
      },
    ],
  });
  const { url } = await api.start({ host: "127.0.0.1", port: 0 });
  return {
    repository,
    async request(route: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
      const response = await fetch(url + "/api/v1/" + route, {
        method,
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
          "x-neurosa-brain-id": "Relations",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(10000),
      });
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    },
    async close() {
      try {
        await api.close();
      } finally {
        runtime.close();
      }
    },
  };
}

function imported(content: string, id: string) {
  return {
    title: "Synthetic repeated relations",
    content,
    projectId,
    kind: "observation",
    source: { type: "CHAT_EXPORT", id, version: hash(content) },
    expectedRevision: 0,
    expectedSourceDocumentId: null,
    idempotencyKey: "synthetic:" + id,
  };
}

const cases = [
  {
    name: "repeated wikilinks and distinct aliases",
    content: "[[Target]] repeated [[Target]]; [[Target|first]] [[Target|second]]",
    tags: [],
    links: 3,
  },
  {
    name: "case variants of normalized tags",
    content: "---\ntags: [Example, example, other]\n---\n#EXAMPLE #example #other",
    tags: ["example", "other"],
    links: 0,
  },
];

it.each(cases)(
  "real HTTP import, readback, idempotency and restart: $name",
  async ({ content, tags, links }) => {
    const directory = await mkdtemp(join(tmpdir(), "neurosa-relation-restart-"));
    const path = join(directory, "brain.db");
    let live: Awaited<ReturnType<typeof open>> | undefined;
    try {
      live = await open(path);
      const payload = imported(content, "synthetic-" + randomUUID());
      const written = await live.request("brain/observe", payload);
      expect(written.status).toBe(201);
      const receipt = written.body.document as BrainDocument;
      const readback = await live.request("documents/" + receipt.documentId);
      expect(readback.status).toBe(200);
      expect(readback.body).toMatchObject({
        documentId: receipt.documentId,
        revision: 1,
        content,
        contentHash: hash(content),
        archived: false,
        deletedAt: null,
      });
      expect((readback.body.tags as string[]).map((tag) => tag.toLowerCase()).sort()).toEqual(tags);
      expect(readback.body.links).toHaveLength(links);
      const revisions = live.repository.listDocumentRevisions(receipt.documentId);
      expect(revisions).toHaveLength(1);
      expect(revisions[0]?.snapshot.content).toBe(content);
      expect(revisions[0]?.contentHash).toBe(hash(content));
      const eventsBefore = live.repository.listEvents().length;
      const repeated = await live.request("brain/observe", payload);
      expect(repeated.status).toBe(200);
      expect(repeated.body.deduplicated).toBe(true);
      expect(live.repository.listEvents()).toHaveLength(eventsBefore);
      const sourceRoute =
        "brain/source?" +
        new URLSearchParams({ projectId, type: "CHAT_EXPORT", id: payload.source.id }).toString();
      expect((await live.request(sourceRoute)).body).toMatchObject({
        documentId: receipt.documentId,
        revision: 1,
        contentHash: hash(content),
      });
      expect(live.repository.verifyLedger().valid).toBe(true);
      await live.close();
      live = undefined;
      live = await open(path);
      const restarted = await live.request("documents/" + receipt.documentId);
      expect(restarted.status).toBe(200);
      expect(restarted.body).toEqual(readback.body);
      expect((await live.request(sourceRoute)).body).toMatchObject({
        documentId: receipt.documentId,
        revision: 1,
        contentHash: hash(content),
      });
      expect(live.repository.verifyLedger().valid).toBe(true);
    } finally {
      if (live) await live.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);

it("updates repeated relations, retains immutable source text/revisions, resolves backlinks and replaces stale relations", async () => {
  const directory = await mkdtemp(join(tmpdir(), "neurosa-relation-update-"));
  let live: Awaited<ReturnType<typeof open>> | undefined;
  try {
    live = await open(join(directory, "brain.db"));
    const targetWrite = await live.request("brain/observe", {
      title: "Target",
      content: "Synthetic target",
      path: "Target.md",
      projectId,
    });
    expect(targetWrite.status).toBe(201);
    const target = targetWrite.body.document as BrainDocument;
    const original = "Original [[Old]] #old";
    const written = await live.request("brain/observe", imported(original, "synthetic-update"));
    expect(written.status).toBe(201);
    const id = (written.body.document as BrainDocument).documentId;
    const repeated = "[[Target]] [[Target]] [[Target|first]] [[Target|second]] #Example #example";
    const update = await live.request(
      "documents/" + id,
      { content: repeated, expectedRevision: 1 },
      "PATCH",
    );
    expect(update.status).toBe(200);
    const readback = (await live.request("documents/" + id)).body;
    expect(readback).toMatchObject({ revision: 2, content: repeated, contentHash: hash(repeated) });
    expect(readback.links).toHaveLength(3);
    expect(
      (readback.links as BrainDocument["links"]).every(
        (link) => link.resolvedDocumentId === target.documentId,
      ),
    ).toBe(true);
    expect(readback.tags).toHaveLength(1);
    expect((await live.request("documents/" + target.documentId)).body.backlinks).toEqual([id]);
    expect(
      live.repository.listDocumentRevisions(id).map((version) => version.snapshot.content),
    ).toEqual([original, repeated]);
    const final = "No relations remain";
    expect(
      (await live.request("documents/" + id, { content: final, expectedRevision: 2 }, "PATCH"))
        .status,
    ).toBe(200);
    expect((await live.request("documents/" + id)).body).toMatchObject({
      revision: 3,
      content: final,
      tags: [],
      links: [],
    });
    expect((await live.request("documents/" + target.documentId)).body.backlinks).toEqual([]);
    expect(
      live.repository.listDocumentRevisions(id).map((version) => version.snapshot.content),
    ).toEqual([original, repeated, final]);
    expect(live.repository.verifyLedger().valid).toBe(true);
  } finally {
    if (live) await live.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it("non-duplicate relation constraint errors still abort and roll back the document and its revision", () => {
  const repository = new SqliteRuntimeRepository(":memory:");
  repository.initialize();
  try {
    const workspace = new NativeBrainWorkspace(repository);
    const first = workspace.createDocument({
      title: "Synthetic",
      path: "synthetic.md",
      content: "Original [[Target]] #tag",
    });
    const canonicalBefore = repository.loadDocument(first.documentId);
    const snapshotsBefore = repository.listDocumentRevisions(first.documentId);
    const changed = {
      ...first,
      revision: 2,
      content: "Changed",
      contentHash: hash("Changed"),
      attachments: [
        {
          attachmentId: "invalid-synthetic-attachment",
          fileName: "test.txt",
          mimeType: null,
          sizeBytes: 0,
          contentHash: hash(""),
          storagePath: "synthetic/test.txt",
        },
      ],
    } as unknown as BrainDocument;
    expect(() => repository.saveDocument(changed)).toThrow();
    expect(repository.loadDocument(first.documentId)).toEqual(canonicalBefore);
    expect(repository.listDocumentRevisions(first.documentId)).toEqual(snapshotsBefore);
  } finally {
    repository.close();
  }
});
