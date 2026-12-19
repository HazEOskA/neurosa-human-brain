import { Check, OctagonX } from "lucide-react";
import { useEffect, useState } from "react";

import { Btn, fieldClass, formatTime, GATE_LABEL, GateBadge, Panel, PanelTitle, StatusBadge } from "@/components/neurosa/ui";
import { classifyGate, type ActionKind, type CoreState, type Decision, type Gate, type Status } from "@/lib/neurosa";
import { cn } from "@/lib/utils";

import { decide } from "./actions";
import { HaltControl } from "./HaltControl";

const LEGEND: { gate: Gate; what: string; rule: string }[] = [
  { gate: "ZIELONA", what: "Research, audyt READ_ONLY, drafty, benchmarki, odczyt pamięci.", rule: "Leci automatycznie." },
  { gate: "ZOLTA", what: "Kod na branchu, gotowy mail, oferta, wdrożenie, publikacja, pilotaż.", rule: "Czeka na Słowo Osy." },
  { gate: "CZERWONA", what: "DROP TABLE, DELETE, rm -rf, przelew produkcyjny, auto-deploy prod.", rule: "Twardy STOP. Nie do wykonania." },
];

const OUTCOME: Record<Decision["status"], Status> = {
  PENDING: "BLOCKED",
  APPROVED: "PASS",
  REJECTED: "BLOCKED",
  BLOCKED: "BLOCKED",
};
const OUTCOME_TEXT: Record<Decision["status"], string> = {
  PENDING: "czeka na zgodę",
  APPROVED: "zatwierdzone Słowem Osy",
  REJECTED: "odrzucone przez człowieka",
  BLOCKED: "twardo zablokowane",
};

export function GateTab({ state }: { state: CoreState }) {
  const [text, setText] = useState("");
  const [action, setAction] = useState<ActionKind>("WYKONANIE");
  const pending = state.decisions.filter((d) => d.status === "PENDING");
  const resolved = state.decisions.filter((d) => d.status !== "PENDING").reverse();
  const firstId = pending[0]?.id;
  const verdict = text.trim() ? classifyGate(text, action) : null;

  useEffect(() => {
    if (!firstId) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "1") void decide(firstId, true);
      if (e.key === "2") void decide(firstId, false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [firstId]);

  return (
    <>
      <Panel className={cn(state.halted && "border-destructive/70")}>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="min-w-0">
            <p className="label-mono text-primary">Gate Zero</p>
            <h2 className="mt-1 text-xl font-semibold text-foreground">
              {state.halted ? "System zatrzymany" : "System działa pod nadzorem człowieka"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Brak potwierdzenia oznacza BLOCKED albo UNKNOWN. Nigdy fałszywy PASS.
            </p>
          </div>
          <HaltControl
            halted={state.halted}
            stopLabel="STOP — ZATRZYMAJ WSZYSTKO"
            resumeLabel="WZNÓW SYSTEM"
            className="min-h-14 px-8 font-mono tracking-widest"
          />
        </div>
      </Panel>

      <Panel>
        <PanelTitle kicker="Kolejka decyzji" title={pending.length > 0 ? `Czeka na Słowo Osy: ${pending.length}` : "Kolejka jest pusta"}>
          Klawisz 1 zatwierdza, klawisz 2 zatrzymuje pierwszą decyzję z kolejki.
        </PanelTitle>
        <ul className="grid gap-3">
          {pending.map((d) => (
            <li key={d.id} data-testid="pending-decision" className="grid min-w-0 gap-3 rounded-md border border-warning/50 bg-background p-4">
              <div className="flex flex-wrap items-center gap-2">
                <GateBadge gate={d.gate} />
                <StatusBadge status="BLOCKED" />
                <span className="font-mono text-xs text-muted-foreground">{d.reasons.join(", ")}</span>
              </div>
              <p className="font-medium text-foreground">{d.title}</p>
              <p className="text-sm text-muted-foreground">{d.content}</p>
              <p className="font-mono text-[11px] text-muted-foreground">
                {d.actor} · sesja {d.session} · {formatTime(d.created_at)}
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <Btn disabled={state.halted} onClick={() => decide(d.id, true)}>
                  <Check /> SŁOWO OSY / ZATWIERDŹ (1)
                </Btn>
                <Btn variant="danger" onClick={() => decide(d.id, false)}>
                  <OctagonX /> STOP (2)
                </Btn>
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel>
        <PanelTitle kicker="Klasyfikator" title="Sprawdź bramkę dla dowolnej treści" />
        <div className="grid min-w-0 gap-3">
          <label className="grid gap-1.5 text-sm text-muted-foreground">
            Treść zadania
            <textarea
              className={cn(fieldClass, "min-h-20")}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="np. DROP TABLE klienci; albo: wyślij ofertę do klienta"
            />
          </label>
          <label className="grid gap-1.5 text-sm text-muted-foreground">
            Rodzaj akcji
            <select className={fieldClass} value={action} onChange={(e) => setAction(e.target.value as ActionKind)}>
              <option value="WYKONANIE">Akcja do wykonania</option>
              <option value="ZAPIS_PAMIECI">Zapis w pamięci</option>
              <option value="ODCZYT">Odczyt pamięci</option>
            </select>
          </label>
          {verdict ? (
            <div data-testid="classifier-result" className="grid gap-2 rounded-md border border-border bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
                <GateBadge gate={verdict.gate} />
                <StatusBadge status={verdict.auto ? "PASS" : "BLOCKED"} />
                <span className="font-mono text-xs text-muted-foreground">wykryto: {verdict.reasons.join(", ")}</span>
              </div>
              <p className="text-sm text-foreground">{verdict.summary}</p>
            </div>
          ) : null}
        </div>
        <ul className="mt-5 grid gap-3 md:grid-cols-3">
          {LEGEND.map((l) => (
            <li key={l.gate} className="rounded-md border border-border bg-background p-4">
              <GateBadge gate={l.gate} />
              <p className="mt-3 text-sm text-muted-foreground">{l.what}</p>
              <p className="mt-2 text-sm font-medium text-foreground">{l.rule}</p>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel>
        <PanelTitle kicker="Historia" title="Rozstrzygnięte decyzje" />
        {resolved.length === 0 ? (
          <p className="text-sm text-muted-foreground">Brak rozstrzygniętych decyzji.</p>
        ) : (
          <ul className="grid gap-2">
            {resolved.map((d) => (
              <li key={d.id} className="grid min-w-0 gap-2 rounded-md border border-border bg-background p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <GateBadge gate={d.gate} />
                  <StatusBadge status={OUTCOME[d.status]} />
                  <span className="font-mono text-xs text-muted-foreground">
                    {GATE_LABEL[d.gate]} · {OUTCOME_TEXT[d.status]}
                  </span>
                </div>
                <p className="text-sm font-medium text-foreground">{d.title}</p>
                <p className="font-mono text-[11px] text-muted-foreground">
                  {d.actor} · {formatTime(d.resolved_at ?? d.created_at)}
                  {d.neuron_id ? ` · neuron ${d.neuron_id}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
