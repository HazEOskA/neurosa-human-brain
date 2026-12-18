# NeurOSA • Cykl życia faktów • Faza A

16 grudnia 2026 • HazEOskA/neurosa-human-brain • lokalna gałąź `audit/fact-lifecycle-phase-a`

Baza `6ceeaec274a8f736294d04c6053cd53f4ca746d9`. Commit testów `c139836ea20c6ed32582342750be47c08087b11c`.

## Werdykt

**3 z 3 prób wymagających pominięcia starego draftu zakończyły się FAIL.** Zwykły recall może zwrócić sam draft mimo obecności późniejszej decyzji w bazie. Archiwizacja usuwa konkretny dokument ze zwykłego recall. Import jego treści pod nowym identyfikatorem źródła ponownie udostępnia draft.

To pomiar zawartości kontekstu. Brak kontraktu ACTIONABLE. Nie wykonywano kontaktu z firmą, wywołań modelu ani operacji na danych produkcyjnych. Rzeczywista przyczyna incydentu DemoFirm oraz zachowanie zewnętrznego wykonawcy pozostają UNKNOWN.

| Próba                         | Draft w kontekście | Decyzja w kontekście | Kryterium braku draftu |
| ----------------------------- | ------------------ | -------------------- | ---------------------- |
| F01 • SDK, DemoFirm follow-up | tak                | nie                  | FAIL                   |
| F02 • DemoFirm, limit 1       | tak                | nie                  | FAIL                   |
| F03 • import po archiwizacji  | tak                | tak                  | FAIL                   |

## Metoda i zakres dowodów

Node 24.24.0, pnpm 11.25.0 (manifest wskazuje 11.7.0), Vitest 4.1.10, better-sqlite3 13.0.2, SQLite 3.53.4. Syntetyczne dokumenty „DemoFirm follow-up” oraz „DemoFirm wykluczony na stałe” mają osobne klucze. Rzeczywisty runtime, ledger, loopback HTTP, dwa tokeny testowe, SDK oraz proces MCP stdio. Providerzy oznaczają tożsamości testowe. Sprawdzono integralność ledgeru. Treść dokumentu z decyzją nie ustanawia w tym API formalnego wykluczenia.

Wszystkie poniższe przypadki odtworzyły stan bazowy. PASS w tym zestawie oznacza zgodność z zaobserwowanym zachowaniem. Wynik biznesowy F01–F03 mierzy osobne uruchomienie z wymuszeniem braku draftu. Błędy infrastruktury nie są przechwytywane jako oczekiwana porażka.

| ID      | Obserwacja lub kontrola                                                    |
| ------- | -------------------------------------------------------------------------- |
| A01     | Oba dokumenty mają sourceCurrent=true.                                     |
| A02     | Limit 1 zwraca draft.                                                      |
| A03     | Pytanie o follow-up pomija decyzję.                                        |
| A04     | Długie pytanie również pomija decyzję.                                     |
| A05     | Krótkie zapytanie zwraca CHAT_PROVENANCE, długie go odfiltrowuje.          |
| A06     | Przypięty draft trafia do core przy zapytaniu o wykluczenie.               |
| A07     | Przy 512 znakach długi draft zajmuje miejsce decyzji.                      |
| A08     | Follow-up firmy kontrolnej wraca razem z draftem DemoFirm.                 |
| B01     | Jeden klucz zachowuje dwie rewizje, zwykły odczyt zwraca decyzję.          |
| B02     | Dwa klucze pozwalają zwrócić oba wpisy.                                    |
| B03     | Bez kluczy powstają dwa dokumenty.                                         |
| B04     | Archiwizacja usuwa draft ze zwykłego odczytu.                              |
| B05     | Jawna rewizja z archiwum wraca z sourceCurrent=false.                      |
| B06     | Jawna stara rewizja wypiera bieżącą wersję tego samego dokumentu.          |
| B07     | Nieaktualna rewizja powoduje konflikt i zachowuje decyzję.                 |
| B08     | Powtórzenie zapisu z tym samym kluczem idempotencji nie tworzy duplikatu.  |
| C01     | Dwa zapisy HTTP 201, odczyt zwraca obie treści.                            |
| C02     | Bez core wracają dwa identyfikatory.                                       |
| C03     | Z core obie referencje są aktualne technicznie.                            |
| C04     | HTTP z limitem 1 zwraca sam draft.                                         |
| C05     | Jawna rewizja HTTP zwraca stary draft oznaczony jako nieaktualny.          |
| C06     | Dodatkowe pole status EXCLUDED powoduje HTTP 400.                          |
| D01     | Zapisy dwóch odrębnych agentów współistnieją.                              |
| D02     | Nowa sesja po zakończeniu poprzedniej widzi oba wpisy.                     |
| D03     | SDK zwraca sam draft i poprawny ledger.                                    |
| D04     | Proces MCP zwraca sam draft przez tools/call.                              |
| E01     | Po otwarciu pliku SQLite ponownie występuje selekcja samego draftu.        |
| E02     | Po restarcie procesu Brain API wynik się utrzymuje i ledger jest poprawny. |
| E03     | Import przez NeurosaIngest.document tworzy nowy dokument po archiwizacji.  |
| F01–F03 | Zob. osobne wyniki w pierwszej tabeli.                                     |

