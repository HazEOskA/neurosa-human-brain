import { deflateSync, Inflate, strFromU8, strToU8 } from "fflate";
import { sha256Hex } from "./neurosa.ts";

// Silnik przekazania pamięci kodem QR. Czyste funkcje, bez sieci i bez DOM.
// Dane są we fragmencie adresu (#), którego przeglądarka nie wysyła do serwera.
// Fragment nie jest szyfrowany: kto zeskanuje kod, ten odczyta treść.
export const QR_PATH = "/odbierz";
/** Znaki danych w jednym kodzie. Większa wartość daje kod zbyt gęsty dla aparatu telefonu. */
export const PART_CHARS = 900;
export const MAX_PARTS = 12;
export const MAX_UNPACKED = 256 * 1024;
export const MAX_DOCS = 20;

export const AGENTS = [
  { id: "chatgpt", name: "ChatGPT", url: "https://chatgpt.com/" },
  { id: "claude", name: "Claude", url: "https://claude.ai/new" },
  { id: "gemini", name: "Gemini", url: "https://gemini.google.com/app" },
  { id: "grok", name: "Grok", url: "https://grok.com/" },
] as const;
const PROVIDERS = ["ChatGPT", "Claude", "Gemini", "Grok", "Inny"];

export type HandoffDoc = { provider: string; title: string; content: string };
/** Znany agent (id) albo własny adres HTTPS użytkownika. */
export type HandoffAgent = { id: string } | { url: string };
export type Handoff = { agent: HandoffAgent; docs: HandoffDoc[] };
export type Part = { id: string; index: number; total: number; data: string };

export class HandoffError extends Error {}
const fail = (message: string): never => {
  throw new HandoffError(message);
};
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64Url(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** Tylko HTTPS, bez danych logowania w adresie. Adres z obcego kodu jest niezaufany. */
export function agentUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return fail("Podaj pełny adres agenta, np. https://moj-agent.pl/");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.href.length > 300)
    return fail(
      "Adres agenta musi zaczynać się od https:// i mieć do 300 znaków, bez loginu i hasła.",
    );
  return url.href;
}

export function resolveAgent(agent: HandoffAgent): { name: string; url: string; known: boolean } {
  if ("id" in agent) {
    const found = AGENTS.find((a) => a.id === agent.id);
    return found
      ? { name: found.name, url: found.url, known: true }
      : fail("Kod wskazuje nieznanego agenta.");
  }
  const url = agentUrl(agent.url);
  return { name: new URL(url).host, url, known: false };
}

/** Wynik: gotowe adresy, po jednym na kod QR. */
export async function encodeHandoff(
  handoff: Handoff,
  origin: string,
): Promise<{ id: string; urls: string[] }> {
  if (!handoff.docs.length || handoff.docs.length > MAX_DOCS)
    return fail(`Wybierz od 1 do ${MAX_DOCS} dokumentów.`);
  resolveAgent(handoff.agent);
  const json = strToU8(
    JSON.stringify({
      v: 1,
      a: "id" in handoff.agent ? handoff.agent.id : agentUrl(handoff.agent.url),
      d: handoff.docs.map((d) => [d.provider, d.title, d.content]),
    }),
  );
  if (json.length > MAX_UNPACKED)
    return fail("Wybrane dokumenty są za duże na kody QR. Wybierz mniej albo pobierz plik.");
  const data = toBase64Url(deflateSync(json, { level: 9 }));
  const total = Math.ceil(data.length / PART_CHARS);
  if (total > MAX_PARTS)
    return fail(
      `Ten kontekst wymagałby ${total} kodów, a limit to ${MAX_PARTS}. Wybierz mniej dokumentów albo pobierz plik.`,
    );
  const id = (await sha256Hex(data)).slice(0, 16);
  const urls = Array.from(
    { length: total },
    (_, i) =>
      `${origin}${QR_PATH}#n1.${id}.${i + 1}.${total}.${data.slice(i * PART_CHARS, (i + 1) * PART_CHARS)}`,
  );
  return { id, urls };
}

export function parsePart(hash: string): Part | null {
  const m = /^#?n1\.([0-9a-f]{16})\.(\d{1,2})\.(\d{1,2})\.([A-Za-z0-9_-]+)$/.exec(hash);
  if (!m) return null;
  const index = Number(m[2]);
  const total = Number(m[3]);
  const data = m[4]!;
  if (total < 1 || total > MAX_PARTS || index < 1 || index > total || data.length > PART_CHARS)
    return null;
  return { id: m[1]!, index, total, data };
}

