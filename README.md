<p align="center">
  <img src="docs/assets/neurosa.png" width="100%" alt="NeurOSA — Human Brain Runtime. Mózg z błękitnych i bursztynowych włókien." />
</p>

<h1 align="center">Pamięć agentów z historią zmian</h1>

<p align="center">
  Lokalny silnik pamięci dla agentów AI. Zapisuj fakty, śledź ich rewizje<br />
  i sprawdzaj źródła odpowiedzi w kolejnych sesjach.
</p>

<p align="center">
  <strong>TypeScript</strong> &nbsp;·&nbsp; Node.js 24+ &nbsp;·&nbsp; SQLite FTS5 &nbsp;·&nbsp; HTTP &nbsp;·&nbsp; MCP &nbsp;·&nbsp; <a href="LICENSE">MIT</a>
</p>

<p align="center">
  <a href="#start">Szybki start</a> &nbsp; / &nbsp;
  <a href="#recall">Odczyt pamięci</a> &nbsp; / &nbsp;
  <a href="#connect">Podłącz agenta</a> &nbsp; / &nbsp;
  <a href="#runtime">Runtime</a> &nbsp; / &nbsp;
  <a href="#docs">Dokumentacja</a>
</p>

---

Wczoraj jeden agent zapisał decyzję projektową. Dzisiaj drugi ma ją wyjaśnić. **Skąd wiadomo, na której wersji dokumentu oparł odpowiedź?**

NeurOSA przechowuje dokumenty i ich rewizje w SQLite. Wraz z kontekstem agent otrzymuje identyfikator dokumentu, numer rewizji i skrót treści. Dzięki temu możesz wrócić do źródła nawet po zmianie dokumentu.

<a id="start"></a>

## Szybki start

### NeurOSA One — N8 (Memory Bridge i trwałe klienty MCP)

Pobierz kod, zainstaluj Node.js 24+ (npm w zestawie) i w katalogu zawierającym `package.json` uruchom:

```bash
npm start
```

Launcher instaluje zamrożone zależności, uruchamia lokalny Brain API i otwiera stronę główną pod adresem `http://127.0.0.1:5178/`. Wybierz **Importuj historię AI** lub **Prompt do AI**. Skopiuj jednorazowy kod `PAIR` z terminala, wklej historię lub wybierz JSON/MD/TXT, sprawdź podgląd i potwierdź zapis. Kontekst z zapisanych dokumentów można przygotować, skopiować lub pobrać i wkleić ręcznie do innego modelu. Nie potrzeba klucza dostawcy AI ani MCP. Parser strukturalny obsługuje `mapping`, `chat_messages`, `messages` oraz neutralne `events`; pozostałe formaty JSON zapisuj jako surowe źródło. Główna gałąź ChatGPT wynika z `current_node`; alternatywne wiadomości zostają zachowane i oznaczone. Brak lub błąd tej ścieżki daje `UNKNOWN`, bez domyślania się chronologii. Nie ma automatycznego dostępu do kont modeli. Limit pojedynczego importu: 2 MiB źródła, 20 dokumentów, 128 KiB treści na dokument. Nie obcinamy danych; większe źródła podziel. Podgląd nie zapisuje danych i wiąże potwierdzenie z bieżącym dokumentem i rewizją źródła. Konflikt 409 wymaga nowego podglądu; nie nadpisujemy równoległej korekty automatycznie. Import częściowy raportuje zaakceptowane dokumenty, a ponowienie identycznych danych jest deduplikowane. Potwierdzenie lokalnego importu obejmuje odczyt dokumentu z API i sprawdzenie hash.

Pamięć osobista w projekcie `personal` przechowywana jest w `brain.db` pod `%LOCALAPPDATA%/NeurOSA-One-v1` (Windows) lub `~/.neurosa-one-v1` (Linux/macOS). `NEUROSA_DATA_DIR` pozwala wskazać inny bezwzględny katalog bazy, a `NEUROSA_STATE_DIR` osobny prywatny katalog konfiguracji. Brain API używa stałego portu `8644`; `NEUROSA_API_PORT` wybiera go przy pierwszym uruchomieniu profilu. Dane, token operatora, granty i ścieżki konfiguracji MCP pozostają po restarcie. Cofnięty grant nie odradza się przy uruchomieniu. Domyślny czytnik ma profil `n8-history`, jawny projekt i tryb `HISTORY`; nie otrzymuje zapisu ani STOP/resume. Status testu MCP w panelu potwierdza adapter, nie sesję konkretnego modelu. Kod PAIR i RESUME pozostają jednorazowymi kodami terminala.

