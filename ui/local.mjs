import { seedDemo } from "./starter/demo.mjs";
import { assertPrivateDirectory, openPersonal, openRuntimeState, stateDirectory } from "./starter/private-data.mjs";
import { memoryBridge } from "./starter/memory-bridge.mjs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { agents } from "./starter/agents.mjs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
const backend = resolve(fileURLToPath(new URL(".", import.meta.url)), process.argv[2] || "..");
const openBrowser = process.argv.includes("--open");
const personal = process.argv.includes("--personal");
const port = Number(process.argv.find(arg => arg.startsWith("--port="))?.slice(7) ?? 5178);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Invalid port");
const manifest = pathToFileURL(join(backend, "package.json"));
const { tsImport } = createRequire(manifest)("tsx/esm/api");
const { NeurosaConnect } = await tsImport("./packages/neurosa-connect/src/index.ts", manifest.href);
const { connectTools } = await tsImport("./packages/neurosa-connect/src/tools.ts", manifest.href);
const secret = () => randomBytes(24).toString("hex");
const dir = await mkdtemp(join(tmpdir(), personal ? "neurosa-session-" : "neurosa-demo-"));
let persistent;
let runtime;
let child;
let vite;
let closing = false;
let closePromise;
let exitStatus = 0;
let finishStartup;
const startupFinished = new Promise(resolve => { finishStartup = resolve; });
const startupCancelled = new Error("Shutdown requested during startup");
const keepStarting = () => { if (closing) throw startupCancelled; };
// npm, terminal and launcher can forward the same signal more than once.
// Keep handlers installed until the backend exits and private files are removed.
process.on("exit", () => {
  try {
    if (child && child.exitCode === null && child.signalCode === null) child.kill();
  } catch { /* best-effort fallback; normal shutdown waits below */ }
  try {
    rmSync(dir, { recursive: true, force: true });
    if (persistent && (!child || child.exitCode !== null || child.signalCode !== null)) rmSync(persistent.lock, { recursive: true, force: true });
  } catch { /* asynchronous shutdown reports cleanup errors */ }
});
function exited(proc, ms) {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); resolve(true); };
    const timer = setTimeout(() => { proc.off("exit", done); resolve(false); }, ms);
    proc.once("exit", done);
  });
}
function close(status = 0) {
  if (status !== 0) exitStatus = 1;
  if (closePromise) return closePromise;
  closing = true;
  closePromise = (async () => {
    // A close arriving during async setup must not remove data/locks before
    // setup has either handed over its resources or stopped at a checkpoint.
    await startupFinished;
    try { await vite?.close(); }
    catch {
      exitStatus = 1;
      console.error("NeurOSA: UI shutdown incomplete");
    }
    try {
      if (child && child.exitCode === null && child.signalCode === null) {
        if (child.connected) child.send({ close: true }, () => {});
        else child.kill("SIGTERM");
        if (!(await exited(child, 5000))) {
          child.kill("SIGKILL");
          if (!(await exited(child, 5000))) throw Error("Brain API did not exit");
        }
      }
      if (child && (child.exitCode !== 0 || child.signalCode !== null)) {
        exitStatus = 1;
        console.error(`NeurOSA: Brain API shutdown failed (code=${child.exitCode}, signal=${child.signalCode})`);
      }
    } catch {
      exitStatus = 1;
      console.error("NeurOSA: Brain API shutdown incomplete");
    }
    try {
      await rm(dir, { recursive: true, force: true });
      if (persistent && (!child || child.exitCode !== null || child.signalCode !== null)) await rm(persistent.lock, { recursive: true, force: true });
    } catch {
      exitStatus = 1;
      console.error("NeurOSA: private demo directory cleanup failed");
    }
    // Let pending native/Vite/fetch work drain. Immediate process.exit can race
    // Node's Windows task scheduler; disconnect only after API/SQLite cleanup.
    process.exitCode = exitStatus;
    if (process.connected) process.disconnect();
  })();
  return closePromise;
}
process.on("SIGTERM", () => void close());
process.on("SIGINT", () => void close());
process.on("message", (msg) => { if (msg?.close === true) void close(); });
process.on("disconnect", () => { if (!closing) void close(); });
try {
await assertPrivateDirectory(dir, true);
keepStarting();
if (personal) {
  persistent = await openPersonal();
  keepStarting();
  runtime = await openRuntimeState(stateDirectory(), persistent.path, { port: process.env.NEUROSA_API_PORT });
}
else await seedDemo(dir, manifest, tsImport);
keepStarting();
const token = runtime?.operatorToken ?? secret(),
  second = secret(),
  taskToken = secret(),
  projectId = personal ? "personal" : "demo-a";
const origin = "http://127.0.0.1:" + port;
const registry = runtime?.registry ?? join(dir, "agents");
if (!runtime) await mkdir(registry, { mode: 0o700 });
const credentialPath = join(dir, "credentials.json");
const account = (agentId, token, projectId, scopes) => ({
  agentId,
  token,
  scopes,
  projectAccess: [{ projectId, read: true, write: scopes.includes("memory:write") }],
});
const read = ["brain:read", "memory:read"];
await writeFile(
  credentialPath,
  JSON.stringify([
    account("operator-localny", token, projectId, [
      ...read,
      "memory:write",
      "human:stop",
      "human:resume",
      "human:facts",
      "human:approve",
    ]),
    {agentId:"task-worker-local", token:taskToken, scopes:["action:task"],
      projectAccess:[{projectId,read:false,write:true}]},
    ...(!personal ? [account("control", second, "demo-b", [...read, "memory:write"])] : []),
  ]),
  { flag: "wx", mode: 0o600 },
);
keepStarting();
child = spawn(process.execPath, ["--import", "tsx", "apps/brain-api/src/server.ts"], {
  cwd: backend,
  env: {
    PATH: process.env.PATH,
    ...(process.platform === "win32" ? { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP } : {}),
    NEUROSA_LOCAL_AGENT_DIR: registry,
    NEUROSA_LOCAL_AGENT_PROJECT: projectId,
    NEUROSA_DATABASE_PATH: persistent?.path ?? join(dir, "demo.db"),
    NEUROSA_API_PORT: String(runtime?.apiPort ?? 0),
    NEUROSA_CREDENTIALS_FILE: credentialPath,
  },
  stdio: ["ignore", "pipe", "inherit", "ipc"],
});
// Parent IPC is local operator/process supervision, never an agent capability.
if (process.connected) process.send({ type: "neurosa:backend", pid: child.pid }, () => {});
child.once("exit", (code, signal) => {
  if (!closing) {
    console.error(`NeurOSA: Brain API exited unexpectedly (code=${code}, signal=${signal})`);
    void close(1);
  }
});
let base;
for await (const line of createInterface({ input: child.stdout })) {
  const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  if (url) {
    base = url + "/api/v1/";
    break;
  }
}
if (!base) throw Error("Brain API unavailable");
keepStarting();
async function api(path, body, key = secret(), access = token) {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + access,
      "content-type": "application/json",
      "idempotency-key": key,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(4000),
    redirect: "error",
  });
  if (!r.ok) throw Object.assign(Error(), { status: r.status });
  return r.json();
}
if (!personal) await api(
  "brain/remember",
  { projectId: "demo-b", title: "Control", content: "ForeignMarker" },
  secret(),
  second,
);
const { starterConfig, handle } = await agents(runtime?.clients ?? dir, registry, backend, base, projectId, { persistent: personal });
keepStarting();
let pairing = secret(),
  session = "",
  expires = 0,
  resume = secret();