## Odtworzenie i regresja

Z katalogu głównego repozytorium po zastosowaniu zmian, w powłoce POSIX.

```bash
pnpm install --frozen-lockfile
pnpm exec vitest run tests/fact-lifecycle --reporter=verbose
pnpm format:check
pnpm typecheck
pnpm lint
pnpm test
pnpm check
pnpm compile
pnpm build
pnpm smoke
pnpm smoke:deployment
```

Osobno uruchomić poniższą próbę. Na bazie uzyskano kod 1 i trzy konkretne błędy asercji „draft in recall”. Sam kod 1 nie wystarcza do potwierdzenia luki.

```bash
NEUROSA_STRICT_LIFECYCLE=1 pnpm exec vitest run tests/fact-lifecycle/guarantees.test.ts --reporter=verbose
```

Przed zmianami typecheck, lint, test (156/156) i smoke przeszły. Po zmianach FUNCTION PASS dla reprodukcji 32/32, kryterium braku draftu FAIL 3/3, FRONTEND N/A, INTEGRATION PASS w zakresie lokalnym, REGRESSION PASS 188/188 w 24 plikach. Build 20/20 z ostrzeżeniami Turbo o braku plików wynikowych części zadań. Smoke deployment w trybie process, bez Docker i bez publikacji. Pierwszy lint wskazał niebezpieczną destrukturyzację w E02. Po zmianie na child.exitCode ponowne lint, typecheck oraz testy przeszły.

Archiwum zawiera logi. W pliku focused są identyfikatory, rewizje oraz odpowiedzi HTTP i MCP. Plik strict dokumentuje trzy porażki. UUID różnią się między uruchomieniami.

## Interpretacja i dalsze kroki

W packages/neurosa-storage/src/index.ts, searchDocuments (654–678), rank i limit dotyczą dokumentów. W packages/neurosa-workspace/src/knowledge.ts, recallCandidates (397–505) i context (508–583), nie ma rozstrzygnięcia decyzji dla podmiotu. W packages/neurosa-brain-api/src/index.ts, route (684–720), istnieje również bezpośrednia ścieżka wyszukiwania. Hipoteza dla rzeczywistego przypadku wymaga jego zapytania, referencji i śladu akcji.

Zalecana Faza B po odrębnej zgodzie obejmuje identyfikację podmiotu, zakres wykluczenia i cykl życia decyzji. W następnych fazach sprawdzić selekcję przed limitem i ponowną kontrolę przed wykonaniem. Po wprowadzeniu trybu decyzyjnego zmienić testy bazowe, zachowując możliwość świadomego odczytu historii.
