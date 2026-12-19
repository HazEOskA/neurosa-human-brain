import { RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Btn, CodeBlock, fieldClass, formatTime, GateBadge, Panel, PanelTitle, StatusBadge } from "@/components/neurosa/ui";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { GENESIS_HASH, tamperTest, verifyChain, type Audit, type CoreState, type TamperMode, type TamperResult } from "@/lib/neurosa";
import { resetDatabase } from "@/lib/neurosa-store";

import { notify } from "./actions";

export function ProofTab({ state, audit }: { state: CoreState; audit: Audit | null }) {
  const [mode, setMode] = useState<TamperMode>("payload");
  const [attack, setAttack] = useState<TamperResult | null>(null);
  const [confirm, setConfirm] = useState("");
  const chain = audit?.chain;

  const verify = async () => {
    try {
      const v = await verifyChain(state.proofs);
      notify(v.status, v.reason);
    } catch (e) {
      notify("FAIL", e instanceof Error ? e.message : "Nieznany błąd.");
    }
  };

  const simulate = async () => {
    try {
      setAttack(await tamperTest(state.proofs, mode));
    } catch (e) {
      notify("FAIL", e instanceof Error ? e.message : "Nieznany błąd.");
    }
  };

  return (
    <>
      <Panel>
        <PanelTitle kicker="OSA Proof" title="Łańcuch dowodowy SHA-256">
          Każdy wpis wiąże się z poprzednim. Status bierze się wyłącznie z weryfikacji — nie z deklaracji.
        </PanelTitle>
        <div className="grid min-w-0 gap-3 rounded-md border border-border bg-background p-4">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge status={chain?.status ?? "UNKNOWN"} className="px-3 py-1 text-sm" />
            <span data-testid="chain-reason" className="text-sm text-foreground">
              {chain?.reason ?? "Sprawdzam łańcuch…"}
            </span>
          </div>
          <p className="break-all font-mono text-[11px] text-muted-foreground">GENESIS: {GENESIS_HASH}</p>
          <p className="break-all font-mono text-[11px] text-muted-foreground">HEAD: {chain?.head ?? "—"}</p>
          <Btn variant="outline" className="sm:justify-self-start" onClick={verify}>
            <RefreshCw /> Zweryfikuj łańcuch
          </Btn>
        </div>
      </Panel>

      <Panel>
        <PanelTitle kicker="Test tamperingu" title="Spróbuj podrobić dowód">
          Atak działa na kopii łańcucha. Oryginał zostaje nienaruszony.
        </PanelTitle>
        <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <label className="grid gap-1.5 text-sm text-muted-foreground">
            Co podmienić
            <select className={fieldClass} value={mode} onChange={(e) => setMode(e.target.value as TamperMode)}>
              <option value="payload">Treść wpisu (payload)</option>
              <option value="hash">Sumę SHA-256 wpisu</option>
            </select>
          </label>
          <Btn variant="danger" onClick={simulate}>
            <ShieldAlert /> Symuluj atak / Tampering
          </Btn>
        </div>

        {attack?.tampered.status === "FAIL" ? (
          <div role="alert" data-testid="tamper-alert" className="glow-alert mt-4 grid min-w-0 gap-3 rounded-md border-2 border-destructive bg-destructive/20 p-4">
            <p className="animate-alert font-mono text-base font-bold leading-snug text-destructive sm:text-lg">
              FAIL / TAMPER DETECTED — ŁAŃCUCH PRZERWANY. CLAIM != PROOF. STATUS: UNKNOWN.
            </p>
            <p className="text-sm text-foreground">
              Podmieniono {attack.mode === "payload" ? "treść" : "sumę SHA-256"} wpisu #{attack.target_seq}. {attack.tampered.reason}
            </p>
            <div className="grid min-w-0 gap-3 md:grid-cols-2">
              <div className="min-w-0">
                <p className="label-mono mb-1 text-muted-foreground">Oryginał</p>
                <CodeBlock className="max-h-48">
                  {JSON.stringify(attack.mode === "payload" ? attack.before?.payload : attack.before?.sha256, null, 2)}
                </CodeBlock>
              </div>
              <div className="min-w-0">
                <p className="label-mono mb-1 text-destructive">Podróbka</p>
                <CodeBlock className="max-h-48 border-destructive/60">
                  {JSON.stringify(attack.mode === "payload" ? attack.after?.payload : attack.after?.sha256, null, 2)}
                </CodeBlock>
              </div>
            </div>
            <p className="flex flex-wrap items-center gap-2 text-sm text-foreground">
              Twój prawdziwy łańcuch: <StatusBadge status={attack.original.status} /> nienaruszony ({attack.original.length} wpisów).
            </p>
          </div>
        ) : null}
        {attack && attack.tampered.status !== "FAIL" ? (
          <p data-testid="tamper-empty" className="mt-4 flex flex-wrap items-center gap-2 rounded-md border border-border bg-background p-3 text-sm text-foreground">
            <StatusBadge status="UNKNOWN" /> Łańcuch jest pusty — nie ma czego podrabiać. Zapisz najpierw decyzję w zakładce Biura.
          </p>
        ) : null}
      </Panel>

      <Panel>
        <PanelTitle kicker="Wpisy" title={`Łańcuch: ${state.proofs.length} dowodów`} />
        {state.proofs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Brak dowodów. Bez dowodu status to UNKNOWN.</p>
        ) : (
          <ol className="grid gap-2">
            {[...state.proofs].reverse().map((p) => (
              <li key={p.seq} className="min-w-0 rounded-md border border-border bg-background p-3">
                <details>
                  <summary className="grid cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1">
                    <span className="font-mono text-sm text-primary">#{p.seq}</span>
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <GateBadge gate={p.gate} />
                      <span className="truncate font-mono text-xs text-foreground">
                        {String(p.payload["event"] ?? "zdarzenie")} · {p.actor}
                      </span>
                    </span>
                    <span className="col-span-2 break-all font-mono text-[11px] text-muted-foreground">sha256: {p.sha256}</span>
                  </summary>
                  <div className="mt-3 grid min-w-0 gap-2">
                    <p className="break-all font-mono text-[11px] text-muted-foreground">prev_hash: {p.prev_hash}</p>
                    <p className="font-mono text-[11px] text-muted-foreground">created_at: {p.created_at} ({formatTime(p.created_at)})</p>
                    <CodeBlock>{JSON.stringify(p.payload, null, 2)}</CodeBlock>
                  </div>
                </details>
              </li>
            ))}
          </ol>
        )}
      </Panel>

      <Panel className="border-destructive/40">
        <PanelTitle kicker="Strefa destrukcyjna" title="Reset bazy">
          Usuwa wszystkie neurony, synapsy, decyzje i cały łańcuch dowodów z tego urządzenia. Tego nie da się cofnąć.
        </PanelTitle>
        <AlertDialog onOpenChange={() => setConfirm("")}>
          <AlertDialogTrigger asChild>
            <Btn variant="danger">
              <Trash2 /> Zresetuj bazę…
            </Btn>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Na pewno usunąć całą pamięć?</AlertDialogTitle>
              <AlertDialogDescription>
                To operacja destrukcyjna. Wpisz RESET, aby potwierdzić, że to Twoja świadoma decyzja.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <input
              className={fieldClass}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="RESET"
              aria-label="Wpisz RESET, aby potwierdzić"
            />
            <AlertDialogFooter>
              <AlertDialogCancel>Anuluj</AlertDialogCancel>
              <AlertDialogAction
                disabled={confirm !== "RESET"}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={() => {
                  setAttack(null);
                  resetDatabase()
                    .then(() => toast.warning("Baza zresetowana. Łańcuch zaczyna się od GENESIS."))
                    .catch((e: unknown) =>
                      notify("FAIL", e instanceof Error ? e.message : "Nie udało się zresetować bazy."),
                    );
                }}
              >
                Usuń wszystko
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Panel>
    </>
  );
}
