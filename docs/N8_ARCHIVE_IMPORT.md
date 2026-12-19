# N8 — kontrolowany import starego ZIP z kontekstem

Skrypt `scripts/import_context_archive.py` obsługuje przygotowane archiwum z `manifest.json`, `pamiec-podstawowa.jsonl` oraz zadeklarowanymi partiami JSONL. Wymaga Pythona 3.10+ ze standardową biblioteką. Nie wykonuje programów z archiwum, nie rozpakowuje arbitralnych ścieżek, nie uruchamia modelu ani nie wysyła danych do zewnętrznego serwera.

## Najpierw kontrola bez zapisu

PowerShell, z katalogu NeurOSA:

```powershell
py -3.12 scripts/import_context_archive.py `
  --archive 'D:\sciezka\NeurOSA_pamiec_2026-10-17.zip' `
  --report 'D:\OsaTechGPT\data\NeurOSA-N8\import-preflight.json'
```

Domyślnie nie ma połączenia HTTP i nie ma zapisu pamięci. Skrypt sprawdza każdą zadeklarowaną partię, jej rozmiar i SHA-256, hash treści podstawowej, liczbę rekordów, schemat, tytuł w jednostkach UTF-16 zgodnie z API i limit 128 KiB treści dokumentu. Odrzuca niezgodność, nie obcina tekstu. Rekordy muszą mieć rodzaj `observation`; import nie zatwierdza faktów, decyzji ani działań. Metadane redakcji mogą zawierać tylko znane nazwy i nieujemne liczby; swobodny tekst z manifestu nie trafia do raportu.

Kontrola rozpoznaje wybrane wzorce sekretów. Raport podaje tylko ich liczby. Oryginał ZIP jest zachowany. Przy imporcie rozpoznane wartości zostaną zastąpione znacznikiem; receipt rozróżnia hash treści oryginalnej i zapisanej. Kontrola wzorców nie dowodzi wykrycia każdego możliwego sekretu.

Backend może współdzielić dokument dla identycznych treści z różnych źródeł. Dlatego preflight odrzuca archiwum, w którym po redakcji identyczna treść ma różne tytuły lub flagi przypięcia (`AMBIGUOUS_DUPLICATE_SOURCE_METADATA`). Potrzebne jest wtedy jawne rozstrzygnięcie reprezentacji źródła przed pierwszym zapisem, zamiast cichej utraty tytułu. Identyczny tytuł, treść i flaga mogą być deduplikowane. Konflikt z dokumentem zmienionym wcześniej w docelowym projekcie nadal może zatrzymać readback; importer nie nadpisuje takiej korekty.

## Rzeczywisty zapis do wydzielonego projektu

Najpierw uruchom NeurOSA i przygotuj prywatny plik ENV z poświadczeniem mającym `brain:read`, `memory:read` i `memory:write` **wyłącznie dla wybranego projektu historycznego**. To uprawnienie serwera, nie skutek wpisania samego projectId. Konfiguracja zawiera nazwy:

```dotenv
NEUROSA_API_URL=http://127.0.0.1:8644
NEUROSA_BRAIN_ID=OsaBrain
NEUROSA_PROJECT_ID=history-archive
# NEUROSA_API_TOKEN jest ustawiany prywatnie przez operatora.
```

Nie zapisuj tokenu w historii PowerShell, repozytorium lub poleceniu czatu. Nie wykorzystuj poświadczenia operatora z human:resume jako zwykłego tokenu importera.

Dla działającego profilu One użyj operatorskiego CLI N8. Tworzy grant i pełny prywatny ENV dla jednego projektu, bez uprawnień człowieka. Odczytaj rzeczywistą ścieżkę z receipt; foldery mają losowe identyfikatory:

```powershell
$n8GrantOutput = node scripts/provision-project-agent.mjs `
  --state-dir "$env:LOCALAPPDATA\NeurOSA-One-v1" `
  --project-id history-archive --name archive-writer --role writer
if ($LASTEXITCODE -ne 0) { throw 'Nie utworzono grantu importera.' }
$n8Grant = ($n8GrantOutput -join "`n") | ConvertFrom-Json
$n8Receipt = Get-Content -LiteralPath $n8Grant.receiptPath -Raw | ConvertFrom-Json
```

Polecenie wykonuje się raz. Przy wznowieniu wykorzystaj zapisany `receiptPath` i istniejący ENV. Ponowne utworzenie tej samej nazwy jest odrzucane, również po revoke. Panel „Agenci” tworzy obecnie granty dla `personal`; samo przepisanie jego ENV na `history-archive` nie nadaje dostępu. CLI przechowuje granty projektowe oddzielnie i nie edytuje konfiguracji hostów ani indeksu panelu.

```powershell
py -3.12 scripts/import_context_archive.py `
  --archive 'D:\sciezka\NeurOSA_pamiec_2026-10-17.zip' `
  --report 'D:\OsaTechGPT\data\NeurOSA-N8\import-receipts.json' `
  --apply `
  --env-file $n8Receipt.envPath `
  --project-id history-archive
```

