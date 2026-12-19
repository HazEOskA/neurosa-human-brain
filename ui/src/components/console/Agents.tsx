import { useEffect, useState } from "react";
import { Bot, Plus, Plug, Settings2 } from "lucide-react";
type Agent = {
  id: string;
  name: string;
  role: "reader" | "writer";
  verified?: string | undefined;
  revoked?: boolean;
  config?: object;
};
const project = import.meta.env["VITE_N3_PROJECT"] || "demo-a";
const personal = import.meta.env["VITE_N3_PERSONAL"] === "1";
type Request = <T>(op: string, data?: object) => Promise<T>;
const button =
  "inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 hover:bg-muted disabled:opacity-50";
export function Agents({ request }: { request: Request }) {
  const [rows, set] = useState<Agent[]>([]),
    [busy, wait] = useState(true),
    [name, rename] = useState(""),
    [write, allow] = useState(false),
    [message, say] = useState(""),
    [open, show] = useState("");
  useEffect(() => {
    let live = true;
    request<Agent[]>("agents/list")
      .then((r) => {
        if (live) set(r);
      })
      .catch(() => {
        if (live) say("Nie udało się pobrać listy.");
      })
      .finally(() => {
        if (live) wait(false);
      });
    return () => {
      live = false;
    };
  }, [request]);
  async function run(op: string, data: object = {}) {
    wait(true);
    say(op === "test" ? "Trwa odczyt przez MCP…" : "");
    try {
      const result = await request<Agent[]>("agents/" + op, data);
      set(result);
      if (op === "create") {
        rename("");
        allow(false);
        show(result.find((r) => r.name === name.trim())?.id ?? "");
        say("Dodano agenta. Wczytaj JSON w lokalnym kliencie MCP.");
      }
      if (op === "revoke") {
        show("");
        say("Cofnięto dostęp. Usuń wpis z klienta MCP.");
      }
      if (op === "test") say("Potwierdzono transport MCP i odczyt HISTORY dla tego projektu. To test adaptera; wywołanie z aplikacji agenta wymaga osobnego sprawdzenia. Historia nie zatwierdza faktów ani działań.");
    } catch (e) {
      if (op === "test") set((prev) => prev.map((r) => ({ ...r, verified: undefined })));
      say(
        String(e).includes("409")
          ? "Nazwa zajęta, operacja w toku lub limit agentów."
          : "Brak potwierdzenia. Odśwież listę i sprawdź połączenie.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <section
      aria-label="Agenci MCP"
      className="min-w-0 space-y-3 rounded-xl border border-primary/25 bg-background/50 p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Bot className="text-primary" size={20} />
        <h3 className="font-display text-base font-semibold">Agenci MCP</h3>
        <span className="rounded-full bg-primary/10 px-2 py-1 text-xs text-primary">
          {rows.filter((r) => !r.revoked).length} aktywnych
        </span>
        <button className="ml-auto text-xs underline" disabled={busy} onClick={() => run("list")}>
          Odśwież listę
        </button>
      </div>
      <p className="text-muted-foreground">
        Tylko {project} na tym komputerze. {personal ? "Dostęp i konfiguracja pozostają po restarcie, aż cofniesz grant." : "Dostęp demo wygasa po zamknięciu serwera."} STOP i wznowienie należą do operatora.
      </p>
      <form
        className="flex flex-wrap items-center gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && (!write || confirm("Zezwolić na zapis obserwacji i sesji w " + project + "?")))
            void run("create", { name, role: write ? "writer" : "reader", allowWrite: write });
        }}
      >
        <input
          className={button + " min-w-0 flex-auto bg-background"}
          aria-label="Nazwa agenta"
          placeholder="Nazwa agenta"
          required
          maxLength={48}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={write} onChange={(e) => allow(e.target.checked)} />
          Zezwól na zapis
        </label>
        <button
          disabled={busy || !name.trim()}
          className={button + " bg-primary text-primary-foreground hover:bg-primary/90"}
        >
          <Plus size={16} />
          Dodaj agenta
        </button>
      </form>
      <p aria-live="polite" className="text-primary">
        {message}
      </p>
      {rows.map((r) => {
        const json = JSON.stringify(r.config, null, 2);
        return (
          <article key={r.id} aria-label={r.name} className="space-y-2 border-t border-border pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="break-all">{r.name}</strong>
              <span className="text-xs text-muted-foreground">
                {r.revoked
                  ? "Dostęp cofnięty"
                  : r.role === "writer"
                    ? "Odczyt i zapis · 5 narzędzi"
                    : "Tylko odczyt · 2 narzędzia"}
              </span>
              {r.verified && (
                <span className="text-xs text-primary">
                  Odczyt MCP ✓ {new Date(r.verified).toLocaleTimeString("pl")}
                </span>
              )}
            </div>
            {!r.revoked && (
              <>
                <div className="flex flex-wrap gap-2">
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() => run("test", { id: r.id })}
                  >
                    <Plug size={15} />
                    Testuj MCP
                  </button>
                  <button className={button} onClick={() => show(open === r.id ? "" : r.id)}>
                    <Settings2 size={15} />
                    Konfiguracja
                  </button>
                  <button
                    disabled={busy}
                    className="ml-auto px-2 text-destructive"
                    onClick={() => {
                      if (
                        confirm(
                          "Cofnąć dostęp dla " + r.name + "? Kolejne żądania zostaną odrzucone.",
                        )
                      )
                        void run("revoke", { id: r.id, confirm: true });
                    }}
                  >
                    Cofnij dostęp
                  </button>
                </div>
                {open === r.id && (
                  <div className="space-y-2">
                    <textarea
                      readOnly
                      aria-label="JSON MCP"
                      className="h-36 w-full rounded-lg bg-muted p-3 font-mono text-xs"
                      value={json}
                    />
                    <button
                      className={button}
                      onClick={() =>
                        navigator.clipboard
                          .writeText(json)
                          .then(() => say("Skopiowano JSON."))
                          .catch(() => say("Zaznacz i skopiuj JSON ręcznie."))
                      }
                    >
                      Kopiuj JSON
                    </button>
                    <a
                      className="ml-3 text-primary underline"
                      href={"data:application/json;charset=utf-8," + encodeURIComponent(json)}
                      download={r.id + ".json"}
                    >
                      Pobierz JSON
                    </a>
                  </div>
                )}
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}