/** Rozpakowanie z twardym limitem, żeby mały kod nie rozwinął się w ogromne dane. */
function inflateLimited(bytes: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let done = false;
  const stream = new Inflate((chunk, final) => {
    size += chunk.length;
    if (size > MAX_UNPACKED) return fail("Dane w kodzie przekraczają limit.");
    chunks.push(chunk);
    done = final;
  });
  for (let i = 0; i < bytes.length; i += 512)
    stream.push(bytes.subarray(i, i + 512), i + 512 >= bytes.length);
  if (!done) return fail("Dane w kodzie są niekompletne.");
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export async function decodeHandoff(parts: readonly Part[]): Promise<Handoff> {
  const first = parts[0];
  if (!first || parts.some((p) => p.id !== first.id || p.total !== first.total))
    return fail("Części pochodzą z różnych kodów.");
  const ordered = [...parts].sort((a, b) => a.index - b.index);
  if (ordered.length !== first.total || ordered.some((p, i) => p.index !== i + 1))
    return fail("Brakuje części kodu.");
  const data = ordered.map((p) => p.data).join("");
  if ((await sha256Hex(data)).slice(0, 16) !== first.id)
    return fail("Suma kontrolna się nie zgadza. Zeskanuj kody ponownie.");
  let value: unknown;
  try {
    value = JSON.parse(strFromU8(inflateLimited(fromBase64Url(data))));
  } catch (e) {
    if (e instanceof HandoffError) throw e;
    return fail("Uszkodzone dane w kodzie QR.");
  }
  if (
    !isRecord(value) ||
    value["v"] !== 1 ||
    typeof value["a"] !== "string" ||
    !Array.isArray(value["d"])
  )
    return fail("Nieobsługiwana wersja kodu QR.");
  const list: unknown[] = value["d"];
  if (!list.length || list.length > MAX_DOCS)
    return fail("Nieprawidłowa liczba dokumentów w kodzie.");
  const docs = list.map((d): HandoffDoc => {
    if (!Array.isArray(d) || d.length !== 3 || !d.every((x) => typeof x === "string"))
      return fail("Nieprawidłowy dokument w kodzie.");
    const [provider, title, content] = d as [string, string, string];
    if (!PROVIDERS.includes(provider) || !title.trim() || title.length > 500 || !content.trim())
      return fail("Nieprawidłowy dokument w kodzie.");
    return { provider, title, content };
  });
  const a = value["a"];
  const agent: HandoffAgent = a.includes(":") ? { url: a } : { id: a };
  resolveAgent(agent);
  return { agent, docs };
}

/** Dokument z kodu jako zwykłe źródło importu; te same dane dają ten sam identyfikator co na nadawcy. */
export function docSource(d: HandoffDoc) {
  let filename = d.title.slice(0, 200);
  if (/\.json$/i.test(filename)) {
    try {
      JSON.parse(d.content);
    } catch {
      filename = filename.slice(0, 190) + " (tekst)";
    }
  }
  return { provider: d.provider, format: "raw", filename, raw: d.content };
}

/* ── Części zebrane na urządzeniu odbiorcy (telefon otwiera każdy kod w nowej karcie) ── */
const PREFIX = "neurosa.qr.";
const MAX_AGE = 60 * 60 * 1000;
type Box = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export function collectPart(box: Box, part: Part, now: number): Part[] {
  for (const key of Array.from({ length: box.length }, (_, i) => box.key(i))) {
    if (!key?.startsWith(PREFIX)) continue;
    let at = 0;
    try {
      at = Number((JSON.parse(box.getItem(key) ?? "") as { at?: unknown }).at) || 0;
    } catch {
      /* uszkodzony wpis usuwamy niżej */
    }
    if (now - at > MAX_AGE) box.removeItem(key);
  }
  box.setItem(
    `${PREFIX}${part.id}.${part.index}`,
    JSON.stringify({ at: now, total: part.total, data: part.data }),
  );
  return readParts(box, part.id, part.total);
}

export function readParts(box: Box, id: string, total: number): Part[] {
  const found: Part[] = [];
  for (let index = 1; index <= total; index++) {
    try {
      const v = JSON.parse(box.getItem(`${PREFIX}${id}.${index}`) ?? "null") as {
        total?: unknown;
        data?: unknown;
      } | null;
      if (v && v.total === total && typeof v.data === "string")
        found.push({ id, index, total, data: v.data });
    } catch {
      /* brak części */
    }
  }
  return found;
}

export function clearParts(box: Box, id: string) {
  for (let i = 1; i <= MAX_PARTS; i++) box.removeItem(`${PREFIX}${id}.${i}`);
}
