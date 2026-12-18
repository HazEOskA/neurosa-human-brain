# NeurOSA N1 / D1-D • Historia i SSE

Lokalna baza D1-C a967fdc. Zmiana dotyczy Brain API. Frontend Lovable pozostaje osobną aplikacją.

## Kontrakt

GET /api/v1/brain/events oraz GET /api/v1/brain/events/stream używają tego samego filtra. Konto projektowe wymaga events:read lub admin oraz przydziału read. Domyślnie otrzymuje zdarzenia wszystkich czytelnych projektów. Opcjonalny projectId zawęża wynik. Brak uprawnień daje 403. Jawny legacy-all bez filtra nadal udostępnia pełny strumień w granicach zakresów operacyjnych.

Filtr obejmuje zapis i łączenie źródeł, sesje, zdarzenia cyklu życia oraz aktualizacje i usunięcia dokumentów z projektem. Starsze wpisy aktualizacji i usunięcia bez projektu są pomijane. Historia globalna pozostaje nienaruszona. Nowe aktualizacje i usunięcia otrzymują projectId z metadanych. Zdarzenia sesji zawierają metadane innych agentów w tym samym uprawnionym projekcie.

afterSequence jest nieujemną bezpieczną liczbą całkowitą. Nieprawidłowy parametr daje 400. W SSE Last-Event-ID wybiera ostatnie widoczne zdarzenie zamiast kursora liczbowego. Nieznany lub niewidoczny identyfikator daje 409 przed otwarciem strumienia. Po odtworzeniu historii odbiorca otrzymuje tylko nowe zdarzenia powyżej granicy odczytanego zbioru i kursora.

## Ograniczenia

Numeracja i hashe pozostają globalne. Luki w numeracji mogą ujawniać aktywność poza projektem. Odbiorca nie zweryfikuje pełnego łańcucha na podstawie wycinka. Konfiguracja uprawnień jest wczytywana przy starcie. Zmiana wymaga restartu i ponownego połączenia. Nie sprawdzono produkcji, proxy, długotrwałego obciążenia ani cofania uprawnień bez restartu.

## Odtworzenie

Z katalogu repozytorium po zastosowaniu n1.patch na bazie D1-C uruchom pnpm exec vitest run tests/project-isolation oraz pnpm test. Polecenia i statusy są w run.sh i status.txt pakietu. run.sh zakłada katalog ../n1 na logi. Testy N1 korzystają z lokalnego HTTP, SQLite i strumieni SSE. Wymagania docelowe są teraz domyślne. Filtr nazw w strict.log wybiera pierwotne 28 przypadków, pozostałe są objęte pełnym przebiegiem.
