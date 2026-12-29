# Zmiany — OSA-NEUROSA-GHOST-UNIFY-001

- Baza: `a9f534e21f60c38d3a46a8247f70c1995fea8d35` (`origin/main`)
- Zweryfikowany commit: `8e0f5e3843058f53fc5983590ac83937d7820c83`
- Gałąź: `integration/ghost-unify-001`, tylko lokalnie

Diff: `git diff a9f534e..8e0f5e3`

| Obszar                               | Zmiana                                                                                                                                 |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/neurosa-ghost-ui`          | Jeden komponent: silnik canvas, interfejs PL/EN, walidacja importu, adaptery Demo / Memory Read / Simulation. Oryginał w `reference/`. |
| `ui/src/routes/index.tsx`            | Sekcja `#ghost-lab` na landingu, tylko dane syntetyczne, baner DEMO MODE.                                                              |
| `ui/src/lib/i18n.ts`, `en.ts`        | Przełącznik PL/EN landingu. Logika parowania QR bez zmian, przetłumaczone teksty.                                                      |
| `ui/src/routes/konsola.tsx`          | Zakładka Ghost Lab (`/konsola?tab=ghost`).                                                                                             |
| `ui/local.mjs`                       | Operacja `/bridge/ghost`, tylko odczyt, wymaga istniejącej sesji PAIR.                                                                 |
| `plugins/neurosa-memory/dashboard`   | Strona w Hermes Web Dashboard przez jego SDK; backend `GET /snapshot`, `GET /probe`.                                                   |
| `plugins/neurosa-memory/plugin.yaml` | Dwie opcjonalne zmienne: `NEUROSA_API_URL`, `NEUROSA_PROJECT_ID`. Narzędzia i kontrakt pamięci bez zmian.                              |

## Wycofanie

Przed merge wystarczy nie scalać gałęzi. Po merge:

```bash
git revert -m 1 <commit-merge>
```

Zmiany nie zawierają migracji bazy, więc wycofanie nie dotyka danych. Sam plugin: usuń katalog
`dashboard/` z zainstalowanej kopii i uruchom dashboard ponownie.

## Wdrożenie (niewykonane, wymaga zgody)

1. Push gałęzi i pull request do `main`.
2. Landing: Vercel buduje według `vercel.json`. Komenda budowania przeszła w czystym klonie bez
   głównego `node_modules`.
3. Plugin: skopiuj `plugins/neurosa-memory` do `$HERMES_HOME/plugins/`, włącz go w `config.yaml`,
   ustaw token z grantem odczytu jednego projektu (`plugins/neurosa-memory/README.md`).
4. Cloudflare: `wrangler.jsonc` i `npm run build:cloudflare` budują publiczną stronę `ui/`. Worker nie
   ma Brain API, pamięci, sekretów ani płatnych zasobów.
