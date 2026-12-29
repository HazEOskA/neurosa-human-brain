import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { EN } from "@/lib/en";
import { LangContext, setLang, translate, useLang, useT } from "@/lib/i18n";

const FILES = [
  "routes/index.tsx",
  "components/neurosa/SiteNav.tsx",
  "components/neurosa/PairQr.tsx",
  "components/neurosa/ParticleBrain.tsx",
  "components/neurosa/QrHandoff.tsx",
  "components/neurosa/MemoryBridge.tsx",
  "components/neurosa/SessionDemo.tsx",
];
const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

afterEach(() => act(() => setLang("pl")));

describe("PL/EN", () => {
  it.each(FILES)("%s: każdy tekst w t() ma tłumaczenie", (file) => {
    const source = readFileSync(resolve(__dirname, "..", file), "utf8");
    const keys = [...source.matchAll(/\bt\(\s*("(?:[^"\\]|\\.)*")/g)].map(
      (m) => JSON.parse(m[1]!) as string,
    );
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((key) => !EN[key])).toEqual([]);
  });

  it("zachowuje zmienne w każdym tłumaczeniu", () => {
    for (const [pl, en] of Object.entries(EN)) expect(placeholders(en)).toEqual(placeholders(pl));
  });

  it("podstawia zmienne dosłownie", () => {
    expect(translate("en", "Kod {n} z {total}", { n: 1, total: 3 })).toBe("Code 1 of 3");
    expect(translate("pl", "Kod {n} z {total}", { n: "$&", total: 3 })).toBe("Kod $& z 3");
  });

  it("zapamiętuje wybór i nie tłumaczy stron bez kontekstu", () => {
    act(() => setLang("en"));
    expect(window.localStorage.getItem("neurosa-lang")).toBe("en");
    expect(renderHook(() => useLang()).result.current).toBe("en");
    expect(renderHook(() => useT()).result.current("Integracje")).toBe("Integracje");
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <LangContext value="en">{children}</LangContext>
    );
    expect(renderHook(() => useT(), { wrapper }).result.current("Integracje")).toBe("Integrations");
  });
});
