/**
 * Real browser → production UI → Brain API → SQLite/SSE acceptance test.
 * Local: build with NEUROSA_WEB_TARGET=node-server npm --prefix ui run build:web.
 * External: set NEUROSA_E2E_WEB_ORIGIN, NEUROSA_E2E_API_ORIGIN and
 * NEUROSA_E2E_TOKEN_FILE. External servers are normally left running.
 * NEUROSA_E2E_DOCKER_PROJECT=neurosa-living-test-r1 additionally enables the
 * guarded API restart probe only for that isolated stack on loopback port 33001.
 * Optional: NEUROSA_PLAYWRIGHT_MODULE, NEUROSA_BROWSER_EXECUTABLE,
 * NEUROSA_CHROMIUM_MODULE, NEUROSA_E2E_EVIDENCE_DIR.
 */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const execFileAsync = promisify(execFile);
const external = Boolean(process.env.NEUROSA_E2E_WEB_ORIGIN);
const dockerProject = process.env.NEUROSA_E2E_DOCKER_PROJECT;
const controlledDocker = dockerProject !== undefined;
const evidence = resolve(process.env.NEUROSA_E2E_EVIDENCE_DIR || "living-brain-evidence");
const temporary = external ? null : await mkdtemp(join(tmpdir(), "neurosa-living-e2e-"));
const token = external
  ? (await readFile(process.env.NEUROSA_E2E_TOKEN_FILE || "", "utf8")).trim()
  : randomBytes(32).toString("hex");