Przykład Windows PowerShell, przed pierwszym startem:

```powershell
$env:NEUROSA_DATA_DIR = 'D:\OsaTechGPT\data\NeurOSA-N8'
$env:NEUROSA_STATE_DIR = Join-Path $env:LOCALAPPDATA 'NeurOSA-One-v1'
$env:NEUROSA_API_PORT = '8644'
npm start
```

Katalog danych i port są zapisane w prywatnym `runtime.json`. Sprzeczna konfiguracja zatrzymuje start, aby nie podłączyć klienta do innej bazy po cichu. Zmiana istniejącego profilu wymaga zachowania bazy i świadomego uzgodnienia konfiguracji; nie jest automatyczną migracją. Baza nie jest szyfrowana przez NeurOSA. Ochrona dostępu opiera się na uprawnieniach lokalnego konta i prywatnym katalogu. Zrób kopię bazy po zamknięciu aplikacji. Nie zapisuj sekretów. Importy to źródła/historyczne obserwacje, **nie zatwierdzone fakty CURRENT/ACTIONABLE**. Animacja mózgu jest dekoracyjna; osobny graf przeglądarkowy przedstawia rekordy IndexedDB i nie jest widokiem wspólnej SQLite. Zablokowany katalog `running.lock` po awarii wymaga weryfikacji, że poprzedni proces i Brain API zakończyły pracę, zanim operator ręcznie usunie blokadę. Nie usuwaj blokady aktywnego procesu. Kontrakt ścieżek, grantów i polecenia testów: [N8 lokalnie i web](ui/N8.md).

Oryginalny tryb demonstracyjny N7: `npm start -- --demo` (osobna, tymczasowa baza `demo-a`, tylko fikcyjne dane). Do testów bez przeglądarki: `npm start -- --no-open`. Samo przygotowanie zależności: `npm start -- --install-only`. Opcjonalnie `--port=5189` dla innego portu loopback. Na Linux pierwsza instalacja może wymagać Python 3, make i kompilatora C++. Nie opublikowano pakietu npm `neurosa`; `npx neurosa start` nie jest obecnie obsługiwane. Brak automatycznej migracji istniejących baz i pamięci przeglądarkowej. [Instrukcja N6 / demo](ui/N6.md).

### Istniejący tryb silnika / CLI

