# neurosa-memory

Local-first long-term memory for Hermes Agent, backed by a [NeuronOS](https://github.com/HazEOskA/neurosa-human-brain) brain.

The Brain API stores revisioned documents in SQLite. This plugin writes every
turn as a document and injects a recalled context before the next turn, so a
new session starts from what earlier sessions decided — without copying text
between chats.

## How it works

- `prefetch` calls `POST /brain/recall` with `includeCore` and returns the
  brain's own context text (document id + revision headers, untrusted-source
  warning included).
- `sync_turn` writes the user and assistant text of a turn as
  `agent/hermes/<session>/<turn>-<role>.md`, with the session id attached.
  Writes are best-effort: if the brain is unavailable they are skipped and the
  agent turn is not affected.
- Tools: `neurosa_remember`, `neurosa_recall`, `neurosa_document`,
  `neurosa_status`.

No data is stored by the plugin itself. The plugin makes loopback HTTP calls
only; there is no telemetry and no external service.

## Requirements

- Hermes Agent with the plugin SDK (`hermes_sdk`).
- A running NeuronOS Brain API on `http://127.0.0.1:8644` (default).
  The API must be started with an operator token that has at least
  `memory:read`, `memory:write` and `brain:read` scopes.

## Configuration

Set `NEUROSA_API_TOKEN` in the profile `.env` (or export it before starting
Hermes); the plugin reads the declared `requires_env` value from its process
environment:

```bash
# profile .env
NEUROSA_API_TOKEN=*** at least 24 characters)

# optional
NEUROSA_API_URL="http://127.0.0.1:8644"   # default
NEUROSA_PROJECT_ID="personal"             # default
```

`NEUROSA_API_TOKEN` is the Brain API operator token, not a Hermes or LLM key.
The plugin reads it at call time; nothing is written to disk by the plugin
itself.

## Install

From a checkout:

```bash
hermes plugins install ./plugins/neurosa-memory
hermes plugins enable neurosa-memory
```

Then select it as the active external memory provider:

```bash
hermes memory setup     # choose neurosa
hermes memory status
```

For a permanent install, copy the directory to
`$HERMES_HOME/plugins/neurosa-memory/` (or install it from the catalog once it
is merged).

## Tools

| Tool               | What it does                                                                       |
| ------------------ | ---------------------------------------------------------------------------------- |
| `neurosa_remember` | Store a fact/decision/project/event/observation; returns document id and revision. |
| `neurosa_recall`   | Search memory and return matching revisions with excerpts and references.          |
| `neurosa_document` | Read one document's full current content.                                          |
| `neurosa_status`   | Health, brain id, ledger validity, neuron/synapse counts.                          |

If the brain is down, `prefetch` returns an empty string and tool calls return
a JSON error; the rest of Hermes keeps working.

## Catalog

This package is submitted as `neurosa-memory` in the Hermes plugin catalog
(`plugin-catalog/neurosa-memory.yaml`, `category: memory`, `tier: community`).
The catalog pins an exact commit; updates are separate reviewed PRs.
