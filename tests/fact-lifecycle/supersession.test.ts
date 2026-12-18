import { test, type Lab } from "./fixture";
function init(lab: Lab) {
  const l = lab.k.lifecycle("shared"),
    c = { actorId: "operator", reason: "replace", expectedRevision: 0 };
  for (const s of ["x", "y"]) l.registerSubject(s, "COMPANY", s, c);
  for (const id of ["a", "b", "c", "d"]) {
    const doc = lab.k.write("a", { title: id, content: id }).document;
    l.registerFact(id === "d" ? "y" : "x", id, doc.documentId, 1, c);
    l.openFact(id, { ...c, expectedRevision: 1 });
  }
  return { l, c: { ...c, expectedRevision: 2 } };
}
test("chain", ({ lab }) => {
  const { l, c } = init(lab);
  l.supersedeFact("a", "b", c);
  l.supersedeFact("b", "c", c);
  expect(l.getFactLifecycle("a")?.supersededBy).toBe("b");
  expect(l.getFactLifecycle("b")?.supersededBy).toBe("c");
  expect(l.getFactLifecycle("c")?.status).toBe("OPEN");
});
test("self loop", ({ lab }) => {
  const { l, c } = init(lab);
  expect(() => l.supersedeFact("a", "a", c)).toThrow(/successor/);
});
test("cycle", ({ lab }) => {
  const { l, c } = init(lab);
  l.supersedeFact("a", "b", c);
  expect(() => l.supersedeFact("b", "a", c)).toThrow(/successor/);
});
test("no fork or reopen", ({ lab }) => {
  const { l, c } = init(lab);
  l.supersedeFact("a", "b", c);
  expect(() => l.supersedeFact("a", "c", { ...c, expectedRevision: 3 })).toThrow();
  expect(() => l.reopenFact("a", { ...c, expectedRevision: 3 })).toThrow();
});
test("same successor for two facts", ({ lab }) => {
  const { l, c } = init(lab);
  for (const id of ["a", "b"]) l.supersedeFact(id, "c", c);
  expect(l.verifyLifecycleConsistency()).toBe("PASS");
  expect(l.getFactLifecycle("b")?.supersededBy).toBe("c");
});
test("cross subject and project", ({ lab }) => {
  const { l, c } = init(lab);
  expect(() => l.supersedeFact("a", "d", c)).toThrow();
  expect(() => lab.k.lifecycle("different").supersedeFact("a", "b", c)).toThrow();
});
for (const archived of [true, false])
  test("reject stale successor, archived=" + String(archived), ({ lab }) => {
    const { l, c } = init(lab);
    const id = l.getFactLifecycle("b")!.documentId;
    lab.k.update("a", id, archived ? { archived: true } : { content: "new" }, 1);
    expect(() => l.supersedeFact("a", "b", c)).toThrow(/successor/);
    expect(l.getFactLifecycle("a")?.status).toBe("OPEN");
  });
