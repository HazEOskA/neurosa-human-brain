import { useEffect, useRef, useState } from "react";
import { QrCode } from "lucide-react";

/**
 * Parowanie telefonu z NeurOSA kodem QR — pod mózgiem na landingu.
 * Kod mintuje wyłącznie komputer z bazą (pair-computer / Start-OSAProof, localhost);
 * z internetu nikt kodu nie wygeneruje, tokenu w QR nie ma. Fail-closed.
 */
export function PairQr() {
  const [base, setBase] = useState("http://127.0.0.1:8790");
  const [qrSvg, setQrSvg] = useState("");
  const [code, setCode] = useState("");
  const [status, setStatus] = useState(
    "Otwórz tę stronę na komputerze z bazą NeurOSA i kliknij przycisk.",
  );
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
      setStatus(
        "Kod ważny do " +
          new Date(d.expiresAt ?? Date.now()).toLocaleTimeString("pl-PL") +
          " — zeskanuj go telefonem.",
      );
      setTone("muted");
      void poll();
    } catch (e) {
      setStatus(
        "Nie dosięgam serwera parowania na komputerze (" +
          base +
          "). Odpal na PC Start-OSAProof / pair-computer i kliknij jeszcze raz. " +
          (e instanceof Error ? e.message : ""),
      );
      setTone("warn");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mt-6 w-full max-w-xl text-center">
      <button
        type="button"
        disabled={busy}
        onClick={() => void generate()}
        className="block w-full rounded-full bg-primary px-10 py-8 text-3xl font-black leading-tight text-primary-foreground shadow-[0_18px_50px_rgba(124,92,255,.45)] transition hover:brightness-110 disabled:opacity-45 sm:text-4xl"
      >
        <QrCode className="mr-2 inline size-9 align-[-4px]" />
        {busy ? "Przygotowuję kod…" : qrSvg ? "Wygeneruj nowy kod QR" : "Wygeneruj kod QR"}
      </button>
      <div className="mx-auto mt-6 grid min-h-72 max-w-sm place-items-center rounded-3xl bg-white p-4">
        {qrSvg ? (
          <div
            className="w-full [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
        ) : (
          <p className="p-6 text-xl font-extrabold leading-snug text-neutral-800">
            Kod QR pojawi się tutaj
            <br />
            po kliknięciu wielkiego przycisku ↑
          </p>
        )}
      </div>
      {code && <p className="mt-3 text-3xl font-black tracking-[5px]">{code}</p>}
      <p
        role="status"
        aria-live="polite"
        className={
          "mt-2 min-h-6 text-sm font-bold " +
          (tone === "ok"
            ? "text-emerald-400"
            : tone === "warn"
              ? "text-amber-400"
              : "text-muted-foreground")
        }
      >
        {status}
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        1. Kliknij „Wygeneruj kod QR”. 2. Zeskanuj kod telefonem (apka OSA Proof → Podpinki → MCP
        NeurOSA). 3. Gotowe — połączone. Kod ważny 10 minut, tokenu w QR nie ma.
      </p>
      <details className="mt-4 text-left text-sm text-muted-foreground">
        <summary>Dla deva: adres serwera parowania na komputerze</summary>
        <p className="mt-2">
          Domyślnie <code>http://127.0.0.1:8790</code> (pair-computer / Start-OSAProof).
        </p>
        <input
          className="mt-2 w-full rounded-xl border border-border bg-background px-3 py-2"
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
