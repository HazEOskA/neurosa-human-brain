# N8 — integracja Windows: trwała pamięć i lokalni klienci MCP

**Jeden start:** `npm start` w katalogu głównym NeurOSA uruchamia panel i lokalne Brain API. Dane SQLite mogą pozostać na dysku D, a prywatny stan i granty — w AppData. Agent łączy się przez istniejący adapter MCP STDIO do tego API.

## Stan dowodów

| Zakres                                                | Stan przy przygotowaniu N8 | Co ten wynik obejmuje                                                                                                                                 |
| ----------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rzeczywisty MCP → HTTP → SQLite na Linux              | **PASS**                   | Osobny proces MCP, `tools/call`, HISTORY z referencjami, zapis/odczyt, restart tej samej bazy, odmowa zapisu i obcego projektu oraz odwołanie grantu. |
| Windows: pierwszy start, ACL, procesy i te same testy | **BLOCKED**                | Docelowe urządzenie było offline. Tej instrukcji nie należy traktować jako potwierdzenia wykonania na Windows.                                        |
| Natywne sesje Hermes / Claude Code / Codex / OpenCode | **BLOCKED**                | Wymagają rzeczywistego wywołania narzędzia i odebranego wyniku w danym kliencie.                                                                      |
| Fragmenty konfiguracji poniżej                        | **CONFIG_ONLY**            | Są wzorami do scalenia z istniejącymi ustawieniami; ich obecność nie tworzy połączenia.                                                               |

Zakres testu Linux można sprawdzić w [runtime.test.mjs](../ui/starter/tests/runtime.test.mjs) i [test_context_archive.py](../scripts/tests/test_context_archive.py). Testy algorytmów z kontrolowanym zegarem/transportem mają osobny zakres. Nie zastępują rzeczywistego wywołania API lub sesji hosta. **CLAIM NOT PROOF.**

## 1. Pierwszy start i wybór katalogów

Wymagany jest **Node.js 24+ z npm**. Import starego ZIP dodatkowo wymaga Pythona 3.10+; polecenia poniżej używają dostępnego lokalnie `py -3.12`. Ścieżki na D są przykładami, które należy dopasować do położenia sprawdzonego kodu.

Przed pierwszym startem sprawdź, czy nie ma już profilu w `$env:LOCALAPPDATA\NeurOSA-One-v1` lub bazy wybranej w poprzedniej sesji. Istniejącego profilu nie wolno zastępować pustą bazą przy zmianie katalogu. Zatrzymaj poprzednią instancję i zachowaj kopię danych, stanu oraz konfiguracji klientów.

PowerShell w katalogu zawierającym główny `package.json`:

```powershell
Set-Location 'D:\OsaTechGPT\runtime\NeurOSA-N8'
$env:NEUROSA_DATA_DIR = 'D:\OsaTechGPT\data\NeurOSA-N8'
$env:NEUROSA_STATE_DIR = Join-Path $env:LOCALAPPDATA 'NeurOSA-One-v1'
$env:NEUROSA_API_PORT = '8644'
npm start
```

Ten sam zestaw trzech zmiennych ustawiaj przy każdym kolejnym starcie. Zmienna ustawiona w bieżącym PowerShell nie jest automatycznie trwałą konfiguracją systemu. Nie trzeba uruchamiać API, Vite ani MCP w kolejnych oknach dla każdego klienta.

Pierwszy start instaluje zależności backendu i UI z zamrożonych lockfile. Potrzebuje dostępu do źródła pakietów; problem z pakietem natywnym SQLite jest błędem instalacji, a nie poprawnym startem. Kolejne uruchomienia korzystają z `.neurosa/one-install.json`, jeżeli zgadzają się środowisko i lockfile. Zmiana Node, platformy lub lockfile unieważnia ten cache.

Obsługiwane warianty:

```powershell
npm start -- --no-open
npm start -- --install-only
npm start -- --port=5189
npm start -- --demo
```

| Ustawienie          | Działanie                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `NEUROSA_DATA_DIR`  | Bezwzględny katalog `brain.db` i `running.lock`. Bez ustawienia na Windows: `%LOCALAPPDATA%\NeurOSA-One-v1`.                    |
| `NEUROSA_STATE_DIR` | Bezwzględny prywatny katalog `runtime.json`, grantów i klientów. Domyślne AppData nie przesuwa się wraz z ustawieniem DATA_DIR. |
| `NEUROSA_API_PORT`  | Port API, domyślnie 8644 przy tworzeniu profilu. Po utworzeniu profilu musi zgadzać się z zapamiętanym portem.                  |
| `--port=...`        | Port panelu, domyślnie 5178. Nie zmienia portu API.                                                                             |
| `--install-only`    | Przygotowanie zależności bez uruchamiania panelu/API.                                                                           |
| `--demo`            | Oddzielna tymczasowa baza i dane fikcyjne. Nie używać do importu prywatnego archiwum.                                           |

