import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrainApiServer, type BrainApiCredential } from "@neurosa/brain-api";
import { BrainApiServer as CandidateBrainApiServer } from "../../packages/neurosa-brain-api/src/index";
import { compileSource } from "@neurosa/compiler";
import { NeurosaConnect } from "@neurosa/connect";
import { NeurosaIngest, parseConversationExport } from "@neurosa/ingest";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";

type Saved = {
  document: { documentId: string; contentHash: string; revision: number; content: string };
};
const events = [
  {
    id: "initial",
    role: "user",
    text: "Sourcecanary budget 1000",
    parent: null,
    at: "2026-12-16T10:00:00Z",
  },
  {
    id: "correction",
    role: "user",
    text: "Sourcecanary correction: budget 800; deployment forbidden",
    parent: "initial",
    at: "2026-12-18T10:00:00Z",
    corrects: ["initial"],
  },
  {
    id: "alternate",
    role: "assistant",
    text: "Sourcecanary unsupported claim: deployment done",
    parent: "initial",
    at: "2026-12-18T11:00:00Z",
  },
];

it("imports source branches through real HTTP/SQLite and retains observations across restart without approving facts", async () => {
  // Guard the test harness against dependencies resolving to an unmodified source snapshot.
  expect(BrainApiServer).toBe(CandidateBrainApiServer);
  console.info(
    "N8_MODULE_PROVENANCE",
    JSON.stringify({
      entry: new URL("../../packages/neurosa-brain-api/src/index.ts", import.meta.url).href,
      aliasEqualsCandidate: BrainApiServer === CandidateBrainApiServer,
    }),
  );
  const directory = await mkdtemp(join(tmpdir(), "neurosa-conversation-proof-"));
  const database = join(directory, "brain.db");
  const projectId = "source-history";
  const tokens = { writer: randomUUID(), reader: randomUUID() };
  const credentials: BrainApiCredential[] = [
    {
      agentId: "writer",
      token: tokens.writer,
      scopes: ["brain:read", "memory:read", "memory:write"],
      projectAccess: [{ projectId, read: true, write: true }],
    },
    {
      agentId: "reader",
      token: tokens.reader,
      scopes: ["brain:read", "memory:read"],
      projectAccess: [{ projectId, read: true, write: false }],
    },
  ];
  const ir = compileSource(
    "brain ConversationProof { region R { neuron N { threshold: 0.5 } } }",
    "conversation.nsa",
  ).ir;
  async function start() {
    const repository = new SqliteRuntimeRepository(database);
    const runtime = new NeurosaRuntime(repository);
    runtime.load(ir);
    const api = new BrainApiServer(runtime, repository, { credentials, rateLimitPerMinute: 1000 });
    const { url } = await api.start();
    const client = (actor: keyof typeof tokens) =>
      new NeurosaConnect({
        baseUrl: url,
        token: tokens[actor],
        brainId: "ConversationProof",
        provider: "other",
      });
    return {
      repository,
      runtime,
      writer: client("writer"),
      reader: client("reader"),
      async close() {
        await api.close();
        runtime.close();
      },
    };
  }
  let live: Awaited<ReturnType<typeof start>> | undefined;
  const saved: Saved[] = [];
  try {
    live = await start();
    const ingest = new NeurosaIngest(live.writer, projectId);
    const neutral = { corpus_id: "neutral", current_node: "correction", events };
    const chatgpt = {
      id: "chatgpt",
      current_node: "correction",
      mapping: Object.fromEntries(
        [...events].reverse().map((event) => [
          event.id,
          {
            parent: event.parent,
            message: {
              author: { role: event.role },
              create_time: event.at,
              content: { parts: [event.text] },
            },
          },
        ]),
      ),
    };
    for (const [provider, value] of [
      ["neutral", neutral],
      ["chatgpt", chatgpt],
    ] as const) {
      const expected = parseConversationExport(value, provider)[0]!;
      const result = (await ingest.conversations(value, provider)) as Saved[];
      expect(result).toHaveLength(1);
      expect(result[0]!.document.content).toBe(expected.content);
      expect(result[0]!.document.contentHash).toBe(
        createHash("sha256").update(expected.content).digest("hex"),
      );
      saved.push(result[0]!);
      expect(expected.content.indexOf(events[0]!.text)).toBeLessThan(
        expected.content.indexOf(events[1]!.text),
      );
      expect(expected.content).toMatch(/## assistant — alternate\n[^\n]+\nGałąź: ALTERNATE/u);
      const before = live.runtime.listEvents().length;
      await ingest.conversations(value, provider);
      expect(live.runtime.listEvents()).toHaveLength(before);
    }
    const markdown = events
      .map(
        (event) =>
          `## ${event.id}\nRola: ${event.role}; czas: ${event.at}; rodzic: ${event.parent ?? "brak"}; gałąź: ${event.id === "alternate" ? "ALTERNATE" : "MAIN"}\n${event.text}`,
      )
      .join("\n\n");
    saved.push(
      (await ingest.document("Markdown sources", markdown, {
        type: "FILE",
        id: "synthetic.md",
        version: createHash("sha256").update(markdown).digest("hex"),
      })) as Saved,
    );
    expect(live.repository.listDocuments()).toHaveLength(3);
    expect(live.runtime.verifyLedger().valid).toBe(true);
    await live.close();
    live = undefined;
    live = await start();
    for (const receipt of saved) {
      const document = (await live.reader.request(
        "documents/" + receipt.document.documentId,
      )) as Saved["document"];
      expect(document).toMatchObject(receipt.document);
      for (const event of events) expect(document.content).toContain(event.text);
    }
    const history = await live.reader.recall("Sourcecanary", 12000, { mode: "HISTORY", projectId });
    expect(history.references).toHaveLength(3);
    for (const event of events) expect(history.text).toContain(event.text);
    expect(
      (await live.reader.recall("Sourcecanary", 12000, { mode: "CURRENT", projectId })).references,
    ).toEqual([]);
    expect(
      (
        await live.reader.recall("Sourcecanary", 12000, {
          mode: "ACTIONABLE",
          projectId,
          scope: "ALL_ACTIONS",
        })
      ).references,
    ).toEqual([]);
    await expect(
      live.reader.observe({ projectId, title: "Denied", content: "No writer scope" }),
    ).rejects.toMatchObject({ status: 403 });
    expect(live.runtime.verifyLedger().valid).toBe(true);
  } finally {
    if (live) await live.close();
    await rm(directory, { recursive: true, force: true });
  }
});
