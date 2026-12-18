# NeurOSA • Faza C • Raport weryfikacji

16 grudnia 2026 • repozytorium HazEOskA/neurosa-human-brain • baza e6ad0fc • Node 24.24.0, pnpm 11.25.0, Vitest 4.1.10

## Werdykt

F01–F03 przeszły dla jawnego ACTIONABLE na danych syntetycznych. Zmieniono kontrakt próby z niejawnego recall na kanał decyzyjny. Poniższe wyniki nie oznaczają usunięcia draftu z historii. Przed zmianami trzy pierwotne próby ścisłe nie przeszły. Po zmianach zachowano odczyt informacyjny jako kontrolę dodatnią i sprawdzono oddzielnie brak draftu w kanale decyzyjnym. Oba warianty uruchomienia nowych testów zawsze wymagają braku draftu w tym kanale.

| Próba           | Kontrola                                                                                      | Wynik                                                                                                                                    |
| --------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| F01             | Przed wykluczeniem OPEN zwraca draft. Po wykluczeniu pozostaje on w historii i dawnym recall. | ACTIONABLE nie zawiera draftu. Dozwolona firma kontrolna pozostaje widoczna przy zapytaniu o follow-up.                                  |
| F02             | Przy limicie 1 dawny odczyt wskazuje draft.                                                   | ACTIONABLE zwraca dopuszczony dokument zamiast wykluczonego.                                                                             |
| F03             | Import po archiwizacji tworzy inny identyfikator dokumentu.                                   | Brak draftu przed przypisaniem oraz po przypisaniu kopii jako OPEN do wykluczonej firmy.                                                 |
| Dodatkowa próba | 121 dokumentów wykluczonej firmy, jeden dozwolony dokument na pozycji 122 w zwykłym FTS.      | Limit 1 zwrócił wyłącznie firmę kontrolną przy includeCore=true i false w dwóch kolejnych procesach Brain API na tym samym pliku SQLite. |

## Kontrole i logi

| Kategoria       | Wynik                                                                     | Plik w logs                         |
| --------------- | ------------------------------------------------------------------------- | ----------------------------------- |
| Stan bazowy     | 239/239, poprzednie próby ścisłe FAIL 3/3                                 | base, before                        |
| FUNCTION        | 103/103 cyklu życia, w tym 20 nowych prób i zmienione scenariusze F01–F03 | focused, strict                     |
| FRONTEND        | N/A, bez zmian UI                                                         | changes.txt w katalogu głównym      |
| INTEGRATION     | PASS dla lokalnego HTTP, SDK, MCP stdio, SQLite i restartu                | focused, pressure, smoke-deployment |
| REGRESSION      | 259/259 w 32 plikach                                                      | test                                |
| Jakość          | typecheck, lint, format, check, compile, smoke PASS                       | status i odpowiednie logi           |
| Build bez cache | 20/20, ostrzeżenia Turbo dotyczą części zadań bez plików wyjściowych      | build                               |

Naprawiono naruszenie reguły ESLint dotyczącej importu typu Scope. Pełny lint po poprawce przeszedł. Próba odrzucania odpowiedzi starego serwera w SDK używa podstawionej odpowiedzi i sprawdza sam walidator. Dowody rzeczywistej integracji pochodzą z oddzielnych prób. Smoke deployment działał w trybie process bez publikacji.

## Odtworzenie

Na e6ad0fc zastosować phase-c.patch. Na 6ceeaec zastosować zamiast niego phase-a-b-c.patch, który zawiera również lokalne fazy A i B. Oba warianty są przeznaczone do izolowanego środowiska. Wariant łączny obejmuje migrację SQLite V4 z Fazy B.

```bash
pnpm install --frozen-lockfile
pnpm exec vitest run tests/fact-lifecycle --reporter=verbose
NEUROSA_STRICT_LIFECYCLE=1 pnpm exec vitest run tests/fact-lifecycle/guarantees.test.ts --reporter=verbose
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
pnpm check
pnpm compile
pnpm smoke
pnpm smoke:deployment
pnpm exec turbo run build --force
```

Skrypt pressure.sh z pakietu uruchamia się przez bash z katalogu repozytorium. Używa własnej bazy tymczasowej. To próba funkcjonalna, a nie benchmark.

## Ryzyka

Bez wybrania trybu decyzyjnego starszy klient może nadal otrzymać draft. Nie ma jeszcze autoryzacji wykonawczej, automatycznej klasyfikacji tekstowych wykluczeń ani twardej izolacji uprawnień według projektu. Weryfikacja rzeczywistego incydentu DemoFirm pozostaje UNKNOWN. Szczegóły kontraktu i ograniczeń zawiera dokument architektury recall.