Runtime sam tworzy nowe prywatne katalogi i ustawia ich DACL na Windows. Istniejące katalogi weryfikuje bez automatycznego zmieniania ich praw. Błąd ACL, zajęty port lub niezgodność `runtime.json` wymaga wyjaśnienia przyczyny. Nie usuwaj profilu, grantów ani blokady w celu obejścia błędu.

`runtime.json` wiąże stan z bezwzględną ścieżką bazy, projektem `personal` i portem API. Brak zgodności kończy start błędem. Nie istnieje flaga automatycznej migracji danych; przeniesienie wcześniej używanej bazy wymaga kontrolowanej kopii i uzgodnienia profilu z zachowaniem poświadczeń.

## 2. Panel, PAIR i prawdziwy magazyn

Otwórz dokładny adres z linii `OPEN`, zwykle `http://127.0.0.1:5178/`. Panel sprawdza origin; zamiana adresu na inną nazwę hosta może zostać odrzucona. Wprowadź jednorazowy `PAIR` z terminala w formularzu **Połącz pamięć**.

Terminal pokazuje również `BRAIN_API`, `PRIVATE_STATE`, `STARTER_MCP` i osobny kod `RESUME`. PAIR/RESUME służą operatorowi panelu, nie są poświadczeniami MCP. Sesja przeglądarki wygasa po godzinie lub restarcie procesu. Nowy PAIR jest generowany na starcie; nie próbuj ponownie używać już zużytego kodu.

Sprawdź etykietę magazynu:

- **Połączono · trwała SQLite** — lokalny Brain API i baza wskazana przez DATA_DIR.
- **Połączono · IndexedDB** — dane tej przeglądarki w wariancie web; nie jest to baza odczytywana przez lokalne agenty.
- Animacja mózgu i jej licznik nie są dowodem zapisu ani odczytu.

Panel **Brain API · personal** i **Agenci MCP** znajduje się pod `/konsola?tab=pamiec`. Niższe zakładki konsoli mogą pokazywać osobny magazyn przeglądarki, co jest opisane w UI. Stan podłączonych klientów oceniaj na podstawie Brain API i odpowiedzi MCP.

## 3. Kopia przed zmianą i przed importem

Zamknij runtime przez **Ctrl+C** i poczekaj na zakończenie Brain API. Wykonaj zimną kopię całych katalogów DATA_DIR i STATE_DIR do sprawdzonego prywatnego katalogu poza oboma źródłami. Uwzględnij obecne pliki SQLite `brain.db`, `brain.db-wal`, `brain.db-shm` i `brain.db-journal`; nie kopiuj samego `brain.db` z pracującego procesu.

Stan i pliki env zawierają sekrety. Miejsce kopii powinno mieć uprawnienia prywatnego użytkownika. Nie dołączaj kopii do repo, publicznego PR ani wydania ZIP.

Przed dodaniem wpisu MCP zrób też kopię tylko dotykanego pliku klienta:

| Klient      | Miejsce do sprawdzenia i zachowania                                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Hermes      | `Join-Path $env:HERMES_HOME 'config.yaml'` po potwierdzeniu rzeczywistego HERMES_HOME.                                                  |
| Claude Code | `Join-Path $env:USERPROFILE '.claude.json'`. Wpis local scope pozostaje w tym pliku pod ścieżką projektu.                               |
| Codex       | `Join-Path $env:USERPROFILE '.codex\config.toml'`, z uwzględnieniem rzeczywistego CODEX_HOME, jeżeli został ustawiony.                  |
| OpenCode    | `Join-Path $env:USERPROFILE '.config\opencode\opencode.jsonc'` lub istniejący `opencode.json`; sprawdź też aktywne nadpisania projektu. |

Nie nadpisuj całego pliku gotowym fragmentem. Po zmianie porównaj dodany serwer i potwierdź zachowanie niepowiązanych wpisów, uprawnień, hooków i skills.

