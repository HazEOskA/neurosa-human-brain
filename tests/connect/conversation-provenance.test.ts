import { parseConversationExport } from "@neurosa/ingest";

const message = (role: string, text: string) => ({ author: { role }, content: { parts: [text] } });
const mapping = {
  alternate: { parent: "first", message: message("assistant", "Unverified alternate answer") },
  selected: { parent: "first", message: message("user", "Explicit later correction") },
  first: { parent: "root", message: message("user", "Initial source statement") },
  root: { message: null },
};

it("selects current_node ancestry in parent order and retains marked alternate messages", () => {
  const parsed = parseConversationExport(
    { id: "chat", current_node: "selected", mapping },
    "chatgpt",
  )[0]!;
  expect(parsed.content).toContain("Gałąź główna (current_node): selected");
  expect(parsed.content.indexOf("Initial source statement")).toBeLessThan(
    parsed.content.indexOf("Explicit later correction"),
  );
  expect(parsed.content.indexOf("Explicit later correction")).toBeLessThan(
    parsed.content.indexOf("Unverified alternate answer"),
  );
  expect(parsed.content).toMatch(/## user — selected\nCzas: UNKNOWN; rodzic: first\nGałąź: MAIN/u);
  expect(parsed.content).toMatch(
    /## assistant — alternate\nCzas: UNKNOWN; rodzic: first\nGałąź: ALTERNATE/u,
  );
  const reordered = Object.fromEntries(Object.entries(mapping).reverse());
  expect(
    parseConversationExport(
      { id: "chat", current_node: "selected", mapping: reordered },
      "chatgpt",
    )[0],
  ).toEqual(parsed);
});

it.each([undefined, "missing"])(
  "does not invent a main branch for current_node=%s",
  (current_node) => {
    const parsed = parseConversationExport({ id: "chat", current_node, mapping }, "chatgpt")[0]!;
    expect(parsed.content).toContain("Gałąź główna (current_node): UNKNOWN");
    expect(parsed.content).not.toContain("Gałąź: MAIN");
    expect(parsed.content).not.toContain("Gałąź: ALTERNATE");
    for (const text of [
      "Initial source statement",
      "Explicit later correction",
      "Unverified alternate answer",
    ])
      expect(parsed.content).toContain(text);
  },
);

it("retains cyclic or dangling ancestry as UNKNOWN, without fabricating source order", () => {
  for (const badMapping of [
    {
      a: { parent: "b", message: message("user", "A") },
      b: { parent: "a", message: message("user", "B") },
    },
    {
      a: { parent: "missing", message: message("user", "A") },
      b: { parent: "a", message: message("user", "B") },
    },
  ]) {
    const parsed = parseConversationExport(
      { id: "bad", current_node: "b", mapping: badMapping },
      "chatgpt",
    )[0]!;
    expect(parsed.content).toContain("Gałąź główna (current_node): UNKNOWN");
    expect(parsed.content.match(/Gałąź: UNKNOWN/gu)).toHaveLength(2);
  }
});

it("accepts neutral events and preserves source metadata and an explicit correction", () => {
  const parsed = parseConversationExport(
    {
      corpus_id: "neutral-corpus",
      current_node: "e2",
      events: [
        {
          id: "alternate",
          role: "assistant",
          text: "Budget 2000 is only a claim",
          parent: "e1",
          at: null,
          branch: "alternate",
        },
        {
          id: "e2",
          role: "user",
          text: "Correction: budget 800",
          parent: "e1",
          at: "2026-12-18T10:00:00Z",
          kind: "correction",
          key: "budget",
          value: 800,
          corrects: ["e1"],
        },
        {
          id: "e1",
          role: "user",
          text: "Budget 1000",
          parent: null,
          at: "2026-12-16T10:00:00Z",
          kind: "decision",
          key: "budget",
          value: 1000,
        },
      ],
    },
    "neutral",
  )[0]!;
  expect(parsed.id).toBe("neutral-corpus");
  expect(parsed.content).toContain("Czas: 2026-12-18T10:00:00Z; rodzic: e1");
  expect(parsed.content).toContain('"corrects":["e1"]');
  expect(parsed.content).toContain('"value":800');
  expect(parsed.content).toMatch(
    /## assistant — alternate\nCzas: UNKNOWN; rodzic: e1\nGałąź: ALTERNATE/u,
  );
  expect(parsed.content.indexOf("Budget 1000")).toBeLessThan(
    parsed.content.indexOf("Correction: budget 800"),
  );
});

it("rejects neutral events without stable, unique IDs rather than silently merging them", () => {
  for (const events of [
    [{ text: "No ID" }],
    [
      { id: "same", text: "A" },
      { id: "same", text: "B" },
    ],
  ])
    expect(() => parseConversationExport({ corpus_id: "bad", events }, "neutral")).toThrow(
      /identyfikator/iu,
    );
});

it("keeps duplicate IDs in older flat exports without asserting an ambiguous main branch", () => {
  const parsed = parseConversationExport(
    {
      id: "flat",
      current_node: "same",
      messages: [
        { id: "same", role: "user", content: "First retained message" },
        { id: "same", role: "assistant", content: "Second retained message" },
      ],
    },
    "other",
  )[0]!;
  expect(parsed.content).toContain("First retained message");
  expect(parsed.content).toContain("Second retained message");
  expect(parsed.content.match(/Gałąź: UNKNOWN/gu)).toHaveLength(2);
});
