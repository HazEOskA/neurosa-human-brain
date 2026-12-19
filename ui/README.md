# NeurOSA • konsola pamięci

**[N6 • Dodaj agenta, przetestuj MCP i cofnij dostęp](N6.md)**

**[Uruchom lokalną integrację N5 i sprawdź STOP](N5.md)**
**[Podłącz Starter tylko do odczytu](N5.md#starter-tylko-do-odczytu)**

Zwykły podgląd Lovable przechowuje pamięć lokalnie. Zakładka połączona z Brain API wymaga uruchomienia mostu zgodnie z instrukcją N5. Poniżej znajduje się pierwotny opis projektu, który obejmuje także planowane funkcje.

## Pierwotna specyfikacja


Zbuduj pełną, działającą aplikację webową o nazwie "NeurOSA" (React + TypeScript + Tailwind + Lucide Icons + Framer Motion + Three.js / React Three Fiber lub Canvas 2D fallback). Aplikacja ma być w 100% po polsku i łączyć dwa tryby: (1) ultra-premium ciemny landing page oraz (2) działający interaktywny konsolowy system "NeurOSA Core / OSA Proof v1.0" z trwałą pamięcią agentów.



=== 1. ESTETYKA I UI (KLUCZOWE) ===

- Motyw: głęboka czerń/turkus (#04070A tło, #071016 karty, akcenty #00F5C4 / #2DD4BF, tekst #E6FFFA / #94A3B8).

- Typografia: nowoczesny bezszeryfowy font (Inter / Space Grotesk) + monospace (JetBrains Mono) do logów, hashów, ID i terminala.

- Klimat: poważny, techniczny, "laboratorium AI / cyber-architektura", zero korporacyjnego plastiku, zero pastelowych landynowych bzdur.

- Hero po prawej (lub pod spodem na mobile): interaktywny, obracający się trójwymiarowy mózg z cząsteczek (particle brain) w kolorze neonowego turkusu/cyjanu, z siecią połączeń (synaps). Nad nim podpis "PRZECIĄGNIJ, ABY OBRÓCIĆ" oraz przyciski pauzy/restartu.

- Nawigacja: logo NeurOSA (ikona mózgu/heksagonu + tekst), linki: Jak działa, Integracje, Szybki start, Dokumentacja ↗, GitHub ↗, oraz przycisk główny "Otwórz Konsolę OSA →".

- Sekcja Hero:

  - Badge: "● PAMIĘĆ DLA AGENTÓW AI"

  - H1: "Jeden mózg." (biały) / "Wielu agentów." (gradient #00F5C4 do #2DD4BF)

  - Podtytuł: "NeurOSA zapamiętuje decyzje, dokumenty i wyniki pracy. Kolejny agent zaczyna tam, gdzie poprzedni skończył."

  - Przyciski: "Uruchom lokalnie →" (wypełniony neonowy turkus) oraz "▷ Zobacz demo" (outline).

- Pasek integracji: MCP, Google Drive, Obsidian, Docker, SQLite (ikony + monospace).

- Sekcja "01 / JAK DZIAŁA": nagłówek "Co zostaje po zakończeniu sesji?" + 3 karty:

  01 Decyzja — Agent zapisuje wynik pracy we wspólnym dokumencie. NeurOSA zachowuje poprzednią wersję i rejestruje zmianę.

  02 Powiązania — Przy imporcie z Obsidiana notatki stają się neuronami, a linki między nimi tworzą synapsy. Możesz prześledzić, jak rozchodzi się impuls.

  03 Kontekst — Na początku kolejnej sesji agent pobiera podstawowe informacje i wyszukuje zapisy związane z zadaniem. Stan pamięci przetrwa restart procesu.

- Sekcja DEMO / PRZYKŁAD DWÓCH SESJI (interaktywna):

  - Sesja 1 · Agent sprzedaży: "Klient zatwierdził pilotaż na 20 kont. Start w poniedziałek."

  - Sesja 2 · Agent wdrożeniowy: "Jak przygotować pilotaż?"

  - Przełącznik: "Bez pamięci" vs "Z NeurOSA" (aktywny neonowy turkus).

  - Wynik "Z NeurOSA": "Przygotuj 20 kont na poniedziałek. Liczbę i termin potwierdza zapis z rozmowy z klientem."

- Sekcja "02 / INTEGRACJE": "Twoje dokumenty. Wspólna pamięć." + karty integracji (Obsidian Vault, SQLite, MCP Server stdio/HTTP, Docker, Google Drive).



=== 2. DZIAŁAJĄCY RDZEŃ: NEUROSA CONSOLE (NIE MAKieta!) ===

Po kliknięciu "Uruchom lokalnie" lub "Otwórz Konsolę OSA" użytkownik wchodzi w pełni funkcjonalny panel roboczy z zakładkami:

1) BIURA / AGENCI (Sprzedaż, Wdrożenie, Proof/Gate Zero, Founder Penthouse)

2) PAMIĘĆ (Neurony i Synapsy — graf + lista + wyszukiwarka)

3) GATE ZERO (Kolejka decyzji i klasyfikacja ryzyka)

4) OSA PROOF (Łańcuch dowodowy SHA-256 i test tamperingu)

5) EXPORT / MCP (Eksport Obsidian Vault .md, eksport osa_receipt.json, podgląd JSON-RPC MCP)



Wszystkie dane muszą być PERSYSTENTNE po odświeżeniu strony i zamknięciu karty (localStorage lub IndexedDB; jeśli Supabase jest podłączone, zapisuj też do tabel neurons, synapses, proofs).



