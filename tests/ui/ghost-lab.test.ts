import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  demoView,
  failedView,
  simulationView,
} from "../../packages/neurosa-ghost-ui/src/adapters";
import { demoEdges, demoMemories } from "../../packages/neurosa-ghost-ui/src/demo";
import { exportFiles } from "../../packages/neurosa-ghost-ui/src/export";
import {
  ImportError,
  ingest,
  matches,
  MAX_BYTES,
  similarity,
  strongestPairs,
  type ImportFormat,
} from "../../packages/neurosa-ghost-ui/src/ingest";
import {
  GhostReadError,
  READ_SCHEMA,
  readFailure,
  snapshotView,
  stillReadable,
} from "../../packages/neurosa-ghost-ui/src/read";
import { STRINGS } from "../../packages/neurosa-ghost-ui/src/strings";

const REFERENCE = "packages/neurosa-ghost-ui/reference/index.html";
const t = STRINGS.pl;
const run = (raw: string, format: ImportFormat = "json", session = {}) =>
  ingest(raw, format, "", { memories: [], edges: [], seq: 0, ...session }, t);
const failure = (raw: string, format: ImportFormat = "json", session = {}) => {
  try {
    run(raw, format, session);
  } catch (error) {
    if (error instanceof ImportError) return error.code;
    throw error;
  }
  return "ACCEPTED";
};

describe("original", () => {
  it("keeps the supplied file byte for byte", () => {
    expect(createHash("sha256").update(readFileSync(REFERENCE)).digest("hex")).toBe(
      "916bd711f2269d16a36b8d379b744deefd789f8761abbbbd27da0e10623dec53",
    );
  });

  it("keeps the original demo data in Polish and the same structure in English", () => {
    const html = readFileSync(REFERENCE, "utf8");
    const pl = demoMemories("pl");
    const en = demoMemories("en");
    expect(pl).toHaveLength(16);
    expect(demoEdges()).toHaveLength(20);
    for (const m of pl)
      for (const text of [m.id, m.title, m.source, m.content, ...m.tags])
        expect(html).toContain(`'${text}'`);
    expect(en.map((m) => [m.id, m.createdAt])).toEqual(pl.map((m) => [m.id, m.createdAt]));
  });
});

describe("import", () => {
  it("rejects content over the limit instead of shortening it", () => {
    expect(run(JSON.stringify([{ content: "x".repeat(20000) }])).memories[0]?.content).toHaveLength(
      20000,
    );
    expect(failure(JSON.stringify([{ content: "x".repeat(20001) }]))).toBe("TOO_LONG");
    expect(failure("# A\n" + "x".repeat(20001), "md")).toBe("TOO_LONG");
  });

  it.each([
    ["````md\n```\n# Kod\n```\n````"],
    ["~~~\n```\n# Kod\n~~~"],
    ["```\n# Kod\n```js\n# Kod\n```"],
  ])("keeps headings inside a code block: %j", (code) => {
    const { memories } = run(`# Jeden\n${code}\n# Dwa\ntekst`, "md");
    expect(memories.map((m) => m.title)).toEqual(["Jeden", "Dwa"]);
    expect(memories[0]?.content).toBe(code);
  });

  it("reads JSON with relations and remaps identifiers", () => {
    const { memories, edges } = run(
      JSON.stringify({
        memories: [
          { id: "x", title: "A", content: "pierwsza", tags: ["t", 7, " "], source: "S" },
          { id: "y", content: "druga\nlinia", createdAt: "2026-01-02T03:04:05Z" },
        ],
        connections: [{ a: "x", b: "y", score: 400 }, { a: "x", b: "nope" }, null],
      }),
    );
    expect(memories.map((m) => [m.id, m.title, m.source, m.origin])).toEqual([
      ["i001", "A", "S", "imported"],
      ["i002", "druga", "JSON", "imported"],
    ]);
    expect(memories[0]?.tags).toEqual(["t"]);
    expect(memories[1]?.createdAt).toBe("2026-01-02T03:04:05.000Z");
    expect(memories[0]?.provenance).toContain("oryginalny ID: x");
    expect(edges).toEqual([{ a: "i001", b: "i002", kind: "sim", score: 100 }]);
  });

  it("splits Markdown on headings but not inside code fences", () => {
    const { memories } = run("wstęp\n# Jeden\nabc\n```\n# kod\n```\n## Dwa\ndef", "md");
    expect(memories.map((m) => m.title)).toEqual(["wstęp", "Jeden", "Dwa"]);
    expect(memories[1]?.content).toContain("# kod");
  });

  it.each([
    ["{", "json", "BAD_JSON"],
    ["null", "json", "BAD_SHAPE"],
    ['{"memories":{}}', "json", "BAD_SHAPE"],
    ['[{"title":"x"}]', "json", "BAD_CONTENT"],
    ['[{"content":"ok"},{"content":5}]', "json", "BAD_CONTENT"],
    ["[[]]", "json", "BAD_CONTENT"],
    ["[]", "json", "NOTHING"],
    ["  \n", "md", "EMPTY"],
    ["# Sam nagłówek", "md", "NOTHING"],
    ["ą".repeat(MAX_BYTES / 2 + 1), "md", "TOO_BIG"],
    [JSON.stringify(Array(201).fill({ content: "x" })), "json", "TOO_MANY"],
  ] as const)("rejects invalid input %#", (raw, format, code) => {
    expect(failure(raw, format)).toBe(code);
  });

  it("rejects the whole import when the session would exceed its limit", () => {
    const { memories } = run(
      JSON.stringify(Array.from({ length: 199 }, (_, i) => ({ content: `n${String(i)}` }))),
    );
    const two = JSON.stringify([{ content: "nowa 1" }, { content: "nowa 2" }]);
    expect(failure(two, "json", { memories, seq: 199 })).toBe("SESSION_FULL");
  });

  it("treats markup, prototype keys and odd dates as plain data", () => {
    const raw =
      '[{"content":"<img src=x onerror=alert(1)>","title":"<script>1</script>","__proto__":{"admin":1},"createdAt":"never","tags":"x"}]';
    const [m] = run(raw).memories;
    expect(m?.content).toBe("<img src=x onerror=alert(1)>");
    expect(m?.tags).toEqual([]);
    expect(Number.isFinite(Date.parse(m?.createdAt ?? ""))).toBe(true);
    expect(({} as { admin?: number }).admin).toBeUndefined();
    expect(Object.keys(m ?? {})).not.toContain("admin");
  });

  it("restores its own export without losing relations", () => {
    const first = run(
      JSON.stringify({
        memories: [
          { id: "a", content: "jeden" },
          { id: "b", content: "dwa" },
        ],
        connections: [{ a: "a", b: "b", score: 12 }],
      }),
    );
    const again = JSON.stringify({ memories: first.memories, connections: first.edges });
    expect(run(again).edges).toEqual(first.edges);
    const repeated = run(again, "json", first);
    expect([repeated.memories.length, repeated.dupes, repeated.edges.length]).toEqual([0, 2, 0]);
  });
});

