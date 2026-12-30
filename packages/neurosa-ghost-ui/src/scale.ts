/** File-backed, session-only index for the line-oriented synthetic Ghost fixtures. */
const MAX_ROWS = 1_000_000;
const MAX_EDGES = 2_000_000;
const MAX_BYTES = 1_000_000_000;
const MAX_LINE = 65_536;
const MAX_GROUPS = 100;
const HEADER = '{"schema":"neurosa-ghost-lab/1","mode":"simulation","liveWrites":0,"memories":[';
const BETWEEN = '],"connections":[';
const END = "]}";

export interface ScaleMemory {
  id: string;
  title: string;
  source: string;
  content: string;
  tags: string[];
  createdAt: string;
  provenance: string;
}
export interface ScaleGroup {
  source: string;
  project: string;
  count: number;
}
export interface ScaleRelation {
  a: number;
  b: number;
  count: number;
}
export interface ScaleIndex {
  file: Blob;
  count: number;
  edgeCount: number;
  groups: ScaleGroup[];
  relations: ScaleRelation[];
  offsets: Uint32Array;
  memberships: Uint8Array;
  end: number;
}

const fail = (): never => { throw new Error("INVALID_SYNTHETIC_FIXTURE"); };
const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
function idFor(n: number) { return "GL-" + String(n + 1).padStart(3, "0"); }
function idIndex(value: unknown): number {
  if (typeof value !== "string" || !/^GL-\d{3,7}$/.test(value)) return -1;
  const n = Number(value.slice(3)) - 1;
  return n >= 0 && n < MAX_ROWS && idFor(n) === value ? n : -1;
}
function record(line: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(line.endsWith(",") ? line.slice(0, -1) : line);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail();
  return parsed as Record<string, unknown>;
}
function memory(line: string, n: number): ScaleMemory {
  const row = record(line);
  const { id, title, source, content, tags, createdAt, provenance } = row;
  if (id !== idFor(n) || typeof title !== "string" || !title || title.length > 160 ||
    typeof source !== "string" || !source || source.length > 60 ||
    typeof content !== "string" || !content.includes("[SYNTHETIC_GHOST_LAB]") || content.length > 20_000 ||
    !Array.isArray(tags) || tags.length > 20 || !tags.every((tag) => typeof tag === "string" && tag.length <= 60) ||
    tags[0] !== "synthetic" || !tags[1] || typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt)) ||
    typeof provenance !== "string" || provenance.length > 240) return fail();
  return { id, title, source, content, tags, createdAt, provenance };
}

/** Bounded UTF-8 lines with exact byte offsets; never call Blob.text() on the whole file. */
async function* batches(blob: Blob, signal: AbortSignal) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let carry = new Uint8Array(0);
  let offset = 0;
  const chunkSize = 4 * 1024 * 1024;
  for (let pos = 0; pos < blob.size; pos += chunkSize) {
    signal.throwIfAborted();
    const value = new Uint8Array(await blob.slice(pos, pos + chunkSize).arrayBuffer());
    const chunk = new Uint8Array(carry.length + value.length);
    chunk.set(carry);
    chunk.set(value, carry.length);
    const batch: { text: string; offset: number }[] = [];
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] !== 10) continue;
      if (i - start > MAX_LINE) fail();
      batch.push({ text: decoder.decode(chunk.subarray(start, i)).trim(), offset: offset + start });
      start = i + 1;
    }
    if (chunk.length - start > MAX_LINE) fail();
    carry = chunk.slice(start);
    offset += start;
    yield batch;
  }
  if (carry.length) yield [{ text: decoder.decode(carry).trim(), offset }];
}

