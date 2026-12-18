import type { Lab } from "./fixture";
import { NeurosaIngest } from "@neurosa/ingest";
export const draft = {
  title: "Draft",
  content: "DemoFirm follow-up",
  kind: "fact",
  factKey: "demofirm.followup",
} as const;
export const ban = {
  title: "Decyzja",
  content: "DemoFirm wykluczony na stałe",
  kind: "decision",
  factKey: "demofirm.decision",
} as const;
export const control = "Follow-up do firmy kontrolnej";
export function pair({ k }: Lab, pinned = false) {
  const a = k.write("chatgpt", { ...draft, pinned }).document;
  const b = k.write("claude", ban).document;
  return { a, b };
}
export function both(text: string) {
  expect(text).toContain(draft.content);
  expect(text).toContain(ban.content);
}
export function onlyDraft(text: string) {
  expect(text).toContain(draft.content);
  expect(text).not.toContain(ban.content);
}
export async function reimport(lab: Lab) {
  const { a } = pair(lab);
  lab.k.update("chatgpt", a.documentId, { archived: true }, 1);
  expect(lab.k.context("DemoFirm").text).not.toContain(draft.content);
  await new NeurosaIngest(lab.client()).document("Stary plik", draft.content, {
    id: "legacy.md",
    type: "FILE",
    version: "1",
  });
  const copy = lab.db.listDocuments().find((d) => d.content === draft.content);
  expect(copy).toBeDefined();
  expect(copy?.documentId).not.toBe(a.documentId);
  return lab.client().recall("DemoFirm");
}
