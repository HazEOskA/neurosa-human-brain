import { useEffect, useState, useSyncExternalStore } from "react";

import {
  audit,
  emptyState,
  HALTED_MESSAGE,
  newId,
  resolveDecision,
  setHalted,
  sha256Hex,
  STORAGE_KEY,
  verifyChain,
  type Audit,
  type CoreState,
  type OpResult,
  type Status,
} from "./neurosa";
import {
  atomic,
  DATA_STORES,
  delMeta,
  ensureMeta,
  getBackup,
  idbFactory,
  listBackups,
  loadMeta,
  loadSnapshot,
  openDb,
  putBackup,
  setMeta,
  setRevision,
  writeAll,
  writeDiff,
  type BackupInfo,
  type BackupRecord,
  type Meta,
  type MigrationInfo,
  type Snapshot,
} from "./neurosa-idb";

/**
 * Trwała pamięć NeurOSA. Źródłem prawdy jest IndexedDB (schemat 2); dawny localStorage (schemat 1)
 * jest tylko źródłem jednorazowej, potwierdzanej przez człowieka migracji i nigdy nie jest zapisywany ani kasowany.
 *
 * Zapis to jedna transakcja IndexedDB: w niej czytana jest rewizja i stan bezpieczeństwa, a zmiana przechodzi
 * tylko wtedy, gdy rewizja jest ta sama, na której liczono operację. Wynik wraca dopiero po zdarzeniu `complete`.
 *
 * HUMAN STOP jest fail-closed: system działa tylko wtedy, gdy istnieje zezwolenie w localStorage i w bazie,
 * żadna karta nie trzyma blokady-świadka STOP i stan nie jest zatrzymany. STOP usuwa zezwolenie
 * (usunięcie nie wymaga miejsca), więc nie zależy od zapisu stanu ani dowodu.
 */

const PERMIT_KEY = "neurosa.permit.v2";
const SAFETY_INIT_KEY = "neurosa.safety.v2";
/** Istnieje, gdy żadne odrzucenie decyzji nie zginęło bez śladu. Usuwany, gdy nie da się zapisać nawet znacznika. */
const CLEAN_KEY = "neurosa.decisions-clean.v2";
const LOCK_NAME = "neurosa2.core";
const HALT_PREFIX = "neurosa2.halt.";
const ADOPT_LOCK = "neurosa2.adopt";
const CHANNEL_NAME = "neurosa2.sync";
/** Klucze, blokady i kanał poprzedniej wersji (localStorage). Służą do wykrywania starych kart, nigdy do zapisu pamięci. */
const LEGACY_PERMIT_KEY = "neurosa.permit.v1";
const LEGACY_SAFETY_INIT_KEY = "neurosa.safety.v1";
const LEGACY_LOCK = "neurosa.core.v1";
const LEGACY_LOCK_PREFIXES = ["neurosa.rev.", "neurosa.halt."];
const LEGACY_CHANNEL = "neurosa.safety.v1";
const STALE_TIMEOUT_MS = 15000;
const MAX_ATTEMPTS = 60;

export type HaltReason = "human" | "unknown" | "storage";
export type StoragePhase =
  | "loading"
  | "ready"
  | "migration_required"
  | "migrating"
  | "legacy_changed"
  | "outdated"
  | "upgrade_blocked"
  | "unavailable";

export interface StorageStatus {
  phase: StoragePhase;
  message: string;
  /** Zawartość starego magazynu czekająca na migrację. */
  legacy: {
    neurons: number;
    synapses: number;
    proofs: number;
    decisions: number;
    chars: number;
  } | null;
  migration: MigrationInfo | null;
}

const PHASE_MESSAGE: Record<StoragePhase, string> = {
  loading: "Wczytuję pamięć…",
  ready: "Pamięć działa w IndexedDB.",
  migration_required:
    "Twoja pamięć leży jeszcze w starym magazynie przeglądarki. Zapisy są wstrzymane, dopóki nie potwierdzisz migracji do IndexedDB. STATUS: BLOCKED.",
  migrating: "Trwa migracja pamięci do IndexedDB. Zapisy są wstrzymane. STATUS: BLOCKED.",
  legacy_changed:
    "Stary magazyn zmienił się po migracji — zapisała w nim karta ze starszą wersją aplikacji. Tych zmian nie ma w nowej pamięci. Zapisy są wstrzymane do Twojej decyzji. STATUS: BLOCKED.",
  outdated:
    "W innej karcie działa nowsza wersja aplikacji. Ta karta nie może już zapisywać — odśwież ją. STATUS: BLOCKED.",
  upgrade_blocked:
    "Aktualizacja pamięci czeka, aż zamkniesz pozostałe karty ze starszą wersją aplikacji. STATUS: BLOCKED.",
  unavailable:
    "IndexedDB jest niedostępne w tej przeglądarce (na przykład w trybie prywatnym). Niczego nie można zapisać. STATUS: BLOCKED.",
};

const SERVER_STATE = emptyState();
const SERVER_STATUS: StorageStatus = {
  phase: "loading",
  message: PHASE_MESSAGE.loading,
  legacy: null,
  migration: null,
};

let db: IDBDatabase | null = null;
let opening: Promise<IDBDatabase> | null = null;
/** Ostatni potwierdzony obraz bazy znany tej karcie. Przed każdym zapisem jest porównywany z rewizją w bazie. */
let snap: Snapshot | null = null;
let phase: StoragePhase = "loading";
let fatal: "outdated" | "upgrade_blocked" | "unavailable" | null = null;
let legacyPreview: Legacy | null = null;
let legacyDrift = false;
/** Stary magazyn zmienił się i nie został jeszcze porównany z odciskiem: do tego czasu nic nie zapisujemy. */
let legacyDirty = false;
let checkedLegacy: { raw: string | null; mark: string } | null = null;
let view: CoreState = SERVER_STATE;
let status: StorageStatus = SERVER_STATUS;
let reason: HaltReason | null = "storage";
let started = false;
let closed = false;
let ready: Promise<void> = Promise.resolve();
let channel: BroadcastChannel | null = null;
let legacyChannel: BroadcastChannel | null = null;
const listeners = new Set<() => void>();
/** Zatrzymania znane tej karcie (własne i odebrane z innych kart). */
const stops = new Set<string>();
/** Zatrzymania już zdjęte świadomym wznowieniem. */
const lifted = new Set<string>();
const haltWitness = new Map<string, () => void>();
/** Zatrzymania wydane w tej karcie. */
const ownStops = new Set<string>();
/** Odrzucenia, których nie udało się zapisać: w tej karcie nie da się ich już zatwierdzić. */
const unrecordedRejections = new Set<string>();

interface Legacy {
  raw: string;
  state: CoreState;
  rev: number;
  /** Czy poprzednia wersja uznawała system za działający (brak STOP). */
  running: boolean;
}

function parse(text: string | null): { state: CoreState; rev: number } | null {
  if (!text) return null;
  try {
    const data = JSON.parse(text) as Partial<CoreState> & { rev?: unknown };
    if (!Array.isArray(data.neurons) || !Array.isArray(data.proofs)) return null;
    return {
      state: {
        version: 1,
        neurons: data.neurons,
        synapses: Array.isArray(data.synapses) ? data.synapses : [],
        proofs: data.proofs,
        decisions: Array.isArray(data.decisions) ? data.decisions : [],
        halted: data.halted === true,
      },
      rev: typeof data.rev === "number" && Number.isFinite(data.rev) ? data.rev : 0,
    };
  } catch {
    return null;
  }
}