**Claude i wielkość liter:** `.claude.json` może mieć klucze projektów różniące się tylko wielkością liter. Windows PowerShell `ConvertFrom-Json` może wtedy odmówić odczytu albo parser może je niepoprawnie scalić. Nie traktuj błędu jako pustej konfiguracji. Do edycji całego pliku użyj narzędzia zachowującego dokładne klucze, np. właściwego CLI lub standardowego parsera JSON Node/Python. Poniższe użycie ConvertFrom-Json dotyczy tylko nowego, pojedynczego pliku MCP wygenerowanego przez NeurOSA.

## 4. Oddzielny reader dla każdego hosta

Dla projektu `personal` użyj **Agenci MCP → Nazwa agenta → Dodaj agenta**, pozostawiając **Zezwól na zapis** wyłączone. Utwórz osobnych czytelników dla Hermesa, Claude Code, Codexa i OpenCode. Każdy dostaje własny token; nie rozdzielaj jednego Startera między wszystkie aplikacje.

**Konfiguracja → Kopiuj JSON / Pobierz JSON** pokazuje rzeczywisty command i args. Użyj danych z tego konkretnego czytelnika. Typowy układ trwałego stanu to:

```text
STATE_DIR/runtime.json
STATE_DIR/agents/<sha256-tokena>
STATE_DIR/clients/agents.json
STATE_DIR/clients/agent-<32-znakowy-id>/reader.env
STATE_DIR/clients/agent-<32-znakowy-id>/readonly-mcp.json
```

Identyfikator agenta i folder są losowe. Nie istnieje obietnica ścieżki `clients/hermes-history.env` ani `clients/archive-writer.env`. `STARTER_MCP` wskazuje plik tylko Startera. Pozostałe ścieżki odczytuj z konfiguracji wybranego agenta; `agents.json` zawiera jego nazwę/id/rolę i stan odwołania, bez tokena.

Reader uruchamia istniejący `ui/starter/src/mcp.mjs --env-file <rzeczywisty plik>`. Profil `n8-history` wymusza **HISTORY** i jeden projekt. Dostępne są dwa narzędzia: `neurosa_status` i `neurosa_recall`. Odczyt historii zachowuje sprzeczne źródła i korekty; nie nadaje im automatycznie statusu CURRENT lub zgody na działanie.

**Testuj MCP** uruchamia realny proces adaptera, handshake, listę narzędzi i recall. Dla projektu personal dopuszcza pusty wynik, dlatego **Odczyt MCP ✓** nie dowodzi obecności konkretnego importu. Potrzebny jest dodatkowy odczyt znanego markera i referencji, opisany niżej. Po restarcie grant pozostaje, ale znacznik poprzedniego testu nie jest odtwarzany.

Panel tworzy grant dla aktualnego projektu personal; nie przyjmuje dowolnego projectId. Writer utworzony w tym panelu też dotyczy personal. Dla wydzielonego archiwum lub testów użyj poniższego operatorowego CLI.

## 5. Projekt archiwum: sprawdzony provisioning operatora

Istniejący [provision-project-agent.mjs](../scripts/provision-project-agent.mjs) tworzy niezależny grant reader/writer dla wskazanego projektu. **Runtime musi działać** zarówno przy tworzeniu, jak i przy sprawdzanym odwołaniu. CLI weryfikuje prywatny profil i lokalne API; nie zmienia konfiguracji hostów ani panelowego clients/agents.json.

Otwórz drugie okno PowerShell. Zmienne z pierwszego okna nie są automatycznie dostępne w nowym:

```powershell
Set-Location 'D:\OsaTechGPT\runtime\NeurOSA-N8'
$n8State = Join-Path $env:LOCALAPPDATA 'NeurOSA-One-v1'
node scripts/provision-project-agent.mjs --help
node scripts/provision-project-agent.mjs --state-dir $n8State --project-id history-archive --name archive-writer --role writer
```

Po każdym poleceniu sprawdź kod zakończenia i wynik JSON. Sukces tworzenia ma status `ACTIVE` oraz pola `id`, `projectId`, `role`, `receiptPath` i `manifestPath`. Nie wypisuje tokena. ACTIVE potwierdza przygotowany grant i rzeczywistą kontrolę dostępu do wskazanego projektu; nie oznacza jeszcze importu ani podłączenia natywnego hosta.

Dla wspólnego archiwum utwórz oddzielnego readera każdego objętego zakresem hosta:

