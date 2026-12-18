import { test, type Lab } from "./fixture";
import { draft } from "./scenarios";
function init(lab: Lab) {
  const l = lab.k.lifecycle("shared");
  const c = { actorId: "operator", reason: "review", expectedRevision: 0 };
  l.registerSubject("demofirm", "COMPANY", "DemoFirm", c);
  const doc = lab.k.write("a", draft).document;
  l.registerFact("demofirm", "f", doc.documentId, 1, c);
  return { l, c: { ...c, expectedRevision: 1 } };
}
test("initial unknown", ({ lab }) => {
  expect(init(lab).l.getFactLifecycle("f")?.status).toBe("UNKNOWN");
});
test("open", ({ lab }) => {
  const { l, c } = init(lab);
  expect(l.openFact("f", c).status).toBe("OPEN");
});
test("close open", ({ lab }) => {
  const { l, c } = init(lab);
  l.openFact("f", c);
  expect(l.closeFact("f", { ...c, expectedRevision: 2 }).validUntil).toBeTruthy();
});
test("reopen closed", ({ lab }) => {
  const { l, c } = init(lab);
  l.closeFact("f", c);
  l.reopenFact("f", { ...c, expectedRevision: 2 });
  expect(l.getFactLifecycle("f")).toMatchObject({ revision: 3, status: "OPEN", validUntil: null });
});
test("excluded is locked", ({ lab }) => {
  const { l, c } = init(lab);
  l.excludeFact("f", c);
  expect(() => l.reopenFact("f", { ...c, expectedRevision: 2 })).toThrow(/Forbidden/);
});
test("close twice", ({ lab }) => {
  const { l, c } = init(lab);
  l.closeFact("f", c);
  expect(() => l.closeFact("f", { ...c, expectedRevision: 2 })).toThrow(/Forbidden/);
});
test("reason required", ({ lab }) => {
  const { l, c } = init(lab);
  expect(() => l.openFact("f", { ...c, reason: " " })).toThrow(/Invalid/);
});
test("open cannot bypass reopen", ({ lab }) => {
  const { l, c } = init(lab);
  l.closeFact("f", c);
  expect(() => l.openFact("f", { ...c, expectedRevision: 2 })).toThrow(/Forbidden/);
});
test("closed to excluded", ({ lab }) => {
  const { l, c } = init(lab);
  l.closeFact("f", c);
  expect(l.excludeFact("f", { ...c, expectedRevision: 2 }).status).toBe("EXCLUDED");
});
test("legacy unclassified", ({ lab }) => {
  lab.k.write("a", draft);
  expect(lab.k.lifecycle("shared").getFactLifecycle("missing")).toBeNull();
});
test("closed and excluded facts cannot support action", ({ lab }) => {
  const { l, c } = init(lab);
  l.closeFact("f", c);
  expect(l.resolveActionEligibility("demofirm", "CALL", "f")).toBe("DENIED");
  l.excludeFact("f", { ...c, expectedRevision: 2 });
  expect(l.resolveActionEligibility("demofirm", "CALL", "f")).toBe("DENIED");
});