Skrypt wymaga HTTP loopback oraz zgodności projektu w argumencie i prywatnym pliku. Przed pierwszym zapisem ponownie weryfikuje całe archiwum. Hash, walidacja i iteracja używają tego samego niezmiennego snapshotu bajtów ZIP. Podmiana pliku w trakcie pracy nie zmienia importowanego źródła. Końcowe `source_original_unchanged` mówi, czy ścieżka nadal zawiera te same bajty. Potwierdza brain ID i ledger, a każdy zapis weryfikuje niezależnym GET dokumentu, tytułem, treścią, rewizją i pełnym hashem. Nie podąża za przekierowaniami. Raport nie może zastąpić wejściowego ZIP ani pliku poświadczeń.

Stan `VERIFIED_LOCAL_WRITE_READBACK` dotyczy zapisu i odczytu. Pole `persistence_after_restart` pozostaje `NOT_TESTED`, dopóki osobny test rzeczywiście nie zrestartuje procesu na tej samej bazie. Sam importer nie restartuje usług.

STOP panelu profilu `personal` nie zatrzymuje automatycznie oddzielnego projektu `history-archive`. Bieżący importer można zatrzymać Ctrl+C; przy nagłym przerwaniu pozostaje ostatni atomowo zapisany checkpoint. Odwołanie wyłącznie jego grantu podczas działającego runtime:

```powershell
node scripts/provision-project-agent.mjs `
  --state-dir "$env:LOCALAPPDATA\NeurOSA-One-v1" `
  --project-id history-archive --name archive-writer --role writer --revoke
```

Odwołanie nie kasuje dokumentów. Wznowienie importu z cofniętym tokenem nie zadziała. Granty writer/reader nie mają prawa STOP ani human:resume; nie używaj tokena operatora w konfiguracji agenta jako obejścia.

## Ponowienie i błąd

Powtórz dokładnie tę samą komendę z tym samym plikiem `--report`. Importer odczytuje poprzednie receipty, sprawdza hash archiwum, wersję polityki, brain ID i projekt. Każdy pomijany zapis wymaga nowego GET kanonicznego powiązania źródła oraz pełnego GET dokumentu z identycznym tytułem, treścią, rewizją i hashem. Sam lokalny raport nie wystarcza do pominięcia zapisu. `resumed_verified` liczy ponownie zweryfikowane odczyty; `writes` i `deduplicated` dotyczą żądań POST w bieżącym uruchomieniu. Zmienione źródło, dokument, rewizja lub sfałszowany receipt zatrzymują wznowienie.

Identyfikator operacji wiąże hash archiwum, projekt, rekord i wersję polityki redakcji. Jeżeli proces przerwie się po zapisie, lecz przed checkpointem, identyczne ponowienie jest deduplikowane przez serwer. Checkpoint jest atomowo zapisywany co 20 potwierdzeń oraz przy kontrolowanym błędzie i zakończeniu. Błąd kończy proces kodem 1; raport zachowuje liczbę potwierdzonych rekordów i kod błędu, bez tekstu prywatnego źródła. Nie cofa zaakceptowanych zapisów i nie usuwa dokumentów.

Domyślny serwer dopuszcza 120 żądań na minutę dla tego samego poświadczenia, metody i ścieżki. Importer zachowuje odstęp co najmniej 0,55 s między takimi żądaniami, także przy wznowieniu odczytów źródeł. HTTP 429 uruchamia najwyżej trzy ponowienia po 61 s, z komunikatem postępu co 15 s. Nie podnosi limitu serwera. **7608 rekordów wymaga około 70 minut plus czas I/O**, o ile nie ma dodatkowych przerw. Wznowienie nie wysyła ponownie potwierdzonego początku przez POST, ale nadal musi odczytać i sprawdzić jego źródła. To kontrola trwałego zapisu, nie natychmiastowa animacja.

Przy zmienionym archiwum lub polityce redakcji powstaje nowy zestaw źródeł historycznych. Nie jest to automatyczna aktualizacja zaakceptowanych faktów CURRENT. Dalszy odczyt powinien jawnie wybierać HISTORY; CURRENT/ACTIONABLE mają odrębne warunki.

## Testy

```powershell
py -3.12 scripts/tests/test_context_archive.py
```

Testy używają wyłącznie małego syntetycznego ZIP i własnej bazy tymczasowej. Uruchamiają rzeczywisty proces Brain API z bieżącego katalogu, wykonują zapis, kanoniczny readback, ponowienie, wznowienie, odczyt drugim poświadczeniem, odmowę zapisu i obcego projektu oraz restart tej samej SQLite. Sprawdzają też sfałszowane receipty i podmianę ścieżki ZIP podczas prawdziwego wywołania HTTP. Oddzielne testy algorytmu tempa i limitu ponowień używają kontrolowanego zegara i odpowiedzi testowej; nie są dowodem zachowania serwera. Nie używają prywatnej paczki ani istniejących danych użytkownika. Sam backend musi mieć zainstalowane zamrożone zależności i Node 24.

Frontend: N/A dla tego CLI. Test natywnego hosta Hermes/Claude/Codex pozostaje osobnym dowodem.