```powershell
node scripts/provision-project-agent.mjs --state-dir $n8State --project-id history-archive --name hermes-history --role reader
node scripts/provision-project-agent.mjs --state-dir $n8State --project-id history-archive --name claude-history --role reader
node scripts/provision-project-agent.mjs --state-dir $n8State --project-id history-archive --name codex-history --role reader
node scripts/provision-project-agent.mjs --state-dir $n8State --project-id history-archive --name opencode-history --role reader
```

Analogiczny wydzielony writer do syntetycznych testów, jeżeli jest objęty danym przebiegiem:

```powershell
node scripts/provision-project-agent.mjs --state-dir $n8State --project-id n8-benchmark --name benchmark-writer --role writer
```

Są to jednorazowe operacje provisioningu. **Restart runtime nie wymaga ich ponowienia.** Powtórzenie tworzenia z tą samą znormalizowaną nazwą kończy się `NAME_ALREADY_EXISTS`; nie oznacza reuse ani rotacji. Nazwy są sprawdzane także wobec panelu. Dotyczy to również nazw odwołanych klientów. Istniejącego wpisu używaj na podstawie zachowanego receipt; nową tożsamość twórz świadomie pod inną nazwą.

CLI prowadzi oddzielny stan:

```text
STATE_DIR/project-agents/manifest.json
STATE_DIR/project-agents/agent-<32-znakowy-id>/reader.env   lub writer.env
STATE_DIR/project-agents/agent-<32-znakowy-id>/mcp.json
STATE_DIR/project-agents/agent-<32-znakowy-id>/receipt.json
STATE_DIR/agents/<sha256-tokena>
```

Receipt wskazuje dokładne `envPath` i `configPath`. Zawiera też id, nazwę, projekt, rolę, serverKey, ścieżkę grantu i hashe integralności. Identyfikator/folder są generowane; nie zgaduj ich i nie publikuj plików env. Nie edytuj wygenerowanych env/MCP/receipt „w miejscu”: późniejsza weryfikacja porównuje ich hashe i binding runtime. Konfigurację hosta scalaj z kopii wpisu, zachowując wskazane command/args.

Reader dostaje tylko `brain:read` i `memory:read`, a writer dodatkowo `memory:write` — dla jednego projektu. Żaden nie otrzymuje `human:resume` ani poświadczenia operatora. Writer używa istniejącego `ui/starter/writer.mjs` i pełnego [Connect MCP](../apps/neurosa-connect/src/mcp.ts): project_state, start_session, recall, remember i complete_session. W pełnym Connect jawnie podawaj projekt i tryb odczytu w argumentach narzędzi; sam profil env nie zmienia kontraktu pięciu narzędzi. Importer ZIP używa writer env zawierającego URL, token, brain ID i projekt.

Klienci projektowi nie pojawiają się w panelowym agents.json. Receipt i manifest są ich źródłem tożsamości, a backend rozpoznaje trwały grant przy żądaniach. Jeśli w hoście zachowujesz również czytelnika personal, dodaj archiwum pod inną nazwą serwera MCP; nie przepinaj istniejącego env między projektami.

Odwołanie wymaga **dokładnie tej samej nazwy, projektu i roli** z receipt oraz dodatkowego --revoke. Przykład tylko dla czytelnika utworzonego wyżej:

```powershell
node scripts/provision-project-agent.mjs --state-dir $n8State --project-id history-archive --name hermes-history --role reader --revoke
```

Wynik `REVOKED` obejmuje usunięcie tylko zweryfikowanego grantu i sprawdzenie odmowy API 401. Prywatne env/config/receipt oraz wpis manifestu pozostają do audytu; usunięcie wpisu z hosta jest osobnym krokiem. Dokumenty pamięci pozostają. Odwołanie nie regeneruje tokena. Przy niezgodności profilu/receipt albo `provision.lock` CLI kończy się błędem; nie ma automatycznego usuwania takiej blokady.

[Testy provisioningu](../scripts/provision-project-agent.test.mjs) mają rzeczywisty dowód Linux: osobny proces API/SQLite, oba wygenerowane transporty MCP, izolacja projektów, restart, odwołanie i brak tokenów w stdout/stderr. Test natywnego Windows i aplikacji agentów pozostaje jawnie BLOCKED. Kontrola ACL na Windows wymaga uruchomienia na tym systemie.

## 6. Dopasowanie konfiguracji do hosta — CONFIG_ONLY

Zachowaj kopie z sekcji 3. Przygotuj rzeczywisty JSON wybranego czytelnika z panelu albo receipt provisioningu. Możesz odczytać z niego bezpieczne metadane:

