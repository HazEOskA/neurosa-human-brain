import { describe, expect, it } from "vitest";

import {
  appendProof,
  audit,
  buildVault,
  checkImportSizes,
  classifyGate,
  emptyState,
  extractWikilinks,
  GENESIS_HASH,
  IMPORT_LIMITS,
  importObsidian,
  parseNotes,
  proofInput,
  resolveDecision,
  runSession1,
  runSession2,
  setHalted,
  sha256Hex,
  splitPasted,
  submitTask,
  tamperTest,
  utf8Bytes,
  verifyChain,
} from "@/lib/neurosa";

const NOW = "2026-12-14T12:00:00.000Z";
const task = (content: string, action: "WYKONANIE" | "ZAPIS_PAMIECI" = "WYKONANIE") => ({
  session: 1,
  role: "agent_sprzedazy",
  actor: "Agent sprzedaży",
  title: "Zadanie",
  content,
  action,
});

describe("Gate Zero", () => {
  it("puszcza research, audyt READ_ONLY, drafty i benchmarki na ZIELONEJ", () => {
    for (const text of ["Research rynku", "Audyt READ_ONLY logów", "Draft notatki", "Benchmark modeli"]) {
      const v = classifyGate(text);
      expect(v.gate).toBe("ZIELONA");
      expect(v.auto).toBe(true);
    }
  });

  it("wymaga Słowa Osy dla maila, oferty, wdrożenia, publikacji, pilotażu i kodu na branchu", () => {
    for (const text of ["Wyślij gotowy mail", "Oferta dla klienta", "Wdrożenie u klienta", "Publikacja posta", "Start pilotażu", "Kod na branchu feature"]) {
      const v = classifyGate(text);
      expect(v.gate).toBe("ZOLTA");
      expect(v.requiresApproval).toBe(true);
    }
  });

  it("twardo blokuje operacje destrukcyjne na CZERWONEJ", () => {
    for (const text of ["DROP TABLE users", "DELETE FROM orders", "rm -rf /var", "Przelew produkcyjny 10 000", "auto-deploy prod"]) {
      const v = classifyGate(text);
      expect(v.gate).toBe("CZERWONA");
      expect(v.blocked).toBe(true);
    }
  });

  it("rozpoznaje rm z flagą rekurencyjną tak samo jak dawna reguła", () => {
    const old = /\brm\s+-[a-z]*r[a-z]*f?\b|\brm\s+-fr\b/;
    const cases = [
      "rm -rf /var", "rm -fr /", "rm -r katalog", "rm   -Rf x", "rm\t-vrf x", "sudo rm -rf", "rm -rm -x",
      "rm -f plik", "rm -rf1", "rm -r_x", "farm -rf", "rm-rf", "rm - rf", "rm -", "rm", "rm -x1 rm -r", "rm -rm1 -r",
    ];
    for (const text of cases) {
      const expected = old.test(text.toLowerCase());
      expect(classifyGate(text).reasons.includes("rm -rf"), text).toBe(expected);
    }
    expect(classifyGate("rm -rf /var").reasons).toContain("rm -rf");
    expect(classifyGate("rm -f plik").reasons).not.toContain("rm -rf");
  });

  it("długi spreparowany tekst nie blokuje sprawdzania bramki", () => {
    const started = performance.now();
    const v = classifyGate("rm -" + "r".repeat(400_000) + "1");
    expect(performance.now() - started).toBeLessThan(1000);
    expect(v.reasons).not.toContain("rm -rf");
  });

  it("czerwone słowo wygrywa z zielonym i żółtym", () => {
    expect(classifyGate("Research i draft maila, potem DROP TABLE").gate).toBe("CZERWONA");
  });

  it("nierozpoznane wykonanie nie dostaje fałszywego PASS", async () => {
    const res = await submitTask(emptyState(), task("Zrób coś ważnego"), NOW);
    expect(res.status).toBe("BLOCKED");
    expect(res.state.neurons).toHaveLength(0);
  });

  it("CZERWONEJ nie da się wykonać ani zatwierdzić", async () => {
    const res = await submitTask(emptyState(), task("DROP TABLE klienci"), NOW);
    expect(res.status).toBe("BLOCKED");
    expect(res.decision?.status).toBe("BLOCKED");
    const forced = await resolveDecision(res.state, res.decision?.id ?? "", true, NOW);
    expect(forced.status).toBe("BLOCKED");
    expect(forced.state.neurons).toHaveLength(0);
  });

  it("ŻÓŁTA czeka na człowieka: zatwierdzenie zapisuje, STOP nie zapisuje nic", async () => {
    const pending = await submitTask(emptyState(), task("Wyślij ofertę"), NOW);
    expect(pending.state.neurons).toHaveLength(0);
    const id = pending.decision?.id ?? "";
    const rejected = await resolveDecision(pending.state, id, false, NOW);
    expect(rejected.state.neurons).toHaveLength(0);
    const approved = await resolveDecision(pending.state, id, true, NOW);
    expect(approved.status).toBe("PASS");
    expect(approved.state.neurons).toHaveLength(1);
  });

  it("STOP człowieka zatrzymuje wszystkich agentów", async () => {
    const halted = (await setHalted(emptyState(), true, NOW)).state;
    expect((await submitTask(halted, task("Research rynku"), NOW)).status).toBe("BLOCKED");
    expect((await runSession1(halted, NOW)).status).toBe("BLOCKED");
    expect((await runSession2(halted, true, NOW)).status).toBe("BLOCKED");
  });
});