export const STORAGE_FULL_MESSAGE =
  "Brak miejsca w pamięci przeglądarki. Niczego nie zapisano, a dotychczasowe neurony, synapsy i dowody są nienaruszone. " +
  "Zmniejsz import albo pobierz vault i zwolnij miejsce.";
export const STORAGE_UNAVAILABLE_MESSAGE =
  "Pamięć przeglądarki jest niedostępna albo nie potwierdziła zapisu. Niczego nie zapisano. STATUS: BLOCKED.";
export const STALE_STATE_MESSAGE =
  "Nie można potwierdzić aktualnego stanu pamięci, bo inna karta właśnie zapisuje. Niczego nie zapisano — spróbuj ponownie.";
export const STOP_UNRECORDED_MESSAGE =
  "STOP aktywny: system jest zatrzymany we wszystkich kartach. Dowodu zatrzymania nie udało się zapisać w łańcuchu, " +
  "więc samo zatrzymanie nie ma dowodu (UNKNOWN). Zwolnij miejsce w pamięci przeglądarki.";
export const RESUME_CONFLICT_MESSAGE =
  "W międzyczasie ponownie naciśnięto STOP. System pozostaje zatrzymany — wznów go jeszcze raz, jeśli to nadal Twoja decyzja.";
export const RESUME_FAILED_MESSAGE =
  "Nie udało się zapisać wznowienia w pamięci przeglądarki, więc system pozostaje zatrzymany. Zwolnij miejsce i spróbuj ponownie.";
export const REJECT_UNRECORDED_MESSAGE =
  "Nie udało się zapisać odrzucenia decyzji. Dla bezpieczeństwa cały system został zatrzymany, żeby tej decyzji nie dało się wykonać. " +
  "Zwolnij miejsce w pamięci przeglądarki i odrzuć ją ponownie.";
export const REJECTED_LOCALLY_MESSAGE =
  "Ta decyzja została odrzucona przez człowieka, a odrzucenie czeka na zapis. Nie można jej zatwierdzić.";

/** Zapis nie zmieścił się w localStorage; stan sprzed operacji pozostaje obowiązujący. */
export class StorageFullError extends Error {
  constructor() {
    super(STORAGE_FULL_MESSAGE);
    this.name = "StorageFullError";
  }
}

/** Pamięć trwała nie przyjęła albo nie potwierdziła zapisu. */
export class StorageUnavailableError extends Error {
  constructor() {
    super(STORAGE_UNAVAILABLE_MESSAGE);
    this.name = "StorageUnavailableError";
  }
}

/** Nie udało się ustalić najnowszej rewizji pamięci; bez tego zapis mógłby nadpisać nowsze dane. */
export class StaleStateError extends Error {
  constructor() {
    super(STALE_STATE_MESSAGE);
    this.name = "StaleStateError";
  }
}

/** Operacja próbowała zapisać zmianę przy aktywnym HUMAN STOP. */
export class HaltedError extends Error {
  constructor() {
    super(HALTED_MESSAGE);
    this.name = "HaltedError";
  }
}

class ResumeConflictError extends Error {}

function isQuotaError(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const err = e as { name?: unknown; code?: unknown };
  return (
    err.name === "QuotaExceededError" ||
    err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    err.code === 22 ||
    err.code === 1014
  );
}

export const RESUME_REJECTION_PENDING_MESSAGE =
  "Nie można wznowić systemu: decyzja odrzucona przez człowieka nie ma jeszcze zapisanego odrzucenia. " +
  "Otwórz Gate Zero i odrzuć ją ponownie, a potem wznów system.";
export const RESUME_DECISIONS_UNKNOWN_MESSAGE =
  "Nie można wznowić systemu: nie da się potwierdzić, czy wszystkie odrzucenia decyzji zostały zapisane. " +
  "Rozstrzygnij (odrzuć) wszystkie oczekujące decyzje w Gate Zero, a potem wznów system.";
export const MIGRATION_OLD_TABS_MESSAGE =
  "Migracja wstrzymana: wykryto otwartą kartę ze starszą wersją aplikacji, która może jeszcze zapisywać w starym magazynie. " +
  "Zamknij pozostałe karty NeurOSA i spróbuj ponownie. Niczego nie przeniesiono.";
export const MIGRATION_SOURCE_MOVED_MESSAGE =
  "Migracja przerwana: stary magazyn zmienił się w trakcie kopiowania. Niczego nie przeniesiono — zamknij pozostałe karty i spróbuj ponownie.";

/** Operacja zablokowana przez stan magazynu (migracja, konflikt wersji, brak IndexedDB). */
export class GateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GateError";
  }
}

class RejectionPendingError extends Error {}

/** Błąd, który oznacza BLOCKED (świadoma blokada), a nie awarię. */
export function isBlockedError(e: unknown): boolean {
  return e instanceof HaltedError || e instanceof GateError;
}

const CONFLICT = new Error("conflict");
const RETRY_HALT = new Error("retry-halt");
const ALREADY = new Error("already-migrated");
const SOURCE_MOVED = new Error("source-moved");

function isClosedError(e: unknown): boolean {
  const name = (e as { name?: unknown } | null)?.name;
  return (
    name === "InvalidStateError" || name === "TransactionInactiveError" || name === "UnknownError"
  );
}

/* ───────────────────────── Zezwolenie w localStorage ───────────────────────── */

