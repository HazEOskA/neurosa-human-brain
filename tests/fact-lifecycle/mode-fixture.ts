import type { Lab } from "./fixture";
import { pair, draft, ban } from "./scenarios";
export const action = { mode: "ACTIONABLE", scope: "FOLLOW_UP", projectId: "shared" } as const;
export const history = { mode: "HISTORY", projectId: "shared" } as const;
export const current = { mode: "CURRENT", projectId: "shared" } as const;
export const c = { actorId: "operator", reason: "explicit review", expectedRevision: 0 };
export function setup(lab: Lab, pinned = false) {
  const l = lab.k.lifecycle("shared");
  const { a, b } = pair(lab, pinned);
  l.registerSubject("company:demofirm", "COMPANY", "DemoFirm", c);
  l.linkSubjectAlias("company:demofirm", "DemoFirm", c);
  l.registerSubject("other", "COMPANY", "Control", c);
  function bind(id: string, doc: string, subject = "company:demofirm") {
    l.registerFact(subject, id, doc, 1, c);
    l.openFact(id, { ...c, expectedRevision: 1 });
  }
  bind("draft", a.documentId);
  const exclude = () => l.excludeSubject("DemoFirm", "OUTREACH", c);
  const control = () => {
    const d = lab.k.write("a", { title: "Control", content: "Firma kontrolna follow-up" }).document;
    bind("control", d.documentId, "other");
    return d;
  };
  return { a, b, l, bind, exclude, control };
}
export function clean(value: unknown) {
  const json = JSON.stringify(value);
  expect(json).not.toContain(draft.content);
  expect(json).not.toContain(ban.content);
}
