import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, basename } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const UI = join(ROOT, "ui");
const state = join(ROOT, ".neurosa");
const stamp = join(state, "one-install.json");
const lock = join(state, "one-install.lock");

export function parseArgs(args) {
  const flags = new Set(args);
  const ports = args.filter((arg) => arg.startsWith("--port="));
  const port = ports.length === 1 ? Number(ports[0].slice(7)) : 5178;
  if (flags.size !== args.length || ports.length > 1 || !Number.isInteger(port) || port < 1024 || port > 65535 || args.some((arg) => !["--no-open", "--install-only", "--demo"].includes(arg) && !/^--port=\d{4,5}$/.test(arg))) {
    throw new Error("Uzycie: npm start -- [--no-open] [--install-only] [--demo] [--port=5178]");
  }
  return { open: !flags.has("--no-open"), installOnly: flags.has("--install-only"), demo: flags.has("--demo"), port };
}

export function requiredNode(version) {
  return /^\d+\.\d+\.\d+(?:[-+].*)?$/.test(version) && Number(version.split(".")[0]) >= 24;
}

export function installationFingerprint(root, runtime = process) {
  const hash = createHash("sha256");
  hash.update([runtime.version, runtime.platform, runtime.arch].join("\0"));
  for (const name of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "ui/package.json", "ui/package-lock.json"]) {
    hash.update("\0" + name + "\0");
    hash.update(readFileSync(join(root, name)));
  }
  return hash.digest("hex");
}

export function installationReady(root, fingerprint, record) {
  return record?.fingerprint === fingerprint && [
    "node_modules/tsx/package.json",
    "node_modules/better-sqlite3/package.json",
    "ui/node_modules/vite/package.json",
    "ui/node_modules/@lovable.dev/vite-tanstack-config/package.json",
  ].every((name) => existsSync(join(root, name)));
}

export function installPlan(pnpmVersion) {
  if (!/^\d+\.\d+\.\d+$/.test(pnpmVersion)) throw new Error("Nieprawidlowa wersja pnpm");
  return [
    { target: "brain", args: ["exec", "--yes", `--package=pnpm@${pnpmVersion}`, "--", "pnpm", "install", "--frozen-lockfile"] },
    { target: "ui", args: ["ci", "--legacy-peer-deps", "--ignore-scripts"] },
  ];
}

function run(command, args, cwd, env = process.env, graceful = false) {
  return new Promise((resolve, reject) => {
    // UI input comes from the browser; an idle inherited pipe can stall Windows startup.
    // Keep installer stdin and parent signal handling unchanged.
    const child = spawn(command, args, { cwd, env, stdio: graceful ? ["ignore", "inherit", "inherit", "ipc"] : "inherit", shell: false });
    const signal = (name) => {
      if (graceful && child.connected) child.send({ close: true }, () => {});
      else if (!graceful) child.kill(name);
    };
    const onInt = () => signal("SIGINT");
    const onTerm = () => signal("SIGTERM");
    const cleanup = () => {
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
    };
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    child.once("error", (error) => { cleanup(); reject(error); });
    child.once("exit", (code, signal) => {
      cleanup();
      if (code === 0 && !signal) resolve();
      else reject(new Error(`Proces zakonczony: ${code ?? signal ?? "UNKNOWN"}`));
    });
  });
}

async function install() {
  const npm = process.env.npm_execpath;
  if (!npm || basename(npm) !== "npm-cli.js" || !existsSync(npm)) {
    throw new Error("Uruchom przez npm start (wymagany npm z Node.js 24+).");
  }
  const pm = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).packageManager;
  if (typeof pm !== "string" || !pm.startsWith("pnpm@")) throw new Error("Brak wersji pnpm");
  const fingerprint = installationFingerprint(ROOT);
  await mkdir(state, { recursive: true, mode: 0o700 });
  try { await mkdir(lock, { mode: 0o700 }); }
  catch (error) {
    if (error.code === "EEXIST") throw new Error("Inna instalacja trwa lub pozostala blokada .neurosa/one-install.lock. Nie usuwaj jej podczas instalacji.");
    throw error;
  }
  try {
    let record;
    try { record = JSON.parse(await readFile(stamp, "utf8")); } catch { /* missing/invalid cache */ }
    if (installationReady(ROOT, fingerprint, record)) return;
    await rm(stamp, { force: true });
    console.log("NeurOSA One: instalowanie zaleznosci z zamrozonych lockfile...");
    for (const step of installPlan(pm.slice(5))) {
      await run(process.execPath, [npm, ...step.args], step.target === "ui" ? UI : ROOT);
    }
    if (installationFingerprint(ROOT) !== fingerprint || !installationReady(ROOT, fingerprint, { fingerprint })) {
      throw new Error("Instalacja niekompletna lub zmienily sie lockfile.");
    }
    const tmp = join(lock, "stamp.json");
    await writeFile(tmp, JSON.stringify({ fingerprint }) + "\n", { mode: 0o600, flag: "wx" });
    await rename(tmp, stamp);
  } finally { await rm(lock, { recursive: true, force: true }); }
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  if (!requiredNode(process.versions.node)) throw new Error("NeurOSA wymaga Node.js 24+.");
  await install();
  if (flags.installOnly) return;
  console.log(flags.demo ? "NeurOSA One: lokalne DEMO, tymczasowa SQLite; tylko fikcyjne dane." : "NeurOSA One: lokalna pamiec osobista SQLite; dane pozostaja na tym komputerze.");
  const allowed = new Set(["NEUROSA_DATA_DIR", "NEUROSA_STATE_DIR", "NEUROSA_API_PORT"]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key) || !/^(?:VITE_|NEUROSA_|NODE_OPTIONS$|NODE_PATH$)/i.test(key)));
  await run(process.execPath, [join(UI, "local.mjs"), ROOT, `--port=${flags.port}`, ...(flags.demo ? ["--demo"] : ["--personal"]), ...(flags.open ? ["--open"] : [])], UI, env, true);
}

// Node 24 supports import.meta.main; the path guard also provides a clear version
// error on older Node versions rather than silently doing nothing.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error("NeurOSA One: " + error.message);
    process.exitCode = 1;
  });
}