function lsGet(key: string): string | null | undefined {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

function permit(): "run" | "stop" | "unknown" {
  const value = lsGet(PERMIT_KEY);
  if (value === undefined) return "unknown";
  return value !== null && value.startsWith("RUN") ? "run" : "stop";
}

function removePermit() {
  try {
    window.localStorage.removeItem(PERMIT_KEY);
  } catch {
    // Pamięć niedostępna: brak potwierdzonego zezwolenia i tak oznacza BLOCKED.
  }
}

/**
 * Pierwsze zetknięcie tej wersji z urządzeniem: wydaje zezwolenie zgodne ze stanem, który zastała.
 * Później zezwolenie wraca wyłącznie przez świadome WZNÓW — nigdy samo, także po awarii.
 */
function adoptSafety(running: boolean): Promise<void> {
  const grant = async () => {
    try {
      const ls = window.localStorage;
      if (ls.getItem(SAFETY_INIT_KEY) !== null) return;
      if (running && stops.size === 0) ls.setItem(PERMIT_KEY, "RUN");
      try {
        ls.setItem(CLEAN_KEY, "1");
        ls.setItem(SAFETY_INIT_KEY, "1");
      } catch {
        ls.removeItem(PERMIT_KEY);
      }
    } catch {
      // Bez potwierdzonego zezwolenia system zostaje w stanie BLOCKED.
    }
  };
  const locks = lockManager();
  return locks ? locks.request(ADOPT_LOCK, grant).then(() => {}) : grant();
}

/* ───────────────────────── Stary magazyn (schemat 1) ───────────────────────── */

function rawLegacy(): string | null {
  const value = lsGet(STORAGE_KEY);
  return value === undefined ? null : value;
}

function readLegacy(): Legacy | null {
  const raw = rawLegacy();
  const parsed = parse(raw);
  if (raw === null || !parsed) return null;
  const oldPermit = lsGet(LEGACY_PERMIT_KEY);
  const oldInit = lsGet(LEGACY_SAFETY_INIT_KEY);
  // Dane sprzed mechanizmu zezwoleń (brak znacznika) działały zawsze, gdy stan nie był zatrzymany.
  const running =
    !parsed.state.halted &&
    (oldInit === null || (typeof oldPermit === "string" && oldPermit.startsWith("RUN")));
  return { raw, state: parsed.state, rev: parsed.rev, running };
}

function needsMigration(legacy: Legacy | null): legacy is Legacy {
  if (!legacy) return false;
  const s = legacy.state;
  return (
    s.neurons.length + s.synapses.length + s.proofs.length + s.decisions.length > 0 ||
    !legacy.running
  );
}

/** Porównuje stary magazyn z odciskiem uznanym przy migracji. Różnica = zapis starszej karty, którego nie wolno pominąć po cichu. */
async function checkLegacy(): Promise<void> {
  const mark = snap?.meta.legacy;
  if (!mark) {
    legacyDirty = false;
    return;
  }
  const raw = rawLegacy();
  const key = JSON.stringify(mark);
  if (checkedLegacy && checkedLegacy.raw === raw && checkedLegacy.mark === key) {
    legacyDirty = false;
    return;
  }
  let drift: boolean;
  if (raw === null) drift = false;
  else if (raw.length !== mark.length) drift = true;
  else drift = (await sha256Hex(raw)) !== mark.sha256;
  if (rawLegacy() !== raw) return checkLegacy();
  checkedLegacy = { raw, mark: key };
  legacyDrift = drift;
  legacyDirty = false;
}

/* ───────────────────────── Stan widoczny dla interfejsu ───────────────────────── */

function effectivePhase(): StoragePhase {
  return fatal ?? phase;
}

/** Zezwolenie na pracę obowiązuje tylko wtedy, gdy da się je potwierdzić. Każda wątpliwość oznacza zatrzymanie. */
function haltState(): HaltReason | null {
  if (effectivePhase() !== "ready" || !snap) return stops.size > 0 ? "human" : "storage";
  if (stops.size > 0 || snap.state.halted || !snap.meta.permit) return "human";
  const p = permit();
  if (p === "run") return null;
  if (p === "unknown") return "unknown";
  return lsGet(SAFETY_INIT_KEY) ? "human" : "unknown";
}

function emit() {
  for (const l of listeners) l();
}

function sameBase(a: CoreState, b: CoreState) {
  return (
    a.neurons === b.neurons &&
    a.synapses === b.synapses &&
    a.proofs === b.proofs &&
    a.decisions === b.decisions
  );
}

function refresh() {
  const p = effectivePhase();
  const nextReason = haltState();
  const halted = nextReason !== null;
  const base =
    (p === "migration_required" || p === "migrating") && legacyPreview
      ? legacyPreview.state
      : (snap?.state ?? SERVER_STATE);
  const nextView =
    base.halted === halted
      ? base
      : view.halted === halted && sameBase(view, base)
        ? view
        : { ...base, halted };
  const lp = legacyPreview;
  const nextStatus: StorageStatus = {
    phase: p,
    message: PHASE_MESSAGE[p],
    legacy:
      (p === "migration_required" || p === "migrating") && lp
        ? {
            neurons: lp.state.neurons.length,
            synapses: lp.state.synapses.length,
            proofs: lp.state.proofs.length,
            decisions: lp.state.decisions.length,
            chars: lp.raw.length,
          }
        : null,
    migration: snap?.meta.migration ?? null,
  };
  const statusChanged = JSON.stringify(nextStatus) !== JSON.stringify(status);
  if (nextView === view && nextReason === reason && !statusChanged) return;
  view = nextView;
  reason = nextReason;
  if (statusChanged) status = nextStatus;
  emit();
}

/* ───────────────────────── Baza i jej wersja ───────────────────────── */

function setFatal(value: typeof fatal) {
  fatal = value;
  refresh();
}

function database(): Promise<IDBDatabase> {
  if (db) return Promise.resolve(db);
  if (fatal === "outdated") return Promise.reject(new GateError(PHASE_MESSAGE.outdated));
  opening ??= (async () => {
    const factory = idbFactory();
    if (!factory) {
      setFatal("unavailable");
      throw new GateError(PHASE_MESSAGE.unavailable);
    }
    try {
      const opened = await openDb(factory, () => setFatal("upgrade_blocked"));
      // Nowsza wersja aplikacji podnosi schemat: ta karta zwalnia bazę i przestaje zapisywać.
      opened.onversionchange = () => {
        opened.close();
        if (db === opened) db = null;
        setFatal("outdated");
      };
      opened.onclose = () => {
        if (db === opened) db = null;
      };
      db = opened;
      if (fatal === "upgrade_blocked" || fatal === "unavailable") setFatal(null);
      return opened;
    } catch (e) {
      const outdated = (e as { name?: unknown } | null)?.name === "VersionError";
      setFatal(outdated ? "outdated" : "unavailable");
      throw new GateError(PHASE_MESSAGE[outdated ? "outdated" : "unavailable"]);
    } finally {
      opening = null;
    }
  })();
  return opening;
}

/** Ustala fazę magazynu na podstawie tego, co leży w bazie i w starym magazynie. Można wołać wielokrotnie. */
async function settle(): Promise<void> {
  if (!snap || phase === "migrating") return;
  const d = await database();
  const m = snap.meta.migration;
  if (!m) {
    const legacy = readLegacy();
    if (needsMigration(legacy)) {
      await adoptSafety(legacy.running);
      legacyPreview = legacy;
      phase = "migration_required";
      return;
    }
    // Nie ma czego przenosić: pierwsza karta zakłada pustą pamięć i odcisk starego magazynu.
    const raw = rawLegacy();
    const sha = raw === null ? null : await sha256Hex(raw);
    const now = new Date().toISOString();
    let won = false;
    try {
      won = await fresh(d, raw, sha, now);
    } catch (e) {
      if (e !== SOURCE_MOVED) throw e;
    }
    if (won) await adoptSafety(true);
    snap = await loadSnapshot(d);
    return settle();
  }
  if (m.status !== "verified" && m.status !== "none") {
    legacyPreview = readLegacy();
    phase = "migration_required";
    return;
  }
  legacyPreview = null;
  await checkLegacy();
  phase = legacyDrift ? "legacy_changed" : "ready";
}

function fresh(
  d: IDBDatabase,
  raw: string | null,
  sha: string | null,
  now: string,
): Promise<boolean> {
  return atomic(d, (meta, tx) => {
    if (meta.migration) return false;
    if (rawLegacy() !== raw) throw SOURCE_MOVED;
    setMeta(tx, "migration", { status: "none", at: now } satisfies MigrationInfo);
    setMeta(tx, "state", { rev: 0, halted: false });
    setMeta(tx, "permit", "RUN");
    setMeta(tx, "legacy", { sha256: sha, length: raw?.length ?? 0 });
    if (raw !== null && sha !== null) {
      putBackup(tx, {
        id: sha,
        kind: "pre-migration",
        created_at: now,
        sha256: sha,
        length: raw.length,
        raw,
      });
    }
    return true;
  });
}

function metaSig(meta: Meta): string {
  return JSON.stringify([meta.migration, meta.legacy]);
}

/** Aktualny obraz bazy: tani odczyt rewizji, a pełny odczyt tylko wtedy, gdy inna karta coś zmieniła. */
async function current(d: IDBDatabase): Promise<Snapshot> {
  const meta = await loadMeta(d);
  if (
    snap &&
    meta.rev === snap.rev &&
    meta.halted === snap.state.halted &&
    metaSig(meta) === metaSig(snap.meta)
  ) {
    snap = { ...snap, meta };
    return snap;
  }
  snap = await loadSnapshot(d);
  await settle();
  return snap;
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;

async function sync(): Promise<void> {
  if (closed) return;
  try {
    const d = await database();
    const fresh = await loadSnapshot(d);
    if (!snap || fresh.rev >= snap.rev) snap = fresh;
    await settle();
  } catch {
    // Faza magazynu jest już ustawiona przez `database()`.
  }
  refresh();
}

function scheduleSync() {
  if (closed) return;
  if (syncTimer !== null) return;
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void sync();
  }, 20);
}

