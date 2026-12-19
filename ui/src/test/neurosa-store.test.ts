import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  importObsidian,
  mcpCall,
  runSession1,
  STORAGE_KEY,
  submitTask,
  verifyChain,
  type CoreState,
  type TaskInput,
} from "@/lib/neurosa";

type Store = typeof import("@/lib/neurosa-store");
const tabs: Store[] = [];

const PERMIT_KEY = "neurosa.permit.v2";
const CLEAN_KEY = "neurosa.decisions-clean.v2";

/** Świeża „karta”: moduł pamięci ładuje się od nowa i czyta stan z tej samej bazy. */
async function openTab(): Promise<Store> {
  vi.resetModules();
  const tab = await import("@/lib/neurosa-store");
  tabs.push(tab);
  return tab;
}

interface Dump extends CoreState {
  rev: number;
  permit: unknown;
  migration: { status?: string } | undefined;
  rejections: string[];
  backups: { id: string; kind: string; raw: string }[];
}

/** Niezależny odczyt bazy: prosto z IndexedDB, bez kodu aplikacji. */
function dump(): Promise<Dump> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("neurosa");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(
        ["neurons", "synapses", "proofs", "decisions", "meta", "backups"],
        "readonly",
      );
      const all = (n: string) => tx.objectStore(n).getAll();
      const meta = (k: string) => tx.objectStore("meta").get(k);
      const r = [all("neurons"), all("synapses"), all("proofs"), all("decisions"), all("backups")];
      const m = [meta("state"), meta("permit"), meta("migration"), meta("rejections")];
      tx.oncomplete = () => {
        const st = (m[0]?.result ?? {}) as { rev?: number; halted?: boolean };
        db.close();
        resolve({
          version: 1,
          neurons: r[0]?.result ?? [],
          synapses: r[1]?.result ?? [],
          proofs: r[2]?.result ?? [],
          decisions: r[3]?.result ?? [],
          backups: r[4]?.result ?? [],
          halted: st.halted === true,
          rev: st.rev ?? 0,
          permit: m[1]?.result,
          migration: m[2]?.result as Dump["migration"],
          rejections: (m[3]?.result ?? []) as string[],
        });
      };
    };
  });
}

/** Wymuszony brak miejsca: każdy zapis rekordu kończy się QuotaExceededError, dopóki `room` nie pozwoli. */
function exhaust(room: (store: string, key: unknown) => boolean = () => false) {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey,
  ) {
    if (!room(this.name, key)) throw new DOMException("Brak miejsca", "QuotaExceededError");
    return put.call(this, value, key);
  });
}

const yellow: TaskInput = {
  session: 2,
  role: "agent_wdrozeniowy",
  actor: "Agent wdrożeniowy",
  title: "Wdrożenie pilotażu",
  content: "Wdrożenie pilotażu dla klienta.",
  action: "WYKONANIE",
};
const green: TaskInput = {
  ...yellow,
  title: "Notatka",
  content: "Notatka z researchu.",
  action: "ZAPIS_PAMIECI",
};
const events = (d: Dump) => d.proofs.map((p) => p.payload["event"]);

/** Kanał między „kartami” jednego testu; karty z poprzednich testów zostają na starym, odciętym kanale. */
function isolatedChannel() {
  const peers = new Set<{ name: string; onmessage: ((e: MessageEvent) => void) | null }>();
  return class {
    onmessage: ((e: MessageEvent) => void) | null = null;
    constructor(public name: string) {
      peers.add(this);
    }
    postMessage(data: unknown) {
      for (const p of peers) {
        if (p !== this && p.name === this.name)
          queueMicrotask(() => p.onmessage?.({ data } as MessageEvent));
      }
    }
    close() {
      peers.delete(this);
    }
  };
}

