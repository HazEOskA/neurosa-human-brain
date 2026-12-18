import type { Scope, Stored, Restriction } from "@neurosa/document-domain";

export function normalize(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("pl");
}
// IDs and approved aliases share one namespace. Never infer identity from text.
export function resolveSubject(rows: Stored[], value: string) {
  const key = normalize(value);
  const ids = new Set(
    rows.flatMap((r) => {
      if (r.kind === "subject" && normalize(r.subjectId) === key) return [r.subjectId];
      if (r.kind === "alias" && r.alias === key) return [r.subjectId];
      return [];
    }),
  );
  return ids.size === 1 ? [...ids][0] : undefined;
}
export function restrictions(rows: Stored[], subjectId: string) {
  return rows.filter(
    (r): r is Stored<Restriction> => r.kind === "restriction" && r.subjectId === subjectId,
  );
}
export function covers(blocked: Scope, requested: Scope) {
  if (blocked === "ALL_ACTIONS" || requested === "ALL_ACTIONS" || blocked === requested)
    return true;
  // Broad requests cannot bypass a narrower exclusion. OUTREACH includes
  // contact tasks, and a follow-up can be made through either channel.
  if (blocked === "OUTREACH" || requested === "OUTREACH") return true;
  if (blocked === "FOLLOW_UP" || requested === "FOLLOW_UP") return true;
  return false;
}
