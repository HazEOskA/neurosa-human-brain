import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request } from "node:http";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { mkdtemp, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { assertPrivateDirectory } from "../private-data.mjs";
import { startRuntime } from "../test-support/runtime.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const digest = value => createHash("sha256").update(value).digest("hex");
const sanitize = value => value.replace(/\b[a-f0-9]{48}\b/gi, "[REDACTED]");
function waitClosed(child, limit = 15000) {
  return new Promise((ok, no) => {
    if (child.exitCode !== null || child.signalCode !== null) return ok({ code: child.exitCode, signal: child.signalCode });
    const timer = setTimeout(() => no(Error("Child did not close")), limit);
    child.once("close", (code, signal) => { clearTimeout(timer); ok({ code, signal }); });
  });
}
async function startBackend(directory, token) {
  const credentials = join(directory, "credentials.json");
  await writeFile(credentials, JSON.stringify([{ agentId: "shutdown-test", token, scopes: ["brain:read", "memory:read", "memory:write"], projectAccess: [{ projectId: "personal", read: true, write: true }] }]), { mode: 0o600 });
  const child = spawn(process.execPath, ["--import", "tsx", "apps/brain-api/src/server.ts"], {
    cwd: root,
    env: { PATH: process.env.PATH, ...(process.platform === "win32" ? { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP } : {}), NEUROSA_API_PORT: "0", NEUROSA_DATABASE_PATH: join(directory, "brain.db"), NEUROSA_CREDENTIALS_FILE: credentials },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let output = "", errors = "";
  child.stdout.on("data", chunk => { output += chunk; }); child.stderr.on("data", chunk => { errors += chunk; });
  const until = Date.now() + 30000;
  let origin;
  while (!(origin = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0])) {
    if (child.exitCode !== null || child.signalCode !== null) throw Error("Backend startup failed: " + sanitize(errors));
    if (Date.now() > until) { child.kill(); throw Error("Backend startup timed out"); }
    await delay(25);
  }
  return { child, origin, errors: () => sanitize(errors) };
}

for (const trigger of ["ipc", "signals"]) test(`real Brain API repeated ${trigger} close drains active write and persists after restart`, {
  timeout: 60000,
  skip: trigger === "signals" && process.platform === "win32" ? "Windows process.kill does not deliver POSIX signals; real duplicate IPC is tested separately" : false,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), "n8-close-api-"));
  await assertPrivateDirectory(directory, true);
  const token = randomBytes(24).toString("hex"); let backend, pending;
  try {
    backend = await startBackend(directory, token);
    const content = "N8_SHUTDOWN_" + randomUUID();
    const body = JSON.stringify({ projectId: "personal", kind: "observation", title: "Synthetic shutdown write", content });
    const responsePromise = new Promise((ok, no) => {
      pending = request(backend.origin + "/api/v1/brain/remember", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json", "content-length": Buffer.byteLength(body), "idempotency-key": randomUUID() } }, response => {
        let text = ""; response.on("data", part => { text += part; }); response.once("error", no);
        response.once("end", () => { try { ok({ status: response.statusCode, value: JSON.parse(text) }); } catch (error) { no(error); } });
      });
      pending.once("error", no); pending.flushHeaders(); pending.write(body.slice(0, 1));
    });
    // Retain a handled promise while asserting process liveness after repeated close.
    responsePromise.catch(() => {});
    await delay(150); // The real HTTP request remains open with an incomplete body.
    if (trigger === "ipc") {
      backend.child.send({ close: true }, () => {});
      backend.child.send({ close: true }, () => {});
    } else {
      backend.child.kill("SIGINT");
      backend.child.kill("SIGTERM");
      backend.child.kill("SIGTERM");
    }
    await delay(150);
    assert.equal(backend.child.exitCode, null, "Duplicate close exited before active HTTP write drained");
    assert.equal(backend.child.signalCode, null);
    pending.end(body.slice(1));
    const response = await responsePromise;
    assert.equal(response.status, 201); assert.equal(response.value.document.contentHash, digest(content));
    const exited = await waitClosed(backend.child); assert.deepEqual(exited, { code: 0, signal: null }, backend.errors());
    backend = await startBackend(directory, token);
    const readback = await fetch(backend.origin + "/api/v1/documents/" + response.value.document.documentId, { headers: { authorization: "Bearer " + token }, signal: AbortSignal.timeout(10000) });
    assert.equal(readback.status, 200); const canonical = await readback.json();
    assert.equal(canonical.contentHash, digest(content)); assert.equal(canonical.content, content);
    backend.child.send({ close: true }, () => {});
    assert.deepEqual(await waitClosed(backend.child), { code: 0, signal: null }, backend.errors());
    console.log("N8_SHUTDOWN_DRAIN_PROOF " + JSON.stringify({ documentId: canonical.documentId, sha256: canonical.contentHash, trigger, repeatedClose: true, completedActiveWrite: true, restartReadback: true }));
  } finally {
    pending?.destroy();
    if (backend && backend.child.exitCode === null && backend.child.signalCode === null) { backend.child.kill(); await waitClosed(backend.child).catch(() => {}); }
    await rm(directory, { recursive: true, force: true });
  }
});