```powershell
$n8McpJson = Read-Host 'Bezwzględna ścieżka do JSON MCP wybranego czytelnika'
$n8Config = Get-Content -LiteralPath $n8McpJson -Raw | ConvertFrom-Json
$n8Entries = @($n8Config.mcpServers.PSObject.Properties)
if ($n8Entries.Count -ne 1) { throw 'Wybierz konfigurację jednego klienta NeurOSA' }
$n8Entry = $n8Entries[0].Value
$n8Command = [string]$n8Entry.command
$n8Args = @($n8Entry.args)
$n8Entry | Select-Object command, args
```

Nie odczytuj na ekran zawartości wskazanego pliku env. Skopiuj command i całą tablicę args bez podmiany na katalog innego klienta. Poniższe symbole `COMMAND_Z_JSON`, `MCP_MJS_Z_ARGS` i `READER_ENV_Z_ARGS` są miejscami do zastąpienia; nie są ścieżkami ani działającymi poświadczeniami.

### Hermes

Sprawdź rzeczywisty HERMES_HOME i aktywny launcher. Nie zakładaj `~/.hermes` po przenosinach instalacji. Jeżeli wersje z metadanych pakietu, źródła Git i stampu instalacji różnią się, ustal tożsamość faktycznie uruchamianego klienta przed zmianą; nie wykonuj automatycznej aktualizacji.

**CONFIG_ONLY**, dodatkowy wpis w `config.yaml`:

```yaml
mcp_servers:
  neurosa-history:
    command: "COMMAND_Z_JSON"
    args:
      - "MCP_MJS_Z_ARGS"
      - "--env-file"
      - "READER_ENV_Z_ARGS"
    enabled: true
```

Scal jeden wpis z istniejącym mcp_servers. Po konfiguracji `hermes mcp test neurosa-history` sprawdza połączenie/listę narzędzi; nie jest pełnym dowodem sesji modelu.

### Claude Code

Proponowany **local scope** zapisuje konfigurację dla wybranego workspace w `~/.claude.json`, bez zmieniania repozytoryjnego `.mcp.json`. Zachowaj dokładną ścieżkę workspace oraz istniejące klucze.

**CONFIG_ONLY**, kształt pojedynczego wpisu:

```json
{
  "mcpServers": {
    "neurosa-history": {
      "type": "stdio",
      "command": "COMMAND_Z_JSON",
      "args": ["MCP_MJS_Z_ARGS", "--env-file", "READER_ENV_Z_ARGS"]
    }
  }
}
```

Nie wklejaj tego wrappera jako całej zawartości .claude.json. Obsługiwany sposób dodania po przeglądzie i kopii, z katalogu właściwego workspace, korzysta z wartości odczytanych powyżej:

```powershell
claude mcp add --transport stdio --scope local neurosa-history -- $n8Command @n8Args
claude mcp get neurosa-history
```

To zmienia konfigurację lokalną klienta po świadomym uruchomieniu polecenia; nie zostało wykonane w ramach przygotowania tego dokumentu. Zakresy i składnię opisuje [dokumentacja Claude Code MCP](https://code.claude.com/docs/en/mcp).

### Codex

**CONFIG_ONLY**, dodatkowa sekcja w istniejącym config.toml:

```toml
[mcp_servers.neurosa_history]
command = 'COMMAND_Z_JSON'
args = ['MCP_MJS_Z_ARGS', '--env-file', 'READER_ENV_Z_ARGS']
```

Zachowaj pozostałe serwery i ustawienia. `codex mcp get neurosa_history` potwierdza wpis, nie wykonuje za agenta odczytu historii. Wersja npm CLI i wersja CLI osadzonego w Desktop mogą się różnić — testuj aplikację, której faktycznie używasz.

### OpenCode V2

**CONFIG_ONLY**, dodatkowy serwer w opencode.json/opencode.jsonc:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "neurosa-history": {
        "type": "local",
        "command": ["COMMAND_Z_JSON", "MCP_MJS_Z_ARGS", "--env-file", "READER_ENV_Z_ARGS"],
        "protocol": "legacy",
        "disabled": false
      }
    }
  }
}
```

V2 używa `mcp.servers`, tablicy command i pola `disabled`. Nie kopiuj starszego schematu z nazwami bezpośrednio pod mcp ani pola enabled. `legacy` odpowiada obecnemu handshake Startera 2025-06-18. Sprawdź `opencode mcp list` i rzeczywiste wywołanie. Szczegóły: [MCP V2](https://opencode.ai/docs/mcp-servers) oraz [lokalizacje konfiguracji](https://opencode.ai/docs/config/).

Lokalny REST `/api/v1` nie jest serwerem MCP HTTP. Nie wpisuj wymyślonego URL `http://127.0.0.1:8644/mcp`. Klient w chmurze lub na innym komputerze nie ma dostępu do loopback Windows. Dla takiego klienta ten dokument jest **HANDOFF / CONFIG_ONLY**; nie uruchamia tunelu ani publicznej usługi.

