# NeurOSA • D1-C • Dokumenty i kontekst projektu

Baza lokalna D1-B `1d890aa8c60a5615efaf1284692345ea42a5c005`. Zasady poniżej aktualizują opis tymczasowych blokad w D1-B.

## Dostęp

- Konta projektowe mogą odczytać dokument po ID z prawem read oraz zmienić lub usunąć go z prawem write. Nadal obowiązują uprawnienia operacyjne i kontrola rewizji. Brak jednoznacznego właściciela oznacza odmowę. SharedKnowledge.owners porównuje projekt ze zdarzeń MEMORY_WRITTEN i SOURCE_LINKED z bieżącymi metadanymi.
- Ścieżki pozostają wspólne w bazie. Zajęta ścieżka innego projektu po normalizacji powoduje odmowę. Dwa projekty powinny używać odrębnych nazw ścieżek.
- Lista i wyszukiwanie bez trybu wymagają jednego czytelnego projektu. Klient z wieloma projektami używa jawnego trybu i projectId dla wyszukiwania. SDK przekazuje legacyProjectId przy starcie i ponownym odczycie sesji bez trybu. Serwer sprawdza uprawnienia. Przypięcia CORE, rewizje i FTS podlegają ograniczeniu do projektu. Legacy pozostaje historyczne.
- Jawne legacy-all utrzymuje szeroki dostęp. Stary serwer nie gwarantuje interpretacji nowego pola SDK. Najpierw aktualizuj serwer.
- Nowe potwierdzenia zapisu zależą od projektu, mózgu, agenta i klucza. Odczyt starszego potwierdzenia wymaga zgodności właściciela. Powrót do D1-B bez przeniesienia nowych potwierdzeń może spowodować ponowne wykonanie zapisu. Brak migracji schematu.
- Kontrola własności skanuje ledger i odczytuje metadane dokumentów. Wydajność dla dużych baz i współbieżność wielu procesów pozostają niezweryfikowane.

## Weryfikacja lokalna

W katalogu repozytorium z zależnościami uruchom `pnpm exec vitest run tests/project-isolation` (76/76), następnie `pnpm test` (335/335). Testy używają syntetycznych danych w SQLite, SDK i lokalnego Brain API.

`D1A_STRICT=1 pnpm exec vitest run tests/project-isolation/d1a.test.ts -t "^(?!D1C)"` wybiera pierwotne 28 przypadków. 25 PASS i 3 FAIL. Historia zdarzeń, wznowienie SSE i SSE na żywo dla kont projektowych zwracają 403. Domyślna regresja wymaga tej odmowy do D1-D. Tryb docelowy wymaga dostarczenia zdarzeń własnego projektu. Nie testowano zewnętrznych akcji, produkcji ani Dockera.
