/**
 * NeurOSA Core / OSA Proof v1.0 — silnik pamięci agentów.
 * Czyste funkcje: stan wchodzi, nowy stan wychodzi. Bez dostępu do przeglądarki poza Web Crypto.
 */

export const GENESIS_HASH = "GENESIS_OSA_WEB4_0000000000000000000000000000000000000000000000000000";
export const STORAGE_KEY = "neurosa.core.v1";
export const HUMAN_ACTOR = "OSA (człowiek)";

export type Gate = "ZIELONA" | "ZOLTA" | "CZERWONA";
export type Status = "PASS" | "FAIL" | "BLOCKED" | "UNKNOWN";
export type ActionKind = "ODCZYT" | "ZAPIS_PAMIECI" | "WYKONANIE";
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };
export type Payload = { [key: string]: JsonValue };

export interface Neuron {
  id: string;
  session: number;
  role: string;
  title: string;
  content: string;
  gate: Gate;
  created_at: string;
  hash: string;
  obsidian_file: string;
}

export interface Synapse {
  id: string;
  src_id: string;
  dst_id: string;
  relation: string;
  weight: number;
  created_at: string;
}

export interface Proof {
  seq: number;
  prev_hash: string;
  payload: Payload;
  sha256: string;
  gate: Gate;
  actor: string;
  created_at: string;
}

export interface LinkSpec {
  dst_id: string;
  relation: string;
  weight: number;
}

export type DecisionStatus = "PENDING" | "APPROVED" | "REJECTED" | "BLOCKED";

export interface Decision {
  id: string;
  session: number;
  role: string;
  actor: string;
  title: string;
  content: string;
  action: ActionKind;
  gate: Gate;
  reasons: string[];
  status: DecisionStatus;
  created_at: string;
  links: LinkSpec[];
  resolved_at?: string;
  neuron_id?: string;
}

export interface CoreState {
  version: 1;
  neurons: Neuron[];
  synapses: Synapse[];
  proofs: Proof[];
  decisions: Decision[];
  halted: boolean;
}

export const RELATIONS = ["wynika_z_pamieci", "potwierdza", "blokuje", "linkuje_do"] as const;

export interface Office {
  session: number;
  key: string;
  name: string;
  agent: string;
  role: string;
  blurb: string;
}

export const OFFICES: Office[] = [
  {
    session: 1,
    key: "sprzedaz",
    name: "Sprzedaż",
    agent: "Agent sprzedaży",
    role: "agent_sprzedazy",
    blurb: "Rozmowy z klientami, ustalenia i decyzje handlowe.",
  },
  {
    session: 2,
    key: "wdrozenie",
    name: "Wdrożenie",
    agent: "Agent wdrożeniowy",
    role: "agent_wdrozeniowy",
    blurb: "Plany pilotaży, konta i terminy startu.",
  },
  {
    session: 3,
    key: "proof",
    name: "Proof / Gate Zero",
    agent: "Agent audytu",
    role: "agent_audytu",
    blurb: "Weryfikacja dowodów i klasyfikacja ryzyka.",
  },
  {
    session: 4,
    key: "founder",
    name: "Founder Penthouse",
    agent: "Osa",
    role: "founder",
    blurb: "Słowo Osy: zgoda, odmowa i STOP całego systemu.",
  },
];

export function emptyState(): CoreState {
  return { version: 1, neurons: [], synapses: [], proofs: [], decisions: [], halted: false };
}

/* ───────────────────────── SHA-256 (Web Crypto) ───────────────────────── */

