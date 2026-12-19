import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseConversationExport } from "../../packages/neurosa-ingest/src/conversation-export.ts";
import { prepareMemory } from "../../ui/starter/memory-bridge.mjs";

const root = new URL("./", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const canonical = JSON.parse(await read("fixtures/canonical-events.json"));
const oracle = JSON.parse(await read("expected/semantic-oracle.json"));

test("benchmark and real runtime use identical fixture bytes", async () => {
  for (const name of ["context.md", "context-neutral.json", "context-chatgpt.json"]) {
    assert.deepEqual(
      await readFile(new URL("fixtures/" + name, root)),
      await readFile(new URL("../../ui/starter/tests/fixtures/" + name, import.meta.url)),
    );
  }
});
test("Markdown, neutral JSON and ChatGPT contain the exact same fifteen event objects", async () => {
  const markdown = await read("fixtures/context.md");
  const neutral = JSON.parse(await read("fixtures/context-neutral.json"));
  const chat = JSON.parse(await read("fixtures/context-chatgpt.json"));
  const mdEvents = [...markdown.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1]));
  const chatEvents = Object.values(chat[0].mapping)
    .filter((n) => n.message)
    .map((n) => JSON.parse(n.message.content.parts[0]));
  assert.equal(canonical.events.length, 15);
  assert.deepEqual(mdEvents, canonical.events);
  assert.deepEqual(neutral.events, canonical.events);
  assert.deepEqual(chatEvents, canonical.events);
  assert.equal(chat[0].current_node, canonical.current_node);
});

test("each supported comparison route yields one historical source document retaining every event text", async () => {
  for (const [filename, format] of [
    ["context.md", "raw"],
    ["context-neutral.json", "raw"],
    ["context-chatgpt.json", "structured"],
  ]) {
    const raw = await read("fixtures/" + filename);
    const prepared = prepareMemory(
      { provider: "ChatGPT", filename, format, raw },
      parseConversationExport,
    );
    assert.equal(prepared.docs.length, 1, filename);
    for (const e of canonical.events)
      assert.ok(prepared.docs[0].content.includes(e.text), filename + "/" + e.id);
    assert.equal(prepared.docs[0].source.type, "CHAT_EXPORT");
    assert.equal(prepared.docs[0].source.modifiedAt, undefined);
    assert.equal(prepared.docs[0].factKey, undefined);
  }
});

test("oracle is separately curated and cites real synthetic user events rather than assistant or branch claims", () => {
  assert.equal(oracle.status, "CURATED_TEST_EXPECTATION_NOT_ENGINE_OUTPUT");
  const events = new Map(canonical.events.map((e) => [e.id, e]));
  for (const [key, expected] of Object.entries(oracle.expected_current)) {
    const evidence = events.get(expected.source);
    assert.ok(evidence, expected.source);
    assert.equal(evidence.role, "user", expected.source);
    assert.equal(evidence.branch, "main", expected.source);
    assert.equal(evidence.key, key);
    assert.equal(evidence.value, expected.value);
    for (const old of expected.obsolete ?? []) assert.ok(evidence.corrects.includes(old));
  }
  assert.equal(oracle.engine_after_observation_import.CURRENT_references, 0);
  assert.equal(oracle.engine_after_observation_import.ACTIONABLE_references, 0);
  assert.equal(oracle.engine_after_observation_import.automatic_semantic_resolution, false);
});

test("all branch links and dates remain represented; UNKNOWN is not given a fabricated timestamp", async () => {
  const chat = JSON.parse(await read("fixtures/context-chatgpt.json"))[0];
  for (const e of canonical.events) {
    const n = chat.mapping[e.id];
    assert.equal(n.parent, e.parent ?? "root");
    assert.equal(n.message.author.role, e.role);
    assert.equal(n.message.create_time, e.at === "UNKNOWN" ? null : Date.parse(e.at) / 1000);
  }
  assert.equal(chat.mapping.N8B01.parent, "N8E10");
  assert.equal(chat.current_node, "N8E14");
  const rendered = parseConversationExport([chat], "ChatGPT")[0].content;
  assert.match(rendered, /## user — N8E14\nCzas: UNKNOWN/);
  assert.match(rendered, /## assistant — N8B01/);
});

test("documented neutral conversations/messages adapter preserves all fifteen events and is natively structured", async () => {
  const raw = await read("fixtures/context-neutral-conversations.json");
  const neutral = JSON.parse(raw);
  assert.deepEqual(
    neutral.conversations[0].messages.map((m) => JSON.parse(m.content)),
    canonical.events,
  );
  const prepared = prepareMemory(
    { provider: "Inny", filename: "context-neutral-conversations.json", format: "structured", raw },
    parseConversationExport,
  );
  assert.equal(prepared.docs.length, 1);
  for (const e of canonical.events) assert.ok(prepared.docs[0].content.includes(e.text), e.id);
  assert.ok(prepared.docs[0].content.includes("Czas: 2026-12-18T10:06:00Z"));
});
