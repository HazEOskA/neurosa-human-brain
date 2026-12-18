import { test, open, temporary, type Lab } from "./fixture";
import { draft, reimport, both } from "./scenarios";
const c = { actorId: "operator", reason: "owner decision", expectedRevision: 0 };
function setup(lab: Lab) {
  const l = lab.k.lifecycle("shared");
  l.registerSubject("company:demofirm", "COMPANY", "DemoFirm", c);
  l.linkSubjectAlias("company:demofirm", "DemoFirm", c);
  l.excludeSubject("DemoFirm", "OUTREACH", c);
  return l;
}
test("D01 scope inheritance", ({ lab }) => {
  const l = setup(lab);
  for (const s of ["OUTREACH", "EMAIL", "CALL", "FOLLOW_UP", "TASK_CREATION"] as const)
    expect(l.resolveActionEligibility("company:demofirm", s)).toBe("DENIED");
});
test("D02 reimport stays denied despite recall", async ({ lab }) => {
  const l = setup(lab);
  both((await reimport(lab)).text);
  const d = lab.db.listDocuments().find((x) => x.title === "Stary plik")!;
  l.registerFact("company:demofirm", "copy", d.documentId, 1, c);
  l.openFact("copy", { ...c, expectedRevision: 1 });
  expect(l.resolveActionEligibility("DemoFirm", "EMAIL", "copy")).toBe("DENIED");
});
test("D03 agent cannot undo exclusion", ({ lab }) => {
  const l = setup(lab);
  expect(() => l.excludeSubject("DemoFirm", "OUTREACH", { ...c, actorId: "bot" })).toThrow();
  expect(l.resolveActionEligibility("DEMOFIRM", "FOLLOW_UP")).toBe("DENIED");
});
test("D04 durable restriction", () =>
  temporary(async (path) => {
    const first = await open(path);
    try {
      setup(first);
    } finally {
      await first.close();
    }
    const second = await open(path);
    try {
      expect(second.k.lifecycle("shared").resolveActionEligibility("demofirm", "CALL")).toBe(
        "DENIED",
      );
    } finally {
      await second.close();
    }
  }));
test("D05 history retained", ({ lab }) => {
  const d = lab.k.write("a", draft).document;
  setup(lab);
  expect(lab.db.listDocumentRevisions(d.documentId)[0]?.snapshot.content).toBe(draft.content);
  expect(lab.k.context("DemoFirm").text).toContain(draft.content);
});
test("D06 independent company and stale evidence", ({ lab }) => {
  const l = setup(lab);
  l.registerSubject("control", "COMPANY", "Control", c);
  const doc = lab.k.write("a", { title: "control", content: "Call control" }).document;
  l.registerFact("control", "control-call", doc.documentId, 1, c);
  expect(l.resolveActionEligibility("control", "CALL", "control-call")).toBe("UNKNOWN");
  l.openFact("control-call", { ...c, expectedRevision: 1 });
  expect(l.resolveActionEligibility("control", "CALL", "control-call")).toBe("ELIGIBLE");
  lab.k.update("a", doc.documentId, { content: "changed" }, 1);
  expect(l.resolveActionEligibility("control", "CALL", "control-call")).toBe("REQUIRES_APPROVAL");
});
test("D07 unrecognized and cross-project", ({ lab }) => {
  const l = setup(lab);
  expect(l.resolveActionEligibility("DemoFirm SA", "CALL")).toBe("UNKNOWN");
  expect(lab.k.lifecycle("other").resolveActionEligibility("DemoFirm", "CALL")).toBe("UNKNOWN");
});
test("alias collision and isolated channel", ({ lab }) => {
  const l = setup(lab);
  l.registerSubject("x", "COMPANY", "X", c);
  expect(() => l.linkSubjectAlias("x", "  DEMOFIRM ", c)).toThrow();
  expect(() => l.registerSubject("DEMOFIRM", "COMPANY", "X", c)).toThrow();
  l.excludeSubject("x", "EMAIL", c);
  expect(l.resolveActionEligibility("x", "CALL")).toBe("UNKNOWN");
  expect(l.resolveActionEligibility("x", "EMAIL")).toBe("DENIED");
  expect(l.getSubjectRestrictions("x")).toHaveLength(1);
});