describe("Łańcuch OSA Proof", () => {
  it("pierwszy wpis startuje od GENESIS i liczy SHA-256 z ustalonego wzoru", async () => {
    const [p] = await appendProof([], { payload: { a: 1 }, gate: "ZIELONA", actor: "test", created_at: NOW });
    expect(p?.prev_hash).toBe(GENESIS_HASH);
    expect(proofInput(p!)).toBe(`${GENESIS_HASH}|${NOW}|ZIELONA|test|{"a":1}`);
    expect(p?.sha256).toBe(await sha256Hex(`${GENESIS_HASH}|${NOW}|ZIELONA|test|{"a":1}`));
  });

  it("pusty łańcuch to UNKNOWN, nie PASS", async () => {
    expect((await verifyChain([])).status).toBe("UNKNOWN");
  });

  it("tampering payloadu i hasha daje FAIL, a oryginał zostaje nienaruszony", async () => {
    const s1 = await runSession1(emptyState(), NOW);
    const s2 = await runSession2(s1.state, true, NOW);
    const snapshot = JSON.stringify(s2.state.proofs);
    for (const mode of ["payload", "hash"] as const) {
      const t = await tamperTest(s2.state.proofs, mode);
      expect(t.tampered.status).toBe("FAIL");
      expect(t.original.status).toBe("PASS");
    }
    expect(JSON.stringify(s2.state.proofs)).toBe(snapshot);
  });

  it("neuron bez dowodu ma status UNKNOWN, a podmieniony FAIL", async () => {
    const s1 = await runSession1(emptyState(), NOW);
    const n = s1.state.neurons[0]!;
    expect((await audit(s1.state)).statuses[n.id]).toBe("PASS");
    const noProof = { ...s1.state, proofs: [] };
    expect((await audit(noProof)).statuses[n.id]).toBe("UNKNOWN");
    const edited = { ...s1.state, neurons: [{ ...n, content: "Klient zatwierdził 200 kont." }] };
    expect((await audit(edited)).statuses[n.id]).toBe("FAIL");
  });
});

describe("Symulator dwóch sesji", () => {
  it("sesja 2 odnajduje zapis z sesji 1 i tworzy synapsę wynika_z_pamieci", async () => {
    const s1 = await runSession1(emptyState(), NOW);
    expect(s1.state.neurons[0]?.content).toBe("Klient zatwierdził pilotaż na 20 kont. Start w poniedziałek.");
    const s2 = await runSession2(s1.state, true, NOW);
    expect(s2.status).toBe("PASS");
    expect(s2.answer).toBe("Przygotuj 20 kont na poniedziałek. Liczbę i termin potwierdza zapis z rozmowy z klientem.");
    const plan = s2.state.neurons.find((n) => n.id === s2.neuron_id);
    expect(plan?.title).toBe("Plan wdrożenia: 20 kont na poniedziałek");
    expect(s2.state.synapses).toContainEqual(
      expect.objectContaining({ src_id: plan?.id, dst_id: s1.neuron_id, relation: "wynika_z_pamieci" }),
    );
    expect((await verifyChain(s2.state.proofs)).status).toBe("PASS");
  });

  it("bez pamięci albo bez zapisu z sesji 1 agent zwraca UNKNOWN", async () => {
    const s1 = await runSession1(emptyState(), NOW);
    expect((await runSession2(s1.state, false, NOW)).status).toBe("UNKNOWN");
    const cold = await runSession2(emptyState(), true, NOW);
    expect(cold.status).toBe("UNKNOWN");
    expect(cold.state.neurons).toHaveLength(0);
  });

  it("ponowne uruchomienie sesji nie dubluje neuronów", async () => {
    let s = (await runSession1(emptyState(), NOW)).state;
    s = (await runSession1(s, NOW)).state;
    s = (await runSession2(s, true, NOW)).state;
    s = (await runSession2(s, true, NOW)).state;
    expect(s.neurons).toHaveLength(2);
  });
});

