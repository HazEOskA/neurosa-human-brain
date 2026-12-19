import { Copy, Download, Play, Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import {
  Btn,
  CodeBlock,
  copyText,
  fieldClass,
  Panel,
  PanelTitle,
  StatusBadge,
} from "@/components/neurosa/ui";
import { downloadText, downloadZip } from "@/lib/download";
import {
  buildReceipt,
  buildVault,
  checkImportSizes,
  describeImportLimits,
  importObsidian,
  MCP_EXAMPLES,
  MCP_TOOLS,
  mcpCall,
  splitPasted,
  verifyChain,
  type Audit,
  type CoreState,
  type RawNote,
} from "@/lib/neurosa";
import { run } from "@/lib/neurosa-store";

import { StoragePanel } from "./StorageGate";
import { cn } from "@/lib/utils";

import { act, notify } from "./actions";

export function ExportTab({ state, audit }: { state: CoreState; audit: Audit | null }) {
  const vault = useMemo(() => buildVault(state), [state]);
  const [limit, setLimit] = useState(30);
  const [pasted, setPasted] = useState("");
  const [example, setExample] = useState(0);
  const [response, setResponse] = useState<string | null>(null);
  const current = MCP_EXAMPLES[example] ?? MCP_EXAMPLES[0];
  const requestText = JSON.stringify(current?.request ?? {}, null, 2);

  const exportVault = () => {
    downloadZip(vault, "neurosa-vault.zip");
    toast.success(`Pobrano vault: ${vault.length} plików .md`);
  };

  const exportReceipt = async () => {
    try {
      const chain = await verifyChain(state.proofs);
      const receipt = buildReceipt(state, chain, new Date().toISOString());
      downloadText(JSON.stringify(receipt, null, 2), "osa_receipt.json", "application/json");
      notify(chain.status, `Pobrano osa_receipt.json. ${chain.reason}`);
    } catch (e) {
      notify("FAIL", e instanceof Error ? e.message : "Nieznany błąd.");
    }
  };

  const runImport = async (notes: RawNote[]) => {
    const res = await act((s, now) => importObsidian(s, notes, now));
    if (res?.status === "PASS") setPasted("");
  };

  const onFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const files = Array.from(list).filter((f) => /\.(md|markdown|txt)$/i.test(f.name));
    // Rozmiar na dysku sprawdzamy przed wczytaniem treści, żeby nie ładować za dużych plików.
    const sizeError = checkImportSizes(files.map((f) => ({ name: f.name, bytes: f.size })));
    if (sizeError) {
      notify("FAIL", sizeError);
      return;
    }
    try {
      const notes = await Promise.all(
        files.map(async (f) => ({ name: f.name, text: await f.text() })),
      );
      await runImport(notes);
    } catch (e) {
      notify("FAIL", e instanceof Error ? e.message : "Nie udało się odczytać plików.");
    }
  };

  const execute = async () => {
    if (!current) return;
    try {
      const res = await run((s, now) => mcpCall(s, current.request, now));
      setResponse(JSON.stringify(res.response, null, 2));
    } catch (e) {
      notify("FAIL", e instanceof Error ? e.message : "Nieznany błąd.");
    }
  };

  return (
    <>
      <Panel>
        <PanelTitle kicker="Export" title="Obsidian Vault">
          Jeden plik .md na neuron z frontmatter i wikilinkami do synaps, plus index.md z grafem
          Mermaid.
        </PanelTitle>
        <Btn disabled={state.neurons.length === 0} onClick={exportVault}>
          <Download /> Pobierz vault (.zip, {vault.length} plików)
        </Btn>
        <ul className="mt-4 grid gap-2">
          {vault.slice(0, limit).map((f) => (
            <li key={f.path} className="min-w-0 rounded-md border border-border bg-background p-3">
              <details>
                <summary className="cursor-pointer break-all font-mono text-xs text-foreground">
                  {f.path}
                </summary>
                <CodeBlock className="mt-3">{f.content}</CodeBlock>
              </details>
            </li>
          ))}
        </ul>
        {vault.length > limit && (
          <Btn onClick={() => setLimit((n) => n + 30)}>Pokaż więcej plików</Btn>
        )}
      </Panel>

      <Panel>
        <PanelTitle kicker="Export" title="osa_receipt.json">
          Pełny łańcuch dowodów, wynik weryfikacji i znacznik czasu.
        </PanelTitle>
        <div className="flex flex-wrap items-center gap-3">
          <Btn variant="outline" onClick={exportReceipt}>
            <Download /> Pobierz osa_receipt.json
          </Btn>
          <StatusBadge status={audit?.chain.status ?? "UNKNOWN"} />
          <span className="font-mono text-xs text-muted-foreground">
            {state.proofs.length} dowodów
          </span>
        </div>
      </Panel>

      <Panel>
        <PanelTitle kicker="Import" title="Notatki z Obsidiana">
          Notatki stają się neuronami, a linki [[...]] synapsami. Kilka notatek naraz oddziel
          liniami „=== nazwa.md ===”. {describeImportLimits()}
        </PanelTitle>
        <div className="grid min-w-0 gap-3">
          <label className="grid gap-1.5 text-sm text-muted-foreground">
            Wklej notatki
            <textarea
              className={cn(fieldClass, "min-h-32 font-mono")}
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder={
                "=== Klient.md ===\nUstalenia z rozmowy. Zobacz [[Plan]].\n=== Plan.md ===\nSzkic planu."
              }
            />
          </label>
          <div className="grid gap-2 sm:flex">
            <Btn
              variant="outline"
              disabled={!pasted.trim()}
              onClick={() => runImport(splitPasted(pasted))}
            >
              <Upload /> Importuj wklejone
            </Btn>
            <label className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md border border-input px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary">
              <Upload className="size-4" /> Wgraj pliki .md
              <input
                type="file"
                accept=".md,.markdown,.txt"
                multiple
                className="sr-only"
                onChange={(e) => {
                  void onFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelTitle kicker="MCP" title="Lokalne przykłady JSON-RPC 2.0">
          Przykłady osa_* działają na pamięci tej przeglądarki. Narzędzia neurosa_* serwera
          znajdziesz po połączeniu w zakładce Pamięć.
        </PanelTitle>
        <ul className="grid gap-2 md:grid-cols-3">
          {MCP_TOOLS.map((t) => (
            <li key={t.name} className="rounded-md border border-border bg-background p-3">
              <p className="font-mono text-sm text-primary">{t.name}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t.description}</p>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Przykładowe wywołania">
          {MCP_EXAMPLES.map((e, i) => (
            <button
              key={e.label}
              type="button"
              aria-pressed={i === example}
              onClick={() => {
                setExample(i);
                setResponse(null);
              }}
              className={cn(
                "min-h-10 cursor-pointer rounded-md border px-3 font-mono text-xs transition-colors",
                i === example
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {e.label}
            </button>
          ))}
        </div>
        <CodeBlock className="mt-3">{requestText}</CodeBlock>
        <div className="mt-3 grid gap-2 sm:flex">
          <Btn variant="outline" onClick={() => copyText(requestText)}>
            <Copy /> Kopiuj wywołanie
          </Btn>
          <Btn onClick={execute}>
            <Play /> Wykonaj lokalnie
          </Btn>
        </div>
        {response ? (
          <div className="mt-3 min-w-0">
            <p className="label-mono mb-1 text-muted-foreground">Odpowiedź</p>
            <CodeBlock data-testid="mcp-response">{response}</CodeBlock>
          </div>
        ) : null}
      </Panel>

      <StoragePanel />
    </>
  );
}