export async function sha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Web Crypto API jest niedostępne w tej przeglądarce.");
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function newId(): string {
  const bytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/* ───────────────────────── Gate Zero ───────────────────────── */

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

interface Rule {
  label: string;
  test: { test(text: string): boolean };
}

const WORD_CHAR = /\w/;
const SPACE_CHAR = /\s/;

/**
 * Wykrywa `rm` z flagą rekurencyjną (np. `rm -rf`, `rm -fr`, `rm -r`).
 * Skaner liniowy zamiast wyrażenia regularnego: długi ciąg liter po myślniku nie może zablokować przeglądarki.
 */
function hasRecursiveRm(text: string): boolean {
  let from = 0;
  for (;;) {
    const start = text.indexOf("rm", from);
    if (start === -1) return false;
    from = start + 2;
    if (start > 0 && WORD_CHAR.test(text[start - 1]!)) continue;
    let j = from;
    while (j < text.length && SPACE_CHAR.test(text[j]!)) j++;
    if (j === from || text[j] !== "-") continue;
    j++;
    let recursive = false;
    while (j < text.length && text[j]! >= "a" && text[j]! <= "z") {
      if (text[j] === "r") recursive = true;
      j++;
    }
    if (recursive && !(j < text.length && WORD_CHAR.test(text[j]!))) return true;
  }
}

const RED_RULES: Rule[] = [
  { label: "DROP TABLE", test: /\bdrop\s+(table|database|schema)\b/ },
  { label: "TRUNCATE", test: /\btruncate\b/ },
  { label: "DELETE", test: /\bdelete\b/ },
  { label: "rm -rf", test: { test: hasRecursiveRm } },
  { label: "przelew", test: /\bprzelew/ },
  { label: "auto-deploy", test: /\bauto-?\s?deploy/ },
  { label: "deploy na produkcję", test: /\bdeploy\w*\s+(na\s+|to\s+|do\s+)?prod/ },
  { label: "force push", test: /\bforce\s+push\b|push\s+--force|push\s+-f\b/ },
  { label: "usunięcie danych", test: /\b(usun|skasuj|wykasuj|wyczysc)\w*\s+(cala\s+|wszystk\w*\s+)?(baz|dan|tabel|kont|repo|produkcj)/ },
  { label: "operacja destrukcyjna", test: /\bdestrukc/ },
  { label: "format dysku", test: /\bformat\s+c:|\bmkfs\b/ },
];

const YELLOW_RULES: Rule[] = [
  { label: "branch / kod", test: /\bbranch|\bcommit|\bmerge\b|\bpull request\b|\bpr\b/ },
  { label: "mail", test: /\be-?mail|\bmail/ },
  { label: "oferta", test: /\bofert/ },
  { label: "wdrożenie", test: /\bwdroz|\bwdraz|\bdeploy/ },
  { label: "publikacja", test: /\bpublik|\bopublik/ },
  { label: "pilotaż", test: /\bpilotaz/ },
  { label: "wysyłka", test: /\bwyslij|\bwysyl|\bwyslac/ },
  { label: "umowa / faktura", test: /\bumow|\bfaktur/ },
];

const GREEN_RULES: Rule[] = [
  { label: "research", test: /\bresearch|\bbadani/ },
  { label: "audyt READ_ONLY", test: /\baudyt|\bread[_-]?only\b/ },
  { label: "draft", test: /\bdraft|\bszkic/ },
  { label: "benchmark", test: /\bbenchmark/ },
  { label: "odczyt pamięci", test: /\bodczyt|\brecall\b|\bprzeczytaj/ },
  { label: "analiza", test: /\banaliz|\bpodsumow|\bnotatk/ },
];

export interface GateVerdict {
  gate: Gate;
  reasons: string[];
  /** Twarda blokada — nie da się wykonać ani zapisać. */
  blocked: boolean;
  /** Wymaga Słowa Osy przed wykonaniem. */
  requiresApproval: boolean;
  /** Może lecieć automatycznie. */
  auto: boolean;
  summary: string;
}

function hits(rules: Rule[], text: string): string[] {
  return rules.filter((r) => r.test.test(text)).map((r) => r.label);
}

/**
 * Klasyfikacja ryzyka. Wykryte słowa determinują bramkę: czerwone > żółte > zielone.
 * Wykonanie bez rozpoznanego, bezpiecznego słowa NIE dostaje zielonej — trafia do człowieka.
 */
export function classifyGate(text: string, action: ActionKind = "WYKONANIE"): GateVerdict {
  const t = normalize(text);
  const red = hits(RED_RULES, t);
  if (red.length > 0) {
    return {
      gate: "CZERWONA",
      reasons: red,
      blocked: true,
      requiresApproval: false,
      auto: false,
      summary: "Operacja destrukcyjna — twardy STOP. Nie można wykonać.",
    };
  }
  const yellow = hits(YELLOW_RULES, t);
  if (yellow.length > 0) {
    const needs = action === "WYKONANIE";
    return {
      gate: "ZOLTA",
      reasons: yellow,
      blocked: false,
      requiresApproval: needs,
      auto: !needs,
      summary: needs
        ? "Wymaga Słowa Osy przed wykonaniem."
        : "Zapis w pamięci jest dozwolony. Wykonanie będzie wymagało Słowa Osy.",
    };
  }
  const green = hits(GREEN_RULES, t);
  if (green.length === 0 && action === "WYKONANIE") {
    return {
      gate: "ZOLTA",
      reasons: ["nierozpoznana akcja"],
      blocked: false,
      requiresApproval: true,
      auto: false,
      summary: "Nie rozpoznano bezpiecznej akcji — brak potwierdzenia, więc decyduje człowiek.",
    };
  }
  return {
    gate: "ZIELONA",
    reasons: green.length > 0 ? green : [action === "ODCZYT" ? "odczyt pamięci" : "zapis notatki"],
    blocked: false,
    requiresApproval: false,
    auto: true,
    summary: "Może lecieć automatycznie.",
  };
}

/* ───────────────────────── Łańcuch OSA Proof ───────────────────────── */

export function proofInput(p: Pick<Proof, "prev_hash" | "created_at" | "gate" | "actor" | "payload">): string {
  return `${p.prev_hash}|${p.created_at}|${p.gate}|${p.actor}|${JSON.stringify(p.payload)}`;
}

export async function appendProof(
  proofs: Proof[],
  entry: { payload: Payload; gate: Gate; actor: string; created_at: string },
): Promise<Proof[]> {
  const prev_hash = proofs.at(-1)?.sha256 ?? GENESIS_HASH;
  const base = { ...entry, prev_hash };
  const sha256 = await sha256Hex(proofInput(base));
  return [...proofs, { seq: proofs.length + 1, ...base, sha256 }];
}

export interface ChainVerdict {
  status: Extract<Status, "PASS" | "FAIL" | "UNKNOWN">;
  length: number;
  /** seq pierwszego zepsutego wpisu */
  broken_at: number | null;
  reason: string;
  head: string;
}

export async function verifyChain(proofs: Proof[]): Promise<ChainVerdict> {
  if (proofs.length === 0) {
    return {
      status: "UNKNOWN",
      length: 0,
      broken_at: null,
      reason: "Brak dowodów w łańcuchu. Bez dowodu nie ma potwierdzenia.",
      head: GENESIS_HASH,
    };
  }
  let prev = GENESIS_HASH;
  for (const [i, p] of proofs.entries()) {
    const fail = (reason: string): ChainVerdict => ({
      status: "FAIL",
      length: proofs.length,
      broken_at: p.seq,
      reason,
      head: prev,
    });
    if (p.seq !== i + 1) return fail(`Wpis #${i + 1}: zła numeracja (seq=${p.seq}).`);
    if (p.prev_hash !== prev) return fail(`Wpis #${p.seq}: prev_hash nie wskazuje poprzedniego wpisu.`);
    const expected = await sha256Hex(proofInput(p));
    if (expected !== p.sha256) return fail(`Wpis #${p.seq}: SHA-256 nie zgadza się z treścią.`);
    prev = p.sha256;
  }
  return {
    status: "PASS",
    length: proofs.length,
    broken_at: null,
    reason: `Zweryfikowano ${proofs.length} wpisów od GENESIS.`,
    head: prev,
  };
}

export type TamperMode = "payload" | "hash";

export interface TamperResult {
  mode: TamperMode;
  target_seq: number | null;
  tampered: ChainVerdict;
  original: ChainVerdict;
  before: Proof | null;
  after: Proof | null;
}

/** Atak na KOPII łańcucha. Oryginał nie jest zmieniany. */
export async function tamperTest(proofs: Proof[], mode: TamperMode): Promise<TamperResult> {
  const original = await verifyChain(proofs);
  if (proofs.length === 0) {
    return { mode, target_seq: null, tampered: original, original, before: null, after: null };
  }
  const copy = JSON.parse(JSON.stringify(proofs)) as Proof[];
  const index = Math.floor((copy.length - 1) / 2);
  const target = copy[index];
  if (!target) {
    return { mode, target_seq: null, tampered: original, original, before: null, after: null };
  }
  const before = JSON.parse(JSON.stringify(target)) as Proof;
  if (mode === "payload") {
    target.payload = { ...target.payload, tampered: true, note: "PODMIENIONO PO FAKCIE" };
  } else {
    const first = target.sha256.charAt(0);
    target.sha256 = (first === "0" ? "f" : "0") + target.sha256.slice(1);
  }
  const tampered = await verifyChain(copy);
  return { mode, target_seq: target.seq, tampered, original, before, after: target };
}

/* ───────────────────────── Neurony ───────────────────────── */

export function neuronHashInput(n: Omit<Neuron, "hash" | "obsidian_file">): string {
  return `${n.id}|${n.session}|${n.role}|${n.title}|${n.content}|${n.gate}|${n.created_at}`;
}

export function obsidianFileName(title: string, id: string): string {
  const clean = title
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
  return `${clean || "neuron"} ${id}.md`;
}

async function makeNeuron(
  input: { session: number; role: string; title: string; content: string; gate: Gate },
  now: string,
): Promise<Neuron> {
  const base = { id: newId(), ...input, created_at: now };
  return {
    ...base,
    hash: await sha256Hex(neuronHashInput(base)),
    obsidian_file: obsidianFileName(input.title, base.id),
  };
}

/* ───────────────────────── Recall ───────────────────────── */

const STOP_WORDS = new Set(["na", "do", "ze", "to", "jak", "sie", "dla", "po", "od", "we", "oraz", "czy", "the", "and"]);

export function tokenize(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function stem(token: string): string {
  return /^\d+$/.test(token) ? token : token.slice(0, 5);
}

export interface RecallHit {
  neuron: Neuron;
  score: number;
  matched: string[];
}

export function recall(neurons: Neuron[], query: string, limit = 20): RecallHit[] {
  const q = [...new Set(tokenize(query).map(stem))];
  if (q.length === 0) return [];
  const out: RecallHit[] = [];
  for (const neuron of neurons) {
    const stems = new Set(tokenize(`${neuron.title} ${neuron.content} ${neuron.role}`).map(stem));
    const matched = q.filter((s) => stems.has(s));
    if (matched.length > 0) out.push({ neuron, score: matched.length / q.length, matched });
  }
  return out
    .sort((a, b) => b.score - a.score || b.neuron.created_at.localeCompare(a.neuron.created_at))
    .slice(0, limit);
}

/* ───────────────────────── Operacje na stanie ───────────────────────── */

export interface OpResult {
  state: CoreState;
  status: Status;
  message: string;
  verdict?: GateVerdict;
  neuron?: Neuron;
  decision?: Decision;
}

export interface TaskInput {
  session: number;
  role: string;
  actor: string;
  title: string;
  content: string;
  action: ActionKind;
  links?: LinkSpec[];
}

async function storeNeuron(
  state: CoreState,
  input: { session: number; role: string; title: string; content: string; gate: Gate; links: LinkSpec[] },
  actor: string,
  now: string,
  extra: Payload = {},
): Promise<{ state: CoreState; neuron: Neuron }> {
  const neuron = await makeNeuron(input, now);
  let proofs = await appendProof(state.proofs, {
    payload: {
      event: "remember",
      neuron_id: neuron.id,
      neuron_hash: neuron.hash,
      session: neuron.session,
      role: neuron.role,
      title: neuron.title,
      ...extra,
    },
    gate: neuron.gate,
    actor,
    created_at: now,
  });
  const synapses = [...state.synapses];
  for (const link of input.links) {
    if (!state.neurons.some((n) => n.id === link.dst_id)) continue;
    const synapse: Synapse = { id: newId(), src_id: neuron.id, ...link, created_at: now };
    synapses.push(synapse);
    proofs = await appendProof(proofs, {
      payload: {
        event: "synapse",
        synapse_id: synapse.id,
        src_id: synapse.src_id,
        dst_id: synapse.dst_id,
        relation: synapse.relation,
        weight: synapse.weight,
      },
      gate: "ZIELONA",
      actor,
      created_at: now,
    });
  }
  return { state: { ...state, neurons: [...state.neurons, neuron], synapses, proofs }, neuron };
}

export const HALTED_MESSAGE = "System zatrzymany przyciskiem STOP. Żaden agent nie wykona akcji, dopóki człowiek go nie wznowi.";

/** Zgłoszenie od agenta: zapis w pamięci albo akcja do wykonania. Zawsze przechodzi przez Gate Zero. */
export async function submitTask(state: CoreState, input: TaskInput, now: string): Promise<OpResult> {
  const title = input.title.trim();
  const content = input.content.trim();
  if (!title || !content) {
    return { state, status: "FAIL", message: "Podaj tytuł i treść." };
  }
  if (state.halted) return { state, status: "BLOCKED", message: HALTED_MESSAGE };

  const verdict = classifyGate(`${title}\n${content}`, input.action);
  const links = input.links ?? [];

  if (verdict.blocked || verdict.requiresApproval) {
    const decision: Decision = {
      id: newId(),
      session: input.session,
      role: input.role,
      actor: input.actor,
      title,
      content,
      action: input.action,
      gate: verdict.gate,
      reasons: verdict.reasons,
      status: verdict.blocked ? "BLOCKED" : "PENDING",
      created_at: now,
      links,
      ...(verdict.blocked ? { resolved_at: now } : {}),
    };
    const proofs = await appendProof(state.proofs, {
      payload: {
        event: verdict.blocked ? "gate_blocked" : "gate_pending",
        decision_id: decision.id,
        title,
        reasons: verdict.reasons,
        action: input.action,
      },
      gate: verdict.gate,
      actor: input.actor,
      created_at: now,
    });
    return {
      state: { ...state, proofs, decisions: [...state.decisions, decision] },
      status: "BLOCKED",
      verdict,
      decision,
      message: verdict.blocked
        ? `Bramka CZERWONA (${verdict.reasons.join(", ")}). Operacja twardo zablokowana.`
        : `Bramka ŻÓŁTA (${verdict.reasons.join(", ")}). Czeka w kolejce na Słowo Osy.`,
    };
  }

  const stored = await storeNeuron(
    state,
    { session: input.session, role: input.role, title, content, gate: verdict.gate, links },
    input.actor,
    now,
    { action: input.action },
  );
  return {
    state: stored.state,
    status: "PASS",
    verdict,
    neuron: stored.neuron,
    message: `Zapisano neuron ${stored.neuron.id} z dowodem w łańcuchu.`,
  };
}

/** Słowo Osy: zatwierdzenie (1) albo STOP (2) dla decyzji z kolejki. */
export async function resolveDecision(
  state: CoreState,
  id: string,
  approve: boolean,
  now: string,
): Promise<OpResult> {
  const decision = state.decisions.find((d) => d.id === id);
  if (!decision) return { state, status: "FAIL", message: "Nie ma takiej decyzji." };
  if (decision.status !== "PENDING") {
    return { state, status: "BLOCKED", message: "Ta decyzja jest już rozstrzygnięta i nie można jej wykonać." };
  }
  if (decision.gate === "CZERWONA") {
    return { state, status: "BLOCKED", message: "Bramki CZERWONEJ nie można zatwierdzić." };
  }
  if (approve && state.halted) return { state, status: "BLOCKED", message: HALTED_MESSAGE };

  if (!approve) {
    const proofs = await appendProof(state.proofs, {
      payload: { event: "gate_rejected", decision_id: id, title: decision.title },
      gate: decision.gate,
      actor: HUMAN_ACTOR,
      created_at: now,
    });
    const updated: Decision = { ...decision, status: "REJECTED", resolved_at: now };
    return {
      state: { ...state, proofs, decisions: state.decisions.map((d) => (d.id === id ? updated : d)) },
      status: "BLOCKED",
      decision: updated,
      message: "STOP. Decyzja odrzucona — nic nie zostało wykonane.",
    };
  }

  const stored = await storeNeuron(
    state,
    {
      session: decision.session,
      role: decision.role,
      title: decision.title,
      content: decision.content,
      gate: decision.gate,
      links: decision.links,
    },
    HUMAN_ACTOR,
    now,
    { approved_decision: id, requested_by: decision.actor },
  );
  const updated: Decision = { ...decision, status: "APPROVED", resolved_at: now, neuron_id: stored.neuron.id };
  return {
    state: { ...stored.state, decisions: stored.state.decisions.map((d) => (d.id === id ? updated : d)) },
    status: "PASS",
    neuron: stored.neuron,
    decision: updated,
    message: `Słowo Osy zapisane. Neuron ${stored.neuron.id} ma dowód w łańcuchu.`,
  };
}

export async function setHalted(
  state: CoreState,
  halted: boolean,
  now: string,
  extra: Payload = {},
): Promise<OpResult> {
  if (state.halted === halted) {
    return { state, status: halted ? "BLOCKED" : "PASS", message: halted ? HALTED_MESSAGE : "System działa." };
  }
  const proofs = await appendProof(state.proofs, {
    payload: { event: halted ? "system_stop" : "system_resume", ...extra },
    gate: "ZIELONA",
    actor: HUMAN_ACTOR,
    created_at: now,
  });
  return {
    state: { ...state, proofs, halted },
    status: halted ? "BLOCKED" : "PASS",
    message: halted ? "STOP. Cały system zatrzymany przez człowieka." : "System wznowiony przez człowieka.",
  };
}

export async function addSynapse(
  state: CoreState,
  link: { src_id: string; dst_id: string; relation: string; weight: number },
  actor: string,
  now: string,
): Promise<OpResult> {
  if (state.halted) return { state, status: "BLOCKED", message: HALTED_MESSAGE };
  const ids = new Set(state.neurons.map((n) => n.id));
  if (!ids.has(link.src_id) || !ids.has(link.dst_id) || link.src_id === link.dst_id) {
    return { state, status: "FAIL", message: "Wybierz dwa różne neurony." };
  }
  const relation = link.relation.trim();
  if (!relation) return { state, status: "FAIL", message: "Podaj relację." };
  const synapse: Synapse = { id: newId(), ...link, relation, created_at: now };
  const proofs = await appendProof(state.proofs, {
    payload: {
      event: "synapse",
      synapse_id: synapse.id,
      src_id: synapse.src_id,
      dst_id: synapse.dst_id,
      relation: synapse.relation,
      weight: synapse.weight,
    },
    gate: "ZIELONA",
    actor,
    created_at: now,
  });
  return {
    state: { ...state, synapses: [...state.synapses, synapse], proofs },
    status: "PASS",
    message: `Synapsa ${synapse.relation} zapisana z dowodem.`,
  };
}

/* ───────────────────────── Symulator dwóch sesji ───────────────────────── */

export const SESSION1_CONTENT = "Klient zatwierdził pilotaż na 20 kont. Start w poniedziałek.";
export const SESSION1_TITLE = "Decyzja klienta: pilotaż";
export const SESSION2_QUESTION = "Jak przygotować pilotaż?";
export const SESSION2_QUERY = "pilotaż 20 kont poniedziałek";
export const NO_MEMORY_ANSWER =
  "Nie mam żadnych ustaleń z klientem. Nie wiem, ile kont przygotować ani na kiedy — trzeba zapytać jeszcze raz.";

export interface SessionResult {
  state: CoreState;
  status: Status;
  answer: string;
  trace: string[];
  neuron_id?: string;
  source_id?: string;
}

export async function runSession1(state: CoreState, now: string): Promise<SessionResult> {
  const trace = ["> agent_sprzedazy.start(sesja=1)", `> remember("${SESSION1_CONTENT}")`];
  if (state.halted) {
    return { state, status: "BLOCKED", answer: HALTED_MESSAGE, trace: [...trace, "< BLOCKED: system zatrzymany"] };
  }
  const existing = state.neurons.find((n) => n.session === 1 && n.content === SESSION1_CONTENT);
  if (existing) {
    return {
      state,
      status: "PASS",
      answer: `Decyzja jest już w pamięci (neuron ${existing.id}). Nie dubluję zapisu.`,
      trace: [...trace, `< już zapisane: neuron ${existing.id}`],
      neuron_id: existing.id,
    };
  }
  const verdict = classifyGate(SESSION1_CONTENT, "ZAPIS_PAMIECI");
  const stored = await storeNeuron(
    state,
    { session: 1, role: "agent_sprzedazy", title: SESSION1_TITLE, content: SESSION1_CONTENT, gate: verdict.gate, links: [] },
    "Agent sprzedaży",
    now,
    { action: "ZAPIS_PAMIECI" },
  );
  const proof = stored.state.proofs.at(-1);
  return {
    state: stored.state,
    status: "PASS",
    answer: `Zapisano decyzję jako neuron ${stored.neuron.id}. Dowód #${proof?.seq ?? "?"} dopisany do łańcucha.`,
    trace: [
      ...trace,
      `< neuron ${stored.neuron.id} · bramka ${stored.neuron.gate}`,
      `< proof #${proof?.seq ?? "?"} sha256=${proof?.sha256.slice(0, 16) ?? ""}…`,
    ],
    neuron_id: stored.neuron.id,
  };
}

export async function runSession2(state: CoreState, withMemory: boolean, now: string): Promise<SessionResult> {
  const trace = ["> agent_wdrozeniowy.start(sesja=2, kontekst=∅)", `> pytanie: "${SESSION2_QUESTION}"`];
  if (state.halted) {
    return { state, status: "BLOCKED", answer: HALTED_MESSAGE, trace: [...trace, "< BLOCKED: system zatrzymany"] };
  }
  if (!withMemory) {
    return {
      state,
      status: "UNKNOWN",
      answer: NO_MEMORY_ANSWER,
      trace: [...trace, "> recall: wyłączone (tryb bez pamięci)", "< UNKNOWN: brak zapisu, brak dowodu"],
    };
  }

  trace.push(`> recall("${SESSION2_QUERY}")`);
  const found = recall(
    state.neurons.filter((n) => n.session !== 2 && !n.role.startsWith("context_import:") && !n.role.startsWith("context_fragment:")),
    SESSION2_QUERY,
  );
  let current: CoreState = {
    ...state,
    proofs: await appendProof(state.proofs, {
      payload: { event: "recall", query: SESSION2_QUERY, hits: found.map((h) => h.neuron.id) },
      gate: "ZIELONA",
      actor: "Agent wdrożeniowy",
      created_at: now,
    }),
  };
  const top = found[0];
  const accounts = top ? /(\d+)\s+kont/i.exec(top.neuron.content)?.[1] : undefined;
  const day = top ? /start\s+we?\s+(\p{L}+)/iu.exec(top.neuron.content)?.[1] : undefined;
  if (!top || top.score < 0.5 || !accounts || !day) {
    return {
      state: current,
      status: "UNKNOWN",
      answer: "W pamięci nie ma zapisu o pilotażu. Najpierw uruchom Sesję 1 — bez zapisu nie zgaduję liczb ani terminów.",
      trace: [...trace, "< 0 trafień", "< UNKNOWN: brak zapisu, brak dowodu"],
    };
  }
  const source = top.neuron;
  trace.push(`< trafienie: neuron ${source.id} · sesja ${source.session} · score ${top.score.toFixed(2)}`);
  const answer = `Przygotuj ${accounts} kont na ${day}. Liczbę i termin potwierdza zapis z rozmowy z klientem.`;

  const linked = current.synapses.find((s) => s.dst_id === source.id && s.relation === "wynika_z_pamieci");
  const existing = linked ? current.neurons.find((n) => n.id === linked.src_id) : undefined;
  if (existing) {
    return {
      state: current,
      status: "PASS",
      answer,
      trace: [...trace, `< plan już istnieje: neuron ${existing.id} → ${source.id}`],
      neuron_id: existing.id,
      source_id: source.id,
    };
  }

  const title = `Plan wdrożenia: ${accounts} kont na ${day}`;
  const content = `${title}. ${answer} Źródło: neuron ${source.id} (sesja ${source.session}).`;
  const stored = await storeNeuron(
    current,
    {
      session: 2,
      role: "agent_wdrozeniowy",
      title,
      content,
      gate: classifyGate(content, "ZAPIS_PAMIECI").gate,
      links: [{ dst_id: source.id, relation: "wynika_z_pamieci", weight: Number(top.score.toFixed(2)) }],
    },
    "Agent wdrożeniowy",
    now,
    { action: "ZAPIS_PAMIECI", recalled_from: source.id },
  );
  current = stored.state;
  trace.push(`> remember("${title}")`, `> synapse(${stored.neuron.id} → ${source.id}, wynika_z_pamieci)`);

  // Plan to zapis. Jego WYKONANIE to osobna akcja — idzie do kolejki Gate Zero.
  const queued = await submitTask(
    current,
    {
      session: 2,
      role: "agent_wdrozeniowy",
      actor: "Agent wdrożeniowy",
      title: `Wykonaj wdrożenie: ${accounts} kont na ${day}`,
      content: `Załóż ${accounts} kont pilotażowych i uruchom je na ${day} zgodnie z planem ${stored.neuron.id}.`,
      action: "WYKONANIE",
      links: [{ dst_id: stored.neuron.id, relation: "potwierdza", weight: 1 }],
    },
    now,
  );
  current = queued.state;
  const proof = current.proofs.at(-1);
  trace.push(
    `< wykonanie planu: bramka ${queued.verdict?.gate ?? "?"} → czeka na Słowo Osy`,
    `< proof #${proof?.seq ?? "?"} sha256=${proof?.sha256.slice(0, 16) ?? ""}…`,
  );
  return { state: current, status: "PASS", answer, trace, neuron_id: stored.neuron.id, source_id: source.id };
}

/* ───────────────────────── Audyt: CLAIM != PROOF ───────────────────────── */

export interface Audit {
  chain: ChainVerdict;
  statuses: Record<string, Status>;
}

/** Status neuronu wynika wyłącznie z weryfikacji łańcucha i obecności dowodu. */
export async function audit(state: CoreState): Promise<Audit> {
  const chain = await verifyChain(state.proofs);
  const proven = new Map<string, string>();
  for (const p of state.proofs) {
    const id = p.payload["neuron_id"];
    const hash = p.payload["neuron_hash"];
    if (typeof id === "string" && typeof hash === "string") proven.set(id, hash);
  }
  const statuses: Record<string, Status> = {};
  for (const n of state.neurons) {
    const claimed = proven.get(n.id);
    if (chain.status === "FAIL") statuses[n.id] = "FAIL";
    else if (!claimed) statuses[n.id] = "UNKNOWN";
    else statuses[n.id] = (await sha256Hex(neuronHashInput(n))) === claimed && claimed === n.hash ? "PASS" : "FAIL";
  }
  return { chain, statuses };
}

/* ───────────────────────── Eksport ───────────────────────── */

export interface VaultFile {
  path: string;
  content: string;
}

function wikilink(n: Neuron): string {
  return `[[${n.obsidian_file.replace(/\.md$/, "")}|${n.title.replace(/[|\]]/g, " ")}]]`;
}

export function buildVault(state: CoreState): VaultFile[] {
  const byId = new Map(state.neurons.map((n) => [n.id, n]));
  const files: VaultFile[] = state.neurons.map((n) => {
    const out = state.synapses.filter((s) => s.src_id === n.id);
    const inc = state.synapses.filter((s) => s.dst_id === n.id);
    const lines = [
      "---",
      `id: ${n.id}`,
      `session: ${n.session}`,
      `role: ${n.role}`,
      `gate: ${n.gate}`,
      `created_at: ${n.created_at}`,
      `hash: ${n.hash}`,
      "---",
      "",
      `# ${n.title}`,
      "",
      n.content,
      "",
    ];
    if (out.length + inc.length > 0) {
      lines.push("## Synapsy", "");
      for (const s of out) {
        const dst = byId.get(s.dst_id);
        if (dst) lines.push(`- ${s.relation} → ${wikilink(dst)} (waga ${s.weight})`);
      }
      for (const s of inc) {
        const src = byId.get(s.src_id);
        if (src) lines.push(`- ← ${s.relation} z ${wikilink(src)} (waga ${s.weight})`);
      }
      lines.push("");
    }
    return { path: n.obsidian_file, content: lines.join("\n") };
  });

  const label = (n: Neuron) => n.title.replace(/["[\]]/g, "'");
  const mermaid = [
    "```mermaid",
    "graph LR",
    ...state.neurons.map((n) => `  n_${n.id}["${label(n)}"]`),
    ...state.synapses
      .filter((s) => byId.has(s.src_id) && byId.has(s.dst_id))
      .map((s) => `  n_${s.src_id} -->|${s.relation}| n_${s.dst_id}`),
    "```",
  ];
  const index = [
    "# NeurOSA — indeks pamięci",
    "",
    `Neurony: ${state.neurons.length} · Synapsy: ${state.synapses.length} · Dowody: ${state.proofs.length}`,
    "",
    "## Graf",
    "",
    ...mermaid,
    "",
    "## Neurony",
    "",
    ...state.neurons.map((n) => `- ${wikilink(n)} — sesja ${n.session}, bramka ${n.gate}`),
    "",
  ];
  return [{ path: "index.md", content: index.join("\n") }, ...files];
}

export function buildReceipt(state: CoreState, chain: ChainVerdict, now: string) {
  return {
    system: "NeurOSA Core / OSA Proof v1.0",
    generated_at: now,
    genesis: GENESIS_HASH,
    rule: "CLAIM != PROOF",
    verification: {
      status: chain.status,
      length: chain.length,
      broken_at: chain.broken_at,
      head: chain.head,
      reason: chain.reason,
    },
    counts: { neurons: state.neurons.length, synapses: state.synapses.length, proofs: state.proofs.length },
    proofs: state.proofs,
  };
}

/* ───────────────────────── Import z Obsidiana ───────────────────────── */

export interface RawNote {
  name: string;
  text: string;
}

/** Wklejony tekst: wiele notatek rozdzielonych liniami `=== nazwa.md ===`, albo jedna notatka. */
export function splitPasted(text: string): RawNote[] {
  const notes: RawNote[] = [];
  let current: RawNote | null = null;
  const rest: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    // Linear string operations avoid backtracking on attacker-controlled spaces.
    const candidate = line.trimEnd();
    const name = candidate.startsWith("===") && candidate.endsWith("===") && candidate.length > 6
      ? candidate.slice(3, -3).trim()
      : "";
    if (name) {
      current = { name, text: "" };
      notes.push(current);
    } else if (current) {
      current.text += `${line}\n`;
    } else {
      rest.push(line);
    }
  }
  if (notes.length === 0 && rest.join("").trim()) {
    const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
    return [{ name: `${heading ?? "Notatka wklejona"}.md`, text }];
  }
  return notes;
}

/* ───────────────────────── Limity importu ───────────────────────── */

const MIB = 1024 * 1024;

/**
 * Jedyne miejsce z limitami importu. Rozmiary to bajty UTF-8 (nazwa + treść notatki).
 * Dopasowane do localStorage: Chromium mieści 5 242 880 jednostek UTF-16 na całą domenę,
 * więc pojedynczy import musi zostawić miejsce na istniejącą pamięć i łańcuch dowodów.
 */
export const IMPORT_LIMITS = {
  maxNoteBytes: 1 * MIB,
  maxImportBytes: 2 * MIB,
  maxNotes: 200,
  maxWikilinks: 5000,
} as const;

export interface ImportLimits {
  maxNoteBytes: number;
  maxImportBytes: number;
  maxNotes: number;
  maxWikilinks: number;
}

/** Długość tekstu w bajtach UTF-8, liczona liniowo i bez kopiowania tekstu. */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

export function formatBytes(bytes: number): string {
  const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace(".", ","));
  if (bytes >= MIB) return `${fmt(bytes / MIB)} MiB`;
  if (bytes >= 1024) return `${fmt(bytes / 1024)} KiB`;
  return `${bytes} B`;
}

export function describeImportLimits(limits: ImportLimits = IMPORT_LIMITS): string {
  return (
    `Limity: notatka do ${formatBytes(limits.maxNoteBytes)}, import do ${formatBytes(limits.maxImportBytes)}, ` +
    `najwyżej ${limits.maxNotes} notatek i ${limits.maxWikilinks} linków.`
  );
}

export interface ImportSize {
  name: string;
  bytes: number;
}

const REJECTED = "Import odrzucony";
const NOTHING_SAVED = "Niczego nie zapisano.";

function shortName(name: string): string {
  return name.length > 60 ? `${name.slice(0, 60)}…` : name;
}

/** Walidacja rozmiarów przed jakimkolwiek zapisem. Zwraca komunikat błędu albo null. */
export function checkImportSizes(items: ImportSize[], limits: ImportLimits = IMPORT_LIMITS): string | null {
  if (items.length > limits.maxNotes) {
    return `${REJECTED}: ${items.length} notatek przekracza limit ${limits.maxNotes} notatek na import. ${NOTHING_SAVED}`;
  }
  let total = 0;
  for (const item of items) {
    if (item.bytes > limits.maxNoteBytes) {
      return `${REJECTED}: notatka „${shortName(item.name)}” ma ${item.bytes} B, a limit jednej notatki to ${formatBytes(limits.maxNoteBytes)} (${limits.maxNoteBytes} B). ${NOTHING_SAVED}`;
    }
    total += item.bytes;
  }
  if (total > limits.maxImportBytes) {
    return `${REJECTED}: łączny rozmiar ${formatBytes(total)} przekracza limit ${formatBytes(limits.maxImportBytes)} na import. ${NOTHING_SAVED}`;
  }
  return null;
}

export function noteSizes(raw: RawNote[]): ImportSize[] {
  return raw.map((n) => ({ name: n.name, bytes: utf8Bytes(n.name) + utf8Bytes(n.text) }));
}

const BRACKET_CLOSE = 93; // ]
const PIPE = 124; // |
const HASH = 35; // #

/**
 * Cele wikilinków `[[cel]]`, `[[cel#nagłówek]]`, `[[cel|alias]]` w kolejności wystąpień.
 * Jeden przebieg po tekście: każdy z trzech wskaźników „następny znak kończący” przesuwa się
 * tylko do przodu, więc łączny koszt jest liniowy także dla tekstu z samych „[”.
 */
export function extractWikilinks(body: string): string[] {
  const n = body.length;
  const out: string[] = [];
  // [od, wynik] dla każdej klasy znaków kończących; zapytania przychodzą w rosnącej kolejności.
  const cache = [-1, -1, -1, -1, -1, -1];
  const next = (kind: 0 | 1 | 2, from: number): number => {
    const start = cache[kind * 2] ?? -1;
    const hit = cache[kind * 2 + 1] ?? -1;
    if (start !== -1 && from >= start && from <= hit) return hit;
    let i = from;
    for (; i < n; i++) {
      const c = body.charCodeAt(i);
      if (c === BRACKET_CLOSE) break;
      if (kind <= 1 && c === PIPE) break;
      if (kind === 0 && c === HASH) break;
    }
    cache[kind * 2] = from;
    cache[kind * 2 + 1] = i;
    return i;
  };
  let i = body.indexOf("[[");
  while (i !== -1) {
    const targetStart = i + 2;
    const targetEnd = next(0, targetStart);
    if (targetEnd >= n) break; // żaden późniejszy „[[” nie ma już czym się zamknąć
    let p = targetEnd;
    let ok = targetEnd > targetStart;
    if (ok && body.charCodeAt(p) === HASH) {
      p = next(1, p + 1);
      ok = p < n;
    }
    if (ok && body.charCodeAt(p) === PIPE) {
      p = next(2, p + 1);
      ok = p < n;
    }
    if (ok && body.charCodeAt(p) === BRACKET_CLOSE && body.charCodeAt(p + 1) === BRACKET_CLOSE) {
      out.push(body.slice(targetStart, targetEnd));
      i = body.indexOf("[[", p + 2);
    } else {
      i = body.indexOf("[[", i + 1);
    }
  }
  return out;
}

interface ParsedNote {
  key: string;
  title: string;
  content: string;
  /** Unikalne cele linków — z nich powstają synapsy. */
  links: string[];
  /** Wszystkie wystąpienia wikilinków w notatce — liczone do limitu importu. */
  linkCount: number;
}

function noteKey(name: string): string {
  return normalize(name.replace(/\.md$/i, "").split("/").pop() ?? name).trim();
}

export function parseNotes(raw: RawNote[]): ParsedNote[] {
  return raw
    .map((note) => {
      let body = note.text.replace(/\r\n/g, "\n");
      const fm = /^---\n[\s\S]*?\n---\n?/.exec(body);
      if (fm) body = body.slice(fm[0].length);
      const fileTitle = (note.name.replace(/\.md$/i, "").split("/").pop() ?? note.name).trim();
      const targets = extractWikilinks(body);
      const links = targets.map((t) => t.trim()).filter(Boolean);
      return {
        key: noteKey(note.name),
        title: fileTitle,
        content: body.trim(),
        links: [...new Set(links)],
        linkCount: targets.length,
      };
    })
    .filter((n) => n.title && n.content);
}

export interface ImportResult extends OpResult {
  neurons: number;
  synapses: number;
}

export async function importObsidian(
  state: CoreState,
  raw: RawNote[],
  now: string,
  limits: ImportLimits = IMPORT_LIMITS,
): Promise<ImportResult> {
  if (state.halted) return { state, status: "BLOCKED", message: HALTED_MESSAGE, neurons: 0, synapses: 0 };
  // Cała walidacja dzieje się przed pierwszym zapisem: odrzucony import zwraca stan bez zmian.
  const sizeError = checkImportSizes(noteSizes(raw), limits);
  if (sizeError) return { state, status: "FAIL", message: sizeError, neurons: 0, synapses: 0 };
  const notes = parseNotes(raw);
  const linkCount = notes.reduce((sum, n) => sum + n.linkCount, 0);
  if (linkCount > limits.maxWikilinks) {
    return {
      state,
      status: "FAIL",
      message: `${REJECTED}: ${linkCount} wikilinków przekracza limit ${limits.maxWikilinks} na import. ${NOTHING_SAVED}`,
      neurons: 0,
      synapses: 0,
    };
  }
  if (notes.length === 0) {
    return { state, status: "FAIL", message: "Nie znaleziono żadnej notatki z treścią.", neurons: 0, synapses: 0 };
  }
  let current = state;
  const created = new Map<string, Neuron>();
  let blocked = 0;
  for (const note of notes) {
    const verdict = classifyGate(`${note.title}\n${note.content}`, "ZAPIS_PAMIECI");
    if (verdict.blocked) {
      blocked += 1;
      current = {
        ...current,
        proofs: await appendProof(current.proofs, {
          payload: { event: "gate_blocked", source: "obsidian_import", title: note.title, reasons: verdict.reasons },
          gate: "CZERWONA",
          actor: "Import Obsidian",
          created_at: now,
        }),
      };
      continue;
    }
    const stored = await storeNeuron(
      current,
      { session: 0, role: "obsidian", title: note.title, content: note.content, gate: verdict.gate, links: [] },
      "Import Obsidian",
      now,
      { source: "obsidian_import" },
    );
    current = stored.state;
    created.set(note.key, stored.neuron);
  }
  let synapses = 0;
  for (const note of notes) {
    const src = created.get(note.key);
    if (!src) continue;
    for (const target of note.links) {
      const key = noteKey(target);
      const dst =
        created.get(key) ??
        current.neurons.find((n) => normalize(n.title) === key || noteKey(n.obsidian_file) === key);
      if (!dst || dst.id === src.id) continue;
      const res = await addSynapse(
        current,
        { src_id: src.id, dst_id: dst.id, relation: "linkuje_do", weight: 1 },
        "Import Obsidian",
        now,
      );
      current = res.state;
      synapses += 1;
    }
  }
  return {
    state: current,
    status: created.size > 0 ? "PASS" : "BLOCKED",
    message:
      `Zaimportowano ${created.size} neuronów i ${synapses} synaps.` +
      (blocked > 0 ? ` Zablokowano ${blocked} notatek z bramką CZERWONĄ.` : ""),
    neurons: created.size,
    synapses,
  };
}

/* ───────────────────────── MCP (JSON-RPC 2.0) ───────────────────────── */

export const MCP_TOOLS = [
  {
    name: "osa_remember",
    description: "Zapisuje neuron w pamięci. Przechodzi przez Gate Zero i dopisuje dowód do łańcucha.",
    inputSchema: {
      type: "object",
      properties: {
        session: { type: "number", description: "Numer sesji agenta" },
        role: { type: "string", description: "Rola agenta, np. agent_sprzedazy" },
        title: { type: "string" },
        content: { type: "string" },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "osa_recall",
    description: "Wyszukuje neurony powiązane z zadaniem. Tylko odczyt.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" }, limit: { type: "number" } },
      required: ["query"],
    },
  },
  {
    name: "osa_verify",
    description: "Weryfikuje cały łańcuch OSA Proof od GENESIS. Zwraca PASS, FAIL albo UNKNOWN.",
    inputSchema: { type: "object", properties: {} },
  },
] as const;

export interface RpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: Payload;
}

