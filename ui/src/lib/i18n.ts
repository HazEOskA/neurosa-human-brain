import { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from "react";

import { EN } from "./en";

export type Lang = "pl" | "en";
export type T = (text: string, vars?: Record<string, string | number>) => string;

const KEY = "neurosa-lang";
const listeners = new Set<() => void>();
let choice: Lang | null = null;

function read(): Lang {
  if (choice) return choice;
  try {
    choice = window.localStorage.getItem(KEY) === "en" ? "en" : "pl";
  } catch {
    choice = "pl";
  }
  return choice;
}

export function setLang(lang: Lang) {
  choice = lang;
  try {
    window.localStorage.setItem(KEY, lang);
  } catch {
    /* Bez magazynu wybór obowiązuje do zamknięcia karty. */
  }
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

/** Wybór użytkownika. Serwer zawsze renderuje polską wersję. */
export function useLang(): Lang {
  return useSyncExternalStore<Lang>(subscribe, read, () => "pl");
}

/** Język poddrzewa. Strony bez tłumaczenia nie podają wartości i zostają po polsku. */
export const LangContext = createContext<Lang | null>(null);

/** Język strony dla czytników ekranu i przeglądarki, przywracany po jej opuszczeniu. */
export function useDocumentLang(lang: Lang) {
  useEffect(() => {
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = "pl";
    };
  }, [lang]);
}

export function translate(lang: Lang, text: string, vars: Record<string, string | number> = {}) {
  const template = lang === "en" ? (EN[text] ?? text) : text;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => String(vars[name] ?? whole));
}

/** Kluczem jest polski tekst, np. t("Kod {n} z {total}", { n: 1, total: 3 }). */
export function useT(): T {
  const lang = useContext(LangContext) ?? "pl";
  return useCallback((text, vars) => translate(lang, text, vars), [lang]);
}