test("real UI propagates a killed Brain API, clears its lock and restarts the same SQLite", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "n8-close-ui-")); let runtime;
  try {
    runtime = await startRuntime(directory, { apiPort: 19644, uiPort: 19578 });
    assert.ok(Number.isInteger(runtime.backendPid) && runtime.backendPid > 0);
    const content = "N8_API_FAILURE_" + randomUUID();
    const saved = await runtime.api("brain/remember", { projectId: "personal", kind: "observation", title: "Synthetic failure restart", content });
    assert.equal(saved.status, 201);
    // Kill only the exact child PID announced over the trusted parent IPC channel.
    process.kill(runtime.backendPid, "SIGKILL");
    await assert.rejects(runtime.close(), /Runtime (?:shutdown )?exit 1/);
    runtime = undefined;
    await assert.rejects(access(join(directory, "data/running.lock")), { code: "ENOENT" });
    runtime = await startRuntime(directory, { apiPort: 19644, uiPort: 19578 });
    const readback = await runtime.api("documents/" + saved.body.document.documentId);
    assert.equal(readback.status, 200); assert.equal(readback.body.contentHash, digest(content));
    runtime.process.send({ close: true }, () => {});
    runtime.process.send({ close: true }, () => {});
    await runtime.close(); runtime = undefined;
    await assert.rejects(access(join(directory, "data/running.lock")), { code: "ENOENT" });
    console.log("N8_SHUTDOWN_FAILURE_PROOF " + JSON.stringify({ backendFailurePropagated: true, sameDatabaseRestarted: true, repeatedUiClose: true }));
  } finally {
    if (runtime) await runtime.close().catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
});

test("real UI close during startup waits for cleanup and permits the same data directory", { timeout: 120000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "n8-close-startup-")); let runtime;
  const child = spawn(process.execPath, ["local.mjs", "..", "--personal", "--port=19579"], {
    cwd: join(root, "ui"), env: { ...process.env, NEUROSA_DATA_DIR: join(directory, "data"), NEUROSA_STATE_DIR: join(directory, "control"), NEUROSA_API_PORT: "19645" },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let errors = "", requested = false; child.stdout.resume(); child.stderr.on("data", chunk => { errors += chunk; });
  child.on("message", message => {
    if (message?.type === "neurosa:backend" && !requested) {
      requested = true;
      child.send({ close: true }, () => {});
      child.send({ close: true }, () => {});
    }
  });
  try {
    assert.deepEqual(await waitClosed(child, 30000), { code: 0, signal: null }, sanitize(errors));
    assert.equal(requested, true);
    await assert.rejects(access(join(directory, "data/running.lock")), { code: "ENOENT" });
    runtime = await startRuntime(directory, { apiPort: 19645, uiPort: 19579 });
    assert.equal((await runtime.reader.status()).brainId, "OsaBrain");
    await runtime.close(); runtime = undefined;
  } finally {
    if (runtime) await runtime.close().catch(() => {});
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await waitClosed(child).catch(() => {}); }
    await rm(directory, { recursive: true, force: true });
  }
});
