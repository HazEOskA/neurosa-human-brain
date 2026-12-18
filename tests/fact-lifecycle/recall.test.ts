import { test } from "./fixture";
import { pair, draft, ban, both, onlyDraft, control } from "./scenarios";
test("A01 both current", ({ lab }) => {
  const { a, b } = pair(lab);
  const c = lab.k.context("DemoFirm");
  both(c.text);
  expect(c.references).toHaveLength(2);
  for (const d of [a, b])
    expect(c.references).toContainEqual(
      expect.objectContaining({ documentId: d.documentId, revision: 1, sourceCurrent: true }),
    );
});
test("A02 limit one", ({ lab }) => {
  pair(lab);
  onlyDraft(lab.k.context("DemoFirm", 12000, 1).text);
});
test("A03 follow-up", ({ lab }) => {
  pair(lab);
  onlyDraft(lab.k.context("DemoFirm follow-up").text);
});
test("A04 lexical fallback", ({ lab }) => {
  pair(lab);
  onlyDraft(lab.k.context("Jakie następne działania obejmują DemoFirm follow-up?").text);
});
test("A05 short query bypasses event filter", ({ lab }) => {
  lab.k.write("chatgpt", {
    title: "DemoFirm",
    content: JSON.stringify({
      schema: "osa.memory_event.v1",
      kind: "CHAT_PROVENANCE",
      note: "DemoFirm archiwum",
    }),
  });
  expect(lab.k.context("DemoFirm").references).toHaveLength(1);
  expect(lab.k.context("DemoFirm archiwum dodatkowy termin").references).toHaveLength(0);
});
test("A06 pinned draft outside search", ({ lab }) => {
  pair(lab, true);
  const c = lab.k.context("wykluczony");
  both(c.text);
  expect(c.references[0]).toMatchObject({ core: true });
});
test("A07 truncation", ({ lab }) => {
  lab.k.write("chatgpt", { ...draft, content: draft.content + " ".repeat(1000) });
  lab.k.write("claude", ban);
  both(lab.k.context("DemoFirm").text);
  const c = lab.k.context("DemoFirm", 512);
  expect(c.truncated).toBe(true);
  onlyDraft(c.text);
});
test("A08 independent company", ({ lab }) => {
  pair(lab);
  for (const [kind, content] of [
    ["observation", "DemoFirm jest potencjalnym klientem"],
    ["event", "Przygotowano draft wiadomości do DemoFirm"],
    ["observation", "Historyczna analiza przedsiębiorstwa DemoFirm"],
    ["decision", "Firma kontrolna pozostaje aktywna"],
    ["event", control],
  ] as const)
    lab.k.write("chatgpt", { kind, title: "Wpis", content });
  const c = lab.k.context("follow-up");
  expect(c.text).toContain(control);
  onlyDraft(c.text);
});
