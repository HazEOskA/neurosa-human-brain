import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, QrCode } from "lucide-react";

import { browserRequest } from "@/lib/browser-bridge";
import { downloadText } from "@/lib/download";
import {
  AGENTS,
  encodeHandoff,
  HandoffError,
  type HandoffAgent,
  type HandoffDoc,
} from "@/lib/qr-handoff";
import { useT } from "@/lib/i18n";
import { Btn, fieldClass } from "./ui";

const LOOPBACK = /^(localhost|127\.|\[::1\])/;

/** Krok 4: wybrane dokumenty z IndexedDB jako kod QR (lub kilka) dla drugiego urządzenia. */
export function QrHandoff({ ids }: { ids: string[] }) {
  const t = useT();
  const [agent, setAgent] = useState("chatgpt");
  const [custom, setCustom] = useState("");
  const [urls, setUrls] = useState<string[]>([]);
  const [at, setAt] = useState(0);
  const [image, setImage] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const key = ids.join();

  // Zmiana wyboru lub agenta unieważnia pokazany kod.
  useEffect(() => {
    version.current++;
    setUrls([]);
    setImage("");
    setAt(0);
    setMsg("");
  }, [key, agent, custom]);

  useEffect(() => {
    const url = urls[at];
    if (!url) return;
    let active = true;
    void import("qrcode")
      .then((qr) => qr.toDataURL(url, { errorCorrectionLevel: "M", margin: 4, width: 720 }))
      .then((data) => active && setImage(data))
      .catch(() => active && setMsg("Nie udało się narysować kodu QR."));
    return () => {
      active = false;
    };
  }, [urls, at]);

  async function generate() {
    const n = ++version.current;
    setBusy(true);
    setMsg("");
    try {
      const { docs } = (await browserRequest("memory/handoff", { ids })) as { docs: HandoffDoc[] };
      const target: HandoffAgent = agent === "custom" ? { url: custom } : { id: agent };
      const result = await encodeHandoff({ agent: target, docs }, window.location.origin);
      if (n !== version.current) return;
      setAt(0);
      setUrls(result.urls);
    } catch (e) {
      if (n === version.current)
        setMsg(
          e instanceof HandoffError
            ? e.message
            : "Nie udało się odczytać wybranych dokumentów. Odśwież listę.",
        );
    } finally {
      setBusy(false);
    }
  }
  async function file() {
    try {
      const { text } = (await browserRequest("memory/export", { ids })) as { text: string };
      downloadText(text, "neurosa-context.txt", "text/plain;charset=utf-8");
    } catch {
      setMsg("Nie udało się przygotować pliku.");
    }
  }

  return (
    <article id="memory-qr" className="panel min-w-0 scroll-mt-24 space-y-3 p-5">
      <h3 className="flex items-center gap-2 text-lg font-semibold">
        <QrCode className="size-5 text-primary" />{" "}
        {t("4. Przenieś pamięć na telefon i do swojego agenta")}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t(
          "Zeskanuj kod aparatem telefonu. NeurOSA zapisze wybrane dokumenty w przeglądarce telefonu, przygotuje z nich plik i zaprowadzi do wybranego agenta.",
        )}{" "}
        {t("Wybrano dokumentów: {n}.", { n: ids.length })}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-xs">
          {t("Twój agent")}
          <select
            className={fieldClass}
            value={agent}
            disabled={busy}
            onChange={(e) => setAgent(e.target.value)}
          >
            {AGENTS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            <option value="custom">{t("Własny agent (adres)")}</option>
          </select>
        </label>
        {agent === "custom" && (
          <label className="grid gap-1 text-xs">
            {t("Adres agenta")}
            <input
              className={fieldClass}
              type="url"
              inputMode="url"
              placeholder="https://"
              value={custom}
              disabled={busy}
              onChange={(e) => setCustom(e.target.value)}
            />
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Btn
          disabled={busy || !ids.length || (agent === "custom" && !custom.trim())}
          onClick={() => void generate()}
        >
          <QrCode /> {t("Wygeneruj kod QR")}
        </Btn>
        <Btn variant="outline" disabled={busy || !ids.length} onClick={() => void file()}>
          <Download /> {t("Pobierz plik")}
        </Btn>
      </div>
      {!ids.length && (
        <p className="text-sm text-muted-foreground">
          {t("Zaznacz dokumenty w kroku 3, aby wygenerować kod.")}
        </p>
      )}
      {urls.length > 0 && (
        <div className="grid justify-items-center gap-3 rounded-lg border border-border bg-background p-4">
          {typeof window !== "undefined" && LOOPBACK.test(window.location.host) && (
            <p className="text-sm text-warning">
              {t("Ta strona działa pod adresem lokalnym. Telefon nie otworzy tego kodu.")}
            </p>
          )}
          {image && (
            <img
              src={image}
              data-testid="qr-image"
              alt={t("Kod QR {n} z {total}", { n: at + 1, total: urls.length })}
              className="aspect-square w-full max-w-sm rounded-md bg-white"
            />
          )}
          {urls.length > 1 && (
            <>
              <div className="flex items-center gap-3">
                <Btn
                  variant="outline"
                  aria-label={t("Poprzedni kod")}
                  disabled={at === 0}
                  onClick={() => setAt(at - 1)}
                >
                  <ChevronLeft />
                </Btn>
                <strong data-testid="qr-count" className="font-mono text-sm">
                  {t("Kod {n} z {total}", { n: at + 1, total: urls.length })}
                </strong>
                <Btn
                  variant="outline"
                  aria-label={t("Następny kod")}
                  disabled={at === urls.length - 1}
                  onClick={() => setAt(at + 1)}
                >
                  <ChevronRight />
                </Btn>
              </div>
              <p className="text-center text-sm text-muted-foreground">
                {t("Zeskanuj wszystkie kody po kolei. Telefon sam złoży je w całość.")}
              </p>
            </>
          )}
          <p className="text-center text-xs text-warning">
            {t(
              "Kod zawiera treść dokumentów i nie jest szyfrowany. Kto go zeskanuje lub sfotografuje, ten ją odczyta.",
            )}
          </p>
        </div>
      )}
      <p role="status" aria-live="polite" className="text-sm text-warning empty:hidden">
        {t(msg)}
      </p>
    </article>
  );
}
