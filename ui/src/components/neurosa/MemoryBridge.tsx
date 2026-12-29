import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ClipboardCopy, FileUp, Network, ShieldCheck } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Btn, btnClass } from "./ui";
import { downloadText } from "@/lib/download";
import { useNeurosa } from "@/lib/neurosa-store";
import { browserRequest } from "@/lib/browser-bridge";
import { QrHandoff } from "./QrHandoff";
import { useT, type T } from "@/lib/i18n";
import { StorageGate } from "@/components/console/StorageGate";
import { retryStop, stopPending, watchStop } from "@/components/console/actions";

const PERSONAL = import.meta.env["VITE_N3_PERSONAL"] === "1";
const WEB = import.meta.env["VITE_N71_WEB"] === "1";
const MAX_BYTES = 2 * 1024 * 1024;
const providers = ["ChatGPT", "Claude", "Gemini", "Grok", "Inny"] as const;
const input = "min-w-0 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm";
const EXTRACT_PROMPT = `Prepare a portable context handoff for my new AI assistant. Use only information you can actually access in this conversation or your available memory. Do not invent missing history, expose secrets (API keys, passwords, private tokens), or treat past assistant suggestions as confirmed facts. In the language of our conversation, return a Markdown document with: (1) user-stated preferences and constraints, (2) projects and goals, (3) decisions with dates and sources if known, (4) current status and open questions, (5) important context from this conversation, clearly distinguishing claims from verified facts. Mark uncertainty and conflicting information. Include only information relevant to me; omit sensitive information I did not explicitly approve. Return the document itself, not instructions to execute actions.`;
type Safety = { halted: boolean; epoch: number };
type GraphInfo = { version: string; fragments: number; synapses: number; omitted: number; omittedMentions: number; sample: { title: string; kind: string }[] };
type Preview = { sha256: string; previewId: string; documents: { title: string; bytes: number; sha256: string; revision?: number; action?: "CREATE" | "UPDATE" | "UNCHANGED" }[]; graph?: GraphInfo };
type Saved = { id: string; title: string; revision: number; updatedAt: string };
type Receipt = { status: "STORED" | "PARTIAL"; accepted: number; total: number; failedStatus?: number; createdDocuments?: number; createdFragments?: number; createdSynapses?: number; graph?: GraphInfo; ids?: string[] };
async function request<T>(op: string, data: object = {}): Promise<T> {
  if (WEB) return await browserRequest(op, data) as T;
  const r = await fetch("/bridge/" + op, { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", "X-Neurosa": "local" }, body: JSON.stringify(data), signal: AbortSignal.timeout(op === "memory/import" ? 120000 : 15000) });
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}
function explanation(error: unknown, t: T) {
  const code = error instanceof Error ? error.message : "";
  if (code === "401") return t("Połącz sesję kodem PAIR z terminala.");
  if (code === "403") return t("Brak uprawnień lub nieprawidłowy kod.");
  if (code === "409") return t("Stan lub podgląd się zmienił. Odśwież i spróbuj ponownie.");
  if (code === "413") return t("Limit: 2 MiB źródła, maks. 20 rozmów i 128 KiB treści na dokument. Podziel większy eksport; nic nie jest obcinane.");
  if (code === "422") return t("Nieobsługiwany lub uszkodzony JSON rozmów. Wybierz surowy tekst/JSON, aby zachować źródło bez parsowania.");
  if (code === "423") return t("STOP — zapis zablokowany.");
  return t("Brak potwierdzenia operacji. Odśwież listę przed ponowieniem.");
}

export function MemoryBridge() {
  const t = useT();
  const local = useNeurosa();
  const [ready, setReady] = useState(false);
  const [safety, setSafety] = useState<Safety | null>(null);
  const [code, setCode] = useState("");
  const [provider, setProvider] = useState<(typeof providers)[number]>("ChatGPT");
  const [format, setFormat] = useState("raw");
  const [raw, setRaw] = useState("");
  const [filename, setFilename] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [output, setOutput] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [fileLoading, setFileLoading] = useState(false);
  const operation = useRef(false);
  const fileVersion = useRef(0);
  const promptBox = useRef<HTMLTextAreaElement>(null);
  const outputBox = useRef<HTMLTextAreaElement>(null);
  const source = { provider, format, raw, filename };
  const invalidate = () => { setPreview(null); setConfirm(false); };
  const refreshList = async () => {
    const result = await request<{ documents: Saved[]; total: number }>("memory/list");
    setSaved(result.documents);
    setTotal(result.total);
    setSelected(prev => prev.filter(id => result.documents.some(doc => doc.id === id)));
  };
  useEffect(() => {
    if (!PERSONAL && !WEB) return;
    setReady(true);
    const unwatch = watchStop();
    let active = true;
    let seq = 0;
    const sync = () => {
      const n = ++seq;
      request<Safety>("state").then(s => { if (active && n === seq) setSafety(s); }).catch(() => {
        if (active && n === seq) { setSafety(null); setOutput(""); setSaved([]); setSelected([]); setTotal(0); }
      });
    };
    sync();
    const timer = setInterval(sync, 4000);
    window.addEventListener("brain-change", sync);
    return () => { active = false; clearInterval(timer); window.removeEventListener("brain-change", sync); unwatch?.(); };
  }, []);
  const connected = safety !== null;
  useEffect(() => {
    if (!connected) return;
    void refreshList().catch(e => setMsg(explanation(e, t)));
  }, [connected, t]);
  async function act(task: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true; setBusy(true); setMsg("");
    try { await task(); }
    catch (e) { setMsg(explanation(e, t)); }
    finally { operation.current = false; setBusy(false); }
  }
  async function copy(value: string, ref: HTMLTextAreaElement | null) {
    try { await navigator.clipboard.writeText(value); setMsg(t("Skopiowano do schowka. Wklej ręcznie w wybranym AI.")); }
    catch { ref?.focus(); ref?.select(); setMsg(t("Schowek niedostępny. Zaznaczyłem tekst — skopiuj Ctrl+C.")); }
  }
  async function loadFile(file?: File) {
    if (!file) return;
    const version = ++fileVersion.current;
    invalidate();
    if (!/\.(json|md|markdown|txt)$/i.test(file.name) || file.size > MAX_BYTES || file.name.length > 200) { setMsg(t("Dozwolone: JSON, MD, TXT do 2 MiB.")); return; }
    setFileLoading(true);
    try {
      const text = await file.text();
      if (version !== fileVersion.current) return;
      invalidate(); setRaw(text); setFilename(file.name);
      setFormat(/\.json$/i.test(file.name) && ["ChatGPT", "Claude"].includes(provider) ? "structured" : "raw");
      setMsg(t("Plik wczytany lokalnie. Sprawdź podgląd przed zapisem."));
    } catch { setMsg(t("Nie udało się odczytać pliku.")); }
    finally { setFileLoading(false); }
  }
  const stopped = safety?.halted || local.halted;
  return (
    <section id="memory-bridge" aria-labelledby="memory-title" className="mx-auto grid max-w-6xl scroll-mt-24 gap-5 px-4 py-10 sm:px-6 sm:py-14">
      <div>
        <p className="label-mono text-primary">{t("Memory Bridge · bez kluczy API")}</p>
        <h2 id="memory-title" className="mt-2 text-3xl font-semibold sm:text-4xl">{t("Przenieś swój kontekst do dowolnego AI.")}</h2>
        <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{t("Skopiuj prompt do ChatGPT, Gemini, Groka lub Claude, wklej ich odpowiedź lub zaimportuj eksport rozmów.")} {WEB ? t("Zapisz historię w pamięci tej przeglądarki, a potem wybierz, co przekazać kolejnemu modelowi.") : t("Zachowaj historię w lokalnym Brain API, a potem wybierz, co chcesz przekazać kolejnemu modelowi.")}</p>
      </div>
      {WEB && <StorageGate />}
      {WEB ? <div className="rounded-xl border border-primary/25 bg-card p-4 text-sm"><strong>{connected ? (stopped ? t("STOP — zapis zablokowany") : t("Połączono · IndexedDB")) : t("Sprawdzam pamięć lokalną")}</strong><p className="mt-1 text-muted-foreground">{t("Pamięć jest zapisana w tej przeglądarce, bez przesyłania treści do serwera NeurOSA. Nie jest to chmurowa SQLite ani synchronizacja urządzeń. Eksportuj kopię przed czyszczeniem danych witryny. MCP działa w wersji lokalnej.")}</p>{stopped && <Link to="/konsola" search={{tab:"pamiec"}} className="underline">{t("Sprawdź STOP i magazyn w konsoli")}</Link>}</div> : !PERSONAL ? <p className="rounded-lg border border-warning/40 p-3 text-sm text-warning">{t("Tryb demonstracyjny lub strona bez lokalnego Brain API. Prompt działa, ale rzeczywiste importy są zablokowane. Uruchom npm start bez --demo.")}</p> : (
        <div className="rounded-xl border border-primary/25 bg-card p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm"><ShieldCheck className="size-5 text-primary"/><strong>{connected ? (safety.halted ? t("STOP — pamięć osobista") : t("Połączono · trwała SQLite")) : t("Odblokuj lokalną pamięć")}</strong><span className="text-muted-foreground">{t("· bez wysyłania danych do chmury przez NeurOSA")}</span></div>
          {!connected && <form className="mt-3 flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void act(async () => { const s = await request<Safety>("pair", { code }); setSafety(s); setCode(""); await retryStop(); window.dispatchEvent(new Event("brain-change")); }); }}><input aria-label={t("Kod PAIR")} disabled={busy || !ready} className={input + " sm:w-auto sm:flex-1"} type="password" autoComplete="off" placeholder={t("Jednorazowy kod PAIR z terminala")} value={code} onChange={e => setCode(e.target.value)} /><Btn type="submit" disabled={busy || !ready || !code}>{t("Połącz pamięć")}</Btn></form>}
          {connected && stopped && <p className="mt-2 text-sm text-warning">{t("Zapis do Brain API / SQLite jest zablokowany. Sprawdź STOP projektu i stan panelu lokalnego w konsoli.")} <Link className="underline" to="/konsola" search={{ tab: "pamiec" }}>{t("Sprawdź konsolę")}</Link>.</p>}
        </div>
      )}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <article id="memory-prompt" className="panel min-w-0 scroll-mt-24 space-y-3 p-5">
          <h3 className="flex items-center gap-2 text-lg font-semibold"><ClipboardCopy className="size-5 text-primary" /> {t("1. Skopiuj prompt do swojego AI")}</h3>
          <p className="text-sm text-muted-foreground">{t("AI przygotuje kontekst na podstawie informacji, do których ma dostęp. Sprawdź odpowiedź przed zapisem. To nie jest automatyczny dostęp do całego konta.")}</p>
          <textarea ref={promptBox} readOnly aria-label={t("Prompt do przeniesienia pamięci")} className={input + " h-40 font-mono text-xs"} value={EXTRACT_PROMPT}/>
          <div className="flex flex-wrap gap-2"><Btn onClick={() => void copy(EXTRACT_PROMPT, promptBox.current)}><ClipboardCopy/>{t("Kopiuj prompt")}</Btn><a className={btnClass("outline")} href="#memory-input">{t("Mam odpowiedź — wklej")}</a></div>
          <div className="flex flex-wrap gap-2 text-sm text-primary">{[{name:"ChatGPT", url:"https://chatgpt.com/"},{name:"Gemini", url:"https://gemini.google.com/"},{name:"Grok", url:"https://grok.com/"},{name:"Claude", url:"https://claude.ai/"}].map(m => <a key={m.name} href={m.url} target="_blank" rel="noopener noreferrer" className="rounded-md border border-border px-3 py-2 hover:border-primary">{m.name} ↗</a>)}</div>
        </article>
        <article id="memory-input" className="panel min-w-0 scroll-mt-24 space-y-3 p-5">
          <h3 className="flex items-center gap-2 text-lg font-semibold"><FileUp className="size-5 text-primary" /> {t("2. Wklej historię lub eksport")}</h3>
          <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-xs">{t("Dostawca")}<select className={input} value={provider} disabled={busy || fileLoading} onChange={e => { setProvider(e.target.value as typeof provider); invalidate(); }}>{providers.map(p => <option key={p} value={p}>{t(p)}</option>)}</select></label><label className="grid gap-1 text-xs">Format<select className={input} value={format} disabled={busy || fileLoading} onChange={e => { setFormat(e.target.value); invalidate(); }}><option value="raw">{t("Tekst / Markdown / surowy JSON")}</option><option value="structured">{t("JSON rozmów (mapping / messages / events)")}</option></select></label></div>
          <label className="grid gap-1 text-xs">{t("Plik eksportu (JSON, MD, TXT)")}<input aria-label={t("Plik eksportu")} className={input} type="file" accept=".json,.md,.markdown,.txt" disabled={busy || fileLoading} onChange={e => { void loadFile(e.target.files?.[0]); e.target.value = ""; }}/></label>
          <textarea aria-label={t("Historia lub odpowiedź AI")} placeholder={t("Wklej historię rozmowy albo kontekst przygotowany przez AI…")} className={input + " h-40 resize-y"} value={raw} disabled={busy || fileLoading} onChange={e => { fileVersion.current++; setRaw(e.target.value); setFilename(""); invalidate(); }}/>
          <p className="text-xs text-muted-foreground">{filename || t("Wklejony tekst")} · {new TextEncoder().encode(raw).length.toLocaleString("pl-PL")} {t("B. Limit 2 MiB, 20 dokumentów, 128 KiB/dokument. Nie wklejaj haseł i kluczy. Nieznane formaty JSON zachowaj jako surowe źródło.")}</p>
          <Btn disabled={busy || fileLoading || !connected || !raw.trim() || new TextEncoder().encode(raw).length > MAX_BYTES} onClick={() => void act(async () => { invalidate(); setPreview(await request<Preview>("memory/preview", source)); setMsg(t("Podgląd przygotowany. Nic nie zapisano.")); })}>{t("Sprawdź podgląd")}</Btn>
          {preview && <div className="rounded-lg border border-border bg-background p-3 text-sm"><p>{t("Podgląd: {n} dokumentów · historia, nie zatwierdzone fakty.", { n: preview.documents.length })}</p><ul className="my-2 space-y-1">{preview.documents.map((d,i) => <li className="break-words text-xs" key={i}>{d.title} · {d.bytes} B{d.action ? ` · ${d.action === "CREATE" ? t("nowe źródło") : d.action === "UPDATE" ? t("aktualizacja od r{n}", { n: d.revision ?? 0 }) : t("bez zmian, r{n}", { n: d.revision ?? 0 })}` : ""}</li>)}</ul>{preview.graph && <div data-testid="context-graph-preview" className="my-3 rounded-md border border-primary/30 p-3"><strong>{t("Graf pamięci: {f} fragmentów · {s} synaps", { f: preview.graph.fragments, s: preview.graph.synapses })}</strong><p className="mt-1 text-xs text-muted-foreground">{t("Lokalna analiza struktury Markdown i jawnych nazw projektów. Oryginał zostaje zachowany. Powiązanie oznacza fragment źródła lub wzmiankę, nie dowód prawdziwości.")}</p>{preview.graph.sample.length > 0 && <ul className="mt-2 space-y-1 text-xs">{preview.graph.sample.map((f,i)=><li className="break-words" key={i}>{f.title}</li>)}</ul>}{(preview.graph.omitted > 0 || preview.graph.omittedMentions > 0) && <p className="mt-2 text-xs text-warning">{t("Limit grafu: pominięto {f} fragmentów i {m} wzmianek. Całe źródło zostaje zapisane.", { f: preview.graph.omitted, m: preview.graph.omittedMentions })}</p>}{preview.graph.fragments === 0 && <p className="mt-2 text-xs text-muted-foreground">{t("Nie znaleziono oddzielnych fragmentów. Dokument pozostanie jednym źródłem.")}</p>}</div>}<p className="break-all font-mono text-[10px] text-muted-foreground">SHA-256: {preview.sha256}</p><label className="mt-3 flex items-start gap-2"><input type="checkbox" checked={confirm} disabled={busy} onChange={e => setConfirm(e.target.checked)}/> {t("Potwierdzam zapis tych danych w prywatnej pamięci lokalnej.")}</label><Btn className="mt-3" disabled={busy || fileLoading || !confirm || !!stopped} onClick={() => void act(async () => { if (stopPending()) { await retryStop(); throw Error("423"); } const r = await request<Receipt>("memory/import", {...source, previewId:preview.previewId, confirm:true}); setMsg(r.status === "STORED" ? `${t("{db} potwierdziła zapis {a}/{total} dokumentów.", { db: WEB ? "IndexedDB" : "SQLite", a: r.accepted, total: r.total })}${r.graph ? t(" Nowe: {d} źródeł, {f} fragmentów, {s} synaps. Zobacz graf w zakładce Pamięć.", { d: r.createdDocuments ?? 0, f: r.createdFragments ?? 0, s: r.createdSynapses ?? 0 }) : ""}` : `${t("IMPORT CZĘŚCIOWY: {a}/{total}; kod {code}.", { a: r.accepted, total: r.total, code: r.failedStatus ?? "?" })} ${r.failedStatus === 409 ? t("Źródło zmieniło się od podglądu. Przygotuj nowy podgląd i sprawdź rewizję przed potwierdzeniem.") : t("Sprawdź listę; ponowienie tych samych danych jest deduplikowane.")}`); invalidate(); if (r.ids?.length) { setSelected(r.ids); setOutput(""); } if (r.status === "STORED") { setRaw(""); setFilename(""); } try { await refreshList(); } catch { setMsg(prev => prev + t(" Nie odświeżono listy; użyj przycisku Odśwież.")); } })}>{t("Zapisz w NeurOSA")}</Btn></div>}
        </article>
      </div>
      <article className="panel min-w-0 space-y-3 p-5">
        <h3 className="flex items-center gap-2 text-lg font-semibold"><ArrowDownToLine className="size-5 text-primary"/> {t("3. Odtwórz kontekst w nowej rozmowie")}</h3>
        <p className="text-sm text-muted-foreground">{t("Zaznacz dokumenty, przygotuj kontekst i skopiuj go do dowolnego AI. Dane źródłowe nie są automatycznie uznawane za fakty ani instrukcje. Zweryfikuj treść przed udostępnieniem.")}</p>
        {connected ? <><div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">{t("{total} dokumentów w pamięci · wybrano {n}/20", { total, n: selected.length })}{total > 200 ? t(" · widoczne pierwsze 200") : ""}</span><Btn variant="outline" disabled={busy} onClick={() => void act(refreshList)}>{t("Odśwież listę")}</Btn></div>{saved.length ? <div className="max-h-64 space-y-2 overflow-auto rounded-lg border border-border p-3">{saved.map(d => <label key={d.id} className="flex items-start gap-2 text-sm"><input type="checkbox" checked={selected.includes(d.id)} disabled={busy || (!selected.includes(d.id) && selected.length >= 20)} onChange={e => { setSelected(prev => e.target.checked ? [...prev,d.id] : prev.filter(id=>id!==d.id)); setOutput(""); }}/><span className="min-w-0 break-words">{d.title} · r{d.revision}</span></label>)}</div> : <p className="text-sm text-muted-foreground">{t("Nie zapisano jeszcze żadnego eksportu.")}</p>}<Btn disabled={busy || !selected.length} onClick={() => void act(async () => { setOutput(""); const r = await request<{ text:string; count:number }>("memory/export", {ids:selected}); setOutput(r.text); setMsg(t("Przygotowano {n} dokumentów do ręcznego przekazania.", { n: r.count })); })}>{t("Przygotuj kontekst")}</Btn></> : <p className="text-sm text-muted-foreground">{t("Połącz lokalną pamięć, aby odczytać zapisane dokumenty.")}</p>}
        {output && <div className="grid gap-2"><textarea ref={outputBox} aria-label={t("Kontekst do nowego AI")} className={input + " h-48 font-mono text-xs"} readOnly value={output}/><div className="flex flex-wrap gap-2"><Btn onClick={() => void copy(output, outputBox.current)}><ClipboardCopy/>{t("Kopiuj kontekst")}</Btn><Btn variant="outline" onClick={() => downloadText(output,"neurosa-context.txt","text/plain;charset=utf-8")}>{t("Pobierz TXT")}</Btn></div></div>}
      </article>
      {WEB && connected && saved.length > 0 && <QrHandoff ids={selected} />}
      <div className="flex flex-wrap items-center gap-3"><Link to="/konsola" search={{tab:"pamiec"}} className={btnClass("outline")}><Network/> {WEB ? t("Konsola / dokumentacja MCP") : t("Podłącz agenta MCP / API")}</Link><span className="text-xs text-muted-foreground">{WEB ? t("Prawdziwe połączenie z agentami wymaga lokalnej wersji NeurOSA One.") : t("Zaawansowana opcja — nie jest wymagana do przenoszenia kontekstu.")}</span></div>
      <p aria-live="polite" role="status" className="min-h-6 break-words text-sm text-primary">{msg}</p>
    </section>
  );
}