## 7. Kontrolowany import starego ZIP i wznowienie

Duży ZIP z manifestem i partiami JSONL importuje [scripts/import_context_archive.py](../scripts/import_context_archive.py), zgodnie z [N8_ARCHIVE_IMPORT.md](N8_ARCHIVE_IMPORT.md). Nie wgrywaj go jako dowolnego tekstu do Memory Bridge. Małe wejścia UI mają własne limity i podgląd.

Ustaw rzeczywistą ścieżkę archiwum i prywatny katalog raportów. Preflight nie potrzebuje tokena i domyślnie nie łączy się z HTTP:

```powershell
$n8Archive = Read-Host 'Bezwzględna ścieżka do starego ZIP'
$n8Reports = 'D:\OsaTechGPT\data\NeurOSA-N8\reports'
py -3.12 scripts/import_context_archive.py --archive $n8Archive --report (Join-Path $n8Reports 'archive-preflight.json')
```

Najpierw oceń wynik: hashe wszystkich partii, liczbę rekordów, limity, rodzaj observation i ewentualny konflikt metadanych identycznej treści. Oryginał pozostaje zachowany. Rozpoznane sekrety są redagowane, raport podaje liczniki; nie oznacza to wykrycia każdego możliwego sekretu.

Po udanym preflight i kopii wykonaj zapis poświadczeniem **writer dla history-archive** z provisioningu, bez tokena operatora:

```powershell
$n8WriterReceiptPath = Read-Host 'receiptPath importera archive-writer z wyniku provisioningu'
$n8WriterReceipt = Get-Content -LiteralPath $n8WriterReceiptPath -Raw | ConvertFrom-Json
if ($n8WriterReceipt.role -ne 'writer' -or $n8WriterReceipt.projectId -ne 'history-archive') { throw 'Niewłaściwy receipt importera' }
$n8ImportEnv = [string]$n8WriterReceipt.envPath
$n8ImportReport = Join-Path $n8Reports 'archive-receipts.json'
py -3.12 scripts/import_context_archive.py --archive $n8Archive --report $n8ImportReport --apply --env-file $n8ImportEnv --project-id history-archive
```

`NEUROSA_PROJECT_ID` w env i --project-id muszą być zgodne z serwerowym grantem. Zwykły writer.env z panelu personal zawiera tylko URL/token i nie zastępuje przygotowanego profilu importera. Reader personal nie odczyta history-archive; host potrzebuje osobnego readera tego projektu.

**Wznowienie:** powtórz dokładnie tę samą komendę --apply, z tym samym ZIP, projektem, polityką i plikiem archive-receipts.json. Nie ma flagi --resume. Importer ponownie odczytuje kanoniczne źródło i dokument dla każdego potwierdzonego rekordu; sam receipt nie wystarcza do pominięcia zapisu. Nie uruchamiaj preflight z nazwą reportu używaną do receiptów — zastąpiłby wynik potrzebny do wznowienia.

Znaczenie wyniku:

- `VERIFIED_LOCAL_WRITE_READBACK` — zapis i niezależny kanoniczny GET dokumentu zgadzają się co do treści, rewizji i SHA-256.
- `resumed_verified` — liczba wcześniej potwierdzonych rekordów, ponownie sprawdzonych podczas bieżącego uruchomienia.
- `PARTIAL_OR_FAILED` lub kod zakończenia 1 — nie ukończono całości. Zachowaj receipt i zaakceptowane zapisy; nie kasuj bazy.
- `persistence_after_restart=NOT_TESTED` — importer sam nie restartuje usług. Trwałość trzeba sprawdzić oddzielnie.

Limit tempa pozostaje aktywny. Importer ogranicza żądania i ponawia 429 w skończonym zakresie. Liczniki postępu oraz checkpointy są dowodami postępu, a animacja UI nimi nie jest. Nie podnoś limitów ani nie zmieniaj archiwum w celu pominięcia błędu wznowienia.

## 8. Prawdziwy odczyt MCP i sesja hosta