W katalogu głównym repozytorium uruchom poniższe polecenia. Potrzebujesz **Node.js 24+** i **pnpm** w wersji wskazanej w [package.json](package.json). Pierwszy przykład działa lokalnie bez klucza API, modelu i konta w chmurze.

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm smoke
```

Test kompiluje [przykładowy mózg](examples/minimal-brain/brain.nsa), uruchamia aktywację i sprawdza stan po ponownym otwarciu bazy. Końcowe linie poprawnego przebiegu wyglądają tak:

```text
Mózg: OsaBrain
Aktywacja: checkpoint-4-smoke
Dostarczone impulsy: 2
Restart i weryfikacja ledgeru: POPRAWNE
```

**Sprawdź odczyt pamięci między sesjami** i zobacz, jak system reaguje na dokument usunięty z wyszukiwania.

```bash
pnpm exec vitest run tests/integration/natural-memory-recall.test.ts
```

<a id="recall"></a>

## Od pytania do źródła

| Chcę sprawdzić                     | Jak to zrobić                                                                           |
| ---------------------------------- | --------------------------------------------------------------------------------------- |
| Które dokumenty pasują do pytania? | Wyślij `query` do Brain API z `includeCore: false`.                                     |
| Co dostanie agent?                 | Ustaw `includeCore: true`, aby uzyskać tekst kontekstu i referencje do źródeł.          |
| Co zawierała poprzednia wersja?    | Wskaż `sourceRevision` z polami `documentId` i `revision` przy włączonym `includeCore`. |

[Przykłady wyszukiwania](tests/integration/natural-memory-recall.test.ts) · [Odtwarzanie rewizji](tests/integration/recall-revision-replay.test.ts)

> [!IMPORTANT]
> `sourceCurrent` opisuje aktualność rewizji dokumentu. Starszy szkic może nadal pojawić się w wynikach po wykluczeniu klienta. Tryby `HISTORY`, `CURRENT` i `ACTIONABLE` oraz uprawnienia projektu opisano w dokumentacji N4–N6. Sam identyfikator projektu nie stanowi granicy autoryzacji.

<a id="connect"></a>

## Podłącz agenta

Jeden proces Brain API może obsługiwać wielu klientów. Każdy klient dostaje własny token i identyfikator agenta. SDK, HTTP i narzędzia MCP korzystają z tej samej pamięci.

Dla N4 sprawdź [tryby odczytu](docs/FACT_LIFECYCLE_RECALL_v0.3.md), [izolację zdarzeń](docs/PROJECT_EVENTS_N1.md) i [STOP projektu](docs/HUMAN_STOP_N2.md). HISTORIA służy do przeglądu. Przy planowaniu działań stosuj `ACTIONABLE` z projektem i zakresem. Przed aktualizacją wykonaj kopię SQLite.

### 1. Uruchom Brain API

Poniższy przykład dla Bash tworzy tymczasową bazę demonstracyjną oraz losowy token do odczytu. Do pracy z istniejącymi danymi najpierw przeczytaj [instrukcję wdrożenia](docs/NEUROSA_DEPLOYMENT.md).

```bash
export NEUROSA_API_TOKEN="$(node -p 'crypto.randomUUID()')"
export NEUROSA_API_SCOPES="brain:read,memory:read"
export NEUROSA_PROJECT_ACCESS='[{"projectId":"demo-a","read":true,"write":false}]'
export NEUROSA_DATABASE_PATH="$(mktemp -d)/demo.db"
pnpm brain:api
```

### 2. Wybierz kontekst

W aplikacji korzystającej z [NeurOSA Connect](docs/NEUROSA_CONNECT.md) przekaż klientowi adres serwera i ten sam token przez środowisko procesu. Poniższy przykład zakłada domyślny port i przykładowy mózg `OsaBrain`.

```ts
import { NeurosaConnect } from "@neurosa/connect";

const client = new NeurosaConnect({
  baseUrl: "http://127.0.0.1:8644",
  token: process.env.NEUROSA_API_TOKEN!,
  brainId: "OsaBrain",
  provider: "osa",
});

const context = await client.recall("follow-up", 12_000, {
  projectId: "demo-a",
  mode: "HISTORY",
});
console.log(context.references);
```

Na pustej bazie oczekiwany wynik to `[]`. Przykład zapisu i odczytu w kolejnej sesji znajdziesz w [testach Connect](tests/connect/shared-brain.test.ts).

<details>
<summary><strong>HTTP i MCP</strong> · ten sam kontrakt bez SDK</summary>

Wyślij żądanie `POST /api/v1/brain/recall` z nagłówkami `Authorization: Bearer <token>`, `Content-Type: application/json` oraz `x-neurosa-brain-id: OsaBrain`.

```json
{
  "projectId": "demo-a",
  "mode": "HISTORY",
  "query": "follow-up",
  "includeCore": true,
  "limit": 5
}
```

W MCP wywołaj `neurosa_recall` z polami `query`, `projectId: "demo-a"`, `mode: "HISTORY"` i opcjonalnym `maxChars`. [Konfiguracja klienta stdio i sesji](docs/NEUROSA_CONNECT.md).

</details>

<a id="runtime"></a>

## Jak działa runtime

[Program `.nsa`](examples/minimal-brain/brain.nsa) definiuje regiony, neurony i synapsy. Kompilator sprawdza typy i buduje reprezentację pośrednią. Runtime propaguje impulsy wzdłuż zdefiniowanych połączeń pobudzających i hamujących. Limity czasu, zdarzeń i skoków ograniczają pojedynczą aktywację.

| Warstwa                                                        | Co można sprawdzić w kodzie                                        |
| -------------------------------------------------------------- | ------------------------------------------------------------------ |
| [Kompilator](packages/neurosa-compiler/src/index.ts)           | Przejście od źródła do IR.                                         |
| [Aktywacja](packages/neurosa-activation/src/index.ts)          | Progi neuronów, przepływ impulsów i warunki zatrzymania.           |
| [Pamięć](packages/neurosa-workspace/src/knowledge.ts)          | Zapis, sesje, rewizje i wybór kontekstu.                           |
| [SQLite](packages/neurosa-storage/src/index.ts)                | Transakcje, migracje, wyszukiwanie pełnotekstowe i trwałość stanu. |
| [Dziennik zdarzeń](packages/neurosa-event-ledger/src/index.ts) | Weryfikacja kolejności zdarzeń i łańcucha skrótów SHA-256.         |

<details>
<summary><strong>CLI</strong> · uruchom aktywację i zachowaj stan</summary>

```bash
node --import tsx packages/neurosa-cli/src/cli.ts uruchom \
  examples/minimal-brain/brain.nsa \
  --stan .neurosa/demo.db \
  --neuron BrainArchitecture \
  --sila 1 --maks-skoki 8 \
  --limit-zdarzen 500 --limit-czasu-ms 5000 \
  --deterministycznie