async function init(): Promise<void> {
  const d = await database();
  snap = await loadSnapshot(d);
  await settle();
  void ensureReserve();
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  attach();
  ready = init()
    .catch(() => {
      if (!fatal) fatal = "unavailable";
    })
    .then(() => refresh());
}

/** Mała rezerwa miejsca na zapisy bezpieczeństwa (STOP, odrzucenie decyzji) przy pełnej pamięci. */
async function ensureReserve() {
  try {
    const d = await database();
    await ensureMeta(d, "reserve", () => {
      const bytes = new Uint8Array(24 * 1024);
      crypto.getRandomValues(bytes);
      let text = "";
      for (const b of bytes) text += String.fromCharCode(33 + (b % 90));
      return text;
    });
  } catch {
    // Brak rezerwy nie blokuje pracy; STOP i tak działa przez usunięcie zezwolenia.
  }
}

/* ───────────────────────── Blokady między kartami ───────────────────────── */

function lockManager(): LockManager | null {
  return typeof navigator !== "undefined" && navigator.locks ? navigator.locks : null;
}

let queue: Promise<unknown> = Promise.resolve();
let holdingLegacy = false;

/**
 * Kolejka operacji: jedna naraz w tej karcie i — gdy przeglądarka ma Web Locks — we wszystkich kartach.
 * To tylko porządkuje ruch; poprawność zapisu gwarantuje transakcja IndexedDB z kontrolą rewizji.
 */
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = lockManager();
  const next = queue.then(() => (locks ? (locks.request(LOCK_NAME, fn) as Promise<T>) : fn()));
  queue = next.catch(() => undefined);
  return next;
}

/** Trzyma nazwaną blokadę do wywołania zwróconej funkcji. Inne karty widzą ją w `locks.query()`. */
function hold(name: string): Promise<() => void> {
  const locks = lockManager();
  if (!locks) return Promise.resolve(() => undefined);
  return new Promise((granted, failed) => {
    locks
      .request(
        name,
        { mode: "shared" },
        () => new Promise<void>((release) => granted(() => release())),
      )
      .catch(failed);
  });
}

/** Aktywne zatrzymania ogłoszone przez otwarte karty oraz ślady kart ze starszą wersją aplikacji. */
async function witness(): Promise<{ halts: string[]; legacyTabs: boolean }> {
  const locks = lockManager();
  if (!locks) return { halts: [], legacyTabs: false };
  const snapshot = await locks.query();
  const halts: string[] = [];
  let legacyTabs = false;
  for (const lock of snapshot.held ?? []) {
    const name = lock.name ?? "";
    if (name.startsWith(HALT_PREFIX)) halts.push(name.slice(HALT_PREFIX.length));
    else if (
      LEGACY_LOCK_PREFIXES.some((p) => name.startsWith(p)) ||
      (name === LEGACY_LOCK && !holdingLegacy)
    )
      legacyTabs = true;
  }
  // Ktoś czeka na blokadę zapisu poprzedniej wersji: to karta ze starym kodem.
  for (const lock of snapshot.pending ?? []) if (lock.name === LEGACY_LOCK) legacyTabs = true;
  return { halts, legacyTabs };
}

/** Na czas migracji zajmuje blokadę zapisu poprzedniej wersji; `null`, gdy stara karta właśnie zapisuje. */
function seizeLegacyLock(): Promise<(() => void) | null> {
  const locks = lockManager();
  if (!locks) return Promise.resolve(() => undefined);
  return new Promise((granted, failed) => {
    locks
      .request(LEGACY_LOCK, { ifAvailable: true }, (lock) => {
        if (!lock) {
          granted(null);
          return undefined;
        }
        holdingLegacy = true;
        return new Promise<void>((release) =>
          granted(() => {
            holdingLegacy = false;
            release();
          }),
        );
      })
      .catch(failed);
  });
}

function noteHalts(ids: string[]) {
  for (const id of ids) if (!lifted.has(id)) stops.add(id);
}

function liftStops(ids: string[]) {
  for (const id of ids) {
    lifted.add(id);
    stops.delete(id);
    ownStops.delete(id);
    haltWitness.get(id)?.();
    haltWitness.delete(id);
  }
}

/**
 * Po wznowieniu karta zapomina cudze zatrzymania, których wystawca już nie istnieje (zamknięta karta).
 * Zatrzymanie żywej karty jest widoczne jako blokada-świadek, a wznowienie, które go nie widziało, przepada.
 */
async function pruneStops() {
  try {
    const live = (await witness()).halts;
    for (const id of [...stops]) if (!ownStops.has(id) && !live.includes(id)) stops.delete(id);
  } catch {
    // Bez potwierdzenia zatrzymania zostają.
  }
  refresh();
}

type Message =
  { type: "stop"; id: string } | { type: "resume"; ids: string[] } | { type: "commit" };

function post(message: Message) {
  try {
    channel?.postMessage(message);
    // Karty poprzedniej wersji też mają stanąć na STOP człowieka.
    if (message.type === "stop") legacyChannel?.postMessage({ ...message, protocol: 2 });
  } catch {
    // Pozostałe karty i tak zobaczą brak zezwolenia oraz blokadę-świadka.
  }
}

/* ───────────────────────── Transakcja zapisu ───────────────────────── */

interface TxOptions {
  /** Operacja STOP / WZNÓW: dostaje stan dokładnie z pamięci trwałej i może zmienić `halted`. */
  safety?: boolean;
  /** Operacja człowieka dozwolona przy zatrzymanym systemie (STOP, odrzucenie decyzji, reset, odtworzenie kopii). */
  allowWhenHalted?: boolean;
  /** Zapis bezpieczeństwa: przy braku miejsca może zużyć rezerwę. */
  critical?: boolean;
  /** Wznowienie: zatrzymania, które człowiek widział, gdy potwierdzał. Każde inne unieważnia wznowienie. */
  expectStops?: string[];
  /** Operacja może zatrzymać system (odtworzenie zatrzymanej kopii), ale nigdy go nie wznowi. */
  mayHalt?: boolean;
  /** Decyzja, której dotyczy operacja: zapisane odrzucenie zdejmuje znacznik, a oznaczonej nie da się zatwierdzić. */
  decision?: { id: string; approve: boolean };
}