Najpierw przeprowadź próbę na syntetycznym kontekście. [context.md](../ui/starter/tests/fixtures/context.md), [context-neutral.json](../ui/starter/tests/fixtures/context-neutral.json) i [context-chatgpt.json](../ui/starter/tests/fixtures/context-chatgpt.json) zawierają te same 15 zdarzeń. Lokalny Memory Bridge obsługuje podgląd i potwierdzenie importu do personal. Zachowaj zwrócony documentId, revision i SHA-256. Sam podgląd nie zapisuje danych.

Dla readera tego samego projektu i wartości command/args z sekcji 6 poniższe polecenie wysyła rzeczywiste żądania do procesu MCP, bez modelu. Po wykonaniu kontroluj odpowiedzi JSON-RPC, nie sam kod zakończenia procesu:

```powershell
@'
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"N8 Windows operator check","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"neurosa_status","arguments":{}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"neurosa_recall","arguments":{"query":"SYNTHETIC_N8","maxChars":16000}}}
'@ | & $n8Command @n8Args
```

Oczekiwane: dwa narzędzia read-only, status właściwego OsaBrain, mode=HISTORY, prawidłowy projectId, marker syntetyczny i referencje zgodne z zapisanym dokumentem. Błąd protokołu, isError, obcy projekt albo brak oczekiwanej referencji oznaczają brak zaliczenia. Przed udostępnieniem logu usuń prywatną treść; zachowaj identyfikatory/revisions/hashe potrzebne do dowodu.

To nadal **test adaptera**, nie natywnego hosta. W rzeczywistej sesji klienta wykonaj minimalny prompt:

> Wywołaj neurosa_status i neurosa_recall serwera NeurOSA dla SYNTHETIC_N8. Zwróć brainId, projectId, mode oraz documentId, revision i contentHash z wyniku narzędzia. Test wykonuje tylko odczyt.

Dowodem są zdarzenia tool call/tool result z tej aplikacji oraz zgodny rekord backendu. Tekst modelu bez wywołania albo status Connected nie wystarczą. Korzystaj z wcześniej autoryzowanego konta/modelu; nie twórz nowych kluczy ani płatnych połączeń w ramach diagnostyki transportu. Przy braku dostępnej natywnej sesji jej wynik pozostaje BLOCKED, nawet gdy test adaptera ma PASS.

## 9. Restart, STOP i odwołanie

Zamknij runtime, uruchom ponownie `npm start` z tymi samymi DATA_DIR, STATE_DIR i API_PORT. W przeglądarce użyj nowego PAIR. Jeżeli host utrzymuje zerwane połączenie, ponownie połącz istniejący serwer MCP w tej aplikacji. Bez ponownego kopiowania grantów/configów powtórz odczyt tego samego dokumentu przez MCP; oczekiwane są ten sam documentId/revision/hash i właściwy projekt. Granty operatorowego CLI sprawdź zgodnie z jego receipt; granty panelu odtwarza clients/agents.json.

`running.lock` jest katalogiem w DATA_DIR. Po awarii najpierw sprawdź zapisany PID, proces i port API. Sama obecność blokady nie upoważnia do jej usunięcia. Nie usuwaj blokady działającej instancji ani nie zatrzymuj wszystkich procesów Node.

**STOP projektu pozostaje po restarcie.** Historia może być nadal czytana, zapis w zatrzymanym projekcie jest blokowany. Restart, provisioning nowego readera lub writer nie wznawia projektu. W personal operator używa **Wznów tylko serwer** i aktualnego RESUME; stan lokalnej przeglądarki jest oddzielny. Wznowienie innego projektu wymaga operatora uprawnionego do tego projektu. Panel personal nie jest uniwersalnym sposobem wznowienia history-archive. Zwykły klient nie dostaje human:resume. STOP w panelu personal nie potwierdza zatrzymania importu do history-archive. Aby przerwać taki import, użyj Ctrl+C w terminalu konkretnego importera, potwierdź zakończenie procesu i zachowaj receipt do kontrolowanego ponowienia; zaakceptowane wcześniej zapisy pozostają.

Dostęp klienta utworzonego w panelu cofnij przez **Cofnij dostęp**, a następnie usuń tylko jego wpis z hosta. Dokumenty pozostają. Odwołanie Startera przetrwa restart i terminal pokaże STARTER_MCP REVOKED; nie jest to powód do odtwarzania starego tokena. Klienta operatorowego CLI odwołaj komendą z sekcji 5, a następnie sprawdź odmowę starego tokena i działanie innego grantu.