=== 3. MODEL DANYCH I LOGIKA ===

- Neuron: id (8 znaków), session, role, title, content, gate (ZIELONA/ZOLTA/CZERWONA), created_at, hash (SHA-256), obsidian_file (nazwa pliku .md).

- Synapsa: id, src_id, dst_id, relation (np. "wynika_z_pamieci", "potwierdza", "blokuje"), weight, created_at.

- Proof (OSA Proof / Gate Zero): seq, prev_hash, payload (JSON), sha256, gate, actor, created_at.

- Łańcuch Proof: każdy wpis liczy SHA-256 z połączenia: `${prev_hash}|${created_at}|${gate}|${actor}|${JSON.stringify(payload)}` używając realnego Web Crypto API (`crypto.subtle.digest`). Pierwszy wpis startuje od `GENESIS_OSA_WEB4_0000000000000000000000000000000000000000000000000000`.

- Zasada CLAIM != PROOF: status potwierdzenia wynika wyłącznie z weryfikacji łańcucha i obecności dowodu.



=== 4. GATE ZERO — KLASYFIKACJA RYZYKA (BEZWZGLĘDNA) ===

Funkcja klasyfikująca treść i akcję na 3 poziomy:

- ZIELONA: research, audyt READ_ONLY, drafty, benchmarki, odczyt pamięci → może lecieć automatycznie.

- ŻÓŁTA: kod na branchu, gotowy mail, oferta, wdrożenie, publikacja, pilotaż → wymaga przycisku "SŁOWO OSY / ZATWIERDŹ (1)" lub odrzucenia "STOP (2)".

- CZERWONA: DROP TABLE, DELETE, rm -rf, przelew produkcyjny, auto-deploy prod, operacje destrukcyjne → twardo zablokowane (STOP), nie można wykonać.

Zasady:

- Wykryte słowa ryzyka determinują bramkę.

- Brak potwierdzenia = status BLOCKED / UNKNOWN, nigdy fałszywy PASS.

- Człowiek może zatrzymać cały system przyciskiem STOP.



=== 5. SYMULATOR DWÓCH SESJI (DEMO + KONSOLA) ===

Musi działać realnie na stanie zapisanym w pamięci:

- Przycisk "Sesja 1 · Zapisz decyzję sprzedaży": tworzy neuron w sesji 1 z treścią "Klient zatwierdził pilotaż na 20 kont. Start w poniedziałek.", zapisuje proof w łańcuchu.

- Przycisk "Sesja 2 · Odpal nowego agenta (czysty kontekst)": odpala agenta wdrożeniowego, który NIE ma w promptcie sesji 1 — wykonuje `recall("pilotaż 20 kont poniedziałek")`, znajduje neuron z sesji 1, tworzy nowy neuron "Plan wdrożenia: 20 kont na poniedziałek..." i tworzy synapsę `wynika_z_pamieci` między nowym a starym neuronem.

- Przełącznik "Bez pamięci" pokazuje, że agent bez pamięci zwraca ogólnik / UNKNOWN.



=== 6. TEST TAMPERINGU (DOWÓD ŻE CLAIM != PROOF) ===

W zakładce OSA PROOF przycisk "Symuluj atak / Tampering":

- Podmienia payload lub hash w kopii wpisu i uruchamia weryfikację łańcucha.

- Interfejs pokazuje jaskrawy czerwony alert: "FAIL / TAMPER DETECTED — ŁAŃCUCH PRZERWANY. CLAIM != PROOF. STATUS: UNKNOWN."

- Oryginalny łańcuch pozostaje nienaruszony (test na kopii), chyba że użytkownik zatwierdzi destrukcyjny reset bazy.



=== 7. EKSPORT I INTEGRACJE ===

- Eksport Obsidian Vault: generuje i pobiera pliki .md dla każdego neuronu z frontmatter (id, session, role, gate, created_at, hash) oraz wikilinkami `[[...]]` do powiązanych synaps, plus `index.md` z grafem Mermaid.

- Eksport `osa_receipt.json`: pełny łańcuch proofów + status weryfikacji + timestamp.

- Zakładka MCP: podgląd dostępnych narzędzi (`osa_remember`, `osa_recall`, `osa_verify`) i przykładowe wywołanie JSON-RPC 2.0 (initialize, tools/list, tools/call) gotowe do skopiowania.

- Import z Obsidiana (opcjonalny): wklejenie lub wgranie plików .md parsuje je na neurony i linki na synapsy.



=== 8. ARCHITEKTURA KODU ===

- Czyste komponenty React + TypeScript, oddzielny moduł `lib/neurosа.ts` (silnik pamięci, Web Crypto SHA-256, gate classifier, export).

- Zero placeholderów typu "TODO" w kluczowych ścieżkach: demo, zapis neuronu, recall, tworzenie synapsy, weryfikacja łańcucha i tampering muszą działać end-to-end.

- Responsywność: pełna obsługa mobile (zakładki na dole / górze, czytelne karty, brak poziomego scrolla).

- Obsłuż błędy i pokazuj statusy: PASS (zweryfikowany dowód), FAIL (błąd/tampering), BLOCKED (brak uprawnienia / wymaga zgody), UNKNOWN (brak dowodu).



Zbuduj to jako kompletną aplikację gotową do klikania od razu po wygenerowaniu.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://neurora-session-memory.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/e667cfe4-84e0-4f9e-9b01-28139ea6e916).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
