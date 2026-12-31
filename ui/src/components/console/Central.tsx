import { FactLifecycle } from "./FactLifecycle";
import { Agents } from "./Agents";
import { useEffect, useState } from "react";
import { useNeurosa } from "@/lib/neurosa-store";
import { stopAll, stopPending, retryStop } from "./actions";
type State = { epoch: number; halted: boolean };
const project = import.meta.env["VITE_N3_PROJECT"] || "demo-a";
const personal = import.meta.env["VITE_N3_PERSONAL"] === "1";
async function central<T>(op: string, data: object = {}): Promise<T> {
  const r = await fetch("/bridge/" + op, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Neurosa": "local" },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(op === "agents/test" ? 15000 : 6000),
  });
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}
export function Central() {
  const local = useNeurosa();
  const [state, set] = useState<State | null>(null),
    [msg, say] = useState(""),
    [text, show] = useState(""),
    [code, pair] = useState(""),
    [note, edit] = useState(""),
    [query, search] = useState(""),
    [busy, lock] = useState(false);
  const [tools, setTools] = useState<{ name: string; description: string; inputSchema: object }[]>(
    [],
  );
  const connected = state !== null;
  useEffect(() => {
    if (!connected) {
      setTools([]);
      return;
    }
    let active = true;
    central<{ tools: typeof tools }>("contract")
      .then((r) => {
        if (active) setTools(r.tools);
      })
      .catch(() => {
        if (active) setTools([]);
      });
    return () => {
      active = false;
    };
  }, [connected]);
  const [key, change] = useState("");
  useEffect(() => {
    let seq = 0;
    const refresh = () => {
      const n = ++seq;
      central<State>("state")
        .then((s) => {
          if (n === seq) set(s);
        })
        .catch(() => {
          if (n === seq) {
            set(null);
            show("");
          }
        });
    };
    refresh();
    const timer = setInterval(refresh, 4000);
    window.addEventListener("brain-change", refresh);
    return () => {
      seq++;
      clearInterval(timer);
      window.removeEventListener("brain-change", refresh);
    };
  }, []);
  async function act(op: string) {
    if ((op === "write" || op === "resume") && stopPending()) {
      say("STOP oczekuje na potwierdzenie serwera.");
      void retryStop();
      return;
    }
    lock(true);
    say("");
    show("");
    try {
      if (op === "write") {
        const k = key || crypto.randomUUID();
        change(k);
        const result = await central<{ id: string; revision: number }>("write", {
          key: k,
          title: note.trim().slice(0, 70),
          content: note,
        });
        say("Zapis potwierdzony • " + result.id + " • r" + result.revision);
        edit("");
        change("");
      } else if (op === "read") {
        show((await central<{ text: string }>("read", { query })).text);
      } else {
        const confirmCode =
          op === "resume"
            ? window.prompt("Kod wznowienia z terminala • projekt " + project)
            : code;
        if (confirmCode === null) return;
        const s = await central<State>(op, { code: confirmCode, epoch: state?.epoch });
        if (op === "pair") void retryStop();
        set(s);
        pair("");
        say(s.halted ? "STOP potwierdzony przez serwer" : "Połączono z " + project);
      }
    } catch (e) {
      say("Brak potwierdzenia • " + (e instanceof Error ? e.message : "UNKNOWN"));
      window.dispatchEvent(new Event("brain-change"));
    } finally {
      lock(false);
    }
  }
  const css = "min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2";
  const btn = "rounded-lg border border-primary px-4 py-2 text-primary disabled:opacity-40";
  return (
    <section
      aria-label="Pamięć centralna"
      className="mb-6 grid gap-3 rounded-xl border border-border bg-card p-5 text-sm"
    >
      <h2 className="font-display text-lg font-semibold">
        Brain API · {project}{" "}
        <span className="text-primary">
          {state ? (state.halted ? "STOP" : "Online") + " · " + state.epoch : "Bez potwierdzenia"}
        </span>
      </h2>
      <p className="text-muted-foreground">
        {personal ? "Trwała pamięć SQLite współdzielona przez podłączonych agentów. Import i eksport historii: strona główna. Odczyt HISTORY zachowuje źródła i korekty; pusty CURRENT oznacza brak zatwierdzonych faktów." : "Baza testowa do końca procesu. Pamięć przeglądarki poniżej działa osobno."}
      </p>
      {state && <FactLifecycle request={central} halted={state.halted || local.halted} />}
      {state && <Agents request={central} />}
      {state && (
        <details className="min-w-0">
          <summary className="cursor-pointer">Narzędzia agenta MCP ({tools.length})</summary>
          <p>Odczyt historii nie upoważnia do działania. STOP i wznowienie należą do operatora.</p>
          {tools.length === 0 && <p>Brak potwierdzonego schematu narzędzi.</p>}
          {tools.map((t) => (
            <details key={t.name}>
              <summary className="cursor-pointer break-all">{t.name}</summary>
              <p>{t.description}</p>
              <pre className="max-w-full overflow-auto">
                {JSON.stringify(t.inputSchema, null, 2)}
              </pre>
            </details>
          ))}
        </details>
      )}
      {!state ? (
        <div className="flex gap-2">
          <input
            className={css}
            type="password"
            placeholder="Kod PAIR z terminala"
            value={code}
            onChange={(e) => pair(e.target.value)}
          />
          <button className={btn} disabled={busy || !code} onClick={() => act("pair")}>
            Połącz
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <input
              className={css}
              placeholder="Nowa obserwacja"
              value={note}
              onChange={(e) => {
                edit(e.target.value);
                change("");
              }}
              disabled={busy}
            />
            <button
              className={btn}
              disabled={busy || !note.trim() || state.halted || local.halted}
              onClick={() => act("write")}
            >
              Zapisz w Brain API
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              className={css}
              placeholder="Szukaj w historii projektu"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <button className={btn} disabled={busy || !query.trim()} onClick={() => act("read")}>
              Szukaj w API
            </button>
          </div>
          <div>
            <button
              className="rounded-lg border border-destructive px-4 py-2 text-destructive"
              onClick={() => void stopAll()}
            >
              STOP lokalny i centralny
            </button>{" "}
            {state.halted && (
              <button className={btn} disabled={busy} onClick={() => act("resume")}>
                Wznów tylko serwer
              </button>
            )}
          </div>
        </>
      )}
      <output className="break-all">{msg}</output>
      {text && <pre className="whitespace-pre-wrap break-words">{text}</pre>}
    </section>
  );
}
