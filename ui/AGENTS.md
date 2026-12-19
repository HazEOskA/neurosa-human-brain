<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## NeurOSA architecture

- All memory, gate, proof-chain, recall, export and MCP logic lives in `src/lib/neurosa.ts` as pure async functions (`state, input, now` in, new state out); UI never mutates state directly. Why: the rules are unit-tested in `src/test/neurosa.test.ts` without a browser.
- State changes go through `run()` in `src/lib/neurosa-store.ts` and `src/lib/neurosa-idb.ts`: IndexedDB is authoritative; one strict transaction commits all records and revision after a revision check. Web Locks only queue work. Why: transactions, not storage events or localStorage reads, prevent lost confirmed writes.
- HUMAN STOP is fail-closed in the store: both localStorage and IndexedDB permits must exist, and no STOP witness may remain. STOP deletes permits independently of proof writes; transactions re-check safety. Only `resumeSystem(seen)` after human confirmation may resume. Why: STOP must survive quota, reset, migration and failure.
- Only human safety actions, reset and explicitly confirmed backup restoration may commit while halted; reset/restoration never resume. Failed rejection blocks resume until resolved, and restoration cannot revive rejected decisions. Why: human safety decisions outrank memory restoration.
- Persistence is browser IndexedDB by owner approval for D1.1, without Cloud tables. Legacy localStorage is read-only, never automatically deleted; migration is explicit, backed up, atomically copied and verified. Why: preserve existing memory and isolate legacy writers.
- Status badges (PASS/FAIL/BLOCKED/UNKNOWN) are derived from `audit()` / operation results, never hard-coded in components. Why: CLAIM != PROOF.
- The particle brain is a Canvas 2D renderer with its own 3D projection, not Three.js. Why: no heavy dependency and nothing browser-only at import time for SSR.
- Colours and fonts are tokens in `src/styles.css`; canvas code reads them from CSS variables.
- Pasted-note delimiters use linear string checks, not overlapping regex captures; crafted whitespace must not block the browser.
- Import limits live only in `IMPORT_LIMITS` in `src/lib/neurosa.ts`; sizes are UTF-8 bytes and all validation runs before the first write. Why: a rejected import must return the untouched state.
- In-memory state changes only after IndexedDB `complete`; quota aborts the entire operation with `StorageFullError`. Schema upgrades close stale connections; legacy changes block writes until preserved and acknowledged. Why: no partial writes, silent data loss or unrecognized version conflicts.
- Wikilinks are parsed by the linear scanner `extractWikilinks`, not a regex. Why: bracket-only input made the regex quadratic.