export const MCP_EXAMPLES: { label: string; request: RpcRequest }[] = [
  {
    label: "initialize",
    request: {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "moj-agent", version: "1.0.0" },
      },
    },
  },
  { label: "tools/list", request: { jsonrpc: "2.0", id: 2, method: "tools/list" } },
  {
    label: "tools/call · osa_remember",
    request: {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "osa_remember",
        arguments: {
          session: 3,
          role: "agent_audytu",
          title: "Notatka z audytu",
          content: "Audyt READ_ONLY zakończony bez uwag.",
        },
      },
    },
  },
  {
    label: "tools/call · osa_recall",
    request: {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "osa_recall", arguments: { query: SESSION2_QUERY, limit: 3 } },
    },
  },
  {
    label: "tools/call · osa_verify",
    request: { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "osa_verify", arguments: {} } },
  },
];

function rpcText(id: number, value: JsonValue, isError = false) {
  return {
    jsonrpc: "2.0" as const,
    id,
    result: { content: [{ type: "text", text: JSON.stringify(value) }], isError },
  };
}

/** Wykonuje wywołanie MCP na prawdziwym stanie pamięci (lokalnie, w przeglądarce). */
export async function mcpCall(
  state: CoreState,
  request: RpcRequest,
  now: string,
): Promise<{ state: CoreState; response: unknown }> {
  const { id, method, params } = request;
  if (method === "initialize") {
    return {
      state,
      response: {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "neurosa-core", version: "1.0.0" },
        },
      },
    };
  }
  if (method === "tools/list") {
    return { state, response: { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } } };
  }
  if (method === "tools/call") {
    const name = params?.["name"];
    const rawArgs = params?.["arguments"];
    const args: Payload = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {};
    if (name === "osa_verify") {
      const chain = await verifyChain(state.proofs);
      return { state, response: rpcText(id, { ...chain }, chain.status === "FAIL") };
    }
    if (name === "osa_recall") {
      // Przy HUMAN STOP nie powstaje żaden zapis, także dowód odczytu.
      if (state.halted) {
        return { state, response: rpcText(id, { status: "BLOCKED", message: HALTED_MESSAGE, hits: [] }, true) };
      }
      const query = typeof args["query"] === "string" ? args["query"] : "";
      const limit = typeof args["limit"] === "number" ? args["limit"] : 5;
      const found = recall(state.neurons, query, limit);
      const proofs = await appendProof(state.proofs, {
        payload: { event: "recall", query, hits: found.map((h) => h.neuron.id), via: "mcp" },
        gate: "ZIELONA",
        actor: "MCP",
        created_at: now,
      });
      return {
        state: { ...state, proofs },
        response: rpcText(id, {
          status: found.length > 0 ? "PASS" : "UNKNOWN",
          hits: found.map((h) => ({
            id: h.neuron.id,
            session: h.neuron.session,
            title: h.neuron.title,
            content: h.neuron.content,
            score: Number(h.score.toFixed(2)),
          })),
        }),
      };
    }
    if (name === "osa_remember") {
      const res = await submitTask(
        state,
        {
          session: typeof args["session"] === "number" ? args["session"] : 3,
          role: typeof args["role"] === "string" ? args["role"] : "agent_mcp",
          actor: "MCP",
          title: typeof args["title"] === "string" ? args["title"] : "",
          content: typeof args["content"] === "string" ? args["content"] : "",
          action: "ZAPIS_PAMIECI",
        },
        now,
      );
      return {
        state: res.state,
        response: rpcText(
          id,
          {
            status: res.status,
            message: res.message,
            neuron_id: res.neuron?.id ?? null,
            gate: res.verdict?.gate ?? null,
          },
          res.status !== "PASS",
        ),
      };
    }
    return { state, response: { jsonrpc: "2.0", id, error: { code: -32602, message: `Nieznane narzędzie: ${String(name)}` } } };
  }
  return { state, response: { jsonrpc: "2.0", id, error: { code: -32601, message: `Nieznana metoda: ${method}` } } };
}
