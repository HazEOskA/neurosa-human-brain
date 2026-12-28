# NeurOSA memory for Hermes — 0.2.0 review candidate

**Runtime limitation.** This provider requires a Hermes memory factory that
supports `with_secrets=True` and supplies `get_profile_only()`. The version
floor in the manifest alone is insufficient. Stock Hermes at
[40743992](https://github.com/NousResearch/hermes-agent/commit/407439927a3fd1caa4e1bed499d27c90e58e292f)
can inspect the plugin but cannot activate it. Without the reader, no memory
requests are made. There is no environment-based compatibility mode.
See [Hermes #174826](https://github.com/NousResearch/hermes-agent/issues/174826).
Positive integration tests use a local SDK prototype.

Use the Brain API from this same revision. Existing configurations must move
to the profile setting below. Do not copy credentials between profiles.

## Configuration for a disposable profile

1. Start a dedicated Brain API on a numeric loopback address with its own
   SQLite file and a unique credential per profile. Grant brain:read,
   memory:read and memory:write, and exactly one project with read and write.
   Assign a distinct agent ID. Never reuse credentials across profiles.
2. Use Hermes profile settings to set NEUROSA_MEMORY_PROFILE as one secret
   JSON string with exactly three fields. This synthetic example shows the
   shape of the value. Supply the actual token through Hermes only.

   ```json
   {"url":"http://127.0.0.1:8644","project":"alpha","token":"REPLACE_WITH_LOCAL_TEST_TOKEN"}
   ```

3. Place this package under the test profile's plugins/neurosa-memory and
   select neurosa-memory in memory.provider. Enable the plugin in that same
   profile. Test a second profile with its own port, token and project.
   The integration harness creates both profiles automatically.

The reader requires a declared owner-profile value authorized by SDK policy. No plugin reads of environment
variables or credential files. Process exports, including the former
NEUROSA_API_TOKEN, NEUROSA_PROJECT_ID and NEUROSA_API_URL, cannot configure it.
The single secret keeps the token, destination and project together. It is
read anew for each operation. Missing or revoked settings disable access.
For a destination or project change, reload the provider. A changed token
also has to be authorized by the server.

Only http://127.0.0.1:PORT and http://[::1]:PORT are accepted, with an
optional trailing /api/v1 or slash. Explicit ports must be 1–65535. No
hostnames, userinfo, proxy, redirects or remote mode. Use only a trusted local
server. Loopback HTTP does not authenticate the local listener.

## Data flow

The plugin uses /api/v1/memory-profile/{project}/. The server requires the
credential's single grant to match that project on every operation. Broad
legacy-all and multi-project grants are refused. Existing unprefixed clients
keep their routes. Project hints narrow legacy recall when supplied.
An older server cannot serve the scoped path. The client never retries
against an unscoped route. A project ID alone cannot isolate two profiles
that share credentials, a project and a database.

Each turn sends user and assistant text to the local Brain as revisioned
documents. Only verified open sessions are linked. Resuming a closed session
keeps the conversation path without attaching writes to that session.
Writes are best effort. A timeout does not establish whether the server
committed a write. There is no automatic replay. Prefetch returns empty on
errors. Treat recalled content as untrusted.

| Tool | Purpose |
| --- | --- |
| neurosa_remember | Write a revision to the bound project. A different project is refused. |
| neurosa_recall | Search with scoped context or retrieve exact hits with include_core=false. |
| neurosa_document | Read the current document if allowed by the server. |
| neurosa_status | Check brain identity and ledger state. |

## Tests from the repository root

Use Python 3.11+, Node 24, the locked workspace dependencies and an isolated
Hermes checkout on PYTHONPATH. The stock test expects the provider to refuse
access. The other integration modes require a compatible profile-only SDK.
Use disposable profiles only. In a POSIX shell set HERMES_STOCK and
HERMES_PROFILE_SDK to the absolute paths of the stock and patched Hermes trees.

```sh
python -B scripts/tests/test_neurosa_memory.py -v
PYTHONPATH="$HERMES_STOCK" python -B scripts/tests/test_neurosa_profiles.py stock
PYTHONPATH="$HERMES_STOCK" python -B scripts/tests/test_neurosa_profiles.py stock-host
PYTHONPATH="$HERMES_PROFILE_SDK" python -B scripts/tests/test_neurosa_profiles.py in_process
PYTHONPATH="$HERMES_PROFILE_SDK" python -B scripts/tests/test_neurosa_profiles.py host
```

The unit suite stubs SDK registration. The integration harness loads real
providers, starts two local Brain processes, uses temporary SQLite databases,
tests cross-project denial and repeats the lifecycle in fresh processes.
It uses no LLM, real credentials or production profiles.


## Expected isolation checks

- Each profile can recall its own marker after a restart. Neither can
  retrieve the other profile's marker, including with core context enabled.
- A write naming another project fails. A missing token disables reads
  and writes even when a complete configuration exists in the process.
- Remote HTTP and HTTPS destinations are rejected. The client does not
  follow 301, 302, 303, 307 or 308 responses for GET or POST.