function assertWritable() {
  const p = effectivePhase();
  if (p !== "ready") throw new GateError(PHASE_MESSAGE[p]);
  if (legacyDirty) throw new GateError(PHASE_MESSAGE.legacy_changed);
}

/** Odrzucenia czekające na zapis, które nadal dotyczą decyzji oczekującej. */
function unresolvedRejections(meta: Meta, state: CoreState): string[] {
  const marked = new Set([...meta.rejections, ...unrecordedRejections]);
  return state.decisions.filter((d) => d.status === "PENDING" && marked.has(d.id)).map((d) => d.id);
}

async function transact<T extends { state: CoreState }>(
  op: (current: CoreState, now: string) => Promise<T>,
  opts: TxOptions = {},
): Promise<T> {
  start();
  await ready;
  const deadline = Date.now() + STALE_TIMEOUT_MS;
  let attempts = 0;
  let usedReserve = false;
  try {
    while (attempts < MAX_ATTEMPTS && Date.now() <= deadline) {
      if (effectivePhase() !== "ready" && !fatal) await sync();
      assertWritable();
      let d: IDBDatabase;
      let base: Snapshot;
      try {
        d = await database();
        base = await current(d);
      } catch (e) {
        if (e instanceof GateError) throw e;
        if (isClosedError(e)) {
          db = null;
          attempts++;
          continue;
        }
        throw new StorageUnavailableError();
      }
      assertWritable();
      noteHalts((await witness()).halts);
      const haltedAtStart = haltState() !== null;
      const input =
        opts.safety || !haltedAtStart || base.state.halted
          ? base.state
          : { ...base.state, halted: true };
      const result = await op(input, new Date().toISOString());
      noteHalts((await witness()).halts);
      if (!opts.safety && !haltedAtStart && haltState() !== null) {
        // STOP padł w trakcie operacji: liczymy ją jeszcze raz na zatrzymanym stanie, żeby sama zwróciła BLOCKED.
        refresh();
        attempts++;
        continue;
      }
      if (result.state === input) {
        refresh();
        return result;
      }
      const halted = opts.safety
        ? result.state.halted
        : base.state.halted || (opts.mayHalt === true && result.state.halted);
      const next: CoreState =
        result.state.halted === halted ? result.state : { ...result.state, halted };
      const resuming = opts.safety === true && !next.halted;
      let rejections = base.meta.rejections;
      try {
        // Od odczytu rewizji do zapisu wszystko dzieje się w jednej transakcji: kontrola i zapis to jeden krok.
        await atomic(d, (meta, tx) => {
          if (meta.rev !== base.rev || metaSig(meta) !== metaSig(base.meta)) throw CONFLICT;
          assertWritable();
          const seen = opts.expectStops;
          if (seen && [...stops].some((id) => !seen.includes(id))) throw new ResumeConflictError();
          const haltedNow = stops.size > 0 || meta.halted || !meta.permit || permit() !== "run";
          if (!opts.safety) {
            if (haltedNow && !haltedAtStart) throw RETRY_HALT;
            if (haltedNow && !opts.allowWhenHalted) throw new HaltedError();
          }
          if (
            opts.decision?.approve &&
            (meta.rejections.includes(opts.decision.id) ||
              unrecordedRejections.has(opts.decision.id))
          ) {
            throw new HaltedError();
          }
          if (resuming) {
            if (unresolvedRejections(meta, base.state).length > 0)
              throw new RejectionPendingError(RESUME_REJECTION_PENDING_MESSAGE);
            if (!lsGet(CLEAN_KEY) && base.state.decisions.some((x) => x.status === "PENDING")) {
              throw new RejectionPendingError(RESUME_DECISIONS_UNKNOWN_MESSAGE);
            }
          }
          writeDiff(tx, base.state, next);
          setRevision(tx, base.rev + 1, next.halted);
          if (resuming) setMeta(tx, "permit", "RUN");
          const pendingIds = new Set(
            next.decisions.filter((x) => x.status === "PENDING").map((x) => x.id),
          );
          rejections = meta.rejections.filter((id) => pendingIds.has(id));
          if (rejections.length !== meta.rejections.length) setMeta(tx, "rejections", rejections);
        });
      } catch (e) {
        if (e === CONFLICT) {
          attempts++;
          continue;
        }
        if (e === RETRY_HALT) {
          refresh();
          attempts++;
          continue;
        }
        if (
          e instanceof HaltedError ||
          e instanceof GateError ||
          e instanceof ResumeConflictError ||
          e instanceof RejectionPendingError
        ) {
          refresh();
          throw e;
        }
        if (isQuotaError(e)) {
          if (opts.critical && !usedReserve) {
            usedReserve = true;
            try {
              await atomic(await database(), (_m, tx) => delMeta(tx, "reserve"));
            } catch {
              throw new StorageFullError();
            }
            continue;
          }
          throw new StorageFullError();
        }
        if (isClosedError(e)) {
          db = null;
          attempts++;
          continue;
        }
        throw new StorageUnavailableError();
      }
      snap = {
        state: next,
        rev: base.rev + 1,
        meta: {
          ...base.meta,
          rev: base.rev + 1,
          halted: next.halted,
          permit: resuming ? true : next.halted ? false : base.meta.permit,
          rejections,
        },
      };
      if (next.halted) removePermit();
      for (const id of [...unrecordedRejections])
        if (!next.decisions.some((x) => x.id === id && x.status === "PENDING"))
          unrecordedRejections.delete(id);
      post({ type: "commit" });
      refresh();
      return { ...result, state: next };
    }
    refresh();
    throw new StaleStateError();
  } finally {
    if (usedReserve) void ensureReserve();
  }
}

/** Operacje idą jedna po drugiej, żeby łańcuch dowodów nigdy się nie rozwidlił. Wynik wraca dopiero po potwierdzonym zapisie. */
export function run<T extends { state: CoreState }>(
  op: (current: CoreState, now: string) => Promise<T>,
  opts: Pick<TxOptions, "allowWhenHalted" | "critical"> = {},
): Promise<T> {
  return withLock(() => transact(op, opts));
}

/* ───────────────────────── HUMAN STOP ───────────────────────── */

/**
 * STOP człowieka. Zatrzymanie obowiązuje od pierwszej linii: zatrzask w tej karcie i usunięcie zezwolenia
 * nie wymagają miejsca, blokady ani działającej bazy. Dowód w łańcuchu jest dopisywany potem i tylko wtedy, gdy się zapisze.
 */
