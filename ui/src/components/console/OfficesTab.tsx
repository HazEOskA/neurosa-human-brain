import { Send } from "lucide-react";
import { useState } from "react";

import { SessionDemo } from "@/components/neurosa/SessionDemo";
import { Btn, fieldClass, formatTime, GateBadge, Panel, PanelTitle, shortHash, StatusBadge } from "@/components/neurosa/ui";
import { classifyGate, OFFICES, submitTask, type ActionKind, type Audit, type CoreState, type Status } from "@/lib/neurosa";
import { cn } from "@/lib/utils";

import { act } from "./actions";

const ACTIONS: { key: ActionKind; label: string }[] = [
  { key: "ZAPIS_PAMIECI", label: "Zapis w pamięci" },
  { key: "WYKONANIE", label: "Akcja do wykonania" },
];

export function OfficesTab({ state, audit }: { state: CoreState; audit: Audit | null }) {
  const [session, setSession] = useState(1);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [action, setAction] = useState<ActionKind>("ZAPIS_PAMIECI");
  const [last, setLast] = useState<{ status: Status; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const office = OFFICES.find((o) => o.session === session) ?? OFFICES[0];
  const text = `${title}\n${content}`.trim();
  const verdict = text ? classifyGate(text, action) : null;

  const submit = async () => {
    if (!office) return;
    setBusy(true);
    const res = await act((s, now) =>
      submitTask(s, { session: office.session, role: office.role, actor: office.agent, title, content, action }, now),
    );
    setBusy(false);
    if (!res) return;
    setLast({ status: res.status, message: res.message });
    if (res.status !== "FAIL") {
      setTitle("");
      setContent("");
    }
  };

  return (
    <>
      <Panel>
        <PanelTitle kicker="Biura / Agenci" title="Kto dziś pracuje">
          Wybierz biuro i wyślij zgłoszenie agenta. Każde przechodzi przez Gate Zero.
        </PanelTitle>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {OFFICES.map((o) => {
            const neurons = state.neurons.filter((n) => n.session === o.session);
            const waiting = state.decisions.filter((d) => d.session === o.session && d.status === "PENDING").length;
            return (
              <button
                key={o.key}
                type="button"
                aria-pressed={session === o.session}
                onClick={() => setSession(o.session)}
                className={cn(
                  "min-w-0 cursor-pointer rounded-lg border p-4 text-left transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                  session === o.session ? "border-primary bg-primary/10" : "border-border bg-background hover:border-primary/50",
                )}
              >
                <p className="label-mono text-muted-foreground">Sesja {o.session}</p>
                <p className="mt-1 font-display text-lg font-semibold text-foreground">{o.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">{o.blurb}</p>
                <p className="mt-3 font-mono text-xs text-primary">
                  {neurons.length} neuronów{waiting > 0 ? ` · ${waiting} czeka` : ""}
                </p>
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel>
        <PanelTitle kicker={`Sesja ${office?.session ?? ""} · ${office?.agent ?? ""}`} title={`Zgłoszenie z biura ${office?.name ?? ""}`} />
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="grid gap-1.5 text-sm text-muted-foreground">
            Tytuł
            <input className={fieldClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="np. Notatka z rozmowy" />
          </label>
          <label className="grid gap-1.5 text-sm text-muted-foreground">
            Treść
            <textarea
              className={cn(fieldClass, "min-h-24")}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="np. Research konkurencji zakończony. Trzy wnioski…"
            />
          </label>
          <div role="group" aria-label="Rodzaj zgłoszenia" className="grid grid-cols-2 gap-1 rounded-md border border-border bg-background p-1">
            {ACTIONS.map((a) => (
              <button
                key={a.key}
                type="button"
                aria-pressed={action === a.key}
                onClick={() => setAction(a.key)}
                className={cn(
                  "min-h-10 cursor-pointer rounded-sm px-2 text-sm font-semibold transition-colors",
                  action === a.key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {a.label}
              </button>
            ))}
          </div>
          {verdict ? (
            <div data-testid="gate-preview" className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background p-3 text-sm">
              <GateBadge gate={verdict.gate} />
              <span className="font-mono text-xs text-muted-foreground">{verdict.reasons.join(", ")}</span>
              <span className="basis-full text-foreground">{verdict.summary}</span>
            </div>
          ) : null}
          <Btn type="submit" disabled={busy || !title.trim() || !content.trim()} className="sm:justify-self-start">
            <Send /> Wyślij przez Gate Zero
          </Btn>
          {last ? (
            <p data-testid="task-result" className="flex flex-wrap items-center gap-2 text-sm text-foreground">
              <StatusBadge status={last.status} /> {last.message}
            </p>
          ) : null}
        </form>
      </Panel>

      <Panel>
        <PanelTitle kicker="Symulator" title="Dwie sesje, jedna pamięć">
          Agent z Sesji 2 nie dostaje treści z Sesji 1. Jedyna droga to recall z pamięci.
        </PanelTitle>
        <SessionDemo />
      </Panel>

      <Panel>
        <PanelTitle kicker="Dziennik" title="Ostatnie zdarzenia" />
        {state.proofs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Jeszcze nic się nie wydarzyło. Zacznij od Sesji 1.</p>
        ) : (
          <ul className="grid gap-2">
            {state.proofs
              .slice(-6)
              .reverse()
              .map((p) => (
                <li key={p.seq} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded-md border border-border bg-background p-3">
                  <span className="font-mono text-xs text-primary">#{p.seq}</span>
                  <span className="truncate font-mono text-xs text-foreground">
                    {String(p.payload["event"] ?? "zdarzenie")} · {p.actor}
                  </span>
                  <GateBadge gate={p.gate} />
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    {formatTime(p.created_at)} · {shortHash(p.sha256)}
                  </span>
                </li>
              ))}
          </ul>
        )}
        <p className="mt-3 font-mono text-xs text-muted-foreground">Łańcuch: {audit?.chain.reason ?? "sprawdzam…"}</p>
      </Panel>
    </>
  );
}
