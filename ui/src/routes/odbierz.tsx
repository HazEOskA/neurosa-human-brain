import { createFileRoute, Link } from "@tanstack/react-router";
import { ClipboardCopy, Download, ExternalLink, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { StorageGate } from "@/components/console/StorageGate";
import { SiteNav } from "@/components/neurosa/SiteNav";
import { Btn, btnClass, Panel, PanelTitle } from "@/components/neurosa/ui";
import { browserRequest } from "@/lib/browser-bridge";
import { downloadText } from "@/lib/download";
import {
  clearParts,
  collectPart,
  decodeHandoff,
  HandoffError,
  parsePart,
  readParts,
  resolveAgent,
  type Handoff,
  type Part,
} from "@/lib/qr-handoff";

const WEB = import.meta.env["VITE_N71_WEB"] === "1";
const FILE = "neurosa-context.txt";

export const Route = createFileRoute("/odbierz")({
  head: () => ({
    meta: [
      { title: "Odbierz pamięć — NeurOSA" },
      {
        name: "description",
        content: "Zapisz pamięć z kodu QR na tym urządzeniu i przekaż ją swojemu agentowi.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Receive,
});

type View =
  | { step: "loading" }
  | { step: "error"; text: string }
  | { step: "parts"; have: number[]; total: number }
  | { step: "confirm"; handoff: Handoff; id: string }
  | { step: "done"; handoff: Handoff; text: string; created: number };

function errorText(e: unknown) {
  if (e instanceof HandoffError) return e.message;
  const code = e instanceof Error ? e.message : "";
  if (code === "423")
    return "STOP: zapis pamięci jest zablokowany na tym urządzeniu. Wznów go w konsoli.";
  if (code === "409")
    return "Zapis odrzucony: pamięć na tym urządzeniu nie przeszła kontroli. Sprawdź konsolę.";
  if (code === "413") return "Dokument jest za duży.";
  if (code === "503")
    return "Pamięć tej przeglądarki nie jest gotowa. Wyłącz tryb prywatny i spróbuj ponownie.";
  return "Nie udało się zapisać pamięci. Spróbuj ponownie.";
}

function Receive() {
  const [view, setView] = useState<View>({ step: "loading" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [canShare, setCanShare] = useState(false);
  const current = useRef<Part | null>(null);

  useEffect(() => {
    if (!WEB) {
      setView({ step: "error", text: "Odbiór kodem QR działa w wersji internetowej NeurOSA." });
      return;
    }
    const show = async (parts: Part[], part: Part) => {
      if (parts.length < part.total)
        return setView({ step: "parts", have: parts.map((p) => p.index), total: part.total });
      try {
        const handoff = await decodeHandoff(parts);
        setView((v) => (v.step === "done" ? v : { step: "confirm", handoff, id: part.id }));
      } catch (e) {
        clearParts(window.localStorage, part.id);
        setView({ step: "error", text: errorText(e) });
      }
    };
    const read = () => {
      const part = parsePart(window.location.hash);
      if (!part) {
        if (!current.current)
          setView({
            step: "error",
            text: "Ten adres nie zawiera kompletnego kodu NeurOSA. Zeskanuj kod ponownie.",
          });
        return;
      }
      current.current = part;
      let parts = [part];
      try {
        parts = collectPart(window.localStorage, part, Date.now());
      } catch {
        if (part.total > 1)
          return setView({
            step: "error",
            text: "Przeglądarka nie pozwala zapisać części kodu. Wyłącz tryb prywatny.",
          });
      }
      // Treść nie zostaje w pasku adresu ani w historii.
      window.history.replaceState(window.history.state, "", window.location.pathname);
      void show(parts, part);
    };
    const sync = (e: StorageEvent) => {
      const p = current.current;
      if (p && e.newValue && e.key?.startsWith(`neurosa.qr.${p.id}.`))
        void show(readParts(window.localStorage, p.id, p.total), p);
    };
    read();
    window.addEventListener("hashchange", read);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("hashchange", read);
      window.removeEventListener("storage", sync);
    };
  }, []);

  async function save(handoff: Handoff, id: string) {
    setBusy(true);
    setMsg("");
    try {
      const { ids, created } = (await browserRequest("memory/receive", {
        docs: handoff.docs,
        confirm: true,
      })) as { ids: string[]; created: number };
      const { text } = (await browserRequest("memory/export", { ids })) as { text: string };
      clearParts(window.localStorage, id);
      try {
        setCanShare(
          navigator.canShare?.({ files: [new File([text], FILE, { type: "text/plain" })] }) ??
            false,
        );
      } catch {
        setCanShare(false);
      }
      setView({ step: "done", handoff, text, created });
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function share(text: string) {
    try {
      await navigator.share({ files: [new File([text], FILE, { type: "text/plain" })] });
      setMsg("Plik przekazany do wybranej aplikacji.");
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setMsg("Udostępnianie nie zadziałało. Pobierz plik i dołącz go w agencie.");
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <SiteNav />
      <main className="mx-auto grid max-w-xl gap-4 px-4 py-8 sm:py-14">
        {WEB && <StorageGate />}
        <Panel>
          {view.step === "loading" && <p role="status">Odczytuję kod…</p>}
          {view.step === "error" && (
            <>
              <PanelTitle kicker="Kod QR" title="Nie udało się odebrać pamięci">
                {view.text}
              </PanelTitle>
              <Link to="/" className={btnClass("outline")}>
                Strona główna
              </Link>
            </>
          )}
          {view.step === "parts" && (
            <>
              <PanelTitle kicker="Kod QR" title={`Odebrano ${view.have.length} z ${view.total}`}>
                Wróć do aparatu i zeskanuj pozostałe kody. Każdy otworzy tę stronę, a części złożą
                się same.
              </PanelTitle>
              <ol className="flex flex-wrap gap-2" aria-label="Części kodu">
                {Array.from({ length: view.total }, (_, i) => i + 1).map((n) => (
                  <li
                    key={n}
                    className={btnClass(
                      view.have.includes(n) ? "primary" : "outline",
                      "pointer-events-none min-w-11 px-3",
                    )}
                  >
                    {n}
                    <span className="sr-only">
                      {view.have.includes(n) ? " odebrany" : " brakuje"}
                    </span>
                  </li>
                ))}
              </ol>
            </>
          )}
          {view.step === "confirm" && (
            <>
              <PanelTitle kicker="Kod QR" title="Zapisać tę pamięć na telefonie?">
                Zapisz tylko, jeśli kod pochodzi z Twojej NeurOSA. Dane trafią do pamięci tej
                przeglądarki jako historia, nie jako potwierdzone fakty.
              </PanelTitle>
              <ul className="mb-4 space-y-2">
                {view.handoff.docs.map((d, i) => (
                  <li key={i} className="rounded-md border border-border p-3 text-sm">
                    <strong className="break-words">{d.title}</strong>
                    <p className="mt-1 line-clamp-3 break-words text-xs text-muted-foreground">
                      {d.content.slice(0, 300)}
                    </p>
                  </li>
                ))}
              </ul>
              <Btn
                className="w-full"
                disabled={busy}
                onClick={() => void save(view.handoff, view.id)}
              >
                {busy ? "Zapisuję…" : "Zapisz w NeurOSA"}
              </Btn>
            </>
          )}
          {view.step === "done" && (
            <Done view={view} canShare={canShare} onShare={share} onMessage={setMsg} />
          )}
          <p role="status" aria-live="polite" className="mt-3 text-sm text-primary empty:hidden">
            {msg}
          </p>
        </Panel>
      </main>
    </div>
  );
}

function Done({
  view,
  canShare,
  onShare,
  onMessage,
}: {
  view: Extract<View, { step: "done" }>;
  canShare: boolean;
  onShare: (text: string) => Promise<void>;
  onMessage: (text: string) => void;
}) {
  const agent = resolveAgent(view.handoff.agent);
  const open = (
    <a
      className={btnClass(canShare ? "outline" : "primary", "w-full")}
      href={agent.url}
      target="_blank"
      rel="noopener noreferrer"
    >
      <ExternalLink /> Otwórz: {agent.name}
    </a>
  );
  return (
    <>
      <PanelTitle kicker="Gotowe" title="Pamięć jest na tym urządzeniu">
        {view.created ? `Zapisano dokumentów: ${view.created}.` : "Te dokumenty były już zapisane."}{" "}
        Teraz przekaż plik swojemu agentowi.
      </PanelTitle>
      <div className="grid gap-3">
        {canShare && (
          <Btn className="w-full" onClick={() => void onShare(view.text)}>
            <Share2 /> Wyślij plik do aplikacji agenta
          </Btn>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Btn
            variant="outline"
            onClick={() =>
              void navigator.clipboard
                .writeText(view.text)
                .then(() => onMessage("Skopiowano. Wklej w rozmowie z agentem."))
                .catch(() => onMessage("Schowek niedostępny. Pobierz plik."))
            }
          >
            <ClipboardCopy /> Kopiuj treść
          </Btn>
          <Btn
            variant="outline"
            onClick={() => downloadText(view.text, FILE, "text/plain;charset=utf-8")}
          >
            <Download /> Pobierz plik
          </Btn>
        </div>
        {open}
        {!agent.known && (
          <p className="text-xs text-warning">
            Adres pochodzi z kodu QR: {agent.url}. Otwórz go tylko, jeśli go znasz.
          </p>
        )}
        <Link
          to="/"
          hash="memory-bridge"
          className="text-center text-sm text-muted-foreground underline"
        >
          Zobacz pamięć na tym urządzeniu
        </Link>
      </div>
    </>
  );
}
