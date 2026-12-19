import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, requiredNode, installPlan, installationFingerprint, installationReady } from "./one.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
test("one-command root entry and strict CLI flags", () => {
  assert.equal(JSON.parse(readFileSync(join(root, "package.json"))).scripts.start, "node scripts/one.mjs");
  assert.deepEqual(parseArgs([]), { open: true, installOnly: false, demo: false, port: 5178 });
  assert.deepEqual(parseArgs(["--no-open", "--install-only"]), { open: false, installOnly: true, demo: false, port: 5178 });
  assert.deepEqual(parseArgs(["--demo", "--port=5189"]), { open: true, installOnly: false, demo: true, port: 5189 });
  assert.throws(() => parseArgs(["--port=0"]));
  assert.throws(() => parseArgs(["--port=5189", "--port=5190"]));
  assert.throws(() => parseArgs(["--host", "0.0.0.0"]));
  assert.throws(() => parseArgs(["--no-open", "--no-open"]));
});
test("Node version gate", () => {
  for (const v of ["24.0.0", "25.1.0"]) assert.equal(requiredNode(v), true);
  for (const v of ["22.16.0", "24", "invalid", "v24.0.0"]) assert.equal(requiredNode(v), false);
});
test("locked separate installs; no shell or arbitrary version injection", () => {
  assert.deepEqual(installPlan("11.7.0"), [
    { target: "brain", args: ["exec", "--yes", "--package=pnpm@11.7.0", "--", "pnpm", "install", "--frozen-lockfile"] },
    { target: "ui", args: ["ci", "--legacy-peer-deps", "--ignore-scripts"] },
  ]);
  assert.throws(() => installPlan("latest; other-command"));
});
test("cache fails closed; changed lockfile/runtime invalidates", () => {
  const dir = mkdtempSync(join(tmpdir(), "neurosa-one-test-"));
  const put = (path, value = "{}") => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), value); };
  try {
    for (const f of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "ui/package.json", "ui/package-lock.json"]) put(f);
    const fingerprint = installationFingerprint(dir);
    assert.equal(installationReady(dir, fingerprint, null), false);
    assert.equal(installationReady(dir, fingerprint, { fingerprint }), false);
    for (const f of ["node_modules/tsx/package.json", "node_modules/better-sqlite3/package.json", "ui/node_modules/vite/package.json", "ui/node_modules/@lovable.dev/vite-tanstack-config/package.json"]) put(f);
    assert.equal(installationReady(dir, fingerprint, { fingerprint }), true);
    put("ui/package-lock.json", "changed");
    assert.notEqual(installationFingerprint(dir), fingerprint);
    assert.notEqual(installationFingerprint(dir, { version: "v24.1.0", arch: "arm64", platform: "linux" }), fingerprint);
    assert.equal(installationReady(dir, installationFingerprint(dir), { fingerprint }), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Run the actual launcher in a disposable installation. The UI fixture waits
// for stdin EOF, so a held-open inherited pipe reproduces the startup failure
// without relying on a particular Node/Windows scheduling race or real data.
function launcherFixture(install = false) {
  const dir = mkdtempSync(join(tmpdir(), "neurosa-one-process-"));
  const put = (name, value) => {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), value);
  };
  put("scripts/one.mjs", readFileSync(join(root, "scripts/one.mjs")));
  put("package.json", JSON.stringify({ type: "module", packageManager: "pnpm@11.7.0" }));
  for (const name of ["pnpm-lock.yaml", "pnpm-workspace.yaml", "ui/package.json", "ui/package-lock.json"])
    put(name, "{}");
  for (const name of ["node_modules/tsx/package.json", "node_modules/better-sqlite3/package.json",
    "ui/node_modules/vite/package.json", "ui/node_modules/@lovable.dev/vite-tanstack-config/package.json"])
    put(name, "{}");
  if (!install) put(".neurosa/one-install.json", JSON.stringify({ fingerprint: installationFingerprint(dir) }));
  put("npm-cli.js", `
    import { appendFileSync } from "node:fs";
    let input = "";
    for await (const chunk of process.stdin) input += chunk;
    appendFileSync(process.env.N8_INSTALL_INPUT, JSON.stringify({ fixture: "N8_SYNTHETIC_NPM_V1", scriptUrl: import.meta.url, args: process.argv.slice(2), input }) + "\\n");
  `);
  if (install) put("forbidden/npm-cli.js", `
    import { writeFileSync } from "node:fs";
    writeFileSync(new URL("./executed.txt", import.meta.url), "N8_FORBIDDEN_NPM_EXECUTED");
    throw Error("N8_FORBIDDEN_NPM_EXECUTED");
  `);
  // This parent-only preloader delivers Node's existing signal event on all
  // platforms. On Windows ChildProcess.kill(SIGINT) is not a terminal Ctrl+C.
  put("signal-control.mjs", `
    process.on("message", (message) => {
      if (["SIGINT", "SIGTERM"].includes(message?.signal)) {
        process.emit(message.signal);
        process.disconnect();
      }
    });
  `);
  put("ui/local.mjs", `
    let inputBytes = 0, closed = false, finishClose;
    const closeRequested = new Promise(resolve => { finishClose = resolve; });
    process.on("message", message => {
      if (message?.close === true && !closed) {
        closed = true;
        finishClose();
        process.stdin.destroy();
      }
    });
    process.stdin.on("data", chunk => { inputBytes += chunk.length; });
    const ended = new Promise(resolve => process.stdin.once("end", resolve));
    process.stdin.resume();
    await Promise.race([ended, closeRequested]);
    if (!closed) {
      console.log("N8_UI_READY " + JSON.stringify({ inputBytes, ipc: process.connected }));
      console.error("N8_UI_STDERR");
      await closeRequested;
    }
    console.log("N8_UI_CLOSED");
    process.disconnect();
  `);
  return dir;
}

