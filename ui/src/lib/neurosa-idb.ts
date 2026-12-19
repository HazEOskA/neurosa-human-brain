import type { CoreState } from "./neurosa";

/**
 * Warstwa IndexedDB — nadrzędne źródło prawdy pamięci NeurOSA (schemat 2; schemat 1 to dawny localStorage).
 *
 * Neurony, synapsy, dowody i decyzje leżą w osobnych magazynach pod kluczem równym pozycji na liście,
 * więc rekordy są zapisywane bez żadnej zmiany, a kolejność list jest zachowana.
 * Każda zmiana to jedna transakcja obejmująca wszystkie magazyny i rewizję: albo zapisuje się wszystko, albo nic.
 */

export const DB_NAME = "neurosa";
/** Wersja schematu pamięci. Karta ze starszym kodem nie otworzy nowszej bazy (VersionError). */
export const DB_VERSION = 2;
export const DATA_STORES = ["neurons", "synapses", "proofs", "decisions"] as const;
export type DataStore = (typeof DATA_STORES)[number];
const META = "meta";
const BACKUPS = "backups";
const ALL_STORES = [...DATA_STORES, META, BACKUPS];

export interface MigrationInfo {
  /** none = nie było czego przenosić; copied = skopiowano, czeka na weryfikację; verified = zweryfikowano; failed = wycofano. */
  status: "none" | "copied" | "verified" | "failed";
  at: string;
  source_sha256?: string;
  source_chars?: number;
  source_rev?: number;
  backup_id?: string;
  counts?: { neurons: number; synapses: number; proofs: number; decisions: number };
  chain?: string;
  reason?: string;
}

/** Odcisk starego magazynu (localStorage) uznany za uwzględniony w nowej pamięci. */
export interface LegacyMark {
  sha256: string | null;
  length: number;
}

export interface Meta {
  rev: number;
  halted: boolean;
  /** Zezwolenie na pracę zapisane w bazie. Brak = STOP. */
  permit: boolean;
  migration: MigrationInfo | null;
  legacy: LegacyMark | null;
  /** Decyzje odrzucone przez człowieka, których odrzucenia nie udało się zapisać. */
  rejections: string[];
}

export interface Snapshot {
  state: CoreState;
  rev: number;
  meta: Meta;
}

export interface BackupRecord {
  id: string;
  kind: "pre-migration" | "legacy-change";
  created_at: string;
  sha256: string;
  length: number;
  raw: string;
}

export type BackupInfo = Omit<BackupRecord, "raw">;

export function idbFactory(): IDBFactory | null {
  try {
    return typeof indexedDB !== "undefined" && indexedDB ? indexedDB : null;
  } catch {
    return null;
  }
}

export function openDb(factory: IDBFactory, onBlocked: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = factory.open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(e instanceof Error ? e : new Error("IndexedDB niedostępne"));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ALL_STORES)
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    req.onblocked = () => onBlocked();
    req.onerror = () => reject(req.error ?? new Error("IndexedDB niedostępne"));
    req.onsuccess = () => resolve(req.result);
  });
}

function toMeta(values: unknown[]): Meta {
  const st = values[0] as { rev?: unknown; halted?: unknown } | undefined;
  const rej = values[4];
  return {
    rev: typeof st?.rev === "number" ? st.rev : 0,
    halted: st?.halted === true,
    permit: values[1] === "RUN",
    migration: (values[2] as MigrationInfo | undefined) ?? null,
    legacy: (values[3] as LegacyMark | undefined) ?? null,
    rejections: Array.isArray(rej) ? rej.filter((x): x is string => typeof x === "string") : [],
  };
}

const META_KEYS = ["state", "permit", "migration", "legacy", "rejections"];

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Transakcja przerwana"));
  });
}

/** Sam stan bezpieczeństwa i rewizja — tani odczyt przed każdą operacją. */
export async function loadMeta(db: IDBDatabase): Promise<Meta> {
  const tx = db.transaction([META], "readonly");
  const finished = done(tx);
  const store = tx.objectStore(META);
  const reqs = META_KEYS.map((k) => store.get(k));
  await finished;
  return toMeta(reqs.map((r) => r.result as unknown));
}

/** Spójny obraz całej pamięci z jednej transakcji. */
export async function loadSnapshot(db: IDBDatabase): Promise<Snapshot> {
  const tx = db.transaction([...DATA_STORES, META], "readonly");
  const finished = done(tx);
  const lists = DATA_STORES.map((name) => tx.objectStore(name).getAll());
  const metaStore = tx.objectStore(META);
  const reqs = META_KEYS.map((k) => metaStore.get(k));
  await finished;
  const meta = toMeta(reqs.map((r) => r.result as unknown));
  const pick = <T>(i: number) => (lists[i]?.result ?? []) as T[];
  return {
    rev: meta.rev,
    meta,
    state: {
      version: 1,
      neurons: pick(0),
      synapses: pick(1),
      proofs: pick(2),
      decisions: pick(3),
      halted: meta.halted,
    },
  };
}