beforeEach(() => {
  window.localStorage.clear();
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal("BroadcastChannel", isolatedChannel());
});
afterEach(() => {
  for (const tab of tabs.splice(0)) tab.closeMemory();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Zapis transakcyjny w IndexedDB", () => {
  it("pusta przeglądarka: pamięć powstaje od razu w IndexedDB i zapis zwraca PASS po zatwierdzeniu transakcji", async () => {
    const tab = await openTab();
    expect((await tab.storageReady()).phase).toBe("ready");
    const res = await tab.run((s, now) => runSession1(s, now));
    expect(res.status).toBe("PASS");
    const d = await dump();
    expect(d.neurons).toEqual(res.state.neurons);
    expect(d.proofs).toEqual(res.state.proofs);
    expect(d.rev).toBe(1);
    expect(d.migration?.status).toBe("none");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    // Po „odświeżeniu” stan wraca z bazy.
    const reloaded = await openTab();
    const again = await reloaded.run(async (s) => ({ state: s }));
    expect(again.state.neurons).toEqual(res.state.neurons);
  });

  it("brak miejsca odrzuca cały import i zostawia pamięć oraz łańcuch bez zmian", async () => {
    const tab = await openTab();
    const seeded = await tab.run((s, now) => runSession1(s, now));
    const before = await dump();
    const spy = exhaust();
    const notes = [
      { name: "Mała.md", text: "Mała notatka." },
      { name: "Duża.md", text: "ż".repeat(100_000) },
    ];
    await expect(tab.run((s, now) => importObsidian(s, notes, now))).rejects.toBeInstanceOf(
      tab.StorageFullError,
    );
    await expect(tab.run((s, now) => importObsidian(s, notes, now))).rejects.toThrow(
      tab.STORAGE_FULL_MESSAGE,
    );
    spy.mockRestore();
    expect(await dump()).toEqual(before);

    const small = await tab.run((s, now) =>
      importObsidian(s, [{ name: "Mała.md", text: "Mała notatka." }], now),
    );
    expect(small.status).toBe("PASS");
    expect(small.state.neurons.slice(0, seeded.state.neurons.length)).toEqual(seeded.state.neurons);
    const after = await dump();
    expect(after.neurons).toHaveLength(seeded.state.neurons.length + 1);
    expect(after.rev).toBe(2);
    expect((await verifyChain(after.proofs)).status).toBe("PASS");
  });

  it("zapis innej karty w trakcie operacji nie zostaje nadpisany: operacja liczy się od nowa na nowszym stanie", async () => {
    const a = await openTab();
    await a.run((s, now) => runSession1(s, now));
    const b = await openTab();
    let calls = 0;
    const result = await a.run(async (s, now) => {
      calls++;
      if (calls === 1)
        await b.run((sb, nb) => submitTask(sb, { ...green, title: "Z karty B" }, nb));
      return submitTask(s, { ...green, title: "Z karty A" }, now);
    });
    expect(calls).toBe(2);
    expect(result.status).toBe("PASS");
    const final = await dump();
    expect(final.neurons.map((n) => n.title)).toEqual(
      expect.arrayContaining(["Z karty A", "Z karty B"]),
    );
    expect(final.rev).toBe(3);
    expect(final.proofs.map((p) => p.seq)).toEqual(final.proofs.map((_, i) => i + 1));
    expect((await verifyChain(final.proofs)).status).toBe("PASS");
  });

  it("nie zwraca wyniku, gdy transakcja została przerwana", async () => {
    const tab = await openTab();
    await tab.run((s, now) => runSession1(s, now));
    const before = await dump();
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new Error("zapis niedostępny");
    });
    await expect(tab.run((s, now) => submitTask(s, green, now))).rejects.toBeInstanceOf(
      tab.StorageUnavailableError,
    );
    spy.mockRestore();
    expect(await dump()).toEqual(before);
  });

  it("gdy IndexedDB jest niedostępne, każda operacja kończy się blokadą i nic nie trafia do localStorage", async () => {
    // @ts-expect-error symulacja przeglądarki bez IndexedDB
    globalThis.indexedDB = undefined;
    const tab = await openTab();
    expect((await tab.storageReady()).phase).toBe("unavailable");
    const failed = await tab.run((s, now) => runSession1(s, now)).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(tab.GateError);
    expect(tab.isBlockedError(failed)).toBe(true);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect((await tab.stopSystem()).status).toBe("BLOCKED");
  });

  it("nowsza wersja schematu wyłącza zapisy w tej karcie", async () => {
    const tab = await openTab();
    await tab.run((s, now) => runSession1(s, now));
    const before = await dump();
    await new Promise<void>((resolve, reject) => {
      const newer = indexedDB.open("neurosa", 3);
      newer.onsuccess = () => {
        newer.result.close();
        resolve();
      };
      newer.onerror = () => reject(newer.error);
    });
    expect((await tab.storageReady()).phase).toBe("outdated");
    await expect(tab.run((s, now) => submitTask(s, green, now))).rejects.toBeInstanceOf(
      tab.GateError,
    );
    expect((await dump()).neurons).toEqual(before.neurons);
    // Świeżo otwarta karta ze starym kodem też nie zapisze w nowszej bazie.
    const stale = await openTab();
    expect((await stale.storageReady()).phase).toBe("outdated");
    await expect(stale.run((s, now) => submitTask(s, green, now))).rejects.toBeInstanceOf(
      stale.GateError,
    );
  });
});