### Diagnostyka bez kasowania danych

| Objaw                                 | Co sprawdzić                                                                                                                                                |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Brak danych mimo importu              | Właściwy magazyn SQLite/IndexedDB, ten sam projekt i HISTORY; potem documentId/revision/hash z receipt. Pusty CURRENT nie oznacza braku dokumentów HISTORY. |
| 401                                   | Czy grant nie jest odwołany, runtime używa tego samego STATE_DIR i host wskazuje env tego klienta.                                                          |
| 403                                   | Serwerowy projekt/uprawnienia; podmiana NEUROSA_PROJECT_ID w env nie nada dostępu.                                                                          |
| 409 przy UI imporcie                  | Nowy podgląd po sprawdzeniu bieżącej rewizji źródła; bez automatycznego zwiększania expectedRevision.                                                       |
| 423                                   | STOP projektu — zachować dane, wznowienie pozostawić uprawnionemu operatorowi.                                                                              |
| Niezgodność runtime lub portu         | Porównać ustawione DATA_DIR/API_PORT z profilem, zachowując istniejący runtime.json.                                                                        |
| „Connected”, ale brak znanego rekordu | Wykonać tools/call z konkretnym markerem i referencjami; lista serwerów lub cache narzędzi nie wystarczą.                                                   |

## 10. OSA Proof, regresja i odbiór Windows

Zainstalowany OSA Proof i osobny OSA execution-force MCP mogą pochodzić z innych checkoutów niż aktualny kod GitHub. Jeśli repo ma lokalne zmiany, zachowaj je i ustal faktyczny launcher/runtime przed integracją. Nie używaj git reset, git clean, reinstalacji, zamiany junction ani przepisywania hooków/skills do dodania NeurOSA. Natywne OSA Proof wymaga osobnego rzeczywistego testu adaptera; demonstracyjna zakładka „OSA Proof” w frontendzie nie jest takim dowodem.

Po przygotowaniu zależności istnieją następujące polecenia testowe:

```powershell
npm run test:one
node --test ui/starter/tests/private-data.test.mjs ui/starter/tests/runtime.test.mjs
node --test scripts/provision-project-agent.test.mjs
py -3.12 scripts/tests/test_context_archive.py
```

Testy runtime/importera używają syntetycznych danych i własnych katalogów tymczasowych. Domyślne porty testowe to 18578/18644; `N8_TEST_UI_PORT` i `N8_TEST_API_PORT` pozwalają wybrać inne wolne porty. Nie wskazuj im istniejącej bazy prywatnej.

Odbiór Windows musi zawierać co najmniej:

| Bramka      | Wymagany dowód                                                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FUNCTION    | Start z Node 24, poprawne prywatne ACL i rzeczywisty status/ledger; jawny błąd niezgodnego profilu.                                                           |
| FRONTEND    | Lokalna etykieta SQLite, podgląd bez zapisu, potwierdzony import/eksport, odróżnienie IndexedDB i animacji.                                                   |
| INTEGRATION | Prawdziwy tools/call z każdego objętego zakresem hosta; osobno zapis/wznowienie/readback importera.                                                           |
| REGRESSION  | Restart, niezmienione granty, odmowa zapisu readerem i obcego projektu, odwołanie jednego klienta bez utraty drugiego oraz zachowane istniejące konfiguracje. |

Zapisz środowisko, wersje, komendy, kody zakończenia i zredagowane wyniki. PASS z Linux nie wypełnia bramki Windows. Błędu, PARTIAL i braku urządzenia nie oznaczaj jako PASS.

## 11. Rollback ograniczony do tego zakresu

Usuń wyłącznie dodany wpis NeurOSA w każdym kliencie; zachowaj zmiany niezwiązane z integracją. Odwołaj odpowiadający mu nowy grant. Nie przywracaj całej starej konfiguracji ponad równoległą pracę użytkownika bez porównania.

Zatrzymaj tylko proces uruchomiony dla NeurOSA. Kopie i baza pozostają zachowane; wycofanie klienta nie usuwa dokumentów. Importer nie ma automatycznego rollbacku zaakceptowanych zapisów. Nie zastępuj bieżącej bazy wcześniejszą kopią, jeżeli powstały w niej nowe dane.

Ta instrukcja nie instaluje natywnych agentów, nie konfiguruje autostartu, nie uruchamia WSL ani nie publikuje endpointu sieciowego. Wzory CONFIG_ONLY stają się integracją dopiero po wykonaniu i potwierdzeniu powyższych bramek.