describe("search and simulation", () => {
  it("searches without diacritics in title, content, tags, source and provenance", () => {
    const found = (q: string) => demoMemories("pl").filter((m) => matches(m, q)).length;
    expect(found("PAMIEC")).toBe(found("pamięć"));
    expect(found("zrodlo")).toBeGreaterThan(0);
    expect(found("github")).toBe(4);
    expect(found("brak-takiego")).toBe(0);
  });

  it("scores shared words", () => {
    const [a, b] = demoMemories("pl");
    if (!a || !b) throw new Error("demo");
    expect(similarity(a, a).score).toBe(100);
    expect(similarity(a, b).score).toBe(similarity(b, a).score);
  });

  it("finds the same strongest pairs as comparing every pair", () => {
    const items = demoMemories("pl");
    const all = items
      .flatMap((a, i) => items.slice(i + 1).map((b) => ({ a, b, score: similarity(a, b).score })))
      .filter((p) => p.score > 0)
      .sort((p, q) => q.score - p.score);
    const expected = all.map((p) => [p.a.id, p.b.id]);
    expect(expected.length).toBeGreaterThan(3);
    expect(strongestPairs(items, () => false, Infinity)).toEqual(expected);
    const [first] = expected;
    expect(strongestPairs(items, (a, b) => a === first?.[0] && b === first[1], 3)).toEqual(
      expected.slice(1, 4),
    );
  });

  it("stays responsive with 200 memories of 20,000 characters", () => {
    const base = demoMemories("pl")[0];
    if (!base) throw new Error("demo");
    const items = Array.from({ length: 200 }, (_, i) => ({
      ...base,
      id: String(i),
      content: Array.from({ length: 2500 }, (_, k) => `w${String(k + i).padStart(6, "0")}`).join(" "),
    }));
    const start = performance.now();
    expect(strongestPairs(items, () => false, 3)).toHaveLength(3);
    const elapsed = performance.now() - start;
    console.log(`200 x 20,000 characters: ${elapsed.toFixed(0)} ms`);
    expect(elapsed).toBeLessThan(5000);
  });

  it("works on a detached copy", () => {
    const source = { ...demoView("pl"), mode: "read" as const };
    const copy = simulationView(source);
    copy.memories[0]?.tags.push("zmiana");
    copy.edges.pop();
    expect(source.memories[0]?.tags).not.toContain("zmiana");
    expect(source.edges).toHaveLength(20);
    expect(simulationView(failedView(readFailure(503))).memories).toEqual([]);
  });
});

