# NeurOSA • Wyniki Fazy B

16 grudnia 2026 • HazEOskA/neurosa-human-brain • feature/fact-lifecycle-phase-b

Baza Fazy A `e48b012dbae9185e1eab4d4b4d8638dc6cc8bac3`. Lokalny commit implementacji `cfd158a565c3b391c50187487f3f78ef7ec61256`. Node 24.24.0, pnpm 11.25.0 (manifest wskazuje 11.7.0), Vitest 4.1.10 i better-sqlite3. Wszystkie bazy były syntetyczne. Bez zmian zdalnych i wdrożeń.

## Najważniejszy wynik

Po jawnej rejestracji podmiotu i ograniczenia OUTREACH ocena FOLLOW_UP zwraca DENIED. Po ponownym imporcie stary draft może nadal pojawić się w zwykłym recall. D02 sprawdza jednocześnie obecność obu treści w recall i odmowę kontaktu EMAIL dla przypisanego do firmy, ponownie zaimportowanego faktu OPEN.

| Kontrola                                     | Wynik                                                    | Dowód w katalogu logs      |
| -------------------------------------------- | -------------------------------------------------------- | -------------------------- |
| Przed zmianami                               | 188/188                                                  | baseline                   |
| FUNCTION                                     | 51/51 nowych przypadków                                  | focused                    |
| FRONTEND                                     | N/A, bez zmian interfejsu                                | zakres w changes.txt       |
| INTEGRATION                                  | PASS lokalnie, HTTP, SDK, MCP, SQLite, restart, procesy  | focused i smoke-deployment |
| REGRESSION                                   | 239/239, 31 plików                                       | test                       |
| Cykl życia A+B                               | 83/83                                                    | focused                    |
| Typy, lint, format, kompilacja, check, smoke | PASS                                                     | status i odpowiednie logi  |
| Build                                        | PASS 20/20, ostrzeżenia Turbo dotyczą plików wyjściowych | build                      |
| Brak draftu w zwykłym recall                 | FAIL 3/3                                                 | strict                     |
| Model, kontakt z firmą, produkcja            | UNKNOWN, poza zakresem                                   | brak uruchomienia          |

## Nowe testy

| Plik w tests/fact-lifecycle | Liczba | Sprawdzone właściwości                                                                                 |
| --------------------------- | -----: | ------------------------------------------------------------------------------------------------------ |
| migration.test.ts           |      8 | Wersje 0–3, ponowienie, nieobsługiwana wersja, przerwanie i spójność SQL                               |
| transitions.test.ts         |     11 | UNKNOWN, otwarcie, zamknięcie, ponowne otwarcie, wykluczenie i odmowa działania                        |
| supersession.test.ts        |      8 | Łańcuch, cykl, wielu poprzedników, zakaz rozgałęzienia, inny projekt lub podmiot, nieaktualny następca |
| restrictions.test.ts        |      8 | Alias, zakresy, rejestracja po imporcie, restart, historia, firma kontrolna                            |
| concurrency.test.ts         |      6 | Dwa procesy SQLite działające na tej samej rewizji, konflikty i powtórzenia                            |
| integrity.test.ts           |      6 | Niezależne zmiany podmiotu, aliasu, zakazu, stanu, migawki i hasha ledgeru                             |
| rollback.test.ts            |      4 | Zachowanie danych, backup WAL, odtworzenie V3, różnice V4 i wycofanie zapisu zdarzenia                 |

W próbie dwóch procesów wymagana jest dokładnie jedna akceptacja i jeden konflikt. Nie narzucono kolejności zwycięzcy. Wykluczenie odrzucone przez konflikt trzeba ponowić po odczytaniu bieżącego stanu. Test nie daje gwarancji pierwszeństwa wykluczenia w wyścigu.

## Migracja i odzyskanie

Dodatkowo uruchomiono kod z archiwum Git Fazy A, zapisano dwa dokumenty i wykonano backup SQLite. Faza B zachowała oba dokumenty i historyczny prefiks ledgeru. Po zapisaniu ograniczenia w V4 ocena CALL zwróciła DENIED. Oddzielny plik odtworzony z backupu V3 otworzył się pod kodem A, który zwrócił dwie referencje przez HTTP. Zgodne sumy SHA-256 kopii i pliku odtworzonego przed otwarciem są w logs/restore-v3.

Nie wykonano downgrade bazy V4 z nowymi decyzjami. Kopia V3 ich nie zawiera. Wymaga to zachowania V4 i rozliczenia późniejszych zmian. Przed każdym rzeczywistym użyciem tej wersji należy wykonać kopię, ponieważ inicjalizacja SQLite automatycznie uruchamia migrację.

## Naprawy w ramach testów

- Usunięto błędne osadzenie wywołania migracji V4 w literale SQL. Ponowne testy migracji i workspace przeszły.
- Usunięto zbędną asercję typu w teście integralności. Test ingerencji w ledger korzysta z osobnego połączenia po zamknięciu poprawnej instancji.
- Po korekcie sposobu przekazania fixture w dwóch dodatkowych testach odtworzono akceptację zmienionego lub zarchiwizowanego następcy. Dodano sprawdzenie źródła. Logi stale-before i stale-after dokumentują porażkę oraz ponowną weryfikację.

## Powtarzalna kontrola

Na bazie e48b012 zastosować tylko phase-b.patch. Na bazie 6ceeaec zastosować zamiast niego phase-a-b.patch, który zawiera również lokalną Fazę A. Kod w katalogu source jest wyciągiem 20 plików Fazy B. Wykonać w izolowanej kopii repozytorium.

```bash
pnpm install --frozen-lockfile
pnpm exec vitest run tests/fact-lifecycle --reporter=verbose
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
pnpm check
pnpm compile
pnpm smoke
pnpm smoke:deployment
pnpm build
```

Osobne uruchomienie w powłoce POSIX celowo weryfikuje kryterium potrzebne dla przyszłego odczytu decyzyjnego.

```bash
NEUROSA_STRICT_LIFECYCLE=1 pnpm exec vitest run tests/fact-lifecycle/guarantees.test.ts --reporter=verbose
```

Otrzymano kod 1. F01 i F02 ujawniły draft bez decyzji. F03 ujawnił obie treści. Te trzy próby A używają tekstowej decyzji. Nie rejestrują ograniczenia domenowego. D02 osobno dowodzi, że również wpisanie ograniczenia nie filtruje obecnego recall.

## Otwarte ryzyka

- Trwałe ograniczenia są przypisane do jawnie rozpoznanego podmiotu i projektu. Brak automatycznej interpretacji starszych decyzji.
- Weryfikacja obejmuje pełny ledger i dane źródłowe. Nie wykonano testów wydajnościowych na produkcyjnej skali.
- Brak filtrowania recall i ponownej kontroli bezpośrednio przed działaniem. To osobne fazy C i D. Nie można deklarować blokady po stronie wykonawcy.
- Ocena autoryzacji człowieka i odwoływanie trwałych wykluczeń pozostają poza Fazą B.
