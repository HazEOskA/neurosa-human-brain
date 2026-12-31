# Cykl życia faktów w NeurOSA One

Uruchom `npm start`, otwórz **Konsola → Pamięć** i sparuj sesję kodem PAIR. Panel czyta SQLite projektu. Wybierz zapytanie, tryb, zakres i limit. Lista pokazuje po 25 źródeł i faktów, także pominiętych. Stan filtruje listę operatora. Zapytanie korzysta z rzeczywistego recall z budżetem 12 000 znaków. HISTORY może zwracać zamknięte fakty.

Przypisz obserwację do kanonicznego identyfikatora podmiotu, podaj powód i osobno otwórz fakt. Zapis decyzji wymaga aktualnej rewizji. Wznowienie dotyczy CLOSED. Wykluczenie podmiotu jest trwałe w wybranym zakresie i obowiązuje także po ponownym imporcie przypisanym do tego podmiotu. Tożsamość przypisuje operator.

## Ślady i wykonanie

Operator potrzebuje jawnego przydziału projektu oraz uprawnień human:facts, memory:read i brain:read do panelu. Zgody wymagają human:approve. Wybranie zapisu śladu utrwala zapytanie w ledgerze. Agent może przekazać traceFactId do neurosa_recall w trybie jawnym z uprawnieniami do zapisu. Proof Center pokazuje 30 ostatnich zdarzeń odczytu ze śladem i autoryzacji projektu. Eksport obejmuje te zdarzenia i bieżącą stronę. Zwykłe odczyty pozostają bez zapisu.

Zgoda obowiązuje pięć minut dla jednego wykonawcy i dokładnej treści, odbiorcy, faktu oraz zakresu. STOP i wznowienie unieważniają starsze zgody. Dla TASK_CREATION wykonawca task-worker-local zapisuje zadanie jako dokument zdarzenia w tej samej transakcji SQLite. Dla EMAIL, CALL i FOLLOW_UP integrator wywołuje dispatchApprovedAction z pełnym zatwierdzonym obiektem i identyfikatorem zgody. Wymagany jest jawny projekt z prawem zapisu i odpowiednio action:email, action:call lub action:follow-up. Wywołanie zwrotne wykonawcy odpowiada za dostarczenie. Po przekazaniu akcji zewnętrzny system może nadal działać. Przy przerwanym połączeniu sprawdź stan odbiorcy przed nową zgodą.

## Weryfikacja i wycofanie

Uruchom `pnpm test`, `node --test ui/starter/tests/facts.test.mjs`, `npm --prefix ui test` oraz `node ui/starter/tests/facts-browser.mjs` z Playwright i Chromium (N8_PLAYWRIGHT_MODULE i N8_BROWSER_EXECUTABLE). Zapisz SHA badanego commitu obok logów.

Przed aktualizacją zatrzymaj procesy i zachowaj spójną kopię SQLite wraz ze stanem operatora. Nowe typy zdarzeń wymagają zgodnego czytnika. Aby wycofać wersję, zatrzymaj wykonawców i zachowaj nową bazę. Uruchom poprzedni kod na oddzielnej kopii sprzed aktualizacji. Uzgodnij późniejsze zakazy, STOP i wydane akcje przed wznowieniem wykonawców.
