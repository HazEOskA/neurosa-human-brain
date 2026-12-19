import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmod,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "./provision-project-agent.mjs";
import { openPersonal, openRuntimeState } from "../ui/starter/private-data.mjs";
import { readPrivateEnv } from "../ui/starter/src/private-env.mjs";
import { callMcp } from "../ui/starter/test-support/runtime.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SCRIPT = join(ROOT, "scripts/provision-project-agent.mjs");
const sha = (text) => createHash("sha256").update(text).digest("hex");
const safeEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) =>
    [
      "PATH",
      "Path",
      "SystemRoot",
      "WINDIR",
      "COMSPEC",
      "PATHEXT",
      "TMP",
      "TEMP",
      "TMPDIR",
    ].includes(key),
  ),
);
const args = (state, name = "archive-writer", role = "writer", project = "history-archive") => [
  "--state-dir",
  state,
  "--project-id",
  project,
  "--name",
  name,
  "--role",
  role,
];

function cli(arguments_) {
  return new Promise((resolve) =>
    execFile(
      process.execPath,
      [SCRIPT, ...arguments_],
      { cwd: ROOT, env: safeEnv, timeout: 20000, maxBuffer: 128 * 1024 },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }),
    ),
  );
}

async function unusedPort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "n8-project-grants-"));
  const data = await openPersonal(join(dir, "data"));
  const state = join(dir, "control");
  const runtime = await openRuntimeState(state, data.path, { port: await unusedPort() });
  const credentialPath = join(dir, "credentials.json");
  await writeFile(
    credentialPath,
    JSON.stringify([
      {
        agentId: "operator-localny",
        token: runtime.operatorToken,
        scopes: ["brain:read", "memory:read", "memory:write", "human:stop", "human:resume"],
        projectAccess: [{ projectId: "personal", read: true, write: true }],
      },
    ]),
    { mode: 0o600 },
  );
  const index = join(state, "clients/agents.json");
  await writeFile(index, JSON.stringify({ schema: "neurosa.agents.v1", entries: [] }) + "\n", {
    mode: 0o600,
  });
  const logs = [],
    outputs = [],
    secrets = [runtime.operatorToken];
  let child;
  const start = async () => {
    const loader = createRequire(import.meta.url).resolve("tsx");
    child = spawn(
      process.execPath,
      ["--import", pathToFileURL(loader).href, join(ROOT, "apps/brain-api/src/server.ts")],
      {
        cwd: ROOT,
        env: {
          ...safeEnv,
          NODE_ENV: "test",
          NEUROSA_CREDENTIALS_FILE: credentialPath,
          NEUROSA_DATABASE_PATH: data.path,
          NEUROSA_API_HOST: "127.0.0.1",
          NEUROSA_API_PORT: String(runtime.apiPort),
          NEUROSA_ALLOW_REMOTE: "false",
          NEUROSA_LOCAL_AGENT_DIR: join(state, "agents"),
          NEUROSA_LOCAL_AGENT_PROJECT: "personal",
          NEUROSA_BRAIN_SOURCE: join(ROOT, "examples/minimal-brain/brain.nsa"),
        },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      },
    );
    await new Promise((resolve, reject) => {
      let output = "";
      const deadline = setTimeout(
        () => reject(Error("Candidate managed API startup timeout")),
        20000,
      );
      child.on("error", () => {
        clearTimeout(deadline);
        reject(Error("Candidate managed API launch failed"));
      });
      child.once("exit", () => {
        clearTimeout(deadline);
        reject(Error("Candidate managed API exited during startup"));
      });
      child.stdout.on("data", (value) => {
        output += value;
        logs.push(String(value));
        if (output.includes("Brain API nasłuchuje:")) {
          clearTimeout(deadline);
          resolve();
        }
      });
      child.stderr.on("data", (value) => logs.push(String(value)));
    });
  };
  const stop = async () => {
    if (!child || child.exitCode !== null) return;
    const current = child;
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => {
        current.kill();
        reject(Error("API shutdown timeout"));
      }, 10000);
      current.once("exit", (code) => {
        clearTimeout(deadline);
        code === 0 ? resolve() : reject(Error("API shutdown failed"));
      });
      current.send({ close: true });
    });
    child = null;
  };
  const api = async (token, route, body) => {
    const response = await fetch(`http://127.0.0.1:${runtime.apiPort}/api/v1/${route}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: "Bearer " + token,
        "x-neurosa-brain-id": "OsaBrain",
        "content-type": "application/json",
        "idempotency-key": randomUUID(),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10000),
    });
    return { status: response.status, body: await response.json() };
  };
  const run = async (...arguments_) => {
    const result = await cli(arguments_);
    outputs.push(result.stdout, result.stderr);
    return result;
  };
  const create = async (name, role, project) => {
    const result = await run(...args(state, name, role, project));
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, "");
    const out = JSON.parse(result.stdout);
    const receipt = JSON.parse(await readFile(out.receiptPath, "utf8"));
    const env = await readPrivateEnv(receipt.envPath);
    secrets.push(env.NEUROSA_API_TOKEN);
    return { out, receipt, env, token: env.NEUROSA_API_TOKEN };
  };
  const clean = async () => {
    await stop();
    const all = [...outputs, ...logs].join("\n");
    const leaked = secrets.some((value) => all.includes(value));
    await rm(dir, { recursive: true, force: true });
    assert.equal(leaked, false, "No raw token may appear in CLI or API stdout/stderr");
  };
  return { dir, state, runtime, index, start, stop, api, run, create, clean, secrets, outputs };
}

test("FUNCTION: explicit arguments, safe identities, no implicit project or role", () => {
  const valid = args(join(tmpdir(), "private-state"));
  assert.equal(parseArgs(valid).projectId, "history-archive");
  assert.equal(parseArgs([...valid, "--revoke"]).revoke, true);
  assert.deepEqual(parseArgs(["--help"]), { help: true });
  for (const invalid of [
    [],
    ["--help", "--revoke"],
    [...valid, "--name", "again"],
    [...valid, "--revoke", "--revoke"],
    args("relative"),
    args(join(tmpdir(), "s"), "bad\nname"),
    args(join(tmpdir(), "s"), "valid", "admin"),
    args(join(tmpdir(), "s"), "valid", "reader", "*"),
    args(join(tmpdir(), "s"), "valid", "reader", "x\nNEUROSA_API_TOKEN=bad"),
    [...valid, "--token", "never-accepted"],
  ])
    assert.throws(() => parseArgs(invalid), /INVALID_ARGUMENTS/u);
});

test("FUNCTION: missing runtime and untrusted symlink/permissions fail without granting", async (t) => {
  const f = await fixture();
  t.after(f.clean);
  const runtimePath = join(f.state, "runtime.json"),
    backup = runtimePath + ".original";
  await rename(runtimePath, backup);
  assert.notEqual((await f.run(...args(f.state))).code, 0);
  await symlink(backup, runtimePath);
  assert.notEqual((await f.run(...args(f.state))).code, 0);
  await rm(runtimePath);
  await rename(backup, runtimePath);
  if (process.platform !== "win32") {
    await chmod(runtimePath, 0o644);
    assert.notEqual((await f.run(...args(f.state))).code, 0);
    await chmod(runtimePath, 0o600);
  }
  const link = join(f.dir, "state-link");
  await symlink(f.state, link, "dir");
  assert.notEqual((await f.run(...args(link))).code, 0);
  const agentDir = join(f.state, "agents"),
    original = join(f.state, "agents.original");
  await rename(agentDir, original);
  await symlink(original, agentDir, "dir");
  assert.notEqual((await f.run(...args(f.state))).code, 0);
  await rm(agentDir);
  await rename(original, agentDir);
  assert.deepEqual(await readdir(agentDir), []);
  assert.equal((await readdir(f.state)).includes("project-agents"), false);
});

test("INTEGRATION: real managed API + SQLite create/read/isolation/MCP/restart/revoke; no secrets on stdout", async (t) => {
  const f = await fixture();
  t.after(f.clean);
  await f.start();
  const runtimeBefore = sha(await readFile(join(f.state, "runtime.json"))),
    indexBefore = sha(await readFile(f.index));
  const writer = await f.create("archive-writer", "writer", "history-archive");
  const reader = await f.create("claude-history", "reader", "history-archive");
  const benchmark = await f.create("benchmark-writer", "writer", "n8-benchmark");
  assert.equal(new Set(f.secrets).size, 4);
  for (const item of [writer, reader, benchmark]) {
    assert.deepEqual(JSON.parse(await readFile(item.receipt.grantPath, "utf8")), {
      id: item.receipt.id,
      role: item.receipt.role,
      projectId: item.receipt.projectId,
    });
    assert.equal(item.env.NEUROSA_PROJECT_ID, item.receipt.projectId);
    assert.equal(item.env.NEUROSA_API_PROFILE, "n8-history");
    for (const path of [
      item.receipt.envPath,
      item.receipt.configPath,
      item.receipt.receiptPath,
      item.receipt.grantPath,
    ]) {
      const stat = await lstat(path);
      assert.equal(stat.isFile(), true);
      assert.equal(stat.nlink, 1);
      if (process.platform !== "win32") assert.equal(stat.mode & 0o077, 0);
    }
    const publicFiles =
      (await readFile(item.receipt.configPath, "utf8")) +
      (await readFile(item.receipt.receiptPath, "utf8"));
    assert.equal(
      f.secrets.some((secret) => publicFiles.includes(secret)),
      false,
    );
  }
  await t.test(
    "writer commits real observation; separate reader reads canonical bytes and HISTORY",
    async () => {
      const content = "SYNTHETIC_PROVISION_N8 " + randomUUID();
      const payload = {
        projectId: "history-archive",
        title: "Synthetic project provisioning proof",
        content,
        kind: "observation",
        source: { type: "CHAT_EXPORT", id: randomUUID(), version: "1" },
        expectedRevision: 0,
        expectedSourceDocumentId: null,
      };
      const saved = await f.api(writer.token, "brain/observe", payload);
      assert.equal(saved.status, 201);
      const document = saved.body.document;
      assert.equal(document.contentHash, sha(content));
      const read = await f.api(reader.token, "documents/" + document.documentId);
      assert.equal(read.status, 200);
      assert.equal(read.body.content, content);
      assert.equal(read.body.contentHash, sha(content));
      const history = await f.api(reader.token, "brain/recall", {
        projectId: "history-archive",
        mode: "HISTORY",
        includeCore: true,
        query: "SYNTHETIC_PROVISION_N8",
      });
      assert.equal(history.status, 200);
      assert.equal(history.body.text.includes(content), true);
      assert.equal((await f.api(reader.token, "brain/observe", payload)).status, 403);
      assert.equal((await f.api(benchmark.token, "documents/" + document.documentId)).status, 403);
      assert.equal(
        (await f.api(writer.token, "brain/observe", { ...payload, projectId: "personal" })).status,
        403,
      );
      assert.equal(
        (
          await f.api(writer.token, "brain/recall", {
            projectId: "n8-benchmark",
            mode: "HISTORY",
            query: "SYNTHETIC_PROVISION_N8",
          })
        ).status,
        403,
      );
      for (const op of ["stop", "resume"])
        assert.equal(
          (
            await f.api(writer.token, "projects/history-archive/" + op, {
              reason: "Synthetic privilege check",
              epoch: 1,
            })
          ).status,
          403,
        );
      const current = await f.api(reader.token, "brain/recall", {
        projectId: "history-archive",
        mode: "CURRENT",
        includeCore: true,
        query: "SYNTHETIC_PROVISION_N8",
      });
      assert.equal(current.status, 200);
      assert.deepEqual(current.body.references, []);
      const benchmarkSaved = await f.api(benchmark.token, "brain/observe", {
        ...payload,
        projectId: "n8-benchmark",
        content: "SYNTHETIC_BENCHMARK_SEPARATE_N8",
        source: { type: "CHAT_EXPORT", id: randomUUID(), version: "1" },
      });
      assert.equal(benchmarkSaved.status, 201);
      assert.equal(
        (await f.api(reader.token, "documents/" + benchmarkSaved.body.document.documentId)).status,
        403,
      );
      for (const item of [reader, writer]) {
        const config = JSON.parse(await readFile(item.receipt.configPath, "utf8"));
        const result = await callMcp(config.mcpServers[item.receipt.serverKey], "neurosa_recall", {
          query: "SYNTHETIC_PROVISION_N8",
          ...(item === writer ? { projectId: "history-archive", mode: "HISTORY" } : {}),
        });
        assert.equal(result.tools.result.tools.length, item === reader ? 2 : 5);
        assert.equal(result.call.result.isError === true, false);
        const data =
          result.call.result.structuredContent ?? JSON.parse(result.call.result.content[0].text);
        assert.equal(data.mode, "HISTORY");
        assert.equal(data.projectId, "history-archive");
        assert.equal(data.text.includes(content), true);
      }
      await f.stop();
      await f.start();
      const afterRestart = await f.api(reader.token, "documents/" + document.documentId);
      assert.equal(afterRestart.status, 200);
      assert.equal(afterRestart.body.contentHash, sha(content));
      const duplicate = await f.run(...args(f.state));
      assert.equal(JSON.parse(duplicate.stderr).code, "NAME_ALREADY_EXISTS");
      const mismatch = await f.run(
        ...args(f.state, "claude-history", "reader", "n8-benchmark"),
        "--revoke",
      );
      assert.equal(JSON.parse(mismatch.stderr).code, "REVOKE_IDENTITY_MISMATCH");
      assert.equal((await f.api(reader.token, "brain/status")).status, 200);
      const revoked = await f.run(
        ...args(f.state, "claude-history", "reader", "history-archive"),
        "--revoke",
      );
      assert.equal(revoked.code, 0, revoked.stderr);
      assert.equal(JSON.parse(revoked.stdout).status, "REVOKED");
      assert.equal((await f.api(reader.token, "brain/status")).status, 401);
      assert.equal((await f.api(writer.token, "documents/" + document.documentId)).status, 200);
      await f.stop();
      await f.start();
      assert.equal((await f.api(reader.token, "brain/status")).status, 401);
      assert.equal(
        (await f.api(writer.token, "documents/" + document.documentId)).body.contentHash,
        sha(content),
      );
      assert.equal(
        (await f.run(...args(f.state, "claude-history", "reader", "history-archive"), "--revoke"))
          .code,
        0,
      );
      assert.equal(
        JSON.parse(
          (await f.run(...args(f.state, "claude-history", "reader", "history-archive"))).stderr,
        ).code,
        "NAME_ALREADY_EXISTS",
      );
      assert.equal(
        (await readPrivateEnv(reader.receipt.envPath)).NEUROSA_API_TOKEN === reader.token,
        true,
      );
    },
  );
  await t.test(
    "REGRESSION: altered runtime, manifests, env and symlinks fail closed; panel and runtime unchanged",
    async () => {
      const envOriginal = await readFile(writer.receipt.envPath);
      await writeFile(
        writer.receipt.envPath,
        envOriginal.toString() + "NEUROSA_PROJECT_ID=other\n",
      );
      assert.equal(
        JSON.parse((await f.run(...args(f.state), "--revoke")).stderr).code,
        "ENV_CHANGED",
      );
      await writeFile(writer.receipt.envPath, envOriginal);
      const runtimePath = join(f.state, "runtime.json"),
        runtimeOriginal = await readFile(runtimePath);
      await writeFile(runtimePath, runtimeOriginal.toString() + " ");
      assert.equal(
        JSON.parse((await f.run(...args(f.state, "another"))).stderr).code,
        "MANIFEST_RUNTIME_MISMATCH",
      );
      await writeFile(runtimePath, runtimeOriginal);
      const receiptOriginal = await readFile(writer.receipt.receiptPath);
      await writeFile(writer.receipt.receiptPath, receiptOriginal.toString() + " ");
      assert.equal(
        JSON.parse((await f.run(...args(f.state), "--revoke")).stderr).code,
        "RECEIPT_CHANGED",
      );
      await writeFile(writer.receipt.receiptPath, receiptOriginal);
      const grantsBefore = await readdir(join(f.state, "agents"));
      const configCopy = writer.receipt.configPath + ".original";
      await rename(writer.receipt.configPath, configCopy);
      await symlink(configCopy, writer.receipt.configPath);
      assert.notEqual((await f.run(...args(f.state), "--revoke")).code, 0);
      await rm(writer.receipt.configPath);
      await rename(configCopy, writer.receipt.configPath);
      assert.deepEqual(await readdir(join(f.state, "agents")), grantsBefore);
      assert.equal(sha(await readFile(runtimePath)), runtimeBefore);
      assert.equal(sha(await readFile(f.index)), indexBefore);
      const manifest = JSON.parse(await readFile(writer.out.manifestPath, "utf8"));
      assert.deepEqual(
        manifest.entries.map((entry) => entry.status),
        ["ACTIVE", "REVOKED", "ACTIVE"],
      );
      assert.equal(
        f.secrets.some((secret) => JSON.stringify(manifest).includes(secret)),
        false,
      );
    },
  );
});

test(
  "Windows ACL and actual Claude/Hermes/Codex host installation: BLOCKED (not exercised by local Linux transport tests)",
  { skip: "Requires the authorized native Windows machine and actual host sessions" },
  () => {},
);