describe("read view", () => {
  const doc = {
    documentId: "d1",
    title: "T",
    content: "C",
    tags: ["x"],
    path: "p.md",
    sourceType: "NATIVE",
    revision: 2,
    updatedAt: "2026-01-01T00:00:00.000Z",
    links: ["d2", "d2", "d1", "hidden"],
  };
  const snapshot = {
    schema: READ_SCHEMA,
    brainId: "B",
    projectId: "p",
    total: 9,
    documents: [doc, { ...doc, documentId: "d2", links: ["d1"] }],
  };

  it("draws only resolved links between readable documents", () => {
    const view = snapshotView(snapshot, t);
    expect(view.edges).toEqual([{ a: "d1", b: "d2", kind: "memory", score: null }]);
    expect(view.memories[0]).toMatchObject({
      origin: "memory",
      provenance: "Brain API · p.md · rewizja 2",
    });
    expect(view.meta).toMatchObject({ brainId: "B", projectId: "p", total: 9 });
  });

  it.each([
    null,
    {},
    { ...snapshot, schema: "other" },
    { ...snapshot, documents: [{ ...doc, updatedAt: "?" }] },
  ])("refuses a malformed snapshot %#", (value) => {
    expect(() => snapshotView(value, t)).toThrow(GhostReadError);
  });

  it("separates denial from unavailability and never carries data", () => {
    for (const status of [401, 403, 409, 423, 429])
      expect(readFailure(status).state).toBe("blocked");
    for (const status of [0, 404, 500, 502, 503]) expect(readFailure(status).state).toBe("offline");
    expect(failedView(readFailure(0))).toEqual({
      mode: "read",
      state: "offline",
      memories: [],
      edges: [],
      code: "UNAVAILABLE",
    });
  });
});

it("notices when a displayed memory is no longer readable", () => {
  const { memories } = demoView("pl");
  const documentIds = memories.map((m) => m.id);
  expect(stillReadable({ documentIds: [...documentIds, "new"] }, memories)).toBe(true);
  expect(stillReadable({ documentIds: documentIds.slice(1) }, memories)).toBe(false);
  expect(() => stillReadable({ status: "GOTOWY" }, memories)).toThrow(GhostReadError);
});

describe("export", () => {
  const session = (count: number, length: number) => {
    const base = demoMemories("pl")[0];
    if (!base) throw new Error("demo");
    const memories = Array.from({ length: count }, (_, i) => ({
      ...base,
      id: `m${String(i)}`,
      title: `Notatka ${String(i)}`,
      content: `${String(i)} `.padEnd(length - 1, 'ą"\n') + ".",
    }));
    // Neighbours, both ends and a hub, so relations stay inside files and cross them.
    const connections = memories.slice(1).flatMap((m, i) => [
      { a: `m${String(i)}`, b: m.id, kind: "sim" as const, score: i % 101 },
      ...(i ? [{ a: "m0", b: m.id, kind: "sim" as const, score: null }] : []),
    ]);
    const history = Array.from({ length: 300 }, (_, i) => ({ at: "", kind: "x", message: String(i) }));
    return { schema: "neurosa-ghost-lab/1", memories, connections, history };
  };
  const names = (result: Pick<ReturnType<typeof run>, "memories" | "edges">) => {
    const titles = new Map(result.memories.map((m) => [m.id, m.title]));
    return {
      memories: result.memories.map((m) => m.title + m.content).sort(),
      edges: result.edges
        .map((e) => [titles.get(e.a), titles.get(e.b)].sort().join() + String(e.score))
        .sort(),
    };
  };

  it("keeps one unchanged file up to the import limit", () => {
    const small = session(16, 200);
    expect(exportFiles(small)).toEqual([JSON.stringify(small, null, 2)]);
  });

  it.each([
    [180, 19000],
    [200, 20000],
  ])("restores %i memories of %i characters from files in any order", (count, length) => {
    const full = session(count, length);
    const files = exportFiles(full);
    expect(files.length).toBeGreaterThan(1);
    for (const file of files)
      expect(new TextEncoder().encode(file).length).toBeLessThanOrEqual(MAX_BYTES);
    for (const order of [files, [...files].reverse()]) {
      const all = { memories: [], edges: [], seq: 0 } as Omit<ReturnType<typeof run>, "dupes">;
      for (const file of order) {
        const result = run(file, "json", all);
        all.memories.push(...result.memories);
        all.edges.push(...result.edges);
        all.seq = result.seq;
      }
      expect(names(all)).toEqual(names({ memories: full.memories, edges: full.connections }));
    }
    const history = files.flatMap((f) => (JSON.parse(f) as { history: unknown[] }).history);
    expect(history).toHaveLength(300);
  });
});