function fixtureEnvironment(dir, inherited = process.env) {
  // Windows passes only the first lexicographic spelling of each env key.
  // Remove stale spellings of fixture-owned keys before adding our values.
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !["npm_execpath", "n8_install_input"].includes(key.toLowerCase())));
  return { ...env, npm_execpath: join(dir, "npm-cli.js"), N8_INSTALL_INPUT: join(dir, "installer-input.jsonl") };
}

test("fixture overrides remove only case variants of its two environment keys", () => {
  const inherited = {
    NPM_EXECPATH: "upper-old-npm", npm_execpath: "lower-old-npm", Npm_ExecPath: "mixed-old-npm",
    N8_INSTALL_INPUT: "upper-old-input", n8_install_input: "lower-old-input",
    PATH: "keep-upper-path", Path: "keep-mixed-path", UNRELATED: "keep-value",
  };
  const before = { ...inherited };
  const dir = join(tmpdir(), "neurosa-env-case-fixture");
  const env = fixtureEnvironment(dir, inherited);
  assert.deepEqual(Object.keys(env).filter(key => key.toLowerCase() === "npm_execpath"), ["npm_execpath"]);
  assert.deepEqual(Object.keys(env).filter(key => key.toLowerCase() === "n8_install_input"), ["N8_INSTALL_INPUT"]);
  assert.equal(env.npm_execpath, join(dir, "npm-cli.js"));
  assert.equal(env.N8_INSTALL_INPUT, join(dir, "installer-input.jsonl"));
  assert.deepEqual(Object.fromEntries(Object.entries(env).filter(([key]) => !["npm_execpath", "N8_INSTALL_INPUT"].includes(key))),
    { PATH: inherited.PATH, Path: inherited.Path, UNRELATED: inherited.UNRELATED });
  assert.deepEqual(inherited, before);
});

