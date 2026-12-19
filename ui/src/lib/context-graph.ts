import { normalize, sha256Hex } from "./neurosa.ts";

export const GRAPH_VERSION = "context-graph-v1";
export const MAX_FRAGMENTS = 120;
export const MAX_DERIVED_BYTES = 1024 * 1024;
const MAX_MENTIONS = 240;
const bytes = (s: string) => new TextEncoder().encode(s).length;
type Kind = "section" | "project" | "decision" | "task" | "claim" | "row" | "paragraph";
type Candidate = { kind: Kind; title: string; start: number; end: number; parent?: Candidate | undefined };
export type Fragment = { id: string; sourceId: string; title: string; content: string; sha256: string; kind: Kind; start: number; end: number };
export type ContextEdge = { id: string; sourceId: string; src_id: string; dst_id: string; relation: "fragment_zrodla" | "wspomina"; weight: 1 };
type SourceDoc = { id: string; title: string; content: string };
const phrase = (s: string) => normalize(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function title(s: string) {
  const t = s.trim();
  let start = 0, end = t.length;
  while (start < end && ("#* ".includes(t[start]!))) start++;
  while (end > start && ("#* ".includes(t[end-1]!))) end--;
  return t.slice(start, end).slice(0,180) || "Fragment";
}
const cells = (s: string) => s.trim().replace(/^\||\|$/g, "").split("|").map(x => x.trim());
function heading(line: string) {
  const s = line.trim();
  let n = 0;
  while (n < s.length && n < 7 && s[n] === "#") n++;
  if (!n || n > 6 || (s[n] !== " " && s[n] !== "\t")) return null;
  const name = title(s.slice(n));
  return { level: n, name };
}
function separator(line: string) {
  if (!line.includes("|")) return false;
  const c = cells(line);
  return c.length >= 2 && c.every(x => /^:?-{3,}:?$/.test(x));
}

/** Deterministic, bounded extraction of literal source fragments.
 * No generated facts, executable tasks, or inferred causal relations.
 */
function candidates(raw: string): Candidate[] {
  const lines: { text: string; start: number; end: number; visible: boolean }[] = [];
  let offset = 0;
  let fence: { char: string; length: number } | undefined;
  for (const text of raw.split("\n")) {
    const start = offset;
    offset += text.length + 1;
    const s = text.trim();
    const char = s[0];
    let length = 0;
    if (char === String.fromCharCode(96) || char === "~") {
      while (s[length] === char) length++;
    }
    const marker = length >= 3;
    const visible = !fence && !marker;
    if (marker) {
      if (!fence) fence = { char: char!, length };
      else if (char === fence.char && length >= fence.length && !s.slice(length).trim()) fence = undefined;
    }
    lines.push({ text, start, end: Math.min(offset, raw.length), visible });
  }
  const out: Candidate[] = [];
  const stack: { level: number; node?: Candidate | undefined }[] = [];
  let section: Candidate | undefined;
  let first = true;
  let headings = 0;
  let table: string[] | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.visible) { table = undefined; continue; }
    const s = line.text.trim();
    const h = heading(line.text);
    if (h) {
      if (section) section.end = line.start;
      section = undefined;
      headings++;
      while (stack.length && stack.at(-1)!.level >= h.level) stack.pop();
      if (!(first && h.level === 1)) {
        const node: Candidate = { kind: "section", title: h.name, start: line.start, end: raw.length, parent: stack.at(-1)?.node };
        section = node;
        out.push(node);
      }
      stack.push({ level: h.level, node: section });
      table = undefined;
      first = false;
      continue;
    }
    if (s) first = false;
    const parent = stack.at(-1)?.node;
    if (s.startsWith("|") && lines[i + 1]?.visible && separator(lines[i + 1]!.text)) {
      table = cells(s);
      i++;
      continue;
    }
    if (table && s.startsWith("|") && !separator(s)) {
      const row = cells(s);
      if (row.length === table.length && row[0]) {
        const head = phrase(table[0] ?? "");
        const project = head === "projekt" || head === "project";
        const decision = (head === "data" || head === "date") && table.some(x => /decyzj|decision/.test(phrase(x)));
        const task = head === "id" && table.some(x => /zagadnienie|zadanie|task/.test(phrase(x)));
        if (project || decision || task) {
          const label = project ? row[0] : row[0] + " - " + (task ? row[2] ?? row[1] : row[1]);
          out.push({ kind: project ? "project" : decision ? "decision" : "task", title: title(label ?? ""), start: line.start, end: line.end, parent });
        }
      }
      continue;
    }
    table = undefined;
    if (/^[-*]\s+(?:\*\*)?(?:USER|DECISION|REPORTED|CONTEXT_VERIFIED|UNKNOWN|CONFLICT|BLOCKED|USER_REPORTED_ISSUE)(?:\*\*)?(?::|\s|$)/.test(s)) {
      out.push({ kind: "claim", title: title(s.slice(2)), start: line.start, end: line.end, parent });
    }
  }
  if (section) section.end = raw.length;
  // Plain text remains the original document; multiple real paragraphs may be
  // indexed separately. Raw JSON is never treated as Markdown.
  if (!headings && !out.length && !/^[{\[]/.test(raw.trimStart())) {
    let start: number | undefined;
    let end = 0;
    const blocks: Candidate[] = [];
    for (const line of lines) {
      if (line.visible && line.text.trim()) {
        start ??= line.start;
        end = line.end;
      } else if (start !== undefined) {
        blocks.push({ kind: "paragraph", title: title(raw.slice(start, end).split("\n", 1)[0] ?? ""), start, end });
        start = undefined;
      }
    }
    if (start !== undefined) blocks.push({ kind: "paragraph", title: title(raw.slice(start, end).split("\n", 1)[0] ?? ""), start, end });
    if (blocks.length > 1) out.push(...blocks);
  }
  return out;
}

export async function deriveContextGraph(doc: SourceDoc, limit: number, byteLimit: number) {
  const all = candidates(doc.content);
  const priority: Record<Kind, number> = { section: 0, project: 1, decision: 2, task: 2, claim: 3, row: 4, paragraph: 0 };
  const ordered = [...all].sort((a,b) => priority[a.kind] - priority[b.kind] || a.start - b.start);
  const fragments: Fragment[] = [];
  const chosen = new Map<Candidate, Fragment>();
  let usedBytes = 0;
  for (const c of ordered) {
    if (fragments.length >= Math.max(0, limit)) break;
    const content = doc.content.slice(c.start, c.end);
    const size = bytes(content);
    if (usedBytes + size > byteLimit || !content.trim()) continue;
    const sha256 = await sha256Hex(content);
    const id = "ctx-fragment-" + await sha256Hex(JSON.stringify([GRAPH_VERSION, doc.id, c.kind, c.start, c.end, sha256]));
    const f = { id, sourceId: doc.id, title: c.title, content, sha256, kind: c.kind, start: c.start, end: c.end };
    fragments.push(f);
    chosen.set(c, f);
    usedBytes += size;
  }
  const edges: ContextEdge[] = [];
  const seen = new Set<string>();
  async function connect(src_id: string, dst_id: string, relation: ContextEdge["relation"]) {
    if (src_id === dst_id) return;
    const key = JSON.stringify([src_id, dst_id, relation]);
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ id: "ctx-link-" + await sha256Hex(JSON.stringify([GRAPH_VERSION, doc.id, key])), sourceId: doc.id, src_id, dst_id, relation, weight: 1 });
  }
  for (const [c,f] of chosen) {
    let parent = c.parent;
    while (parent && !chosen.has(parent)) parent = parent.parent;
    await connect(f.id, parent ? chosen.get(parent)!.id : doc.id, "fragment_zrodla");
  }
  // Exact, bounded references to unique project names explicitly present in
  // the source's project table. No fuzzy guesses or semantic equivalence.
  const entities = new Map<string, Fragment[]>();
  for (const f of fragments.filter(x => x.kind === "project")) {
    const key = phrase(f.title);
    if (key.length < 4 || key.length > 100) continue;
    entities.set(key, [...(entities.get(key) ?? []), f]);
  }
  let mentions = 0;
  let omittedMentions = 0;
  for (const f of fragments) {
    if (f.kind === "project") continue;
    const hay = " " + phrase(f.title + "\n" + f.content) + " ";
    // Prefer the longest name; do not make a short name match only because it
    // is embedded in a longer project name.
    let perFragment = 0;
    let remaining = hay;
    for (const [key, matches] of [...entities].sort((a,b)=>b[0].length-a[0].length)) {
      if (matches.length !== 1 || !remaining.includes(" " + key + " ")) continue;
      remaining = remaining.split(" " + key + " ").join(" ");
      if (mentions >= MAX_MENTIONS || perFragment >= 4) { omittedMentions++; continue; }
      await connect(f.id, matches[0]!.id, "wspomina");
      mentions++;
      perFragment++;
    }
  }
  return { fragments, edges, omitted: all.length - fragments.length, omittedMentions, usedBytes };
}