/**
 * Jedna transakcja zapisu na wszystkich magazynach. `fn` dostaje stan bezpieczeństwa i rewizję odczytane
 * w tej samej transakcji, działa synchronicznie i rzuceniem wyjątku wycofuje całość.
 * Obietnica spełnia się dopiero po zdarzeniu `complete` z trwałością „strict”.
 */
export function atomic<T>(db: IDBDatabase, fn: (meta: Meta, tx: IDBTransaction) => T): Promise<T> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(ALL_STORES, "readwrite", { durability: "strict" });
    } catch (e) {
      reject(e instanceof Error ? e : new Error("Transakcja niedostępna"));
      return;
    }
    let failure: unknown = null;
    let value: T | undefined;
    let ran = false;
    tx.oncomplete = () => {
      if (ran) resolve(value as T);
      else reject(new Error("Transakcja zakończona bez wykonania zapisu"));
    };
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("Transakcja przerwana"));
    const store = tx.objectStore(META);
    const values: unknown[] = [];
    let left = META_KEYS.length;
    META_KEYS.forEach((key, i) => {
      const r = store.get(key);
      r.onsuccess = () => {
        values[i] = r.result as unknown;
        if (--left > 0) return;
        try {
          value = fn(toMeta(values), tx);
          ran = true;
        } catch (e) {
          failure = e;
          try {
            tx.abort();
          } catch {
            // Transakcja już przerwana.
          }
        }
      };
    });
  });
}

export function setMeta(tx: IDBTransaction, key: string, value: unknown) {
  tx.objectStore(META).put(value, key);
}

export function delMeta(tx: IDBTransaction, key: string) {
  tx.objectStore(META).delete(key);
}

export function setRevision(tx: IDBTransaction, rev: number, halted: boolean) {
  setMeta(tx, "state", { rev, halted });
  // Niezmiennik: stan zatrzymany nigdy nie współistnieje z zezwoleniem na pracę.
  if (halted) delMeta(tx, "permit");
}

/** Zapisuje tylko rekordy, które różnią się od stanu bazowego (porównanie pozycja po pozycji). */
export function writeDiff(tx: IDBTransaction, base: CoreState, next: CoreState) {
  for (const name of DATA_STORES) {
    const before = base[name] as unknown[];
    const after = next[name] as unknown[];
    if (before === after) continue;
    const store = tx.objectStore(name);
    for (let i = 0; i < after.length; i++) if (after[i] !== before[i]) store.put(after[i], i);
    if (before.length > after.length)
      store.delete(IDBKeyRange.bound(after.length, before.length - 1));
  }
}

/** Zastępuje całą pamięć podanym stanem (migracja, odtworzenie kopii). */
export function writeAll(tx: IDBTransaction, next: CoreState) {
  for (const name of DATA_STORES) {
    const store = tx.objectStore(name);
    store.clear();
    (next[name] as unknown[]).forEach((item, i) => store.put(item, i));
  }
}

export function putBackup(tx: IDBTransaction, backup: BackupRecord) {
  tx.objectStore(BACKUPS).put(backup, backup.id);
}

export async function getBackup(db: IDBDatabase, id: string): Promise<BackupRecord | null> {
  const tx = db.transaction([BACKUPS], "readonly");
  const finished = done(tx);
  const r = tx.objectStore(BACKUPS).get(id);
  await finished;
  return (r.result as BackupRecord | undefined) ?? null;
}

export async function listBackups(db: IDBDatabase): Promise<BackupInfo[]> {
  const tx = db.transaction([BACKUPS], "readonly");
  const finished = done(tx);
  const r = tx.objectStore(BACKUPS).getAll();
  await finished;
  return (r.result as BackupRecord[])
    .map(({ id, kind, created_at, sha256, length }) => ({ id, kind, created_at, sha256, length }))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

/** Wstawia wartość pomocniczą tylko wtedy, gdy jej nie ma. */
export function ensureMeta(db: IDBDatabase, key: string, make: () => unknown): Promise<void> {
  const tx = db.transaction([META], "readwrite");
  const finished = done(tx);
  const store = tx.objectStore(META);
  const r = store.get(key);
  r.onsuccess = () => {
    if (r.result === undefined) store.put(make(), key);
  };
  return finished;
}