function launchFixture(dir, install = false, inherited = process.env) {
  const child = spawn(process.execPath, [
    ...(!install ? ["--import", pathToFileURL(join(dir, "signal-control.mjs")).href] : []),
    join(dir, "scripts/one.mjs"), "--no-open", ...(install ? ["--install-only"] : []),
  ], {
    cwd: dir,
    env: fixtureEnvironment(dir, inherited),
    stdio: ["pipe", "pipe", "pipe", ...(!install ? ["ipc"] : [])],
  });
  const output = { stdout: "", stderr: "" };
  for (const key of ["stdout", "stderr"]) child[key].on("data", chunk => { output[key] += chunk; });
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  return { child, output, exit };
}

async function bounded(promise, milliseconds, message) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(message)), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

async function awaitOutput(run, marker) {
  const start = Date.now();
  while (!run.output.stdout.includes(marker)) {
    assert.equal(run.child.exitCode, null, "Launcher exited before UI readiness");
    assert.ok(Date.now() - start < 3000, "UI startup blocked by held-open parent stdin");
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  test(`UI starts with silent open parent stdin, forwards output and closes via ${signal}`, { timeout: 12000 }, async () => {
    const dir = launcherFixture();
    const run = launchFixture(dir);
    try {
      // Intentionally do not write to or end this pipe before readiness.
      await awaitOutput(run, "N8_UI_READY ");
      const line = run.output.stdout.split("\n").find(value => value.startsWith("N8_UI_READY "));
      assert.deepEqual(JSON.parse(line.slice("N8_UI_READY ".length)), { inputBytes: 0, ipc: true });
      assert.equal(run.child.stdin.writableEnded, false);
      run.child.send({ signal });
      assert.deepEqual(await bounded(run.exit, 4000, "Launcher did not drain UI"), { code: 0, signal: null });
      assert.match(run.output.stderr, /N8_UI_STDERR/);
      assert.match(run.output.stdout, /N8_UI_CLOSED/);
    } finally {
      if (run.child.exitCode === null && run.child.signalCode === null) {
        if (run.child.connected) run.child.send({ signal: "SIGTERM" }, () => {});
        try { await bounded(run.exit, 4000, "Fixture cleanup timed out"); }
        catch { run.child.kill("SIGKILL"); await bounded(run.exit, 1000, "Fixture process did not exit"); }
      }
      run.child.stdin.destroy();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("installer still inherits parent input and completes both locked install steps", { timeout: 10000 }, async () => {
  const dir = launcherFixture(true);
  // Even the failing implementation can only reach another synthetic script;
  // this forced Windows case collision never points at a real package manager.
  const inherited = { ...process.env, NPM_EXECPATH: join(dir, "forbidden/npm-cli.js"), n8_install_input: join(dir, "forbidden-input.jsonl") };
  const run = launchFixture(dir, true, inherited);
  try {
    run.child.stdin.end("N8_SYNTHETIC_INSTALLER_INPUT\n");
    assert.deepEqual(await bounded(run.exit, 6000, "Installer did not complete"), { code: 0, signal: null }, JSON.stringify(run.output));
    const entries = readFileSync(join(dir, "installer-input.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.equal(entries.length, 2);
    assert.deepEqual(entries.map(entry => entry.fixture), ["N8_SYNTHETIC_NPM_V1", "N8_SYNTHETIC_NPM_V1"]);
    assert.deepEqual(entries.map(entry => entry.scriptUrl), [pathToFileURL(join(dir, "npm-cli.js")).href, pathToFileURL(join(dir, "npm-cli.js")).href]);
    assert.equal(entries[0].input, "N8_SYNTHETIC_INSTALLER_INPUT\n");
    assert.equal(entries[1].input, "");
    assert.deepEqual(entries[0].args, installPlan("11.7.0")[0].args);
    assert.deepEqual(entries[1].args, installPlan("11.7.0")[1].args);
    assert.equal(run.output.stdout.includes("N8_UI_READY"), false);
    assert.equal(existsSync(join(dir, "forbidden/executed.txt")), false);
    assert.equal(existsSync(join(dir, "forbidden-input.jsonl")), false);
  } finally {
    if (run.child.exitCode === null && run.child.signalCode === null) {
      run.child.kill("SIGKILL");
      await bounded(run.exit, 1000, "Installer fixture did not exit");
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
