# N8 — porównanie importu kontekstu

Trzy podstawowe pliki w `fixtures/` — `context.md`, `context-neutral.json` i `context-chatgpt.json` — zawierają te same 15 obiektów zdarzeń. Są całkowicie syntetyczne. Zachowano pierwotne sprzeczności, późniejsze korekty, preferencje, decyzje, nieznaną datę i alternatywną gałąź rozmowy. `canonical-events.json` jest wspólnym wejściem kontrolnym; `expected/semantic-oracle.json` jest ręcznie przygotowanym oczekiwaniem, a nie odpowiedzią silnika.

## Uruchomienie

Po instalacji zamrożonych zależności NeurOSA, Node 24+:

```powershell
npm run test:benchmark
node --test ui/starter/tests/runtime.test.mjs
```

Pierwsze polecenie sprawdza identyczność zdarzeń w formatach, zachowanie danych przez bieżący parser i bridge oraz reguły oceny odpowiedzi. Jest testem funkcji, bez bazy i bez modelu. Drugie uruchamia rzeczywisty lokalny runtime, HTTP, MCP i SQLite: import trzech formatów, odczyt, rewizje, restart, cofnięcie dostępu i izolację. Pełny backend sprawdza `npm test`; panel — `npm --prefix ui test`.

`ui/starter/tests/browser-e2e.mjs` wykonuje osobne scenariusze prawdziwej przeglądarki. Wymaga Playwright i dostępnego Chromium. Przy niestandardowej instalacji przyjmuje `N8_BROWSER_EXECUTABLE`, `N8_PLAYWRIGHT_MODULE` lub `N8_CHROMIUM_MODULE`; bez silnika wynik jest BLOCKED, nie PASS. Nie instaluje i nie uruchamia natywnych klientów Hermes/Claude/Codex.

## Sposób importu i oczekiwania

| Format                             | Wejście bridge | Oczekiwanie                                                                                                                            |
| ---------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Markdown                           | `raw`          | Pełny tekst wszystkich zdarzeń, bez automatycznego zatwierdzania faktów.                                                               |
| Neutralny JSON `events`            | `raw`          | Zapis dokładnego dokumentu JSON jako źródła historycznego. Dowolny JSON nie staje się automatycznie rozpoznanym eksportem konwersacji. |
| Eksport ChatGPT `mapping`          | `structured`   | Role, czas, rodzice, gałąź MAIN/ALTERNATE/UNKNOWN oraz wszystkie zdarzenia. MAIN wskazuje wybraną ścieżkę, nie prawdziwość wypowiedzi. |
| Neutralny `conversations/messages` | `structured`   | Dodatkowy wariant obsługiwanego schematu; zachowuje te same zdarzenia.                                                                 |

Po samym imporcie obserwacji oczekiwane są dokumenty i referencje w HISTORY. CURRENT i ACTIONABLE pozostają puste, dopóki nie przejdzie odrębny proces walidacji. Puste CURRENT nie dowodzi utraty źródła. Nie wymagamy identycznych hashy całego dokumentu pomiędzy formatami: opakowania są różne. Wymagamy tych samych zdarzeń, poprawnego trybu i zgodności hashy zapisu z kanonicznym odczytem danego dokumentu.

Oczekiwana odpowiedź na syntetyczne dane: Gdańsk, 800 PLN, termin 2027-01-22, język polski, zwięźle z wyjątkiem audytów technicznych, lokalna SQLite, wdrożenie bez zgody w samym fixture, dostawca UNKNOWN, Europe/Warsaw z nieznaną datą wpisu. Każda odpowiedź wymaga źródła z oracle. To dane eksperymentu, nie rzeczywiste ustalenia użytkownika ani ograniczenie udzielonej zgody na N8.

## Test modelu jest osobny

`prompts/model-evaluation.md` zawiera zadanie dla wybranego modelu. Zapis jego rzeczywistej odpowiedzi można ocenić:

```powershell
node benchmarks/n8/grade-answer.mjs odpowiedz.json
```

Grader sprawdza pola i źródła w dostarczonym pliku. Sam nie wywołuje modelu i nie potwierdza, że model użył MCP. Wymagany jest osobny log natywnego tool call i wyniku. Syntetyczny self-test gradera nie jest eksperymentem modelowym.

## Zapis, graf i animacja

Lokalny runtime zapisuje w SQLite przez Brain API. Wariant web na Vercelu zapisuje w IndexedDB danego profilu przeglądarki. Graf web powstaje z lokalnie zapisanych fragmentów i powiązań; nie jest potwierdzeniem zapisu do wspólnej pamięci agentów. Animacja cząstek jest wizualizacją. Każdy z tych zakresów otrzymuje osobny wynik i osobne dowody.
