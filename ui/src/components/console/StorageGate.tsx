import { DatabaseBackup, Download, RefreshCw, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";

import {
  Btn,
  formatTime,
  Panel,
  PanelTitle,
  shortHash,
  StatusBadge,
} from "@/components/neurosa/ui";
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
import { downloadText } from "@/lib/download";
import {
  acknowledgeLegacyChange,
  backupContent,
  backups,
  legacyContent,
  migrateLegacy,
  restoreBackup,
  useStorageStatus,
  type StorageResult,
} from "@/lib/neurosa-store";
import type { BackupInfo } from "@/lib/neurosa-idb";

import { notify } from "./actions";

async function report(pending: Promise<StorageResult>) {
  try {
    const result = await pending;
    notify(result.status, result.message);
  } catch (e) {
    notify("FAIL", e instanceof Error ? e.message : "Nieznany błąd.");
  }
}

function downloadLegacy() {
  const raw = legacyContent();
  if (raw === null) notify("UNKNOWN", "Stary magazyn jest pusty.");
  else downloadText(raw, "neurosa-stary-magazyn.json", "application/json");
}

/** Komunikat i decyzje człowieka, gdy magazyn pamięci nie pozwala na zapis (migracja, konflikt wersji, brak IndexedDB). */
export function StorageGate() {
  const status = useStorageStatus();
  const [busy, setBusy] = useState(false);
  if (status.phase === "ready" || status.phase === "loading") return null;

  const guarded = (action: () => Promise<StorageResult>) => {
    setBusy(true);
    void report(action()).finally(() => setBusy(false));
  };

  return (
    <div
      role="alert"
      data-testid="storage-gate"
      className="border-b border-warning/50 bg-warning/10 px-4 py-4"
    >
      <div className="mx-auto grid max-w-6xl gap-3 sm:px-2">
        <div className="flex min-w-0 items-start gap-3">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warning" />
          <p className="min-w-0 text-sm text-foreground">{status.message}</p>
        </div>
        {status.legacy ? (
          <p className="font-mono text-xs text-muted-foreground">
            Stary magazyn: {status.legacy.neurons} neuronów · {status.legacy.synapses} synaps ·{" "}
            {status.legacy.proofs} dowodów · {status.legacy.decisions} decyzji. Poniżej widzisz je
            tylko do odczytu.
          </p>
        ) : null}
        {status.migration?.status === "failed" && status.migration.reason ? (
          <p className="text-xs text-destructive">Poprzednia próba: {status.migration.reason}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {status.phase === "migration_required" || status.phase === "migrating" ? (
            <>
              <Btn variant="outline" onClick={downloadLegacy}>
                <Download /> Pobierz kopię starego magazynu
              </Btn>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Btn disabled={busy || status.phase === "migrating"}>
                    <DatabaseBackup />{" "}
                    {status.phase === "migrating" ? "Migruję…" : "Migruj do IndexedDB…"}
                  </Btn>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Przenieść pamięć do IndexedDB?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Najpierw powstanie kopia bezpieczeństwa, potem pamięć zostanie skopiowana i
                      porównana z oryginałem rekord po rekordzie. Stary magazyn nie zostanie
                      zmieniony ani usunięty. Zamknij wcześniej inne karty NeurOSA. Migracja nie
                      zdejmuje STOP.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Jeszcze nie</AlertDialogCancel>
                    <AlertDialogAction onClick={() => guarded(migrateLegacy)}>
                      Migruję pamięć
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          ) : null}
          {status.phase === "legacy_changed" ? (
            <>
              <Btn variant="outline" onClick={downloadLegacy}>
                <Download /> Pobierz zmiany ze starej karty
              </Btn>
              <Btn disabled={busy} onClick={() => guarded(acknowledgeLegacyChange)}>
                Zachowaj kopię i odblokuj zapisy
              </Btn>
            </>
          ) : null}
          {status.phase === "outdated" ? (
            <Btn onClick={() => window.location.reload()}>
              <RefreshCw /> Odśwież kartę
            </Btn>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const KIND: Record<BackupInfo["kind"], string> = {
  "pre-migration": "Sprzed migracji",
  "legacy-change": "Zmiany ze starej karty",
};

/** Stan magazynu i kopie bezpieczeństwa: pobranie oraz odtworzenie po wyraźnej zgodzie człowieka. */
export function StoragePanel() {
  const status = useStorageStatus();
  const [list, setList] = useState<BackupInfo[]>([]);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    void backups().then((b) => {
      if (alive) setList(b);
    });
    return () => {
      alive = false;
    };
  }, [status, tick]);

  const m = status.migration;
  const label =
    m?.status === "verified"
      ? `Migracja zweryfikowana ${formatTime(m.at)} — ${m.counts?.neurons ?? 0} neuronów, ${m.counts?.proofs ?? 0} dowodów, łańcuch ${m.chain ?? "UNKNOWN"}.`
      : m?.status === "none"
        ? "Pamięć założona od razu w IndexedDB — nie było czego migrować."
        : "Migracja nie jest zakończona.";

  return (
    <Panel>
      <PanelTitle kicker="Magazyn" title="IndexedDB i kopie bezpieczeństwa">
        Pamięć leży w IndexedDB (schemat 2). Każdy zapis to jedna transakcja: neurony, synapsy,
        decyzje, dowody i rewizja.
      </PanelTitle>
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge
          status={
            status.phase === "ready" ? "PASS" : status.phase === "loading" ? "UNKNOWN" : "BLOCKED"
          }
        />
        <span data-testid="storage-state" className="min-w-0 text-sm text-foreground">
          {status.phase === "ready" ? label : status.message}
        </span>
      </div>
      {list.length > 0 ? (
        <ul className="mt-4 grid gap-2">
          {list.map((b) => (
            <li
              key={b.id}
              className="grid min-w-0 gap-3 rounded-md border border-border bg-background p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
            >
              <div className="min-w-0">
                <p className="text-sm text-foreground">
                  {KIND[b.kind]} · {formatTime(b.created_at)}
                </p>
                <p className="break-all font-mono text-[11px] text-muted-foreground">
                  SHA-256 {shortHash(b.sha256)} · {b.length} znaków
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Btn
                  variant="outline"
                  onClick={() => {
                    void backupContent(b.id).then((raw) => {
                      if (raw === null) notify("FAIL", "Nie udało się odczytać kopii.");
                      else
                        downloadText(
                          raw,
                          `neurosa-kopia-${b.sha256.slice(0, 8)}.json`,
                          "application/json",
                        );
                    });
                  }}
                >
                  <Download /> Pobierz
                </Btn>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Btn variant="danger">Odtwórz…</Btn>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Odtworzyć tę kopię?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Cała obecna pamięć zostanie zastąpiona zawartością kopii. Zapisy zrobione po
                        jej utworzeniu znikną. Odtworzenie nie zdejmuje STOP.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Anuluj</AlertDialogCancel>
                      <AlertDialogAction
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                        onClick={() => {
                          void report(restoreBackup(b.id)).finally(() => setTick((t) => t + 1));
                        }}
                      >
                        Odtwarzam kopię
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">Brak kopii bezpieczeństwa.</p>
      )}
    </Panel>
  );
}
