import { compileSource } from "@neurosa/compiler";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";
import { SharedKnowledge } from "@neurosa/workspace/knowledge";

it("rejects a stale source target even when a split resets the document revision to the same number", () => {
  const repository = new SqliteRuntimeRepository(":memory:");
  const runtime = new NeurosaRuntime(repository);
  runtime.load(
    compileSource("brain PreviewCas { region R { neuron N { threshold: 0.5 } } }", "cas.nsa").ir,
  );
  const knowledge = new SharedKnowledge(repository, "PreviewCas");
  const base = {
    projectId: "A",
    title: "Synthetic",
    content: "Shared source v1",
    source: { type: "CHAT_EXPORT" as const, id: "source-a", version: "hash-first" },
    expectedRevision: 0,
    expectedSourceDocumentId: null,
  };
  try {
    const first = knowledge.write("writer", base).document;
    const second = knowledge.write("writer", {
      ...base,
      source: { ...base.source, id: "source-b" },
    }).document;
    expect(second.documentId).toBe(first.documentId);
    const preview = { ...base, expectedRevision: 1, expectedSourceDocumentId: first.documentId };
    const split = knowledge.write("writer", {
      ...preview,
      content: "First accepted correction",
      source: { ...base.source, version: "hash-second" },
    }).document;
    expect(split.documentId).not.toBe(first.documentId);
    expect(split.revision).toBe(preview.expectedRevision);
    const eventCount = runtime.listEvents().length;
    expect(() =>
      knowledge.write("writer", {
        ...preview,
        content: "Stale preview must not overwrite",
        source: { ...base.source, version: "hash-stale" },
      }),
    ).toThrow(/powiązanie źródła/u);
    expect(repository.loadDocument(split.documentId)?.content).toBe("First accepted correction");
    expect(repository.loadDocument(first.documentId)?.content).toBe(base.content);
    expect(runtime.listEvents()).toHaveLength(eventCount);
    expect(runtime.verifyLedger().valid).toBe(true);
  } finally {
    runtime.close();
  }
});

it("binds a new-source preview to absence while preserving legacy identical replay without that precondition", () => {
  const repository = new SqliteRuntimeRepository(":memory:");
  const runtime = new NeurosaRuntime(repository);
  runtime.load(
    compileSource("brain PreviewAbsent { region R { neuron N { threshold: 0.5 } } }", "cas.nsa").ir,
  );
  const knowledge = new SharedKnowledge(repository, "PreviewAbsent");
  const base = {
    projectId: "A",
    title: "Synthetic",
    content: "Same immutable source",
    source: { type: "CHAT_EXPORT" as const, id: "source", version: "same-hash" },
  };
  try {
    const first = knowledge.write("writer", base);
    expect(() => knowledge.write("writer", { ...base, expectedSourceDocumentId: null })).toThrow(
      /powiązanie źródła/u,
    );
    expect(knowledge.write("writer", base)).toMatchObject({
      deduplicated: true,
      document: { documentId: first.document.documentId, revision: 1 },
    });
  } finally {
    runtime.close();
  }
});

it("keeps a native edit between two imports readable in HISTORY without approving it", () => {
  const repository = new SqliteRuntimeRepository(":memory:");
  const runtime = new NeurosaRuntime(repository);
  runtime.load(
    compileSource(
      "brain EditHistory { region R { neuron N { threshold: 0.5 } } }",
      "edit-history.nsa",
    ).ir,
  );
  const knowledge = new SharedKnowledge(repository, "EditHistory");
  const base = {
    projectId: "A",
    title: "Synthetic history",
    content: "Import version one",
    source: { type: "CHAT_EXPORT" as const, id: "source", version: "hash-one" },
  };
  try {
    const first = knowledge.write("importer", base).document;
    const edit = knowledge.update(
      "editor",
      first.documentId,
      { content: "Manual edit between imports" },
      1,
    );
    knowledge.write("importer", {
      ...base,
      content: "Import version three",
      source: { ...base.source, version: "hash-three" },
      expectedRevision: 2,
      expectedSourceDocumentId: first.documentId,
    });
    const history = knowledge.recall("Manual edit", { projectId: "A", mode: "HISTORY" });
    expect("text" in history && history.text).toContain(edit.content);
    expect(history.references).toMatchObject([
      {
        documentId: first.documentId,
        revision: 2,
        contentHash: edit.contentHash,
        sourceCurrent: false,
        actionable: false,
      },
    ]);
    const snapshot = knowledge.recall("unrelated", {
      projectId: "A",
      mode: "HISTORY",
      sourceRevision: { documentId: first.documentId, revision: 2 },
    });
    expect("text" in snapshot && snapshot.text).toContain(edit.content);
    for (const mode of ["CURRENT", "ACTIONABLE"] as const)
      expect(
        knowledge.recall("Manual edit", { projectId: "A", mode, scope: "ALL_ACTIONS" }).references,
      ).toEqual([]);
  } finally {
    runtime.close();
  }
});
