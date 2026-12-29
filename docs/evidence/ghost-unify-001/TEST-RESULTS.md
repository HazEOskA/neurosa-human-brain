# Wyniki testów

Commit `8e0f5e3843058f53fc5983590ac83937d7820c83`. Pełne wyjścia z kodami zakończenia są w plikach `.log`.

| Zakres                                                                 | Status                       | Dowód                                                                          |
| ---------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------ |
| Import, walidacja, wyszukiwanie, historia, eksport, symulacja, odczyt  | PASS                         | 32 testy vitest, 4 testy backendu pluginu                                      |
| Landing, konsola, Hermes w Chromium, 5 rozdzielczości                  | PASS                         | `FRONTEND.log`                                                                 |
| Obrót, zoom, klawiatura, kliknięcie węzła, dotyk, animacja             | PASS                         | `FRONTEND.log`                                                                 |
| Odczyt z prawdziwego Brain API (dane syntetyczne)                      | PASS                         | `INTEGRATION.log`                                                              |
| Symulacja nie zmienia bazy (hash wszystkich tabel SQLite)              | PASS                         | `INTEGRATION.log`                                                              |
| Obcy projekt, brak sesji, utrata API                                   | PASS                         | BLOCKED / OFFLINE bez danych                                                   |
| Landing nie wysyła żądań do pamięci                                    | PASS                         | `FRONTEND.log`                                                                 |
| Parowanie QR między przeglądarkami                                     | PASS                         | `qr-path` w `INTEGRATION.log`                                                  |
| Parowanie telefonu (`PairQr`)                                          | PASS z atrapą, LIVE: BLOCKED | Serwera `pair-computer` nie ma w repozytorium                                  |
| Typecheck, lint, format, build, 420 testów, smoke, archiwum, benchmark | PASS                         | `REGRESSION.log`                                                               |
| UI: tsc i 102 testy                                                    | PASS                         | `REGRESSION.log`                                                               |
| UI: lint                                                               | FAIL, bez zmiany             | 1752 zgłoszenia przed i po                                                     |
| `qr-e2e.mjs`                                                           | FAIL, tak samo na `main`     | Linia 48 zakłada brak przycisku, który landing już miał                        |
| `browser-e2e.mjs`, `living-brain-browser.mjs`                          | PASS                         | `REGRESSION.log`                                                               |
| Brain API użytkownika                                                  | BLOCKED                      | Brak dostępu z tego środowiska                                                 |
| Cloudflare dry-run                                                     | PASS                         | Czysty klon: `wrangler deploy --dry-run`, strona w lokalnym środowisku Workers |

`living-brain-browser.mjs` nie przeszedł w kopii `main` użytej do porównania. Przyczyna: UNKNOWN.
Kopia miała dowiązane `node_modules`.

## Zgodność wizualna

Zrzut komponentu z powierzchni porównany ze zrzutem oryginału przy tej samej szerokości i danych.
Liczone są piksele z różnicą kanału większą niż 2/255. Próg testu: 0,02%.

| Powierzchnia | Okno      | Komponent | Różne piksele | Udział  | Maks. różnica kanału |
| ------------ | --------- | --------- | ------------- | ------- | -------------------- |
| landing      | 1920x1080 | 1920x1435 | 85            | 0.0031% | 37                   |
| landing      | 1440x900  | 1440x1435 | 85            | 0.0041% | 37                   |
| landing      | 768x1024  | 768x2006  | 23            | 0.0015% | 12                   |
| landing      | 390x844   | 390x3117  | 22            | 0.0018% | 6                    |
| landing      | 360x800   | 360x3225  | 2             | 0.0002% | 4                    |
| console      | 1920x1080 | 1610x1435 | 132           | 0.0057% | 28                   |
| console      | 1440x900  | 1390x1435 | 133           | 0.0067% | 28                   |
| console      | 768x1024  | 718x2022  | 130           | 0.0090% | 27                   |
| console      | 390x844   | 390x3117  | 22            | 0.0018% | 6                    |
| console      | 360x800   | 360x3225  | 19            | 0.0016% | 6                    |
| hermes       | 1920x1080 | 1625x1435 | 20            | 0.0009% | 8                    |
| hermes       | 1440x900  | 1145x1463 | 8             | 0.0005% | 8                    |
| hermes       | 768x1024  | 713x2022  | 36            | 0.0025% | 27                   |
| hermes       | 390x844   | 357x3225  | 58            | 0.0050% | 10                   |
| hermes       | 360x800   | 327x3266  | 14            | 0.0013% | 9                    |

Test wyrównuje położenie do pełnego piksela i pomija ostatni, ułamkowy wiersz. Reszta różnic to
wygładzanie krawędzi. Paski trybów i języka oraz baner są dodane poza obszarem oryginału.

## Uzupełnienie po przeglądzie PR

Pliki `.log` i zrzuty dotyczą commita podanego na górze. Po przeglądzie poprawiono pięć rzeczy
i powtórzono testy:

| Uwaga                                                     | Poprawka                                  | Dowód                                                                                        |
| --------------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------- |
| Po odebraniu dostępu dane zostawały na ekranie            | Sonda sprawdza projekt i listę dokumentów | Test przeglądarkowy pada na starym kodzie, przechodzi na nowym; test na prawdziwym Brain API |
| Import obcinał treść ponad 20 000 znaków bez informacji   | Import jest odrzucany z komunikatem       | `tests/ui/ghost-lab.test.ts`                                                                 |
| Nagłówki w blokach kodu tworzyły wspomnienia              | Blok zamyka tylko pasujący znacznik       | `tests/ui/ghost-lab.test.ts`                                                                 |
| Propozycje relacji zamrażały stronę                       | Indeks wspólnych słów                     | Test 200 wspomnień po 20 000 znaków                                                          |
| Eksportu sesji ponad 1 MB nie dało się wczytać z powrotem | Eksport JSON dzieli się na pliki do 1 MB  | `tests/ui/ghost-lab.test.ts`, test przeglądarkowy: pobranie i import wszystkich części       |

Podział eksportu to świadome odejście od oryginału, na decyzję właściciela. Do 1 MB eksport to nadal
jeden plik w tym samym formacie. Eksport Markdown pozostaje jednym plikiem.
