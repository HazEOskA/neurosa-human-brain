import { useEffect } from "react";
import { watchStop } from "@/components/console/actions";
import { Central } from "@/components/console/Central";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Building2,
  FileOutput,
  Ghost,
  Link2,
  Network,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

import { ExportTab } from "@/components/console/ExportTab";
import { GateTab } from "@/components/console/GateTab";
import { GhostTab } from "@/components/console/GhostTab";
import { MemoryTab } from "@/components/console/MemoryTab";
import { OfficesTab } from "@/components/console/OfficesTab";
import { ProofTab } from "@/components/console/ProofTab";
import { HaltControl } from "@/components/console/HaltControl";
import { StorageGate } from "@/components/console/StorageGate";
import { LogoMark } from "@/components/neurosa/Logo";
import { StatusBadge } from "@/components/neurosa/ui";
import { useAudit, useHaltReason, useNeurosa } from "@/lib/neurosa-store";
import { cn } from "@/lib/utils";

const TABS: { key: string; label: string; short: string; icon: LucideIcon }[] = [
  { key: "biura", label: "Biura / Agenci", short: "Biura", icon: Building2 },
  { key: "pamiec", label: "Pamięć", short: "Pamięć", icon: Network },
  { key: "ghost", label: "Ghost Lab", short: "Ghost", icon: Ghost },
  { key: "gate", label: "Gate Zero", short: "Gate", icon: ShieldCheck },
  { key: "proof", label: "OSA Proof", short: "Proof", icon: Link2 },
  { key: "export", label: "Export / MCP", short: "Export", icon: FileOutput },
];

export const Route = createFileRoute("/konsola")({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => {
    const tab = search["tab"];
    return typeof tab === "string" ? { tab } : {};
  },
  head: () => ({
    meta: [
      { title: "Konsola OSA — NeurOSA Core / OSA Proof v1.0" },
      {
        name: "description",
        content:
          "Panel roboczy NeurOSA: biura agentów, pamięć neuronów i synaps, Gate Zero, łańcuch OSA Proof i eksport.",
      },
      { property: "og:title", content: "Konsola OSA — NeurOSA Core" },
      {
        property: "og:description",
        content: "Biura agentów, pamięć neuronów i synaps, Gate Zero oraz łańcuch dowodów SHA-256.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ConsolePage,
});

function ConsolePage() {
  useEffect(watchStop, []);
  const { tab } = Route.useSearch();
  const active = TABS.some((t) => t.key === tab) ? tab : "biura";
  const state = useNeurosa();
  const result = useAudit(state);
  const haltReason = useHaltReason();
  const pending = state.decisions.filter((d) => d.status === "PENDING").length;

  return (
    <div className="min-h-screen bg-background pb-24 md:pb-10">
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur-md">
        <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 sm:px-6">
          <Link
            to="/"
            className="flex min-w-0 items-center gap-2.5"
            aria-label="Wróć na stronę główną"
          >
            <LogoMark className="shrink-0" />
            <span className="min-w-0">
              <span className="block truncate font-display text-base font-semibold text-foreground">
                NeurOSA Core
              </span>
              <span className="block truncate font-mono text-[10px] tracking-widest text-muted-foreground">
                OSA PROOF v1.0
              </span>
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <span className="hidden font-mono text-[10px] tracking-widest text-muted-foreground sm:inline">
              ŁAŃCUCH
            </span>
            <StatusBadge status={result?.chain.status ?? "UNKNOWN"} />
            <HaltControl
              halted={state.halted}
              stopLabel="STOP"
              resumeLabel={import.meta.env["VITE_N3"] === "1" ? "WZNÓW LOKALNIE" : "WZNÓW"}
              className="min-h-10 px-3 font-mono text-xs tracking-widest"
            />
          </div>
        </div>
        <nav
          className="mx-auto hidden max-w-6xl gap-1 px-4 sm:px-6 md:flex"
          aria-label="Zakładki konsoli"
        >
          {TABS.map(({ key, label, icon: Icon }) => (
            <Link
              key={key}
              to="/konsola"
              search={{ tab: key }}
              className={cn(
                "flex items-center gap-2 border-b-2 px-4 py-3 font-mono text-xs uppercase tracking-widest transition-colors",
                active === key
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-4" />
              {label}
              {key === "gate" && pending > 0 ? (
                <span className="rounded-sm bg-warning px-1.5 text-warning-foreground">
                  {pending}
                </span>
              ) : null}
            </Link>
          ))}
        </nav>
      </header>

      <StorageGate />
      {state.halted && haltReason !== "storage" ? (
        <div
          role="alert"
          className="border-b border-destructive/60 bg-destructive/15 px-4 py-3 text-center font-mono text-xs text-destructive"
        >
          {haltReason === "unknown"
            ? "NIE MOŻNA POTWIERDZIĆ STANU BEZPIECZEŃSTWA — agenci nie wykonują żadnych akcji. STATUS: BLOCKED."
            : "Lokalny STOP. Stan serwera sprawdź w zakładce Pamięć. STATUS: BLOCKED."}
        </div>
      ) : null}

      <main
        className={cn(
          "mx-auto px-4 py-6 sm:px-6 sm:py-8",
          active === "ghost" ? "max-w-[1660px]" : "max-w-6xl",
        )}
      >
        {active === "pamiec" && import.meta.env["VITE_N3"] === "1" ? <Central /> : null}
        {active !== "ghost" && import.meta.env["VITE_N3"] === "1" ? (
          <p
            className="mb-4 rounded-lg border border-border p-3 text-sm text-muted-foreground"
            data-testid="browser-store-label"
          >
            Poniższe zakładki i graf pokazują osobny magazyn IndexedDB tej przeglądarki. Nie są
            odczytem bazy SQLite ani dowodem połączenia agentów. Pamięć centralną sprawdzaj w panelu
            Brain API powyżej i w Memory Bridge na stronie głównej.
          </p>
        ) : null}
        <AnimatePresence mode="wait">
          <motion.div
            key={active}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="grid min-w-0 gap-4 sm:gap-6"
          >
            {active === "biura" ? <OfficesTab state={state} audit={result} /> : null}
            {active === "pamiec" ? <MemoryTab state={state} audit={result} /> : null}
            {active === "ghost" ? <GhostTab /> : null}
            {active === "gate" ? <GateTab state={state} /> : null}
            {active === "proof" ? <ProofTab state={state} audit={result} /> : null}
            {active === "export" ? <ExportTab state={state} audit={result} /> : null}
          </motion.div>
        </AnimatePresence>
      </main>

      <nav
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-border bg-background/95 backdrop-blur-md md:hidden"
        aria-label="Zakładki konsoli (mobilne)"
      >
        {TABS.map(({ key, short, icon: Icon }) => (
          <Link
            key={key}
            to="/konsola"
            search={{ tab: key }}
            className={cn(
              "relative flex min-h-16 flex-col items-center justify-center gap-1 font-mono text-[10px] uppercase tracking-wider",
              active === key ? "text-primary" : "text-muted-foreground",
            )}
          >
            <Icon className="size-5" />
            {short}
            {key === "gate" && pending > 0 ? (
              <span className="absolute right-3 top-2 rounded-sm bg-warning px-1 text-warning-foreground">
                {pending}
              </span>
            ) : null}
          </Link>
        ))}
      </nav>
    </div>
  );
}
