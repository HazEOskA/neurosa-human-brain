import { Brain, Play, Save } from "lucide-react";
import { useState } from "react";

import {
  runSession1,
  runSession2,
  SESSION1_CONTENT,
  SESSION2_QUESTION,
  type SessionResult,
} from "@/lib/neurosa";
import { useT } from "@/lib/i18n";
import { isBlockedError, run, useNeurosa } from "@/lib/neurosa-store";
import { cn } from "@/lib/utils";

import { Btn, StatusBadge } from "./ui";

type Shown = Pick<SessionResult, "status" | "answer" | "trace">;

function failure(error: unknown): Shown {
  return {
    status: isBlockedError(error) ? "BLOCKED" : "FAIL",
    answer: error instanceof Error ? error.message : "Nieznany błąd.",
    trace: [isBlockedError(error) ? "< BLOCKED" : "< FAIL"],
  };
}

/** Symulator dwóch sesji — działa na prawdziwym, zapisanym stanie pamięci. */
export function SessionDemo() {
  const t = useT();
  const state = useNeurosa();
  const [withMemory, setWithMemory] = useState(true);
  const [first, setFirst] = useState<Shown | null>(null);
  const [second, setSecond] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);

  const exec = async (op: () => Promise<Shown>, set: (r: Shown) => void) => {
    setBusy(true);
    try {
      set(await op());
    } catch (e) {
      set(failure(e));
    } finally {
      setBusy(false);
    }
  };

  const modes = [
    { on: false, label: "Bez pamięci" },
    { on: true, label: "Z NeurOSA" },
  ];

  return (
    <div className="panel grid min-w-0 gap-6 p-5 sm:p-8">
      <p className="label-mono text-primary">{t("Demo / Przykład dwóch sesji")}</p>
      <div className="grid min-w-0 gap-7 md:grid-cols-2">
        <article className="flex min-w-0 flex-col gap-4">
          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
            <strong className="mr-2 font-semibold text-foreground">{t("Sesja 1 · Agent sprzedaży")}</strong>
            <span>„{SESSION1_CONTENT}”</span>
          </p>
          <Btn
            variant="ghost"
            className="mt-auto min-h-9 justify-start px-0 text-xs text-primary"
            disabled={busy}
            onClick={() => exec(() => run((s, now) => runSession1(s, now)), setFirst)}
          >
            <Save /> {t("Sesja 1 · Zapisz decyzję sprzedaży")}
          </Btn>
          {first ? <Result result={first} testId="session1-result" /> : null}
        </article>

        <article className="flex min-w-0 flex-col gap-4">
          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
            <strong className="mr-2 font-semibold text-foreground">{t("Sesja 2 · Agent wdrożeniowy")}</strong>
            <span>„{SESSION2_QUESTION}”</span>
          </p>
          <div role="group" aria-label={t("Tryb pamięci")} className="flex gap-6">
            {modes.map((m) => (
              <button
                key={m.label}
                type="button"
                aria-pressed={withMemory === m.on}
                onClick={() => {
                  setWithMemory(m.on);
                  setSecond(null);
                }}
                className={cn(
                  "min-h-9 cursor-pointer border-b-2 px-0 text-sm transition-colors",
                  withMemory === m.on
                    ? "border-primary text-primary"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t(m.label)}
              </button>
            ))}
          </div>
          <Btn
            variant="ghost"
            className="min-h-9 justify-start px-0 text-xs text-primary"
            disabled={busy}
            onClick={() => exec(() => run((s, now) => runSession2(s, withMemory, now)), setSecond)}
          >
            <Play /> {t("Sesja 2 · Odpal nowego agenta (czysty kontekst)")}
          </Btn>
          {second ? (
            <Result result={second} testId="session2-result" />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("Agent startuje bez treści z Sesji 1.")} {withMemory ? t("Sam sięga do pamięci.") : t("Pamięć jest odłączona.")}
            </p>
          )}
        </article>
      </div>

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-4 font-mono text-[11px] text-muted-foreground">
        <Brain className="size-4 shrink-0 text-primary" />
        <span data-testid="memory-counts">
          {t("W pamięci: {n} neuronów · {s} synaps · {p} dowodów", { n: state.neurons.length, s: state.synapses.length, p: state.proofs.length })}
        </span>
        <span>{t("Odśwież stronę — stan zostaje.")}</span>
      </p>
    </div>
  );
}

function Result({ result, testId }: { result: Shown; testId: string }) {
  return (
    <div data-testid={testId} className="grid min-w-0 gap-2 rounded-md border border-border bg-background p-3">
      <StatusBadge status={result.status} className="justify-self-start" />
      <p className="text-sm text-foreground">{result.answer}</p>
      <pre className="max-w-full overflow-x-auto font-mono text-[11px] leading-relaxed text-muted-foreground">
        {result.trace.join("\n")}
      </pre>
    </div>
  );
}
