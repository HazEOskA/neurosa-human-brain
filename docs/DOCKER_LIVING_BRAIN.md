# NeurOSA: konsola i żywy mózg w Dockerze

Ten wariant uruchamia istniejącą konsolę, trasę `/mozg` oraz trwały Brain API pod jednym lokalnym adresem. Potrzebny jest Node.js 24 i działający Docker Desktop z kontenerami Linux oraz Compose.

## Uruchomienie

W katalogu tego repozytorium:

```bash
node scripts/docker-start.mjs
```

Otwórz `http://127.0.0.1:33000/mozg`. Pole adresu API pozostaje `/brain-api`. Skrypt tworzy jeden losowy token operatora w `.neurosa-docker/operator.json`, zachowuje go przy kolejnych uruchomieniach i nie wypisuje go w logach. Token wklej do pola połączenia w interfejsie. Na swoim Windows możesz skopiować go bez wyświetlania:

```powershell
(Get-Content -Raw .neurosa-docker/operator.json | ConvertFrom-Json)[0].token | Set-Clipboard
```

Po wklejeniu tokena usuń go ze schowka. Nie wysyłaj pliku operatora do GitHuba ani do raportów. Katalog ma prywatne uprawnienia; wewnętrzny plik jest czytelny dla kontenera i montowany tylko do odczytu. Skrypt nie nadpisuje istniejących danych uwierzytelniających ani nie dodaje agentów.

Domyślny projekt Compose to `neurosa-local`. Dostęp HTTP jest wyłącznie na lokalnym `127.0.0.1`; Brain API i serwer UI nie publikują osobnych portów hosta.

Dla zatwierdzonej prywatnej bramy HTTPS ustaw przed uruchomieniem `NEUROSA_EXTRA_ALLOWED_ORIGINS` na jej dokładny origin, na przykład `https://osa.example.ts.net:9443`. Kilka originów oddziel przecinkiem, bez ścieżek i bez `*`. Ta zmienna dodaje dozwolone originy API; nie otwiera portu hosta, nie zmienia konfiguracji Tailscale ani nie publikuje tunelu. Istniejące trasy innych aplikacji zachowaj.

## Co jest uruchamiane

| Usługa    | Rola                                                                 | Trwałość                                                        |
| --------- | -------------------------------------------------------------------- | --------------------------------------------------------------- |
| `gateway` | Nginx: `/brain-api/` do API, reszta do UI; SSE bez buforowania       | Brak danych użytkownika                                         |
| `web`     | Konsola TanStack/Nitro oraz żywy mózg `/mozg`                        | Dotychczasowa pamięć konsoli pozostaje w IndexedDB przeglądarki |
| `api`     | Istniejący Brain API, zdarzenia, neurony, synapsy i pamięć runtime’u | SQLite w nazwanym wolumenie `brain-data` projektu Compose       |

Mózg 3D pobiera rzeczywiste zdarzenia z API po uwierzytelnieniu. Przechowywanie konsoli w IndexedDB i pamięć runtime’u w SQLite zachowują dotychczasowe osobne kontrakty. Ta instalacja nie importuje automatycznie danych z wcześniejszych katalogów NeurOSA ani innych baz.

Token `docker-operator` otrzymuje `brain:read`, `brain:activate`, `events:read`, `memory:read` i `memory:write`, z jawnym `legacy-all` wyłącznie dla tego jednego lokalnego operatora. To pozwala oglądać pełny mózg. Agenci projektowi wymagają osobnych, ograniczonych poświadczeń; skrypt nie nadaje im tych uprawnień.

## Niezależny test lub inny port

```bash
node scripts/docker-start.mjs --project-name neurosa-e2e-r1 --port 33001
```

Osobna nazwa Compose tworzy osobny wolumen. Przekazuj tę samą nazwę i port przy kolejnych uruchomieniach tego środowiska. Zmiana nazwy projektu wskazuje nową bazę, więc nie traktuj pustego nowego środowiska jako utraty starej pamięci.

Samo przygotowanie pliku operatora, bez uruchamiania kontenerów:

```bash
node scripts/docker-start.mjs --prepare-only
```

## Weryfikacja i zatrzymanie

```bash
node --test scripts/docker-start.test.mjs
docker compose --project-name neurosa-local ps
docker compose --project-name neurosa-local logs --tail 80
docker compose --project-name neurosa-local stop
```

Skrypt uruchomienia wymaga zdrowych kontenerów, sprawdza HTTP mózgu, odmowę `401` bez tokenu, autoryzowany status i poprawność łańcucha dowodów. Ten odczyt HTTP nie zastępuje testu interakcji w przeglądarce ani odtworzenia danych po restarcie. Pełny odbiór obejmuje połączenie w `/mozg`, aktywację neuronu, dostarczenie zdarzenia SSE, zapis i recall pamięci oraz ponowny odczyt po odtworzeniu kontenera API na tym samym wolumenie.

`stop` zachowuje wolumen i poświadczenia. Nie używaj usuwania wolumenu do aktualizacji. Przed zmianą silnika bazy lub przenoszeniem rzeczywistych danych wykonaj osobny, sprawdzony backup. Zdalny dostęp wymaga zatwierdzonej prywatnej sieci albo bramy HTTPS; domyślna konfiguracja nie wystawia aplikacji do Internetu.

## Pliki wdrożenia

`Dockerfile` pozostaje istniejącym obrazem API. `Dockerfile.web` buduje UI z `NEUROSA_WEB_TARGET=node-server`; jego osobny plik ignorowania nie wyklucza źródeł UI. `compose.yaml` spina trzy usługi, a `docker/nginx.conf` zachowuje strumień SSE. Dane uwierzytelniające nie są kopiowane do żadnego obrazu.