const client = new NeurosaConnect({
  baseUrl: new URL(base).origin,
  token,
  brainId: "OsaBrain",
  provider: "osa",
  timeoutMs: 4000,
});
const state = () => client.projectState(projectId);
const { parseConversationExport } = await tsImport("./packages/neurosa-ingest/src/conversation-export.ts", manifest.href);
keepStarting();
const { probeBrainMemory, readBrainMemory, readFailure } = await tsImport("./packages/neurosa-ghost-ui/src/read.ts", manifest.href);
keepStarting();
// Ghost Lab: authorized GETs only. The token never leaves this process.
const ghostGet = (path) => api(path).catch((e) => { throw readFailure(e.status ?? 0); });
const memory = memoryBridge({ api, state, projectId, personal, parser: parseConversationExport });
async function bridge(req, res, next) {
  if (!req.url.startsWith("/bridge/")) return next();
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  const send = (status, value = {}) => {
    res.statusCode = status;
    res.end(JSON.stringify(value));
  };
  if (
    req.headers.host !== origin.slice(7) ||
    req.headers.origin !== origin ||
    req.method !== "POST" ||
    req.headers["x-neurosa"] !== "local" ||
    req.headers["content-type"] !== "application/json"
  )
    return send(403);
  try {
    const paired = () => Date.now() < expires && session && req.headers.cookie?.split("; ").includes("n3=" + session);
    if (req.url !== "/bridge/pair" && !paired()) return send(401);
    const chunks = [];
    let size = 0;
    const max = ["/bridge/memory/preview", "/bridge/memory/import"].includes(req.url) ? 13 * 1024 * 1024 : 64000;
    for await (const part of req) {
      const chunk = Buffer.from(part);
      size += chunk.length;
      if (size > max) return send(413);
      chunks.push(chunk);
    }
    let b;
    try { b = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(400); }
    if (!b || typeof b !== "object" || Array.isArray(b)) return send(400);
    if (req.url === "/bridge/pair") {
      if (!pairing || b.code !== pairing) return send(403);
      pairing = "";
      session = secret();
      expires = Date.now() + 3600000;
      res.setHeader(
        "Set-Cookie",
        "n3=" + session + "; Path=/bridge/; HttpOnly; SameSite=Strict; Max-Age=3600",
      );
      return send(200, await state());
    }
    if (!paired()) return send(401);
    const projectPath = "projects/" + encodeURIComponent(projectId) + "/";
    if (req.url === "/bridge/fact-review") return send(200, await api(projectPath + "fact-review", b));
    if (["/bridge/fact-decisions","/bridge/action-approvals","/bridge/action-task","/bridge/fact-trace"].includes(req.url)) {
      if (b.confirm !== true) return send(400);
      const {confirm, ...command} = b;
      if (req.url === "/bridge/fact-trace")
        return send(200, await api("brain/recall", {...command,projectId,includeCore:true}));
      if (req.url === "/bridge/action-task") return send(200, await api(projectPath + "action-task",command,secret(),taskToken));
      return send(200, await api(projectPath + req.url.slice("/bridge/".length),command));
    }
    if (req.url.startsWith("/bridge/memory/")) return send(200, await memory(req.url.slice("/bridge/memory/".length), b));
    if (req.url.startsWith("/bridge/agents/"))
      return send(200, await handle(req.url.slice("/bridge/agents/".length), b));
    if (req.url === "/bridge/contract") return send(200, { projectId, tools: connectTools() });
    if (req.url === "/bridge/ghost" || req.url === "/bridge/ghost/probe") {
      const read = req.url === "/bridge/ghost" ? readBrainMemory : probeBrainMemory;
      return read(ghostGet, projectId).then((body) => send(200, body), (e) => send(e.state === "blocked" ? 403 : 503, { code: e.code ?? "UNAVAILABLE" }));
    }
    if (req.url === "/bridge/state") return send(200, await state());
    if (req.url === "/bridge/read") {
      const result = await client.recall(b.query, 12000, { projectId, mode: "HISTORY" });
      return send(200, { text: result.text });
    }
    if (req.url === "/bridge/write") {
      if (typeof b.key !== "string" || !/^[-a-f0-9]{36}$/.test(b.key)) return send(400);
      const saved = await client.remember({
        projectId,
        title: b.title,
        content: b.content,
        kind: "observation",
        idempotencyKey: b.key,
      });
      return send(200, { id: saved.document.documentId, revision: saved.document.revision });
    }
    if (req.url === "/bridge/stop") {
      if (b.key !== undefined && (typeof b.key !== "string" || !/^[-a-f0-9]{36}$/.test(b.key)))
        return send(400);
      return send(200, await client.stopProject(projectId, "Console STOP", b.key ?? secret()));
    }
    if (req.url === "/bridge/resume") {
      if (b.code !== resume) return send(403);
      const result = await client.resumeProject(projectId, b.epoch, "Operator confirmed", secret());
      resume = secret();
      console.log("RESUME", resume);
      return send(200, result);
    }
    return send(404);
  } catch (e) {
    send(e.status || 503);
  }
}
process.env.VITE_N3 = "1";
process.env.VITE_N3_INSTANCE = personal ? "personal-v1" : secret();
process.env.VITE_N3_PROJECT = projectId;
process.env.VITE_N3_PERSONAL = personal ? "1" : "0";
vite = await createServer({
  plugins: [
    {
      name: "local-bridge",
      enforce: "pre",
      configureServer(s) {
        s.middlewares.use(bridge);
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    cors: false,
    open: openBrowser ? (personal ? "/" : "/konsola?tab=pamiec") : false,
  },
});
keepStarting();
await vite.listen();
keepStarting();
if (vite.httpServer.address().address !== "127.0.0.1" || vite.httpServer.address().port !== port)
  throw Error("Loopback required");
console.log("BRAIN_API", new URL(base).origin);
if (runtime) console.log("PRIVATE_STATE", runtime.directory);
console.log("STARTER_MCP", starterConfig ?? "REVOKED");
console.log("OPEN", origin + (personal ? "/" : "/konsola?tab=pamiec"));
console.log("PAIR", pairing);
console.log("RESUME", resume);
} catch (error) {
  finishStartup();
  if (error !== startupCancelled) {
    console.error("NeurOSA One: startup failed: " + (error instanceof Error ? error.message : "UNKNOWN"));
    await close(1);
  } else await close();
}
finishStartup();