describe("HUMAN STOP — fail-closed", () => {
  it("STOP działa, gdy nie da się zapisać niczego, blokuje zapisy i nie tworzy fałszywego dowodu", async () => {
    const tab = await openTab();
    await tab.run((s, now) => runSession1(s, now));
    const before = await dump();
    const spy = exhaust();

    const stop = await tab.stopSystem();
    expect(stop.status).toBe("BLOCKED");
    expect(stop.message).toBe(tab.STOP_UNRECORDED_MESSAGE);
    expect(stop.state.halted).toBe(true);
    expect(window.localStorage.getItem(PERMIT_KEY)).toBeNull();
    const stopped = await dump();
    expect(stopped.permit).toBeUndefined();
    expect(events(stopped)).not.toContain("system_stop");
    expect(stopped.neurons).toEqual(before.neurons);

    expect((await tab.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");
    // Po odświeżeniu zatrzymanie nadal obowiązuje, a wznowienie bez miejsca się nie udaje.
    const reloaded = await openTab();
    expect((await reloaded.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");
    const resume = await reloaded.resumeSystem(await reloaded.activeStops());
    expect(resume.status).toBe("BLOCKED");
    expect(resume.message).toBe(reloaded.RESUME_FAILED_MESSAGE);
    expect(window.localStorage.getItem(PERMIT_KEY)).toBeNull();
    expect((await dump()).proofs).toEqual(before.proofs);

    spy.mockRestore();
    const resumed = await reloaded.resumeSystem(await reloaded.activeStops());
    expect(resumed.status).toBe("PASS");
    expect((await dump()).proofs.at(-1)?.payload).toEqual({
      event: "system_resume",
      unrecorded_stop: true,
    });
  });

  it("STOP przy pełnej pamięci zapisuje dowód z rezerwy bezpieczeństwa", async () => {
    const tab = await openTab();
    await tab.run((s, now) => runSession1(s, now));
    await tab.storageReady();
    await vi.waitFor(async () => expect(await metaValue("reserve")).toBeTypeOf("string"));
    let freed = false;
    const del = IDBObjectStore.prototype.delete;
    vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (
      this: IDBObjectStore,
      key: IDBValidKey | IDBKeyRange,
    ) {
      if (this.name === "meta" && key === "reserve") freed = true;
      return del.call(this, key);
    });
    exhaust((store, key) => freed && !(store === "meta" && key === "reserve"));
    const stop = await tab.stopSystem();
    expect(stop.message).toBe("STOP. Cały system zatrzymany przez człowieka.");
    const final = await dump();
    expect(final.halted).toBe(true);
    expect(final.permit).toBeUndefined();
    expect(final.proofs.at(-1)?.payload["event"]).toBe("system_stop");
    expect((await verifyChain(final.proofs)).status).toBe("PASS");
  });

  it("operacja w toku sprawdza STOP przed zapisem i niczego nie zatwierdza", async () => {
    const tab = await openTab();
    await tab.storageReady();
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    let entered = () => {};
    const inside = new Promise<void>((r) => (entered = r));
    const pending = tab.run(async (s, now) => {
      entered();
      await gate;
      return submitTask(s, green, now);
    });
    await inside;
    const stopping = tab.stopSystem();
    release();
    const result = await pending;
    await stopping;
    expect(result.status).toBe("BLOCKED");
    const d = await dump();
    expect(d.neurons).toHaveLength(0);
    expect(d.halted).toBe(true);
    expect(events(d)).toEqual(["system_stop"]);
  });

  it("zapis, który zignorowałby STOP, jest odrzucany wewnątrz transakcji", async () => {
    const tab = await openTab();
    await tab.stopSystem();
    const before = await dump();
    await expect(
      tab.run(async (s, now) => submitTask({ ...s, halted: false }, green, now)),
    ).rejects.toBeInstanceOf(tab.HaltedError);
    expect(await dump()).toEqual(before);
  });

  it("osa_recall przy STOP zwraca BLOCKED i nie dopisuje dowodu", async () => {
    const tab = await openTab();
    await tab.run((s, now) => runSession1(s, now));
    await tab.stopSystem();
    const before = await dump();
    const res = await tab.run((s, now) =>
      mcpCall(
        s,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "osa_recall", arguments: { query: "pilotaż" } },
        },
        now,
      ),
    );
    expect(JSON.stringify(res.response)).toContain("BLOCKED");
    expect(await dump()).toEqual(before);
  });

  it("STOP przetrwa odświeżenie, a WZNÓW wymaga potwierdzenia widzianych zatrzymań", async () => {
    const tab = await openTab();
    await tab.stopSystem();
    const reloaded = await openTab();
    expect((await reloaded.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");

    const seen = await reloaded.activeStops();
    await reloaded.stopSystem(); // kolejny STOP po otwarciu potwierdzenia
    const stale = await reloaded.resumeSystem(seen);
    expect(stale.status).toBe("BLOCKED");
    expect(stale.message).toBe(reloaded.RESUME_CONFLICT_MESSAGE);
    expect((await dump()).halted).toBe(true);
    expect(window.localStorage.getItem(PERMIT_KEY)).toBeNull();
    expect((await reloaded.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");

    const resumed = await reloaded.resumeSystem(await reloaded.activeStops());
    expect(resumed.status).toBe("PASS");
    const d = await dump();
    expect(d.halted).toBe(false);
    expect(d.permit).toBe("RUN");
    expect(events(d)).toEqual(["system_stop", "system_resume"]);
    expect((await reloaded.run((s, now) => submitTask(s, green, now))).status).toBe("PASS");
    expect((await verifyChain((await dump()).proofs)).status).toBe("PASS");
  });

  it("brak zezwolenia oznacza BLOCKED także wtedy, gdy stan mówi, że system działa — i nie wraca samo po awarii", async () => {
    const tab = await openTab();
    await tab.run((s, now) => runSession1(s, now));
    window.localStorage.removeItem(PERMIT_KEY);
    let reloaded = await openTab();
    expect((await dump()).halted).toBe(false);
    expect((await reloaded.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");
    reloaded = await openTab();
    expect((await reloaded.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");
    const resumed = await reloaded.resumeSystem(await reloaded.activeStops());
    expect(resumed.status).toBe("PASS");
    expect((await dump()).proofs.at(-1)?.payload).toEqual({
      event: "system_resume",
      unrecorded_stop: true,
    });

    // Awaria tuż po usunięciu zezwolenia w bazie (przed zapisem dowodu): po odświeżeniu system nadal stoi.
    await setMetaValue("permit", undefined);
    const crashed = await openTab();
    expect((await crashed.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");
    expect(window.localStorage.getItem(PERMIT_KEY)).not.toBeNull();
  });

  it("reset bazy nie zdejmuje STOP", async () => {
    const tab = await openTab();
    await tab.run((s, now) => runSession1(s, now));
    await tab.stopSystem();
    await tab.resetDatabase();
    const d = await dump();
    expect(d.neurons).toHaveLength(0);
    expect(d.proofs).toHaveLength(0);
    expect(d.halted).toBe(true);
    expect(d.permit).toBeUndefined();
    expect((await tab.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");
  });
});

function metaValue(key: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("neurosa");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const r = db.transaction(["meta"], "readonly").objectStore("meta").get(key);
      r.onsuccess = () => {
        db.close();
        resolve(r.result);
      };
    };
  });
}

function setMetaValue(key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("neurosa");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(["meta"], "readwrite");
      if (value === undefined) tx.objectStore("meta").delete(key);
      else tx.objectStore("meta").put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
    };
  });
}

describe("Odrzucenie decyzji", () => {
  it("przy pełnej pamięci odrzucenie zapisuje się z rezerwy i decyzji nie da się już zatwierdzić", async () => {
    const tab = await openTab();
    const queued = await tab.run((s, now) => submitTask(s, yellow, now));
    const id = queued.decision?.id ?? "";
    expect(id).not.toBe("");
    await vi.waitFor(async () => expect(await metaValue("reserve")).toBeTypeOf("string"));
    let freed = false;
    const del = IDBObjectStore.prototype.delete;
    vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (
      this: IDBObjectStore,
      key: IDBValidKey | IDBKeyRange,
    ) {
      if (this.name === "meta" && key === "reserve") freed = true;
      return del.call(this, key);
    });
    exhaust((store, key) => freed && !(store === "meta" && key === "reserve"));
    const rejected = await tab.decideSafely(id, false);
    expect(rejected.status).toBe("BLOCKED");
    const d = await dump();
    expect(d.decisions[0]?.status).toBe("REJECTED");
    expect(d.proofs.at(-1)?.payload["event"]).toBe("gate_rejected");
    expect((await tab.decideSafely(id, true)).status).toBe("BLOCKED");
    expect((await dump()).neurons).toHaveLength(0);
  });

  it("niezapisane odrzucenie zatrzymuje system i blokuje wznowienie, dopóki decyzja nie zostanie rozstrzygnięta", async () => {
    const tab = await openTab();
    const queued = await tab.run((s, now) => submitTask(s, yellow, now));
    const id = queued.decision?.id ?? "";
    // Miejsca starcza tylko na mały znacznik odrzucenia, nie na dowód.
    const spy = exhaust((store, key) => store === "meta" && key === "rejections");
    const rejected = await tab.decideSafely(id, false);
    expect(rejected.status).toBe("BLOCKED");
    expect(rejected.message).toBe(tab.REJECT_UNRECORDED_MESSAGE);
    expect(window.localStorage.getItem(PERMIT_KEY)).toBeNull();
    spy.mockRestore();
    let d = await dump();
    expect(d.decisions[0]?.status).toBe("PENDING");
    expect(d.rejections).toEqual([id]);

    // Miejsce wróciło, ale decyzji nie da się zatwierdzić ani w tej karcie, ani po odświeżeniu.
    expect((await tab.decideSafely(id, true)).status).toBe("BLOCKED");
    const reloaded = await openTab();
    expect((await reloaded.decideSafely(id, true)).status).toBe("BLOCKED");
    // Wznowienie jest zablokowane do czasu rozstrzygnięcia tej decyzji.
    const early = await reloaded.resumeSystem(await reloaded.activeStops());
    expect(early.status).toBe("BLOCKED");
    expect(early.message).toBe(reloaded.RESUME_REJECTION_PENDING_MESSAGE);
    d = await dump();
    expect(d.neurons).toHaveLength(0);
    expect(d.decisions[0]?.status).toBe("PENDING");
    expect(window.localStorage.getItem(PERMIT_KEY)).toBeNull();

    // Ponowne odrzucenie zapisuje się mimo zatrzymanego systemu i dopiero ono odblokowuje wznowienie.
    expect((await reloaded.decideSafely(id, false)).status).toBe("BLOCKED");
    d = await dump();
    expect(d.decisions[0]?.status).toBe("REJECTED");
    expect(d.rejections).toEqual([]);
    const resumed = await reloaded.resumeSystem(await reloaded.activeStops());
    expect(resumed.status).toBe("PASS");
    expect((await reloaded.decideSafely(id, true)).status).toBe("BLOCKED");
    expect((await dump()).neurons).toHaveLength(0);
  });

  it("gdy nie zapisze się nawet znacznik odrzucenia, wznowienie wymaga rozstrzygnięcia wszystkich oczekujących decyzji", async () => {
    const tab = await openTab();
    const first = await tab.run((s, now) => submitTask(s, yellow, now));
    const second = await tab.run((s, now) =>
      submitTask(s, { ...yellow, title: "Oferta dla klienta" }, now),
    );
    const spy = exhaust();
    const rejected = await tab.decideSafely(first.decision?.id ?? "", false);
    expect(rejected.message).toBe(tab.REJECT_UNRECORDED_MESSAGE);
    expect(window.localStorage.getItem(CLEAN_KEY)).toBeNull();
    spy.mockRestore();

    const reloaded = await openTab();
    const early = await reloaded.resumeSystem(await reloaded.activeStops());
    expect(early.status).toBe("BLOCKED");
    expect(early.message).toBe(reloaded.RESUME_DECISIONS_UNKNOWN_MESSAGE);
    await reloaded.decideSafely(first.decision?.id ?? "", false);
    expect((await reloaded.resumeSystem(await reloaded.activeStops())).status).toBe("BLOCKED");
    await reloaded.decideSafely(second.decision?.id ?? "", false);
    expect((await reloaded.resumeSystem(await reloaded.activeStops())).status).toBe("PASS");
    const d = await dump();
    expect(d.decisions.map((x) => x.status)).toEqual(["REJECTED", "REJECTED"]);
    expect(d.neurons).toHaveLength(0);
  });
});

/** Buduje stary magazyn (localStorage) dokładnie tak, jak zapisywała go poprzednia wersja. */
async function seedLegacy(
  opts: { halted?: boolean; rev?: boolean; safety?: boolean } = {},
): Promise<string> {
  const { emptyState, setHalted } = await import("@/lib/neurosa");
  let s = (await runSession1(emptyState(), "2026-12-01T10:00:00.000Z")).state;
  s = (await submitTask(s, yellow, "2026-12-01T10:01:00.000Z")).state;
  s = (
    await importObsidian(
      s,
      [{ name: "Żółć.md", text: "Zażółć gęślą jaźń [[Decyzja klienta: pilotaż]]" }],
      "2026-12-01T10:02:00.000Z",
    )
  ).state;
  if (opts.halted) s = (await setHalted(s, true, "2026-12-01T10:03:00.000Z")).state;
  const raw = JSON.stringify(opts.rev === false ? s : { ...s, rev: 7 });
  window.localStorage.setItem(STORAGE_KEY, raw);
  if (opts.safety !== false) {
    window.localStorage.setItem("neurosa.safety.v1", "1");
    if (!opts.halted) window.localStorage.setItem("neurosa.permit.v1", "RUN");
  }
  return raw;
}

describe("Migracja localStorage → IndexedDB", () => {
  it("nie rusza danych bez decyzji człowieka; po migracji dane, rewizja i łańcuch są identyczne, a stary magazyn nietknięty", async () => {
    const raw = await seedLegacy();
    const legacy = JSON.parse(raw) as CoreState & { rev: number };
    const tab = await openTab();
    const waiting = await tab.storageReady();
    expect(waiting.phase).toBe("migration_required");
    expect(waiting.legacy?.neurons).toBe(legacy.neurons.length);
    await expect(tab.run((s, now) => submitTask(s, green, now))).rejects.toBeInstanceOf(
      tab.GateError,
    );
    expect((await dump()).neurons).toHaveLength(0);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);

    const done = await tab.migrateLegacy();
    expect(done.status).toBe("PASS");
    const d = await dump();
    expect(JSON.stringify(d.neurons)).toBe(JSON.stringify(legacy.neurons));
    expect(JSON.stringify(d.synapses)).toBe(JSON.stringify(legacy.synapses));
    expect(JSON.stringify(d.proofs)).toBe(JSON.stringify(legacy.proofs));
    expect(JSON.stringify(d.decisions)).toBe(JSON.stringify(legacy.decisions));
    expect(d.rev).toBe(7);
    expect(d.halted).toBe(false);
    expect(d.permit).toBe("RUN");
    expect(d.migration?.status).toBe("verified");
    expect(d.backups).toHaveLength(1);
    expect(d.backups[0]?.raw).toBe(raw);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
    expect((await verifyChain(d.proofs)).status).toBe("PASS");

    // Ponowna migracja niczego nie dubluje; zapisy działają i trafiają tylko do IndexedDB.
    expect((await tab.migrateLegacy()).status).toBe("PASS");
    expect((await (await openTab()).migrateLegacy()).status).toBe("PASS");
    expect((await dump()).neurons).toHaveLength(legacy.neurons.length);
    const next = await tab.run((s, now) => submitTask(s, green, now));
    expect(next.status).toBe("PASS");
    expect((await dump()).rev).toBe(8);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
  });

  it("dane sprzed mechanizmu zezwoleń (bez rewizji) migrują się jako działające", async () => {
    const raw = await seedLegacy({ rev: false, safety: false });
    const tab = await openTab();
    expect((await tab.migrateLegacy()).status).toBe("PASS");
    const d = await dump();
    expect(
      JSON.stringify({
        version: 1,
        neurons: d.neurons,
        synapses: d.synapses,
        proofs: d.proofs,
        decisions: d.decisions,
        halted: d.halted,
      }),
    ).toBe(raw);
    expect((await tab.run((s, now) => submitTask(s, green, now))).status).toBe("PASS");
  });

  it("migracja nie zdejmuje STOP — ani zapisanego w starym magazynie, ani naciśniętego przed migracją", async () => {
    await seedLegacy({ halted: true });
    let tab = await openTab();
    expect((await tab.migrateLegacy()).status).toBe("PASS");
    let d = await dump();
    expect(d.halted).toBe(true);
    expect(d.permit).toBeUndefined();
    expect((await tab.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");

    window.localStorage.clear();
    globalThis.indexedDB = new IDBFactory();
    await seedLegacy();
    tab = await openTab();
    await tab.storageReady();
    expect((await tab.stopSystem()).status).toBe("BLOCKED");
    tab = await openTab(); // odświeżenie przed migracją
    expect((await tab.migrateLegacy()).status).toBe("PASS");
    d = await dump();
    expect(d.halted).toBe(true);
    expect(d.permit).toBeUndefined();
    expect((await tab.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");
    expect((await tab.resumeSystem(await tab.activeStops())).status).toBe("PASS");
    expect((await tab.run((s, now) => submitTask(s, green, now))).status).toBe("PASS");
  });

  it("przerwana migracja nie zostawia częściowych danych i daje się bezpiecznie ponowić", async () => {
    const raw = await seedLegacy();
    const legacy = JSON.parse(raw) as CoreState;
    const tab = await openTab();
    await tab.storageReady();
    // Przerwanie w trakcie kopiowania: trzeci rekord się nie zapisuje.
    let puts = 0;
    const put = IDBObjectStore.prototype.put;
    let spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name !== "meta" && this.name !== "backups" && ++puts === 3)
        throw new Error("przerwane");
      return put.call(this, value, key);
    });
    expect((await tab.migrateLegacy()).status).toBe("FAIL");
    spy.mockRestore();
    let d = await dump();
    expect(d.neurons).toHaveLength(0);
    expect(d.proofs).toHaveLength(0);
    expect(d.migration).toBeUndefined();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
    await expect(tab.run((s, now) => submitTask(s, green, now))).rejects.toBeInstanceOf(
      tab.GateError,
    );

    // Przerwanie po skopiowaniu, przed potwierdzeniem weryfikacji: zapisy nadal zablokowane, także po odświeżeniu.
    spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (
        this.name === "meta" &&
        key === "migration" &&
        (value as { status?: string }).status === "verified"
      )
        throw new Error("przerwane");
      return put.call(this, value, key);
    });
    expect((await tab.migrateLegacy()).status).toBe("FAIL");
    spy.mockRestore();
    expect((await dump()).migration?.status).toBe("copied");
    const reloaded = await openTab();
    expect((await reloaded.storageReady()).phase).toBe("migration_required");
    await expect(reloaded.run((s, now) => submitTask(s, green, now))).rejects.toBeInstanceOf(
      reloaded.GateError,
    );

    expect((await reloaded.migrateLegacy()).status).toBe("PASS");
    d = await dump();
    expect(JSON.stringify(d.neurons)).toBe(JSON.stringify(legacy.neurons));
    expect(JSON.stringify(d.proofs)).toBe(JSON.stringify(legacy.proofs));
    expect(d.backups).toHaveLength(1);
    expect((await reloaded.run((s, now) => submitTask(s, green, now))).status).toBe("PASS");
  });

  it("zmiana starego magazynu w trakcie migracji wycofuje ją w całości", async () => {
    const raw = await seedLegacy();
    const tab = await openTab();
    await tab.storageReady();
    const changed = raw.replace("Start w poniedziałek.", "Start we wtorek.");
    const put = IDBObjectStore.prototype.put;
    let once = false;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === "neurons" && !once) {
        once = true;
        window.localStorage.setItem(STORAGE_KEY, changed); // „stara karta” zapisuje w trakcie kopiowania
      }
      return put.call(this, value, key);
    });
    const res = await tab.migrateLegacy();
    spy.mockRestore();
    expect(res.status).toBe("FAIL");
    expect(res.message).toBe(tab.MIGRATION_SOURCE_MOVED_MESSAGE);
    const d = await dump();
    expect(d.neurons).toHaveLength(0);
    expect(d.migration?.status).toBe("failed");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(changed);
    await expect(tab.run((s, now) => submitTask(s, green, now))).rejects.toBeInstanceOf(
      tab.GateError,
    );
    // Ponowienie przenosi już zmienioną wersję — niczego nie pomija.
    expect((await tab.migrateLegacy()).status).toBe("PASS");
    expect(JSON.stringify((await dump()).neurons)).toContain("Start we wtorek.");
  });

  it("zapis starszej karty po migracji nie jest pomijany po cichu: blokada do decyzji człowieka i kopia zmian", async () => {
    const raw = await seedLegacy();
    const tab = await openTab();
    expect((await tab.migrateLegacy()).status).toBe("PASS");
    const before = await dump();
    const stale = raw.replace("Start w poniedziałek.", "Start we wtorek.");
    window.localStorage.setItem(STORAGE_KEY, stale); // karta ze starym kodem
    const reloaded = await openTab();
    expect((await reloaded.storageReady()).phase).toBe("legacy_changed");
    await expect(reloaded.run((s, now) => submitTask(s, green, now))).rejects.toBeInstanceOf(
      reloaded.GateError,
    );
    expect((await dump()).neurons).toEqual(before.neurons);

    expect((await reloaded.acknowledgeLegacyChange()).status).toBe("PASS");
    const d = await dump();
    expect(d.backups.map((b) => b.kind).sort()).toEqual(["legacy-change", "pre-migration"]);
    expect(d.backups.find((b) => b.kind === "legacy-change")?.raw).toBe(stale);
    expect(d.neurons).toEqual(before.neurons);
    expect((await reloaded.run((s, now) => submitTask(s, green, now))).status).toBe("PASS");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(stale);
  });

  it("odtworzenie kopii bezpieczeństwa przywraca dane sprzed migracji i nie zdejmuje STOP", async () => {
    const raw = await seedLegacy();
    const legacy = JSON.parse(raw) as CoreState;
    const tab = await openTab();
    await tab.migrateLegacy();
    await tab.run((s, now) => submitTask(s, green, now));
    await tab.stopSystem();
    const [backup] = await tab.backups();
    expect(backup?.kind).toBe("pre-migration");
    expect(await tab.backupContent(backup?.id ?? "")).toBe(raw);
    expect((await tab.restoreBackup("nie-ma")).status).toBe("FAIL");
    const restored = await tab.restoreBackup(backup?.id ?? "");
    expect(restored.status).toBe("PASS");
    const d = await dump();
    expect(JSON.stringify(d.neurons)).toBe(JSON.stringify(legacy.neurons));
    expect(JSON.stringify(d.synapses)).toBe(JSON.stringify(legacy.synapses));
    expect(JSON.stringify(d.proofs)).toBe(JSON.stringify(legacy.proofs));
    expect(JSON.stringify(d.decisions)).toBe(JSON.stringify(legacy.decisions));
    expect(d.halted).toBe(true);
    expect(d.permit).toBeUndefined();
    expect((await tab.run((s, now) => submitTask(s, green, now))).status).toBe("BLOCKED");
  });
  it("odtworzenie kopii nie może wskrzesić odrzuconej decyzji jako oczekującej", async () => {
    await seedLegacy();
    const tab = await openTab();
    await tab.migrateLegacy();
    const before = await dump();
    const id = before.decisions.find((d) => d.status === "PENDING")?.id ?? "";
    expect(id).not.toBe("");
    await tab.decideSafely(id, false);
    const backup = (await tab.backups())[0];
    expect((await tab.restoreBackup(backup?.id ?? "")).status).toBe("BLOCKED");
    expect((await dump()).decisions.find((d) => d.id === id)?.status).toBe("REJECTED");
  });
});
