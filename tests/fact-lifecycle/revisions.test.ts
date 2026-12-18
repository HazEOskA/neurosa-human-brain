import { test, type Lab } from "./fixture";
import { pair, draft, ban, onlyDraft, both } from "./scenarios";
function replace({ k }: Lab) {
  const a = k.write("chatgpt", draft).document;
  const b = k.write("chatgpt", { ...ban, factKey: draft.factKey, expectedRevision: 1 }).document;
  expect(b.documentId).toBe(a.documentId);
  expect(b.revision).toBe(2);
  return { documentId: a.documentId, revision: 1 };
}
test("B01 single key", ({ lab }) => {
  const old = replace(lab);
  expect(lab.db.listDocumentRevisions(old.documentId)).toHaveLength(2);
  const c = lab.k.context("DemoFirm");
  expect(c.text).toContain(ban.content);
  expect(c.text).not.toContain(draft.content);
});
test("B02 distinct keys", ({ lab }) => {
  const { a, b } = pair(lab);
  expect(a.documentId).not.toBe(b.documentId);
  both(lab.k.context("DemoFirm").text);
});
test("B03 missing keys", ({ lab }) => {
  for (const { title, content } of [draft, ban]) lab.k.write("chatgpt", { title, content });
  expect(lab.db.listDocuments()).toHaveLength(2);
  both(lab.k.context("DemoFirm").text);
});
test("B04 archived", ({ lab }) => {
  const { a } = pair(lab);
  lab.k.update("chatgpt", a.documentId, { archived: true }, 1);
  const c = lab.k.context("DemoFirm");
  expect(c.text).toContain(ban.content);
  expect(c.text).not.toContain(draft.content);
});
test("B05 historical archived", ({ lab }) => {
  const { a } = pair(lab);
  lab.k.update("chatgpt", a.documentId, { archived: true }, 1);
  const c = lab.k.context("DemoFirm", 12000, 10, { documentId: a.documentId, revision: 1 });
  both(c.text);
  expect(c.references[0]).toMatchObject({ sourceCurrent: false });
});
test("B06 historical wins dedup", ({ lab }) => {
  const old = replace(lab);
  const c = lab.k.context("DemoFirm", 12000, 10, old);
  onlyDraft(c.text);
  expect(c.references).toEqual([expect.objectContaining({ ...old, sourceCurrent: false })]);
});
test("B07 stale revision", ({ lab }) => {
  replace(lab);
  expect(() => lab.k.write("chatgpt", { ...draft, expectedRevision: 1 })).toThrow(/revision/i);
  expect(lab.db.listDocuments()[0]?.content).toBe(ban.content);
});
test("B08 idempotent retry", ({ lab }) => {
  const write = () => lab.k.write("chatgpt", { ...draft, idempotencyKey: "retry" });
  const first = write();
  expect(write()).toMatchObject({
    deduplicated: true,
    document: { documentId: first.document.documentId, revision: 1 },
  });
  expect(lab.db.listDocuments()).toHaveLength(1);
});