/** Validates the complete file before publishing the index; rows remain in the selected file. */
export async function indexScale(file: Blob, signal: AbortSignal, progress: (n: number, edges: number) => void = () => {}) : Promise<ScaleIndex> {
  if (!file.size || file.size > MAX_BYTES) throw new Error("FILE_LIMIT");
  const offsets = new Uint32Array(MAX_ROWS);
  const memberships = new Uint8Array(MAX_ROWS);
  const groups: ScaleGroup[] = [];
  const ids = new Map<string, number>();
  const relations = new Map<number, ScaleRelation>();
  const pairs = new Set<number>();
  let count = 0, edgeCount = 0, end = 0, state = 0, comma = true;
  for await (const batch of batches(file, signal)) for (const line of batch) {
    const { text, offset } = line;
    if (state === 0) { if (text !== HEADER) fail(); state = 1; continue; }
    if (state === 3) { if (text) fail(); continue; }
    if (state === 1 && text === BETWEEN) {
      if (!count || comma) fail(); end = offset; state = 2; comma = true; continue;
    }
    if (state === 2 && text === END) {
      if (edgeCount && comma) fail(); state = 3; continue;
    }
    if (!comma) fail();
    comma = text.endsWith(",");
    if (state === 1) {
      if (count >= MAX_ROWS) throw new Error("MEMORY_LIMIT");
      const row = memory(text, count);
      const project = row.tags[1] ?? "";
      const key = JSON.stringify([row.source, project]);
      let group = ids.get(key);
      if (group === undefined) {
        group = groups.length;
        if (group >= MAX_GROUPS) throw new Error("GROUP_LIMIT");
        ids.set(key, group); groups.push({ source: row.source, project, count: 0 });
      }
      groups[group]!.count++;
      memberships[count] = group;
      offsets[count++] = offset;
    } else {
      if (edgeCount >= MAX_EDGES) throw new Error("EDGE_LIMIT");
      const row = record(text);
      const a = idIndex(row["a"]), b = idIndex(row["b"]), score = row["score"];
      if (a < 0 || b < 0 || a >= count || b >= count || a === b || typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 100) fail();
      const pair = Math.min(a,b) * MAX_ROWS + Math.max(a,b);
      if (pairs.has(pair)) fail(); pairs.add(pair);
      const x = memberships[a]!, y = memberships[b]!;
      const lo = Math.min(x,y), hi = Math.max(x,y), key = lo * MAX_GROUPS + hi;
      const relation = relations.get(key);
      if (relation) relation.count++; else relations.set(key, { a: lo, b: hi, count: 1 });
      edgeCount++;
    }
    if ((count + edgeCount) % 4096 === 0) { progress(count, edgeCount); await wait(); signal.throwIfAborted(); }
  }
  signal.throwIfAborted();
  if (state !== 3) fail();
  progress(count, edgeCount);
  return { file, count, edgeCount, groups, relations: [...relations.values()], offsets: offsets.slice(0,count), memberships: memberships.slice(0,count), end };
}

function norm(value: string) { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ł/g,"l"); }
/** One bounded page of real records. Cursor is the next unscanned row, not a result count. */
export async function pageScale(index: ScaleIndex, group: number | null, query: string, start: number, signal: AbortSignal): Promise<{ rows: ScaleMemory[]; next: number | null }> {
  if (!Number.isInteger(start) || start < 0 || start > index.count || (group !== null && (!Number.isInteger(group) || !index.groups[group]))) throw new Error("INVALID_PAGE");
  signal.throwIfAborted();
  if (start === index.count) return { rows: [], next: null };
  const q = norm(query.trim().slice(0,200));
  const rows: ScaleMemory[] = [];
  let n = start;
  for await (const batch of batches(index.file.slice(index.offsets[start]!, index.end), signal)) for (const line of batch) {
    if (group === null || index.memberships[n] === group) {
      const row = memory(line.text, n);
      if (!q || norm([row.id,row.title,row.content,row.source,row.provenance,...row.tags].join(" ")).includes(q)) rows.push(row);
    }
    n++;
    if (rows.length === 50) return { rows, next: n < index.count ? n : null };
    if (n % 4096 === 0) { await wait(); signal.throwIfAborted(); }
  }
  return { rows, next: null };
}
