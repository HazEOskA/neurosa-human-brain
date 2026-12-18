# NeurOSA • D1-B • Uprawnienia do projektów

17 grudnia 2026 • lokalna baza D1-A `a997c2beac28beef902f91b5ee090b1a73e572c6`

## Konfiguracja

Dla każdego klienta w prywatnym pliku wskazanym przez `NEUROSA_CREDENTIALS_FILE` podaj token, agentId, scopes i projectAccess. Plik ma pierwszeństwo przed zmiennymi pojedynczych kont. Przykładowe pole dla dwóch projektów wygląda tak.

```json
{
  "projectAccess": [
    { "projectId": "A", "read": true, "write": true },
    { "projectId": "B", "read": true, "write": false }
  ]
}
```

Dla pojedynczego operatora ustaw `NEUROSA_API_SCOPES` oraz `NEUROSA_PROJECT_ACCESS` (sama tablica JSON). Domyślne zakresy operatora są puste. Dodatkowy token OSA Proof ma osobne `NEUROSA_OSA_PROOF_PROJECT_ACCESS`. Nie dziedziczy projektów operatora. Brak przydziału lub pusta lista zamykają dostęp do pamięci również dla zakresu admin. Nazwy projektów rozróżniają wielkość liter. Konfiguracja odrzuca zduplikowane przydziały, symbol * i niepoprawne typy. Zmiana konfiguracji wymaga restartu procesu.

Wyłącznie dla świadomie współdzielonej bazy można ustawić `"projectAccess":"legacy-all"` albo wartość tekstową `legacy-all` dla konkretnego konta w środowisku. To otwiera operacje w całym mózgu w granicach scopes, także dla przyszłych projektów. Nie używać dla kont wymagających izolacji. Przy migracji zachowaj poprzednią konfigurację poza repo, przypisz klientom projekty i sprawdź dostęp po restarcie. Cofnięcie samego D1-B do D1-A przywraca model wspólnej pamięci i wymaga przywrócenia starszego formatu konfiguracji.

## Zakres działania

- Brain API sprawdza uprawnienia operacyjne i przydział. Pamięć wymaga odpowiednio memory:read lub memory:write, kontekst CORE również brain:read. Status mózgu pozostaje dostępny z brain:read.
- Dla kont projektowych użyj HISTORY, CURRENT lub ACTIONABLE z projectId. Ta sama kontrola działa w wyszukiwaniu dokumentów z parametrami. ACTIONABLE pozostaje wyborem kandydatów do działania.
- Zapis przez remember i observe wymaga projektu. Przy kończeniu sesji projekt pochodzi z sesji i jest ponownie sprawdzany. Obowiązuje dotychczasowa kontrola właściciela i zgodności wpisów.
- Do D1-C konta projektowe otrzymują 403 dla odczytu bez trybu, listy globalnej, dostępu do dokumentu po ID i własnych ścieżek. W SDK wywołanie startSession bez trybu może utworzyć sesję OPEN przed odmową pobrania kontekstu. Użyj jawnego trybu przy starcie.
- Do D1-D historia zdarzeń i SSE są zamknięte dla kont projektowych. Globalne operacje runtime, w tym aktywacje, wymagają trybu zgodności. Nie ma jeszcze filtrowania strumienia.
- Kontrole dotyczą warstwy HTTP. Bezpośrednie wywołania domenowe i dostęp do SQLite pozostają w zaufanej części systemu. Nie sprawdzano izolacji fizycznej, działania w produkcji ani blokady zewnętrznych akcji.

## Weryfikacja

`pnpm exec vitest run tests/project-isolation` sprawdza 58 przypadków. Macierz D1-A korzysta z realnych przydziałów. Domyślne testy pięciu odroczonych ścieżek wymagają 403. Testy wcześniejszej wspólnej bazy mają jawny dostęp legacy-all.

`D1A_STRICT=1 pnpm exec vitest run tests/project-isolation/d1a.test.ts` wymaga również poprawnego zwrócenia dozwolonych danych przez odroczone ścieżki. Wynik wynosi 23/28. Pięć niepowodzeń dotyczy dostępności danych własnego projektu. W D1-A odczyt i zapis poza przydziałem odpowiadały za sześć dalszych niepowodzeń. W D1-B wszystkie 20 kombinacji odczytu i zapisu przechodzi testy.

Testy procesu startują z wygenerowanymi tokenami i tymczasowymi bazami. Sprawdzają domyślną odmowę, niezależne konta operatora i Proof oraz pierwszeństwo pliku. Test smoke:deployment wykonano w trybie procesu z jawną zgodnością, bez Dockera.