export async function stopSystem(): Promise<OpResult> {
  start();
  if (typeof window === "undefined")
    return { state: view, status: "BLOCKED", message: HALTED_MESSAGE };
  const id = newId();
  stops.add(id);
  ownStops.add(id);
  removePermit();
  post({ type: "stop", id });
  refresh();
  try {
    haltWitness.set(id, await hold(HALT_PREFIX + id));
  } catch {
    // Zatrzask i brak zezwolenia już obowiązują.
  }
  try {
    // Zezwolenie w bazie znika osobną, najmniejszą możliwą transakcją — bez kontroli rewizji i bez czekania w kolejce.
    await atomic(await database(), (_m, tx) => delMeta(tx, "permit"));
  } catch {
    // Zatrzask, brak zezwolenia w localStorage i blokada-świadek już obowiązują.
  }
  try {
    const result = await withLock(() => {
      removePermit();
      return transact((s, now) => setHalted(s, true, now), {
        safety: true,
        allowWhenHalted: true,
        critical: true,
      });
    });
    refresh();
    return {
      ...result,
      state: view,
      status: "BLOCKED",
      message: "STOP. Cały system zatrzymany przez człowieka.",
    };
  } catch {
    scheduleSync();
    refresh();
    return { state: view, status: "BLOCKED", message: STOP_UNRECORDED_MESSAGE };
  }
}

/** Zatrzymania aktywne w chwili, gdy człowiek otwiera potwierdzenie wznowienia. */
export async function activeStops(): Promise<string[]> {
  start();
  try {
    noteHalts((await witness()).halts);
  } catch {
    // Zostają zatrzymania znane tej karcie.
  }
  return [...stops];
}

/**
 * WZNÓW — tylko po świadomym potwierdzeniu. `seen` to zatrzymania widoczne przy potwierdzaniu:
 * jeśli w międzyczasie padł kolejny STOP (w tej albo innej karcie), wznowienie przepada.
 * Wznowienie przepada też, dopóki decyzja odrzucona przez człowieka nie ma zapisanego odrzucenia.
 */
export async function resumeSystem(seen: string[]): Promise<OpResult> {
  start();
  if (typeof window === "undefined")
    return { state: view, status: "BLOCKED", message: HALTED_MESSAGE };
  return withLock(async () => {
    const blocked = (message: string): OpResult => {
      refresh();
      return { state: view, status: "BLOCKED", message };
    };
    await ready;
    if (effectivePhase() !== "ready") return blocked(PHASE_MESSAGE[effectivePhase()]);
    try {
      noteHalts((await witness()).halts);
    } catch {
      return blocked(STORAGE_UNAVAILABLE_MESSAGE);
    }
    if ([...stops].some((id) => !seen.includes(id))) return blocked(RESUME_CONFLICT_MESSAGE);
    try {
      window.localStorage.setItem(PERMIT_KEY, `RUN ${JSON.stringify(seen)}`);
    } catch {
      return blocked(RESUME_FAILED_MESSAGE);
    }
    try {
      await transact(
        (s, now) =>
          setHalted({ ...s, halted: true }, false, now, s.halted ? {} : { unrecorded_stop: true }),
        { safety: true, allowWhenHalted: true, expectStops: seen },
      );
    } catch (e) {
      removePermit();
      if (e instanceof RejectionPendingError) return blocked(e.message);
      if (e instanceof GateError) return blocked(e.message);
      return blocked(
        e instanceof ResumeConflictError ? RESUME_CONFLICT_MESSAGE : RESUME_FAILED_MESSAGE,
      );
    }
    try {
      window.localStorage.setItem(SAFETY_INIT_KEY, "1");
      window.localStorage.setItem(CLEAN_KEY, "1");
    } catch {
      // Znaczniki są tylko informacją; ich brak wymusi ostrożniejsze wznowienie następnym razem.
    }
    liftStops(seen);
    post({ type: "resume", ids: seen });
    refresh();
    if (reason !== null) return blocked(RESUME_CONFLICT_MESSAGE);
    return { state: view, status: "PASS", message: "System wznowiony przez człowieka." };
  });
}

/** Trwały ślad odrzucenia, którego nie udało się zapisać. Gdy nawet on się nie zapisze, znika znacznik „czysto”. */
async function markRejection(id: string) {
  try {
    await atomic(await database(), (meta, tx) => {
      if (!meta.rejections.includes(id)) setMeta(tx, "rejections", [...meta.rejections, id]);
    });
    if (snap && !snap.meta.rejections.includes(id)) {
      snap = { ...snap, meta: { ...snap.meta, rejections: [...snap.meta.rejections, id] } };
    }
  } catch {
    try {
      window.localStorage.removeItem(CLEAN_KEY);
    } catch {
      // Bez localStorage zezwolenia i tak nie da się potwierdzić.
    }
  }
}

/**
 * Słowo Osy dla decyzji z kolejki. Odrzucenie jest zapisem bezpieczeństwa: działa też przy zatrzymanym systemie,
 * a jeśli nie da się go zapisać, zatrzymuje cały system i blokuje wznowienie do czasu rozstrzygnięcia tej decyzji.
 */
export async function decideSafely(id: string, approve: boolean): Promise<OpResult> {
  start();
  if (approve) {
    return withLock(() =>
      transact(
        async (s, now) => {
          if (unrecordedRejections.has(id) || snap?.meta.rejections.includes(id)) {
            return { state: s, status: "BLOCKED" as Status, message: REJECTED_LOCALLY_MESSAGE };
          }
          return resolveDecision(s, id, true, now);
        },
        { decision: { id, approve: true } },
      ),
    );
  }
  try {
    return await withLock(() =>
      transact((s, now) => resolveDecision(s, id, false, now), {
        allowWhenHalted: true,
        critical: true,
        decision: { id, approve: false },
      }),
    );
  } catch {
    unrecordedRejections.add(id);
    await markRejection(id);
    await stopSystem();
    return { state: view, status: "BLOCKED", message: REJECT_UNRECORDED_MESSAGE };
  }
}

/** Destrukcyjny reset bazy — tylko po wyraźnej zgodzie człowieka. Nie zdejmuje STOP. */
export function resetDatabase(): Promise<{ state: CoreState }> {
  return run(async (s) => ({ state: { ...emptyState(), halted: s.halted } }), {
    allowWhenHalted: true,
  });
}

/* ───────────────────────── Migracja ze starego magazynu ───────────────────────── */

export interface StorageResult {
  status: Status;
  message: string;
}

/**
 * Migracja localStorage → IndexedDB. Uruchamia ją wyłącznie człowiek. Kolejność: kopia bezpieczeństwa,
 * kopiowanie w jednej transakcji, weryfikacja kopii z oryginałem, dopiero potem odblokowanie zapisów.
 * Stary magazyn nie jest zmieniany ani usuwany. Przerwaną migrację można bezpiecznie uruchomić ponownie.
 */