assert.ok(token.length >= 24, "A test operator token of at least 24 characters is required");
await mkdir(evidence, { recursive: true });
const results = {
  schema: "neurosa.living-brain.browser-e2e.v1",
  status: "RUNNING",
  mode: external ? "external" : "isolated-local-processes",
  startedAt: new Date().toISOString(),
  node: process.version,
  platform: process.platform,
  checks: [],
  diagnostics: { pageErrors: [], responses: [], requests: [], failedRequests: [], console: [] },
};
const processLogs = { api: "", web: "" };
let apiChild, webChild, browser, page;
let apiOrigin = process.env.NEUROSA_E2E_API_ORIGIN?.replace(/\/+$/, "");
let webOrigin = process.env.NEUROSA_E2E_WEB_ORIGIN?.replace(/\/+$/, "");
let apiPort, webPort;
let dockerControlAllowed = false;
let dockerControlUsed = false;
let dockerApiId;
let dockerBeforeStop;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const redact = (value) => String(value).split(token).join("[REDACTED]");
function pass(name, detail = {}) {
  results.checks.push({ name, status: "PASS", ...detail });
  console.log("LIVING_BRAIN_PASS " + name);
}
async function until(check, label, timeout = 25000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Timed out: " + label);
}
async function freePort() {
  const server = createServer();
  await new Promise((ok, no) => {
    server.once("error", no);
    server.listen(0, "127.0.0.1", ok);
  });
  const port = server.address().port;
  await new Promise((ok, no) => server.close((error) => (error ? no(error) : ok())));
  return port;
}
function capture(child, name) {
  child.stdout.on("data", (data) => {
    processLogs[name] += data.toString();
  });
  child.stderr.on("data", (data) => {
    processLogs[name] += data.toString();
  });
  child.on("error", (error) => {
    processLogs[name] += String(error);
  });
  return child;
}
async function ready(origin, path, child) {
  await until(async () => {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error("Test server exited during startup");
    try {
      return (await fetch(origin + path, { signal: AbortSignal.timeout(1000) })).ok;
    } catch {
      return false;
    }
  }, "server readiness " + path);
}
function validateDockerControlRequest() {
  assert.equal(
    dockerProject,
    "neurosa-living-test-r1",
    "Docker control is restricted to the isolated neurosa-living-test-r1 project",
  );
  assert.equal(
    process.env.NEUROSA_E2E_WEB_ORIGIN,
    "http://127.0.0.1:33001",
    "Docker control requires the exact isolated web origin on port 33001",
  );
  assert.equal(
    process.env.NEUROSA_E2E_API_ORIGIN,
    "http://127.0.0.1:33001/brain-api",
    "Docker control requires the exact isolated API origin on port 33001",
  );
  assert.equal(external, true);
  dockerControlAllowed = true;
  results.mode = "external-isolated-docker";
  results.docker = { project: dockerProject, commands: [] };
}
async function dockerCommand(args) {
  assert.equal(
    dockerControlAllowed,
    true,
    "Docker control was not authorized by the isolated test settings",
  );
  const command = { argv: ["docker", ...args], startedAt: new Date().toISOString() };
  results.docker.commands.push(command);
  try {
    const { stdout } = await execFileAsync("docker", args, {
      cwd: root,
      shell: false,
      windowsHide: true,
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 1024 * 1024,
    });
    command.exitCode = 0;
    return stdout;
  } catch (error) {
    command.exitCode = error.code ?? null;
    command.signal = error.signal ?? null;
    // Docker stderr/stdout are intentionally not included in exceptions.
    throw new Error(
      "Controlled Docker command failed: " + args[0] + " (" + String(command.exitCode) + ")",
    );
  } finally {
    command.finishedAt = new Date().toISOString();
  }
}
async function inspectControlledDockerApi(id = dockerApiId) {
  assert.match(id ?? "", /^[a-f0-9]{64}$/, "Expected one full Docker container ID");
  // Select fields explicitly: never read or emit container environment values.
  const format =
    '{"id":{{json .Id}},"labels":{{json .Config.Labels}},"mounts":{{json .Mounts}},"running":{{json .State.Running}},"exitCode":{{json .State.ExitCode}},"startedAt":{{json .State.StartedAt}}}';
  const info = JSON.parse(
    await dockerCommand(["inspect", "--type", "container", "--format", format, id]),
  );
  assert.equal(info.id, id, "Docker returned a different container ID");
  assert.equal(
    info.labels?.["com.docker.compose.project"],
    "neurosa-living-test-r1",
    "API container project ownership guard failed",
  );
  assert.equal(
    info.labels?.["com.docker.compose.service"],
    "api",
    "API container service ownership guard failed",
  );
  const mounts = info.mounts.filter(
    (mount) => mount.Type === "volume" && mount.Destination === "/data",
  );
  assert.equal(mounts.length, 1, "Expected one named API data volume");
  assert.equal(
    mounts[0].Name,
    "neurosa-living-test-r1_brain-data",
    "API data volume ownership guard failed",
  );
  return {
    id: info.id,
    running: info.running,
    exitCode: info.exitCode,
    startedAt: info.startedAt,
    volume: mounts[0].Name,
  };
}
async function resolveControlledDockerApi() {
  const ids = (
    await dockerCommand([
      "ps",
      "--all",
      "--quiet",
      "--no-trunc",
      "--filter",
      "label=com.docker.compose.project=neurosa-living-test-r1",
      "--filter",
      "label=com.docker.compose.service=api",
    ])
  )
    .trim()
    .split(/\r?\n/)
    .filter(Boolean);
  assert.equal(ids.length, 1, "Expected exactly one API container for the isolated Docker project");
  const info = await inspectControlledDockerApi(ids[0]);
  assert.equal(info.running, true, "The isolated API container must already be running");
  dockerApiId = info.id;
  results.docker.initial = info;
}
async function stopControlledDockerApi() {
  dockerBeforeStop = await inspectControlledDockerApi();
  assert.equal(dockerBeforeStop.running, true, "The isolated API stopped before the browser probe");
  // Set recovery responsibility before stopping so a failed command still
  // restores this exact validated test container in finally.
  dockerControlUsed = true;
  await dockerCommand(["stop", "--time", "15", dockerApiId]);
  const stopped = await inspectControlledDockerApi();
  results.docker.stopped = stopped;
  assert.equal(stopped.running, false, "The isolated API container did not stop");
  assert.equal(
    stopped.exitCode,
    0,
    "The API did not exit gracefully; Docker may have forced termination",
  );
}
async function startControlledDockerApi(verifyRestart = true) {
  const before = await inspectControlledDockerApi();
  if (!before.running) await dockerCommand(["start", dockerApiId]);
  await until(
    async () => {
      try {
        return (
          (await fetch(apiOrigin + "/health", { signal: AbortSignal.timeout(2000) })).status === 200
        );
      } catch {
        return false;
      }
    },
    "isolated Docker API health through the gateway",
    45000,
  );
  const after = await inspectControlledDockerApi();
  assert.equal(after.running, true, "The isolated API container did not start");
  if (verifyRestart) {
    assert.notEqual(
      after.startedAt,
      dockerBeforeStop.startedAt,
      "The isolated API container was not restarted",
    );
    results.docker.restarted = after;
  } else {
    results.docker.final = after;
  }
}
function inspectSsrHtml(html) {
  // Inspect server-rendered markup only. JS bundles/hydration scripts may
  // legitimately contain both heading strings and React error messages.
  const markup = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, "");
  const headings = [...markup.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/giu)].map((match) =>
    match[1]
      .replace(/<[^>]*>/gu, " ")
      .replace(/\s+/gu, " ")
      .trim(),
  );
  const issues = [];
  if (/<!--\$!-->/u.test(markup)) issues.push("aborted-suspense-boundary");
  if (/<template\b[^>]*\bdata-(?:msg|dgst)=/iu.test(markup)) issues.push("ssr-error-template");
  if (
    /Switched to client rendering because|The server could not finish this Suspense boundary|Error in renderToReadableStream/iu.test(
      markup,
    )
  )
    issues.push("ssr-render-error-message");
  return {
    headingFound: headings.some(
      (heading) => heading.includes("Jeden mózg.") && heading.includes("Wielu agentów."),
    ),
    issues,
  };
}
async function checkColdSsr() {
  const response = await fetch(webOrigin + "/", {
    headers: { accept: "text/html" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const html = await response.text();
  const inspection = inspectSsrHtml(html);
  results.coldSsr = {
    httpStatus: response.status,
    contentType: response.headers.get("content-type"),
    htmlSha256: sha256(html),
    htmlBytes: Buffer.byteLength(html),
    ...inspection,
  };
  assert.equal(response.status, 200, "Cold SSR did not return HTTP 200");
  assert.ok(results.coldSsr.contentType?.includes("text/html"), "Cold SSR did not return HTML");
  assert.deepEqual(inspection.issues, [], "Cold SSR emitted a React render-error boundary");
  assert.equal(
    inspection.headingFound,
    true,
    "Cold SSR is missing the actual landing h1: Jeden mózg. Wielu agentów.",
  );
  pass("cold-ssr-renders-landing-without-error-boundaries", results.coldSsr);
}
async function startApi() {
  const env = { ...process.env };
  for (const key of [
    "NEUROSA_CREDENTIALS_FILE",
    "NEUROSA_LOCAL_AGENT_DIR",
    "NEUROSA_OSA_PROOF_TOKEN",
    "NEUROSA_STAGING_MEMORY_SMOKE",
  ])
    delete env[key];
  Object.assign(env, {
    NEUROSA_API_HOST: "127.0.0.1",
    NEUROSA_ALLOW_REMOTE: "false",
    NEUROSA_API_PORT: String(apiPort),
    NEUROSA_API_TOKEN: token,
    NEUROSA_AGENT_ID: "operator-living-brain-e2e",
    NEUROSA_API_SCOPES: "brain:read,brain:activate,events:read,memory:read,memory:write",
    NEUROSA_PROJECT_ACCESS: "legacy-all",
    NEUROSA_ALLOWED_ORIGINS: webOrigin,
    NEUROSA_DATABASE_PATH: join(temporary, "brain.db"),
    NEUROSA_BRAIN_SOURCE: resolve(root, "examples/minimal-brain/brain.nsa"),
  });
  apiChild = capture(
    spawn(process.execPath, ["--import", "tsx", "apps/brain-api/src/server.ts"], {
      cwd: root,
      env,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    }),
    "api",
  );
  await ready(apiOrigin, "/health", apiChild);
}
async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((ok, no) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      no(new Error("Own test process shutdown timed out"));
    }, 12000);
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      if (code === 0 || signal === "SIGTERM") ok();
      else no(new Error("Own test process exited with " + String(code) + "/" + String(signal)));
    });
  });
  if (child.connected) child.send({ close: true });
  else child.kill("SIGTERM");
  await exited;
}
async function api(path) {
  const response = await fetch(apiOrigin + "/api/v1/brain/" + path, {
    headers: { authorization: "Bearer " + token },
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200, "Independent Brain API read failed: " + path);
  return response.json();
}
async function moduleImport(specifier) {
  if (!isAbsolute(specifier)) return import(specifier);
  if ((await stat(specifier)).isDirectory()) {
    const metadata = JSON.parse(await readFile(join(specifier, "package.json"), "utf8"));
    specifier = join(specifier, metadata.exports?.["."]?.default ?? metadata.main ?? "index.js");
  }
  return import(pathToFileURL(specifier).href);
}
async function browserSnapshot() {
  return page.evaluate(async () => {
    const db = await new Promise((ok, no) => {
      const r = indexedDB.open("neurosa");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    const names = ["neurons", "synapses", "proofs", "decisions"];
    const tx = db.transaction(names, "readonly");
    const values = await Promise.all(
      names.map(
        (name) =>
          new Promise((ok, no) => {
            const r = tx.objectStore(name).getAll();
            r.onsuccess = () => ok(r.result);
            r.onerror = () => no(r.error);
          }),
      ),
    );
    db.close();
    return Object.fromEntries(names.map((name, i) => [name, values[i]]));
  });
}
async function state() {
  return (await page.getByTestId("brain-connection").textContent()).trim();
}
async function uiSequence() {
  return Number((await page.getByTestId("brain-sequence").innerText()).match(/\d+/)?.[0] ?? 0);
}
async function connect(value = token) {
  await page.getByLabel("Adres Brain API", { exact: true }).fill(apiOrigin);
  await page.getByLabel("Token operatora", { exact: true }).fill(value);
  await page.getByRole("button", { name: "Połącz", exact: true }).click();
}
async function tokenLeakCheck() {
  const browserValues = await page.evaluate(() => ({
    url: location.href,
    local: Object.entries(localStorage),
    session: Object.entries(sessionStorage),
  }));
  assert.ok(
    !JSON.stringify(browserValues).includes(token),
    "Token leaked into browser URL or storage",
  );
  assert.ok(
    !JSON.stringify(results.diagnostics).includes(token),
    "Token leaked into a URL or browser log",
  );
  assert.ok(!JSON.stringify(processLogs).includes(token), "Token leaked into server logs");
}

try {
  if (controlledDocker) validateDockerControlRequest();
  if (external) {
    assert.ok(apiOrigin, "NEUROSA_E2E_API_ORIGIN is required in external mode");
    if (controlledDocker) await resolveControlledDockerApi();
  } else {
    [apiPort, webPort] = await Promise.all([freePort(), freePort()]);
    assert.notEqual(apiPort, webPort);
    apiOrigin = `http://127.0.0.1:${apiPort}`;
    webOrigin = `http://127.0.0.1:${webPort}`;
    await startApi();
    const entry = resolve(root, "ui/.output/server/index.mjs");
    results.webArtifactSha256 = sha256(await readFile(entry));
    webChild = capture(
      spawn(process.execPath, [entry], {
        cwd: root,
        env: {
          ...process.env,
          HOST: "127.0.0.1",
          PORT: String(webPort),
          NITRO_HOST: "127.0.0.1",
          NITRO_PORT: String(webPort),
        },
        stdio: ["ignore", "pipe", "pipe"],
      }),
      "web",
    );
    // The static asset confirms listening without warming the landing SSR path.
    await ready(webOrigin, "/robots.txt", webChild);
  }
  results.origins = { web: webOrigin, api: apiOrigin };
  await checkColdSsr();
  const { chromium: playwright } = require(process.env.NEUROSA_PLAYWRIGHT_MODULE || "playwright");
  let launch = { headless: true };
  if (process.env.NEUROSA_BROWSER_EXECUTABLE)
    launch.executablePath = process.env.NEUROSA_BROWSER_EXECUTABLE;
  else if (process.env.NEUROSA_CHROMIUM_MODULE) {
    const { default: chromium } = await moduleImport(process.env.NEUROSA_CHROMIUM_MODULE);
    const args = chromium.args
      .filter(
        (arg) =>
          ![
            "--disable-web-security",
            "--allow-running-insecure-content",
            "--disable-site-isolation-trials",
          ].includes(arg),
      )
      .map((arg) =>
        arg.startsWith("--disable-features=") ? "--disable-features=AudioServiceOutOfProcess" : arg,
      );
    launch = { ...launch, executablePath: await chromium.executablePath(), args };
  }
  browser = await playwright.launch(launch);
  results.browser = browser.version();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  // Observe real renderer calls; no responses, context, drawing or application state are mocked.
  await context.addInitScript(() => {
    const observations = [];
    Object.defineProperty(window, "__neurosaWebglObservations", { value: observations });
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (...args) {
      const gl = Reflect.apply(getContext, this, args);
      if (
        gl &&
        /^(webgl2?|experimental-webgl)$/.test(args[0]) &&
        !observations.some((item) => item.gl === gl)
      ) {
        const record = { canvas: this, gl, draws: 0 };
        observations.push(record);
        for (const method of [
          "drawArrays",
          "drawElements",
          "drawArraysInstanced",
          "drawElementsInstanced",
        ]) {
          if (typeof gl[method] !== "function") continue;
          const original = gl[method];
          gl[method] = function (...params) {
            const result = Reflect.apply(original, this, params);
            record.draws++;
            return result;
          };
        }
      }
      return gl;
    };
  });
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on("pageerror", (error) => results.diagnostics.pageErrors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()))
      results.diagnostics.console.push({ type: message.type(), text: message.text() });
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.includes("/api/v1/brain/"))
      results.diagnostics.requests.push({ method: request.method(), url: request.url() });
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.includes("/api/v1/brain/"))
      results.diagnostics.responses.push({
        path: url.pathname,
        status: response.status(),
        contentType: response.headers()["content-type"],
      });
  });
  page.on("requestfailed", (request) =>
    results.diagnostics.failedRequests.push({
      url: request.url(),
      error: request.failure()?.errorText,
    }),
  );

  assert.equal((await page.goto(webOrigin, { waitUntil: "domcontentloaded" })).status(), 200);
  await page.getByText("Połączono · IndexedDB", { exact: true }).waitFor();
  const marker = "SYNTHETIC_LIVING_BRAIN_E2E_" + randomUUID();
  await page.getByRole("combobox", { name: "Dostawca" }).selectOption("Inny");
  await page.getByRole("combobox", { name: "Format", exact: true }).selectOption("raw");
  await page
    .getByRole("textbox", { name: "Historia lub odpowiedź AI" })
    .fill("# E2E preserved browser memory\n\n" + marker);
  await page.getByRole("button", { name: "Sprawdź podgląd", exact: true }).click();
  await page
    .getByRole("status")
    .filter({ hasText: "Podgląd przygotowany. Nic nie zapisano." })
    .waitFor();
  await page.getByRole("checkbox", { name: /Potwierdzam zapis tych danych/ }).check();
  await page.getByRole("button", { name: "Zapisz w NeurOSA", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "IndexedDB potwierdziła zapis" }).waitFor();
  const storedBefore = await browserSnapshot();
  assert.ok(storedBefore.neurons.some((neuron) => neuron.content.includes(marker)));
  pass("landing-and-browser-memory-import", { neurons: storedBefore.neurons.length });

  await page
    .getByRole("navigation", { name: "Główna", exact: true })
    .getByRole("link", { name: "Mózg 3D", exact: true })
    .click();
  await page.getByLabel("Token operatora", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/mozg");
  assert.equal(await state(), "rozłączono");
  const activate = page.getByRole("button", { name: "Uruchom test mózgu", exact: true });
  assert.equal(await activate.isEnabled(), false);
  pass("landing-navigation-to-live-brain");

  await connect("wrong_" + randomBytes(32).toString("hex"));
  await until(async () => (await state()) === "błąd", "invalid token rejection");
  assert.match(await page.getByTestId("brain-message").innerText(), /401/);
  assert.equal(await activate.isEnabled(), false);
  assert.ok(results.diagnostics.responses.some((response) => response.status === 401));
  pass("wrong-token-rejected-401");

  const initialEvents = (await api("events?afterSequence=0")).events;
  await connect();
  await until(async () => (await state()) === "połączono", "authenticated SSE connection");
  const status = await api("status");
  const canvas = page.getByTestId("brain-canvas");
  assert.ok(status.neurons > 0 && status.synapses > 0);
  assert.equal(Number(await canvas.getAttribute("data-neurons")), status.neurons);
  assert.equal(Number(await canvas.getAttribute("data-synapses")), status.synapses);
  assert.equal(await activate.isEnabled(), true);
  assert.ok(
    results.diagnostics.responses.some(
      (response) =>
        response.path.endsWith("/events/stream") &&
        response.status === 200 &&
        response.contentType.startsWith("text/event-stream"),
    ),
  );
  await page.waitForFunction(() =>
    window.__neurosaWebglObservations.some(
      (record) => record.canvas.closest('[data-testid="brain-canvas"]') && record.draws > 0,
    ),
  );
  const render = await page.evaluate(() => {
    const record = window.__neurosaWebglObservations.find((item) =>
      item.canvas.closest('[data-testid="brain-canvas"]'),
    );
    return {
      version: record.gl.getParameter(record.gl.VERSION),
      width: record.gl.drawingBufferWidth,
      height: record.gl.drawingBufferHeight,
      contextLost: record.gl.isContextLost(),
      actualDrawCalls: record.draws,
    };
  });
  assert.match(render.version, /WebGL/);
  assert.ok(render.width > 0 && render.height > 0);
  assert.equal(render.contextLost, false);
  pass("real-api-snapshot-and-webgl-render", {
    brainId: status.brainId,
    neurons: status.neurons,
    synapses: status.synapses,
    ...render,
  });

  const eventReadsBefore = results.diagnostics.requests.filter((request) =>
    new URL(request.url).pathname.endsWith("/events"),
  ).length;
  const posted = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.endsWith("/brain/activate"),
  );
  await activate.click();
  const activationResponse = await posted;
  assert.equal(activationResponse.status(), 200);
  await activationResponse.json();
  const activatedEvents = (await api("events?afterSequence=0")).events;
  assert.ok(activatedEvents.length > initialEvents.length);
  const last = activatedEvents.at(-1);
  await until(
    async () => (await uiSequence()) === last.sequence,
    "SSE sequence reaches persisted event",
  );
  assert.equal(
    await page.getByTestId("brain-last-event").getAttribute("data-event-id"),
    last.eventId,
  );
  assert.equal(
    results.diagnostics.requests.filter((request) =>
      new URL(request.url).pathname.endsWith("/events"),
    ).length,
    eventReadsBefore,
    "UI must receive new events from SSE, not a second snapshot read",
  );
  const effects = Object.fromEntries(
    await Promise.all(
      ["neuron-effects", "synapse-effects", "impulses"].map(async (name) => [
        name,
        Number(await canvas.getAttribute("data-" + name)),
      ]),
    ),
  );
  assert.ok(effects["neuron-effects"] > 0);
  assert.equal((await api("ledger/verify")).valid, true);
  pass("activation-persists-and-arrives-over-live-sse", {
    httpStatus: 200,
    eventsAdded: activatedEvents.length - initialEvents.length,
    lastEventId: last.eventId,
    sequence: last.sequence,
    effects,
    ledgerValid: true,
  });
  await page.screenshot({ path: join(evidence, "living-brain-desktop.png"), fullPage: true });
  await tokenLeakCheck();
  pass("token-not-in-url-storage-or-logs");

  if (!external || controlledDocker) {
    if (controlledDocker) await stopControlledDockerApi();
    else {
      await stopChild(apiChild);
      apiChild = undefined;
    }
    await until(
      async () => ["rozłączono", "błąd"].includes(await state()),
      "SSE EOF disables session",
    );
    assert.equal(await activate.isEnabled(), false);
    const eofStatus = await state();
    const eofMessage = await page.getByTestId("brain-message").innerText();
    assert.match(eofMessage, /strumień|strumienia|stream|fetch|network/i);
    pass("real-api-shutdown-closes-sse", { connectionStatus: eofStatus, activationDisabled: true });
    if (controlledDocker) await startControlledDockerApi();
    else await startApi();
    const afterRestart = (await api("events?afterSequence=0")).events;
    assert.deepEqual(afterRestart.slice(0, activatedEvents.length), activatedEvents);
    assert.equal((await api("ledger/verify")).valid, true);
    await connect();
    await until(
      async () => (await state()) === "połączono",
      "reconnect after persistent API restart",
    );
    assert.equal(await uiSequence(), afterRestart.at(-1).sequence);
    pass("sqlite-events-and-ledger-survive-api-restart", {
      preservedEvents: activatedEvents.length,
      recoveredEvents: afterRestart.length,
      ledgerValid: true,
    });
  } else {
    results.checks.push({
      name: "process-restart-and-sqlite-persistence",
      status: "N/A",
      reason:
        "External servers are not controlled by this harness; run a separate container restart check.",
    });
  }

  const drawsBeforeMobile = await page.evaluate(
    () =>
      window.__neurosaWebglObservations.find((item) =>
        item.canvas.closest('[data-testid="brain-canvas"]'),
      ).draws,
  );
  await page.screenshot({
    path: join(evidence, "living-brain-after-restart.png"),
    fullPage: false,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await page.evaluate(() => ({
    viewport: window.innerWidth,
    content: document.documentElement.scrollWidth,
  }));
  assert.ok(mobile.content <= mobile.viewport + 2, "Live brain mobile page overflows horizontally");
  pass("mobile-390px-no-horizontal-overflow", mobile);
  await canvas.scrollIntoViewIfNeeded();
  results.mobileBeforeWait = await page.evaluate(() => ({
    viewport: { width: window.innerWidth, height: window.innerHeight, scrollY: window.scrollY },
    contexts: window.__neurosaWebglObservations.map((record) => ({
      connected: record.canvas.isConnected,
      bounds: record.canvas.getBoundingClientRect().toJSON(),
      width: record.gl.drawingBufferWidth,
      height: record.gl.drawingBufferHeight,
      draws: record.draws,
      contextLost: record.gl.isContextLost(),
    })),
  }));
  await page.waitForFunction((previousDraws) => {
    const record = window.__neurosaWebglObservations.find((item) =>
      item.canvas.closest('[data-testid="brain-canvas"]'),
    );
    const bounds = record.canvas.getBoundingClientRect();
    return (
      record.draws > previousDraws &&
      record.gl.drawingBufferWidth > 0 &&
      record.gl.drawingBufferWidth <= window.innerWidth &&
      bounds.top >= 0 &&
      bounds.bottom <= window.innerHeight
    );
  }, drawsBeforeMobile);
  const mobileRender = await page.evaluate(() => {
    const record = window.__neurosaWebglObservations.find((item) =>
      item.canvas.closest('[data-testid="brain-canvas"]'),
    );
    return {
      width: record.gl.drawingBufferWidth,
      height: record.gl.drawingBufferHeight,
      actualDrawCalls: record.draws,
      contextLost: record.gl.isContextLost(),
    };
  });
  assert.equal(mobileRender.contextLost, false);
  assert.equal(Number(await canvas.getAttribute("data-neurons")), status.neurons);
  assert.equal(Number(await canvas.getAttribute("data-synapses")), status.synapses);
  await page.screenshot({
    path: join(evidence, "living-brain-mobile-canvas.png"),
    fullPage: false,
  });
  pass("mobile-webgl-renders-after-resize-and-scroll", {
    ...mobileRender,
    newDrawCalls: mobileRender.actualDrawCalls - drawsBeforeMobile,
    neurons: status.neurons,
    synapses: status.synapses,
  });
  await page.screenshot({ path: join(evidence, "living-brain-mobile.png"), fullPage: true });
  await page.getByRole("button", { name: "Rozłącz", exact: true }).click();
  assert.equal(await state(), "rozłączono");
  assert.equal(await activate.isEnabled(), false);
  pass("explicit-disconnect-disables-activation");
  await page.goto(webOrigin + "/konsola?tab=pamiec", { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Neurony i synapsy", exact: true }).waitFor();
  assert.deepEqual(await browserSnapshot(), storedBefore);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Neurony i synapsy", exact: true }).waitFor();
  assert.deepEqual(await browserSnapshot(), storedBefore);
  pass("existing-console-memory-preserved-after-brain-and-reload", {
    browserMemorySha256: sha256(JSON.stringify(storedBefore)),
    neurons: storedBefore.neurons.length,
  });
  await tokenLeakCheck();
  assert.deepEqual(results.diagnostics.pageErrors, []);
  pass("no-browser-javascript-errors");
  results.status = "PASS";
} catch (error) {
  results.status = "FAIL";
  results.error = redact(error?.stack ?? error);
  if (page) {
    results.renderDiagnostic = await page
      .evaluate(() => ({
        viewport: { width: window.innerWidth, height: window.innerHeight, scrollY: window.scrollY },
        contexts: window.__neurosaWebglObservations?.map((record) => ({
          connected: record.canvas.isConnected,
          bounds: record.canvas.getBoundingClientRect().toJSON(),
          width: record.gl.drawingBufferWidth,
          height: record.gl.drawingBufferHeight,
          draws: record.draws,
          contextLost: record.gl.isContextLost(),
        })),
      }))
      .catch(() => null);
    results.visibleStatus = await page
      .getByTestId("brain-message")
      .allTextContents()
      .catch(() => []);
    await page
      .screenshot({ path: join(evidence, "living-brain-failure.png"), fullPage: true })
      .catch(() => {});
  }
  console.error("LIVING_BRAIN_FAIL " + redact(error?.message ?? error));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (dockerControlUsed) {
    try {
      await startControlledDockerApi(false);
      results.docker.recoveryVerifiedAt = new Date().toISOString();
    } catch (error) {
      results.status = "FAIL";
      results.dockerRecoveryError = redact(error);
      process.exitCode = 1;
    }
  }
  for (const child of [apiChild, webChild]) {
    try {
      await stopChild(child);
    } catch (error) {
      results.status = "FAIL";
      results.shutdownError = redact(error);
      process.exitCode = 1;
    }
  }
  results.finishedAt = new Date().toISOString();
  await writeFile(
    join(evidence, "living-brain-browser.json"),
    redact(JSON.stringify(results, null, 2)) + "\n",
  );
  await writeFile(join(evidence, "living-brain-api.log"), redact(processLogs.api));
  await writeFile(join(evidence, "living-brain-web.log"), redact(processLogs.web));
  if (temporary) await rm(temporary, { recursive: true, force: true });
  console.log("LIVING_BRAIN_RESULT " + results.status);
}
