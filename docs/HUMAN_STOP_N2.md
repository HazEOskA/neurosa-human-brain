# NeurOSA N2 • STOP projektu

Lokalny backend na bazie cb6f034. Wymaga nowej wersji czytnika zdarzeń. Przed aktualizacją zachowaj kopię SQLite. Stary kod może nie odczytać nowych typów zdarzeń. Nie cofaj wersji na aktywnej bazie bez sprawdzenia kompatybilności i stanu blokad.

## Brain API

- GET /api/v1/projects/{projectId}/state wymaga memory:read i odczytu projektu. Odpowiedź zawiera halted, epoch i eventId. Stan początkowy to false, 0 i null.
- POST /api/v1/projects/{projectId}/stop wymaga jawnego human:stop oraz write dla projektu. JSON zawiera niepusty reason do 500 znaków.
- POST /api/v1/projects/{projectId}/resume wymaga jawnego human:resume, write dla projektu, reason i aktualnego dodatniego epoch. Nieaktualna decyzja zwraca 409.
- Obie operacje POST wymagają Idempotency-Key do 200 znaków. Ponowienie tej samej komendy przez tego samego operatora w projekcie zwraca bieżący stan bez ponowienia skutku. Nowe polecenie STOP zwiększa epoch nawet podczas blokady. Po niepewnym wyniku odczytaj state. Błąd zapisu nie potwierdza zatrzymania.

Admin bez jawnego zakresu oraz legacy-all nie mogą sterować STOP. Przydziel zakresy wyłącznie dedykowanym poświadczeniom operatora. To kontrola tokenu. Potwierdzenie obecności człowieka i ponowne uwierzytelnienie przy wznowieniu wymagają pośrednika z N3. Nie umieszczaj tokenu w przeglądarce.

## Granice gwarancji

HUMAN_STOP i HUMAN_RESUME trafiają do ledgeru SQLite. Stan jest odtwarzany z historii w transakcji. Zablokowane zapisy przez SharedKnowledge, zmiany cyklu życia oraz tworzenie i zamykanie sesji zwracają w API 423. Odczyty działają nadal. Operacja zakończona przed zatwierdzeniem STOP pozostaje zapisana. Globalna aktywacja przez Brain API nie wskazuje projektu, więc jest wstrzymana przy dowolnym aktywnym STOP. Pozostałe projekty nadal zapisują pamięć. Dane sterowania nie są publikowane w projektowym SSE. Globalny legacy-all z events:read widzi pełny ledger.

Bezpośrednie operacje niskopoziomowe, zewnętrzne systemy wykonawcze, interfejs Lovable i kolejki offline pozostają poza zakresem. Nie badano wydajności odtwarzania dużego ledgeru ani awarii całego urządzenia.

## Dowody

W katalogu repozytorium po zastosowaniu n2.patch uruchom pnpm exec vitest run tests/project-isolation/n2.test.ts i pnpm test. Test wyścigu wysyła 20 żądań zapisu obok STOP i sprawdza kolejność ledgeru. Awaria append jest wstrzyknięta. Osobny skrypt python ../n2/restart.py kończy rzeczywisty proces przez SIGKILL po zatwierdzeniu STOP i używa tymczasowej bazy. Polecenia run.sh zakładają katalog ../n2 na logi. Początkowe uwagi lint i formatu dotyczyły wyłącznie testu. Wynik końcowy zawiera status.txt.