export function migrateLegacy(): Promise<StorageResult> {
  start();
  return withLock(async () => {
    await ready;
    let release: (() => void) | null = null;
    const finish = async (result: StorageResult): Promise<StorageResult> => {
      release?.();
      if (phase === "migrating") phase = "migration_required";
      try {
        if (db) snap = await loadSnapshot(db);
        await settle();
      } catch {
        // Faza zostaje zablokowana.
      }
      post({ type: "commit" });
      refresh();
      return result;
    };
    try {
      if (fatal) return await finish({ status: "BLOCKED", message: PHASE_MESSAGE[fatal] });
      const d = await database();
      snap = await loadSnapshot(d);
      const done = snap.meta.migration;
      if (done?.status === "verified")
        return await finish({
          status: "PASS",
          message: "Migracja była już wykonana i zweryfikowana.",
        });
      if (done?.status === "none")
        return await finish({ status: "BLOCKED", message: "Nie ma danych do migracji." });
      if ((await witness()).legacyTabs)
        return await finish({ status: "BLOCKED", message: MIGRATION_OLD_TABS_MESSAGE });
      release = await seizeLegacyLock();
      if (release === null)
        return await finish({ status: "BLOCKED", message: MIGRATION_OLD_TABS_MESSAGE });
      const legacy = readLegacy();
      if (!legacy)
        return await finish({
          status: "BLOCKED",
          message: "Stary magazyn jest pusty albo nieczytelny. Niczego nie przeniesiono.",
        });
      phase = "migrating";
      legacyPreview = legacy;
      refresh();

      // 1. Kopia bezpieczeństwa oryginału, sprawdzona odczytem.
      const sha = await sha256Hex(legacy.raw);
      const at = new Date().toISOString();
      const backup: BackupRecord = {
        id: sha,
        kind: "pre-migration",
        created_at: at,
        sha256: sha,
        length: legacy.raw.length,
        raw: legacy.raw,
      };
      await atomic(d, (_m, tx) => putBackup(tx, backup));
      if ((await getBackup(d, sha))?.raw !== legacy.raw)
        throw new Error("Kopia bezpieczeństwa nie zgadza się z oryginałem.");

      // 2. Kopiowanie: jedna transakcja, więc przerwanie zostawia bazę bez zmian. STOP nie jest zdejmowany.
      const running = legacy.running && permit() === "run" && stops.size === 0;
      const info: MigrationInfo = {
        status: "copied",
        at,
        source_sha256: sha,
        source_chars: legacy.raw.length,
        source_rev: legacy.rev,
        backup_id: sha,
        counts: {
          neurons: legacy.state.neurons.length,
          synapses: legacy.state.synapses.length,
          proofs: legacy.state.proofs.length,
          decisions: legacy.state.decisions.length,
        },
      };
      await atomic(d, (meta, tx) => {
        if (meta.migration?.status === "verified" || meta.migration?.status === "none")
          throw ALREADY;
        if (rawLegacy() !== legacy.raw) throw SOURCE_MOVED;
        writeAll(tx, legacy.state);
        setRevision(tx, Math.max(legacy.rev, meta.rev + 1), !running);
        if (running && stops.size === 0) setMeta(tx, "permit", "RUN");
        else delMeta(tx, "permit");
        setMeta(tx, "migration", info);
        setMeta(tx, "legacy", { sha256: sha, length: legacy.raw.length });
      });

      // 3. Weryfikacja: kopia rekord po rekordzie, łańcuch dowodów i niezmieniony oryginał.
      const copy = await loadSnapshot(d);
      const sameData = DATA_STORES.every(
        (k) => JSON.stringify(copy.state[k]) === JSON.stringify(legacy.state[k]),
      );
      const [before, after] = [
        await verifyChain(legacy.state.proofs),
        await verifyChain(copy.state.proofs),
      ];
      const sameChain =
        before.status === after.status &&
        before.head === after.head &&
        before.length === after.length;
      const sourceIntact = rawLegacy() === legacy.raw && !(await witness()).legacyTabs;
      if (!sameData || !sameChain || !sourceIntact || copy.state.halted !== !running) {
        const why = !sourceIntact
          ? MIGRATION_SOURCE_MOVED_MESSAGE
          : "Kopia w IndexedDB nie zgadza się z oryginałem. Migracja wycofana; stary magazyn jest nienaruszony.";
        await atomic(d, (meta, tx) => {
          writeAll(tx, emptyState());
          setRevision(tx, meta.rev + 1, true);
          setMeta(tx, "migration", {
            ...info,
            status: "failed",
            reason: why,
          } satisfies MigrationInfo);
        });
        return await finish({ status: "FAIL", message: why });
      }
      await atomic(d, (meta, tx) => {
        if (meta.rev !== copy.rev || meta.migration?.status !== "copied") throw CONFLICT;
        setMeta(tx, "migration", {
          ...info,
          status: "verified",
          chain: after.status,
        } satisfies MigrationInfo);
      });
      try {
        // Karty poprzedniej wersji tracą zezwolenie na zapis w starym magazynie (ich własny mechanizm STOP).
        window.localStorage.removeItem(LEGACY_PERMIT_KEY);
      } catch {
        // Zmiany w starym magazynie i tak wykrywa odcisk.
      }
      phase = "ready";
      const c = info.counts;
      return await finish({
        status: "PASS",
        message: `Migracja zweryfikowana: ${c?.neurons ?? 0} neuronów, ${c?.synapses ?? 0} synaps, ${c?.proofs ?? 0} dowodów, ${c?.decisions ?? 0} decyzji. Łańcuch: ${after.status}. Stary magazyn pozostał nietknięty.`,
      });
    } catch (e) {
      if (e === ALREADY)
        return finish({ status: "PASS", message: "Migracja była już wykonana i zweryfikowana." });
      if (e === SOURCE_MOVED)
        return finish({ status: "BLOCKED", message: MIGRATION_SOURCE_MOVED_MESSAGE });
      if (isQuotaError(e)) return finish({ status: "FAIL", message: STORAGE_FULL_MESSAGE });
      if (e instanceof GateError) return finish({ status: "BLOCKED", message: e.message });
      return finish({
        status: "FAIL",
        message: `Migracja nie powiodła się i niczego nie odblokowano. Stary magazyn jest nienaruszony. (${e instanceof Error ? e.message : "nieznany błąd"})`,
      });
    }
  });
}

/**
 * Człowiek przyjmuje do wiadomości, że starsza karta zapisała coś w starym magazynie po migracji.
 * Te zmiany trafiają w całości do kopii bezpieczeństwa (do pobrania), a zapisy w nowej pamięci zostają odblokowane.
 */
export function acknowledgeLegacyChange(): Promise<StorageResult> {
  start();
  return withLock(async () => {
    await ready;
    try {
      const d = await database();
      const raw = rawLegacy();
      const sha = raw === null ? null : await sha256Hex(raw);
      const at = new Date().toISOString();
      await atomic(d, (_m, tx) => {
        if (rawLegacy() !== raw) throw SOURCE_MOVED;
        if (raw !== null && sha !== null) {
          putBackup(tx, {
            id: sha,
            kind: "legacy-change",
            created_at: at,
            sha256: sha,
            length: raw.length,
            raw,
          });
        }
        setMeta(tx, "legacy", { sha256: sha, length: raw?.length ?? 0 });
      });
      if (raw !== null && sha !== null && (await getBackup(d, sha))?.raw !== raw)
        throw new Error("kopia");
      await sync();
      post({ type: "commit" });
      if (effectivePhase() !== "ready")
        return { status: "BLOCKED", message: PHASE_MESSAGE[effectivePhase()] };
      return {
        status: "PASS",
        message:
          "Zmiany ze starego magazynu zapisano jako kopię do pobrania. Zapisy w nowej pamięci są odblokowane.",
      };
    } catch (e) {
      await sync();
      if (e === SOURCE_MOVED)
        return {
          status: "BLOCKED",
          message:
            "Stary magazyn nadal się zmienia. Zamknij karty ze starszą wersją i spróbuj ponownie.",
        };
      return {
        status: "FAIL",
        message: isQuotaError(e)
          ? STORAGE_FULL_MESSAGE
          : "Nie udało się zapisać kopii zmian, więc zapisy pozostają wstrzymane.",
      };
    }
  });
}