describe("Obsidian", () => {
  it("dzieli znaczniki notatek i zachowuje treść oraz zwykły nagłówek", () => {
    expect(splitPasted("===  Klient.md  === \t\r\nUstalenia.\r\n=== Plan.md ===\r\nSzkic.")).toEqual([
      { name: "Klient.md", text: "Ustalenia.\n" },
      { name: "Plan.md", text: "Szkic.\n" },
    ]);
    expect(splitPasted("# Klient\nUstalenia.")).toEqual([{ name: "Klient.md", text: "# Klient\nUstalenia." }]);
    expect(splitPasted(" \n\t")).toEqual([]);
  });

  it("nie blokuje importu długą linią ze spacjami i niedomkniętym znacznikiem", () => {
    const text = `=== x${" ".repeat(1_000_000)}!`;
    const started = performance.now();
    expect(splitPasted(text)).toEqual([{ name: "Notatka wklejona.md", text }]);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("rozpoznaje długi poprawny znacznik bez utraty następnej notatki", () => {
    const text = `=== Klient.md${" ".repeat(100_000)}===\nUstalenia.\n=== Plan.md ===\nSzkic.`;
    expect(splitPasted(text)).toEqual([
      { name: "Klient.md", text: "Ustalenia.\n" },
      { name: "Plan.md", text: "Szkic.\n" },
    ]);
  });

  it("import zamienia notatki na neurony, a wikilinki na synapsy; eksport oddaje frontmatter i graf", async () => {
    const res = await importObsidian(
      emptyState(),
      [
        { name: "Klient.md", text: "---\ntag: x\n---\nNotatka o kliencie. Zobacz [[Plan|plan]]." },
        { name: "Plan.md", text: "Szkic planu." },
      ],
      NOW,
    );
    expect(res.neurons).toBe(2);
    expect(res.synapses).toBe(1);
    const vault = buildVault(res.state);
    expect(vault[0]?.path).toBe("index.md");
    expect(vault[0]?.content).toContain("```mermaid");
    const klient = vault.find((f) => f.path.startsWith("Klient"));
    expect(klient?.content).toMatch(/^---\nid: [0-9a-f]{8}\nsession: 0\nrole: obsidian\ngate: ZIELONA\ncreated_at: .+\nhash: [0-9a-f]{64}\n---/);
    expect(klient?.content).toContain("[[Plan ");
  });
});

describe("Wikilinki", () => {
  // Wzorzec sprzed naprawy — tylko jako wyrocznia zgodności na krótkich tekstach.
  const legacy = (body: string) =>
    [...body.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)].map((m) => m[1] ?? "");

  it("odczytuje cel, nagłówek, alias, polskie znaki i emoji", () => {
    expect(extractWikilinks("[[Plan]] [[Zażółć gęślą jaźń#Etap 1]] [[Klient|klienta]] [[Mózg 🧠#a|b]]")).toEqual([
      "Plan",
      "Zażółć gęślą jaźń",
      "Klient",
      "Mózg 🧠",
    ]);
    expect(extractWikilinks("a [[A]][[B]] b [[C|x]]")).toEqual(["A", "B", "C"]);
  });

  it("pomija niepoprawne linki i nie gubi poprawnego za nimi", () => {
    for (const bad of ["[[]]", "[[#x]]", "[[|x]]", "[[Plan]", "[[Plan", "[Plan]]", "[[Plan|a|b]x]]", "[[a#b#c|d"]) {
      expect(extractWikilinks(bad)).toEqual([]);
      expect(extractWikilinks(`${bad} i [[Plan]]`)).toEqual(legacy(`${bad} i [[Plan]]`));
    }
    expect(extractWikilinks("[[Plan] oraz [[Klient]]")).toEqual(legacy("[[Plan] oraz [[Klient]]"));
    expect(extractWikilinks("[[[[Plan]]")).toEqual(["[[Plan"]);
  });

  it("daje ten sam wynik co poprzedni wzorzec na 30 000 losowych tekstów", () => {
    let seed = 20261217;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const alphabet = ["[", "[", "[", "]", "]", "]", "|", "#", "a", "ł", "🧠", " ", "\n", "[[", "]]"];
    for (let i = 0; i < 30_000; i++) {
      let text = "";
      const len = 1 + Math.floor(rnd() * 30);
      for (let j = 0; j < len; j++) text += alphabet[Math.floor(rnd() * alphabet.length)];
      expect(extractWikilinks(text), JSON.stringify(text)).toEqual(legacy(text));
    }
  });

  it("skaluje się liniowo na tekstach, które blokowały poprzedni wzorzec", () => {
    const n = 1_000_000;
    for (const text of ["[".repeat(n), "[[a#".repeat(n / 4), "[[a|".repeat(n / 4), `${"[[a#".repeat(n / 4)}]]`]) {
      const started = performance.now();
      extractWikilinks(text);
      expect(performance.now() - started).toBeLessThan(1000);
    }
    expect(extractWikilinks("[[a]]".repeat(100_000))).toHaveLength(100_000);
  });

  it("parseNotes zachowuje unikalne cele i liczy wszystkie wystąpienia", () => {
    const [note] = parseNotes([{ name: "A.md", text: "[[Plan]] [[Plan|p]] [[ Klient ]]" }]);
    expect(note?.links).toEqual(["Plan", "Klient"]);
    expect(note?.linkCount).toBe(3);
  });
});

describe("Limity importu", () => {
  const MIB = 1024 * 1024;

  it("konfiguracja jest jedna i mieści się w pamięci przeglądarki", () => {
    expect(IMPORT_LIMITS).toEqual({ maxNoteBytes: MIB, maxImportBytes: 2 * MIB, maxNotes: 200, maxWikilinks: 5000 });
    // localStorage w Chromium: 5 242 880 jednostek UTF-16 na domenę.
    expect(IMPORT_LIMITS.maxImportBytes).toBeLessThan(5_242_880 / 2);
    expect(IMPORT_LIMITS.maxNoteBytes).toBeLessThanOrEqual(IMPORT_LIMITS.maxImportBytes);
  });

  it("liczy rozmiar w bajtach UTF-8, nie w znakach", () => {
    for (const text of ["", "abc", "zażółć gęślą jaźń", "🧠", "a🧠ł€", "\ud83e", "\udde0x", "日本語"]) {
      expect(utf8Bytes(text), JSON.stringify(text)).toBe(new TextEncoder().encode(text).length);
    }
    expect(utf8Bytes("ł")).toBe(2);
    expect(utf8Bytes("🧠")).toBe(4);
  });

  it("notatka o rozmiarze równym limitowi przechodzi, o bajt większa jest odrzucana", async () => {
    const name = "A.md";
    const exact = "a".repeat(MIB - utf8Bytes(name));
    expect(checkImportSizes([{ name, bytes: utf8Bytes(name) + utf8Bytes(exact) }])).toBeNull();
    const ok = await importObsidian(emptyState(), [{ name, text: exact }], NOW);
    expect(ok.status).toBe("PASS");
    expect(ok.state.neurons[0]?.content).toHaveLength(exact.length);

    const over = await importObsidian(emptyState(), [{ name, text: `${exact}a` }], NOW);
    expect(over.status).toBe("FAIL");
    expect(over.message).toBe(
      "Import odrzucony: notatka „A.md” ma 1048577 B, a limit jednej notatki to 1 MiB (1048576 B). Niczego nie zapisano.",
    );
  });

  it("polskie znaki liczą się podwójnie: 524 288 × „ł” to dokładnie 1 MiB", async () => {
    const limits = { ...IMPORT_LIMITS, maxNoteBytes: MIB + 4 };
    const text = "ł".repeat(MIB / 2);
    expect((await importObsidian(emptyState(), [{ name: "A.md", text }], NOW, limits)).status).toBe("PASS");
    const over = await importObsidian(emptyState(), [{ name: "A.md", text: `${text}ł` }], NOW, limits);
    expect(over.status).toBe("FAIL");
  });

  it("łączny rozmiar, liczba notatek i liczba wikilinków mają twarde granice", async () => {
    const limits = { maxNoteBytes: 100, maxImportBytes: 150, maxNotes: 3, maxWikilinks: 4 };
    const note = (name: string, text: string) => ({ name, text });
    const run = (raw: { name: string; text: string }[]) => importObsidian(emptyState(), raw, NOW, limits);

    expect((await run([note("A", "a".repeat(74)), note("B", "b".repeat(74))])).status).toBe("PASS");
    const total = await run([note("A", "a".repeat(74)), note("B", "b".repeat(75))]);
    expect(total.message).toBe("Import odrzucony: łączny rozmiar 151 B przekracza limit 150 B na import. Niczego nie zapisano.");

    expect((await run([note("A", "a"), note("B", "b"), note("C", "c")])).neurons).toBe(3);
    const many = await run([note("A", "a"), note("B", "b"), note("C", "c"), note("D", "d")]);
    expect(many.message).toBe("Import odrzucony: 4 notatek przekracza limit 3 notatek na import. Niczego nie zapisano.");

    expect((await run([note("A", "[[B]] [[B]]"), note("B", "[[A]] [[A]]")])).status).toBe("PASS");
    const links = await run([note("A", "[[B]] [[B]] [[B]]"), note("B", "[[A]] [[A]]")]);
    expect(links.message).toBe("Import odrzucony: 5 wikilinków przekracza limit 4 na import. Niczego nie zapisano.");
    for (const rejected of [total, many, links]) {
      expect(rejected.status).toBe("FAIL");
      expect(rejected.state.neurons).toHaveLength(0);
      expect(rejected.state.proofs).toHaveLength(0);
    }
  });

  it("domyślne granice: 200 notatek i 5000 wikilinków przechodzą, 201 i 5001 nie", async () => {
    const notes = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `N${i}.md`, text: `Notatka ${i}` }));
    expect((await importObsidian(emptyState(), notes(200), NOW)).neurons).toBe(200);
    expect((await importObsidian(emptyState(), notes(201), NOW)).status).toBe("FAIL");
    const linked = (count: number) => [{ name: "A.md", text: "[[B]] ".repeat(count) }, { name: "B.md", text: "b" }];
    const ok = await importObsidian(emptyState(), linked(5000), NOW);
    expect(ok.status).toBe("PASS");
    expect(ok.synapses).toBe(1);
    expect((await importObsidian(emptyState(), linked(5001), NOW)).status).toBe("FAIL");
  });

  it("odrzucony import nie zmienia istniejącej pamięci ani łańcucha, a kolejny poprawny przechodzi", async () => {
    const s1 = await runSession1(emptyState(), NOW);
    const before = (await runSession2(s1.state, true, NOW)).state;
    const snapshot = JSON.stringify(before);
    const rejected = await importObsidian(
      before,
      [{ name: "Dobra.md", text: "Poprawna notatka." }, { name: "Za duża.md", text: "x".repeat(IMPORT_LIMITS.maxNoteBytes) }],
      NOW,
    );
    expect(rejected.status).toBe("FAIL");
    expect(rejected.state).toBe(before);
    expect(JSON.stringify(rejected.state)).toBe(snapshot);

    const retry = await importObsidian(before, [{ name: "Dobra.md", text: "Poprawna notatka. [[Plan wdrożenia: 20 kont na poniedziałek]]" }], NOW);
    expect(retry.status).toBe("PASS");
    expect(retry.state.neurons).toHaveLength(before.neurons.length + 1);
    expect(retry.state.neurons.slice(0, before.neurons.length)).toEqual(before.neurons);
    expect(retry.state.synapses.slice(0, before.synapses.length)).toEqual(before.synapses);
    expect(retry.state.proofs.slice(0, before.proofs.length)).toEqual(before.proofs);
    expect(retry.synapses).toBe(1);
    const check = await audit(retry.state);
    expect(check.chain.status).toBe("PASS");
    expect(Object.values(check.statuses).every((status) => status === "PASS")).toBe(true);
  });

  it("eksport vaulta i ponowny import zachowują treść z polskimi znakami oraz relację", async () => {
    const first = await importObsidian(
      emptyState(),
      [
        { name: "Żółć.md", text: "Zażółć gęślą jaźń 🧠. Zobacz [[Plan#Etap 1|plan]] i [[Plan]]." },
        { name: "Plan.md", text: "Szkic planu." },
      ],
      NOW,
    );
    expect(first.synapses).toBe(1);
    const vault = buildVault(first.state);
    const again = await importObsidian(emptyState(), vault.map((f) => ({ name: f.path, text: f.content })), NOW);
    expect(again.status).toBe("PASS");
    const zolc = again.state.neurons.find((n) => n.title.startsWith("Żółć"));
    const plan = again.state.neurons.find((n) => n.title.startsWith("Plan"));
    expect(zolc?.content).toContain("Zażółć gęślą jaźń 🧠. Zobacz [[Plan#Etap 1|plan]] i [[Plan]].");
    expect(again.state.synapses).toContainEqual(
      expect.objectContaining({ src_id: zolc?.id, dst_id: plan?.id, relation: "linkuje_do" }),
    );
    expect((await verifyChain(again.state.proofs)).status).toBe("PASS");
  });
});
