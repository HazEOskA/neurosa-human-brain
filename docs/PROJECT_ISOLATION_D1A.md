# NeurOSA • D1-A • Izolacja projektów

17 grudnia 2026 • lokalna faza C • baza `03953dc9fdaa5d90ff32daa14705a8fa0cff00b6`

**Docelowa izolacja projektów nie jest spełniona.** W 11 z 28 scenariuszy model współdzielonej pamięci fazy C daje szerszy dostęp, niż zakłada proponowana macierz. Wynik dotyczy lokalnej wersji aplikacji. Stan produkcji pozostaje UNKNOWN.

## Metoda

Plik `tests/project-isolation/d1a.test.ts` tworzy osobny BrainApiServer na 127.0.0.1, SQLite w pamięci, dwa projekty z tym samym factKey i różnymi dokumentami OPEN oraz pięć syntetycznych tożsamości. Testy używają HTTP, SDK i SSE. Każdy test sprawdza integralność ledgeru przy zamykaniu. Kontrola sesji obejmuje też wycofanie częściowego zapisu.

Faza C przyjmuje zakresy operacyjne. Przydziały projektów istnieją wyłącznie w oczekiwaniach testów. Dla roli proof przyjęto dostęp do A oraz zakresy operacyjne wzorowane na OSA Proof. Żaden token produkcyjny nie był potrzebny.

| Rola    | Projekt A      | Projekt B      | Zdarzenia |
| ------- | -------------- | -------------- | --------- |
| alpha   | odczyt i zapis | odmowa         | A         |
| beta    | odmowa         | odczyt i zapis | B         |
| auditor | odczyt         | odczyt         | A i B     |
| proof   | odczyt i zapis | odmowa         | brak      |
| admin   | odczyt i zapis | odczyt i zapis | oba       |

Macierz wyznacza cel. Testy odczytu i zapisu obejmują wszystkie komórki A/B. Zdarzenia sprawdzono dla alpha oraz odmowę historii dla proof.

## Dowody

| Scenariusz                                                | Wynik względem celu | Obserwacja                                                                                                    |
| --------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------- |
| CURRENT, 10 odczytów                                      | 7 PASS, 3 FAIL      | alpha/B, beta/A i proof/B otrzymały HTTP 200 i znacznik wybranego projektu zamiast 403                        |
| remember, 10 zapisów                                      | 7 PASS, 3 FAIL      | Te same trzy pary otrzymały 201. SQLite zawiera nowy dokument z docelowym projectId i ledger rejestruje zapis |
| Sesja obcego agenta i konflikt projektów przy zakończeniu | 2 PASS              | Odmowa i zachowanie otwartej sesji. Konflikt wpisów nie zmienił liczby dokumentów                             |
| SDK bez jawnego trybu                                     | 1 FAIL              | Kontekst sesji A zwrócił również przypięty znacznik B                                                         |
| Lista dokumentów                                          | 1 FAIL              | Lista tytułów dla alpha zawiera B                                                                             |
| Historia zdarzeń                                          | 1 PASS, 1 FAIL      | proof otrzymuje 403, alpha otrzymuje MEMORY_WRITTEN z B                                                       |
| SSE live i afterSequence                                  | 2 FAIL              | alpha otrzymuje B i A w obu wariantach                                                                        |

Wstępny test live uwzględnił zdarzenia utworzone przed subskrypcją. Po dodaniu synchronizacji przez status SDK i sprawdzeniu sequence powyżej kursora obydwa przebiegi kontrolne przeszły. Test docelowy nadal wykazał zdarzenie B. Log początkowy jest zachowany oddzielnie.

## Odtworzenie na bazie fazy C

Node 24.24.0, pnpm 11.25.0, Vitest 4.1.10. W czystej kopii fazy C z zależnościami należy zastosować dołączony patch. W katalogu zawierającym już testy D1-A pominąć git apply.

```bash
git apply d1a.patch
pnpm exec vitest run tests/project-isolation --reporter=verbose
D1A_STRICT=1 pnpm exec vitest run tests/project-isolation --reporter=verbose
pnpm test
pnpm typecheck
pnpm exec eslint tests/project-isolation/d1a.test.ts
pnpm smoke
```

- before.log zawiera wynik bazowy 259/259.
- baseline.log oraz repeat.log potwierdzają odtworzenie obecnego zachowania 28/28.
- strict.log zawiera 17 PASS i 11 FAIL, kod wyjścia 1. Kilka asercji jednego zapisu może dotyczyć tego samego przypadku.
- regression.log zawiera 287/287 w 33 plikach. Domyślne asercje dokumentują obecne zachowanie. Po wdrożeniu przydziałów należy przełączyć oczekiwania na docelowe i powiązać fixture z faktyczną konfiguracją.
- verify.log zawiera kontrolę typów, ESLint i smoke z restartem. Frontend N/A.

## Granice wniosków i rekomendacja

Nie uruchamiano produkcji, zewnętrznych akcji, UI ani testów cofania uprawnień, PATCH, DELETE i Last-Event-ID. Wynik nie dowodzi incydentu DemoFirm. Zalecany kolejny etap D1-B obejmuje jawne przydziały do projektów i sprawdzenie decyzji po stronie serwera. Wymaga odrębnej zgody.