/** Stan magazynu po zakończeniu wczytywania (dla kodu poza Reactem i testów). */
export async function storageReady(): Promise<StorageStatus> {
  start();
  await ready;
  refresh();
  return status;
}

export async function backups(): Promise<BackupInfo[]> {
  start();
  await ready;
  try {
    return await listBackups(await database());
  } catch {
    return [];
  }
}

/** Surowa treść starego magazynu — do pobrania przed migracją albo po wykryciu zmian. */
export function legacyContent(): string | null {
  return typeof window === "undefined" ? null : rawLegacy();
}

/** Surowa treść kopii bezpieczeństwa — dokładnie to, co leżało w starym magazynie. */
export async function backupContent(id: string): Promise<string | null> {
  start();
  await ready;
  try {
    return (await getBackup(await database(), id))?.raw ?? null;
  } catch {
    return null;
  }
}

/**
 * Odtworzenie kopii bezpieczeństwa: zastępuje całą pamięć zawartością kopii. Destrukcyjne — tylko po wyraźnej zgodzie człowieka.
 * Nie zdejmuje STOP; kopia zrobiona przy zatrzymanym systemie odtwarza się jako zatrzymana.
 */
export async function restoreBackup(id: string): Promise<StorageResult> {
  start();
  await ready;
  try {
    const record = await getBackup(await database(), id);
    if (!record) return { status: "FAIL", message: "Nie ma takiej kopii bezpieczeństwa." };
    const parsed = parse(record.raw);
    if (!parsed || (await sha256Hex(record.raw)) !== record.sha256) {
      return {
        status: "FAIL",
        message: "Kopia bezpieczeństwa jest uszkodzona. Niczego nie zmieniono.",
      };
    }
    const chain = await verifyChain(parsed.state.proofs);
    await withLock(() =>
      transact(
        async (s) => {
          const rejected = new Set(
            s.decisions.filter((d) => d.status === "REJECTED").map((d) => d.id),
          );
          if (parsed.state.decisions.some((d) => d.status === "PENDING" && rejected.has(d.id))) {
            throw new GateError(
              "Kopia przywróciłaby odrzuconą decyzję jako oczekującą. Odtworzenie jest zablokowane; odrzucenie człowieka pozostaje nadrzędne.",
            );
          }
          return { state: { ...parsed.state, halted: s.halted || parsed.state.halted } };
        },
        {
          allowWhenHalted: true,
          mayHalt: true,
        },
      ),
    );
    return {
      status: "PASS",
      message: `Odtworzono kopię: ${parsed.state.neurons.length} neuronów, ${parsed.state.proofs.length} dowodów. Łańcuch: ${chain.status}.`,
    };
  } catch (e) {
    if (isBlockedError(e))
      return { status: "BLOCKED", message: e instanceof Error ? e.message : "" };
    return {
      status: "FAIL",
      message: e instanceof Error ? e.message : "Nie udało się odtworzyć kopii.",
    };
  }
}

/* ───────────────────────── Subskrypcja ───────────────────────── */

/** Nasłuch zmian z innych kart. Podpinany przy pierwszym użyciu pamięci, także bez interfejsu. */
function attach() {
  window.addEventListener("storage", (e) => {
    if (closed) return;
    if (e.key === null || e.key === STORAGE_KEY) {
      // Ktoś zapisał w starym magazynie: do czasu porównania z odciskiem nic nie zapisujemy.
      legacyDirty = true;
      void ready.then(() => sync());
    }
    if (e.key !== null && e.key !== PERMIT_KEY && e.key !== SAFETY_INIT_KEY) return;
    if (e.key === PERMIT_KEY && e.newValue?.startsWith("RUN ")) {
      try {
        const ids: unknown = JSON.parse(e.newValue.slice(4));
        if (Array.isArray(ids)) {
          liftStops(ids.filter((x): x is string => typeof x === "string"));
          void pruneStops();
        }
      } catch {
        // Nieczytelna lista: zatrzymania zostają.
      }
    }
    scheduleSync();
    refresh();
  });
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(CHANNEL_NAME);
    (channel as { unref?: () => void }).unref?.();
    channel.onmessage = (e: MessageEvent) => {
      const data = e.data as { type?: unknown; id?: unknown; ids?: unknown } | null;
      if (data?.type === "stop" && typeof data.id === "string") noteHalts([data.id]);
      if (data?.type === "resume" && Array.isArray(data.ids)) {
        liftStops(data.ids.filter((x): x is string => typeof x === "string"));
        void pruneStops();
      }
      scheduleSync();
      refresh();
    };
    legacyChannel = new BroadcastChannel(LEGACY_CHANNEL);
    (legacyChannel as { unref?: () => void }).unref?.();
    legacyChannel.onmessage = (e: MessageEvent) => {
      // STOP naciśnięty w karcie poprzedniej wersji to nadal decyzja człowieka: zatrzymuje także nową pamięć.
      const data = e.data as { type?: unknown; protocol?: unknown } | null;
      if (data?.type === "stop" && data.protocol !== 2) void stopSystem();
    };
  }
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useNeurosa(): CoreState {
  return useSyncExternalStore(
    subscribe,
    () => {
      start();
      return view;
    },
    () => SERVER_STATE,
  );
}

/** Dlaczego system stoi: decyzja człowieka, brak potwierdzenia stanu bezpieczeństwa albo stan magazynu. */
export function useHaltReason(): HaltReason | null {
  return useSyncExternalStore(
    subscribe,
    () => {
      start();
      return reason;
    },
    () => "storage" as const,
  );
}

export function useStorageStatus(): StorageStatus {
  return useSyncExternalStore(
    subscribe,
    () => {
      start();
      return status;
    },
    () => SERVER_STATUS,
  );
}

export function useAudit(current: CoreState): Audit | null {
  const [result, setResult] = useState<{ source: CoreState; value: Audit } | null>(null);
  useEffect(() => {
    // Coalesce bursts. Never show a verdict for an older snapshot.
    let alive = true;
    const timer = setTimeout(() => {
      audit(current)
        .then((value) => {
          if (alive) setResult({ source: current, value });
        })
        .catch(() => {
          if (alive) setResult(null);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [current]);
  return result?.source === current ? result.value : null;
}

/** Zwalnia połączenia i świadków tej karty (zamknięcie klienta, izolowane testy). Nigdy nie zdejmuje trwałego STOP. */
export function closeMemory() {
  closed = true;
  db?.close();
  db = null;
  channel?.close();
  legacyChannel?.close();
  if (syncTimer !== null) clearTimeout(syncTimer);
  for (const release of haltWitness.values()) release();
  haltWitness.clear();
  listeners.clear();
}
