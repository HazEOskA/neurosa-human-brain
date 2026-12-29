import { useEffect, useRef, useState } from "react";
import { QrCode } from "lucide-react";

import { btnClass } from "@/components/neurosa/ui";
import { useT } from "@/lib/i18n";

/**
 * Parowanie telefonu z NeurOSA kodem QR — pod mózgiem na landingu.
 * Kod mintuje wyłącznie komputer z bazą (pair-computer / Start-OSAProof, localhost);
 * z internetu nikt kodu nie wygeneruje, tokenu w QR nie ma. Fail-closed.
 * QR pokazuje się dopiero po kliknięciu przycisku.
 */
export function PairQr() {
  const t = useT();
  const [base, setBase] = useState("http://127.0.0.1:8790");
  const [qrSvg, setQrSvg] = useState("");
  const [code, setCode] = useState("");
  const [status, setText] = useState<Parameters<typeof t>>([
    "Otwórz tę stronę na komputerze z bazą NeurOSA i kliknij przycisk.",
  ]);
  const setStatus = (...text: Parameters<typeof t>) => setText(text);
  const [tone, setTone] = useState<"muted" | "ok" | "warn">("muted");
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const codeRef = useRef("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const saved = params.get("pair") || window.localStorage.getItem("neurosa-pair-base");
    if (saved) setBase(saved.replace(/\/+$/, ""));
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  async function poll() {
    const current = codeRef.current;
    if (!current) return;
    try {
      const r = await fetch(base + "/pair/status", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: current }),
      });
      const d = (await r.json()) as { claimed?: boolean; expired?: boolean };
      if (d.claimed) {
        setStatus("Gotowe — telefon połączony z NeurOSA. Możesz zamknąć tę stronę.");
        setTone("ok");
        codeRef.current = "";
        setCode("");
        return;
      }
      if (d.expired) {
        setStatus("Kod wygasł. Kliknij „Wygeneruj nowy kod QR”.");
        setTone("warn");
        codeRef.current = "";
        setCode("");
        return;
      }
    } catch {
      /* serwer parowania chwilowo niedostępny — próbujemy dalej */
    }
    timer.current = setTimeout(() => void poll(), 2000);
  }

  async function generate() {
    setBusy(true);
    try {
      const r = await fetch(base + "/pair/start", { method: "POST" });
      const d = (await r.json().catch(() => ({}))) as {
        code?: string;
        qrSvg?: string;
        expiresAt?: string;
        error?: string;
      };
      if (!r.ok || !d.code || !d.qrSvg)
        throw new Error(d.error || "Komputer odpowiedział błędem " + r.status);
      codeRef.current = d.code;
      setCode(d.code);
      setQrSvg(d.qrSvg);
      setStatus("Kod ważny do {time} — zeskanuj go telefonem.", {
        time: new Date(d.expiresAt ?? Date.now()).toLocaleTimeString("pl-PL"),
      });
      setTone("muted");
      void poll();
    } catch (e) {
      setStatus(
        "Nie dosięgam serwera parowania na komputerze ({base}). Odpal na PC Start-OSAProof / pair-computer i kliknij jeszcze raz. {error}",
        { base, error: e instanceof Error ? e.message : "" },
      );
      setTone("warn");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mt-4 w-full max-w-sm text-center">
      <p className="label-mono text-primary">{t("Parowanie telefonu")}</p>
      <button
        type="button"
        disabled={busy}
        onClick={() => void generate()}
        className={btnClass("primary", "mt-3 min-h-12 px-5 text-sm sm:px-6 sm:text-base")}
      >
        <QrCode />
        {busy ? t("Przygotowuję kod…") : qrSvg ? t("Wygeneruj nowy kod QR") : t("Wygeneruj kod QR")}
      </button>
      {qrSvg && (
        <div className="mx-auto mt-4 w-full max-w-[240px] rounded-xl bg-white p-3">
          <div
            className="w-full [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
        </div>
      )}
      {code && <p className="mt-3 font-mono text-sm font-semibold tracking-[0.3em]">{code}</p>}
      <p
        role="status"
        aria-live="polite"
        className={
          "mt-2 text-sm leading-relaxed " +
          (tone === "ok"
            ? "text-emerald-400"
            : tone === "warn"
              ? "text-amber-400"
              : "text-muted-foreground")
        }
      >
        {t(...status)}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        {t(
          "1. Kliknij „Wygeneruj kod QR”. 2. Zeskanuj kod telefonem (apka OSA Proof → Podpinki → MCP NeurOSA). 3. Gotowe — połączone. Kod ważny 10 minut, tokenu w QR nie ma.",
        )}
      </p>
      <details className="mt-3 text-left text-xs text-muted-foreground">
        <summary>{t("Dla deva: adres serwera parowania na komputerze")}</summary>
        <p className="mt-2">
          {t("Domyślnie")} <code>http://127.0.0.1:8790</code> (pair-computer / Start-OSAProof).
        </p>
        <input
          className="mt-2 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus-visible:border-primary focus-visible:outline-hidden"
          placeholder="http://127.0.0.1:8790"
          autoComplete="off"
          value={base}
          onChange={(e) => {
            const value = e.target.value.trim().replace(/\/+$/, "");
            setBase(value);
            if (value) window.localStorage.setItem("neurosa-pair-base", value);
          }}
        />
      </details>
    </div>
  );
}
