import { toast } from "sonner";

import type { OpResult, Status } from "@/lib/neurosa";
import { decideSafely, isBlockedError, resumeSystem, run, stopSystem } from "@/lib/neurosa-store";

export function notify(status: Status, message: string) {
  const text = `${status} — ${message}`;
  if (status === "PASS") toast.success(text);
  else if (status === "FAIL") toast.error(text);
  else toast.warning(text);
}

/** Uruchamia operację na pamięci i zawsze pokazuje jej status — także przy błędzie. */
export async function act<T extends OpResult>(op: Parameters<typeof run<T>>[0]): Promise<T | null> {
  try {
    const result = await run(op);
    notify(result.status, result.message);
    return result;
  } catch (e) {
    notify(
      isBlockedError(e) ? "BLOCKED" : "FAIL",
      e instanceof Error ? e.message : "Nieznany błąd.",
    );
    return null;
  }
}

async function report(pending: Promise<OpResult>): Promise<OpResult | null> {
  try {
    const result = await pending;
    notify(result.status, result.message);
    return result;
  } catch (e) {
    notify("FAIL", e instanceof Error ? e.message : "Nieznany błąd.");
    return null;
  }
}

const enabled = import.meta.env["VITE_N3"] === "1";
const pendingKey = "neurosa.stop." + (import.meta.env["VITE_N3_PROJECT"] || "demo-a") + "." + import.meta.env["VITE_N3_INSTANCE"];
let volatileStop = "";
let sending = false;

export function stopPending() {
  if (!enabled) return false;
  try {
    return !!(volatileStop || localStorage.getItem(pendingKey));
  } catch {
    return true;
  }
}

async function deliver() {
  let id = volatileStop;
  try {
    id ||= localStorage.getItem(pendingKey) || "";
    if (!id) return;
    const r = await fetch("/bridge/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Neurosa": "local" },
      body: JSON.stringify({ key: id }),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok || (await r.json()).halted !== true) throw Error();
    if (volatileStop === id) volatileStop = "";
    if (localStorage.getItem(pendingKey) === id) localStorage.removeItem(pendingKey);
    notify("PASS", "STOP potwierdzony przez Brain API");
  } catch {
    if (id) notify("UNKNOWN", "Brak potwierdzenia STOP. Ponowię połączenie z serwerem.");
  } finally {
    if (id) window.dispatchEvent(new Event("brain-change"));
  }
}

export async function retryStop() {
  if (sending || !stopPending()) return;
  sending = true;
  try {
    if (navigator.locks) await navigator.locks.request(pendingKey, deliver);
    else await deliver();
  } catch {
    await deliver();
  } finally {
    sending = false;
  }
}

export function watchStop() {
  if (!enabled) return;
  void retryStop();
  window.addEventListener("online", retryStop);
  window.addEventListener("storage", retryStop);
  const timer = window.setInterval(retryStop, 4000);
  return () => {
    window.removeEventListener("online", retryStop);
    window.removeEventListener("storage", retryStop);
    clearInterval(timer);
  };
}

export function stopAll() {
  const local = report(stopSystem());
  if (enabled) {
    volatileStop = crypto.randomUUID();
    try {
      localStorage.setItem(pendingKey, volatileStop);
      volatileStop = "";
    } catch {
      notify("UNKNOWN", "Nie zapisano żądania STOP. Pozostaw tę kartę otwartą.");
    }
    void retryStop();
  }
  return local;
}

/** WZNÓW: tylko po potwierdzeniu; `seen` to zatrzymania widoczne w chwili potwierdzania. */
export function resumeAll(seen: string[]) {
  if (stopPending()) {
    notify("BLOCKED", "Poczekaj na potwierdzenie STOP przez serwer.");
    void retryStop();
    return Promise.resolve(null);
  }
  return report(resumeSystem(seen));
}

export function decide(id: string, approve: boolean) {
  return report(decideSafely(id, approve));
}