```

Dodaj `--json`, aby przetworzyć wynik w skrypcie. CLI obsługuje `parsuj`, `sprawdz`, `kompiluj`, `zbadaj`, `formatuj`, `uruchom` i `importuj`, a także angielskie aliasy. [Implementacja CLI](packages/neurosa-cli/src/cli.ts).

</details>

<details>
<summary><strong>Import</strong> · Obsidian, dokumenty i rozmowy</summary>

```bash
node --import tsx packages/neurosa-cli/src/cli.ts importuj obsidian ./MojVault \
  --stan .neurosa/import.db \
  --workspace .neurosa/workspace \
  --brain MojMozg
```

Importer czyta źródłowy Vault, kopiuje notatki i obsługiwane załączniki oraz odwzorowuje wikilinki. Po imporcie NeurOSA korzysta z lokalnej kopii. Natywny workspace obsługuje Markdown, frontmatter, tagi, linki zwrotne i rewizje. Ingest obsługuje również Google Drive, PDF, DOCX, tekst i eksporty rozmów.

[Import Obsidiana](docs/NEUROSA_HB_OBSIDIAN_IMPORT.md) · [Connect i Ingest](docs/NEUROSA_CONNECT.md)

</details>

## Granice działania

- **Autoryzacja.** `projectId` służy do wyboru danych. Serwer sprawdza [przydział projektu i zakresy tokenu](docs/PROJECT_AUTHORIZATION_D1B.md). Brak przydziału blokuje dostęp do pamięci. Przed wysyłką lub innym skutkiem zewnętrznym wykonawca musi ponownie sprawdzić aktualną decyzję i uprawnienia.
- **Migracje.** Przed otwarciem istniejącej bazy wykonaj spójną kopię uwzględniającą WAL.
- **Integralność.** Dziennik umożliwia wykrywanie niespójności łańcucha. Potwierdzenie dostarczenia wiadomości wymaga osobnego dowodu od wykonawcy.
- **Stan projektu.** Repozytorium powstało jako rekonstrukcja wcześniejszego środowiska. Pełny interfejs Living Brain z Checkpointu D pozostaje poza zakresem zweryfikowanego buildu UI.

<a id="docs"></a>

## Dokumentacja i rozwój

| Cel                    | Zacznij tutaj                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Podłączenie klienta    | [Brain API](docs/NEUROSA_HB_BRAIN_API.md) · [SDK i MCP](docs/NEUROSA_CONNECT.md)                                   |
| Historia dokumentów    | [Testy rewizji](tests/integration/recall-revision-replay.test.ts)                                                  |
| Uruchomienie kontenera | [Wdrożenie i odtwarzanie stanu](docs/NEUROSA_DEPLOYMENT.md)                                                        |
| Praca nad silnikiem    | [Decyzje architektoniczne](docs/NEUROSA_HB_ARCHITECTURE_LOCK.md) · [Workflow CI](.github/workflows/neurosa-ci.yml) |

Przed zgłoszeniem zmian uruchom lokalne kontrole:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm check
pnpm compile
pnpm build
pnpm smoke
pnpm smoke:deployment
```

---

<p align="center">
  <strong>NeurOSA Human Brain Runtime</strong><br />
  <a href="LICENSE">MIT</a> &nbsp;·&nbsp; Bartosz Osiński / OsaTechGPT &nbsp;·&nbsp; <a href="#start">Wróć do startu ↑</a>
</p>

## Tools I use

- [Telemetry Tracker](https://telemetry-tracker.com/?ref=ref-fb5af680c668f95384942caa) — open-source error tracking for side projects, self-hostable. _(affiliate link: I earn a commission if you subscribe to a paid plan, at no extra cost to you)_
