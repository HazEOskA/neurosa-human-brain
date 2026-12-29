/**
 * Ghost Memory Lab in a real browser: landing, OSA console and the Hermes dashboard.
 *   node tests/e2e/ghost-browser.mjs landing|console|hermes|hermes:access [evidence directory]
 * Build first: npm --prefix ui run build:web. `hermes` also needs GHOST_HERMES_DIR, a
 * Hermes checkout with its virtualenv and a built dashboard. All data is synthetic and
 * lives in a temporary directory.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startRuntime } from "../../ui/starter/test-support/runtime.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(new URL("../../ui/package.json", import.meta.url));
const { chromium } = createRequire(import.meta.url)(
  process.env.NEUROSA_PLAYWRIGHT_MODULE || "playwright",
);
const { PNG } = require("pngjs");
const Database = createRequire(import.meta.url)("better-sqlite3");
const [surface, part] = (process.argv[2] ?? "").split(":");
const evidence = resolve(process.argv[3] || "ghost-evidence");
await mkdir(evidence, { recursive: true });

const SIZES = [
  [1920, 1080],
  [1440, 900],
  [768, 1024],
  [390, 844],
  [360, 800],
];
const NOW = new Date("2026-12-29T00:00:00Z");
const REFERENCE = pathToFileURL(join(root, "packages/neurosa-ghost-ui/reference/index.html")).href;
const HOSTILE =
  '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>[x](javascript:pwned=1)';
/** Share of pixels that may differ: text antialiasing depends on the host page. */
const TOLERANCE = 0.0002;
const pass = (name, detail = "") =>
  console.log(`PASS ${surface} · ${name}${detail && " · " + detail}`);

const cleanups = [];
/** Signed-in Hermes dashboard session, shared by the test pages. */
let session;
const browser = await chromium.launch({
  executablePath: process.env.NEUROSA_BROWSER_EXECUTABLE || undefined,
});
cleanups.push(() => browser.close());

async function open(url, { size = [1440, 900], lang, motion = "reduce", ...context } = {}) {
  const page = await (
    await browser.newContext({
      viewport: { width: size[0], height: size[1] },
      reducedMotion: motion,
      locale: "pl-PL",
      timezoneId: "Europe/Warsaw",
      acceptDownloads: true,
      ...context,
    })
  ).newPage();
  page.errors = [];
  page.requests = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.on("request", (r) => page.requests.push(`${r.method()} ${r.url()} ${r.postData() ?? ""}`));
  page.on("dialog", (d) => (page.keep ? d.dismiss() : d.accept()));
  await page.clock.setFixedTime(NOW);
  if (lang)
    await page.addInitScript((l) => {
      if (!localStorage.getItem("neurosa-lang")) localStorage.setItem("neurosa-lang", l);
    }, lang);
  if (session) {
    await page.context().addCookies(session.cookies);
    await page.addInitScript(({ storage, local }) => {
      for (const [key, value] of Object.entries(storage)) sessionStorage.setItem(key, value);
      for (const [key, value] of Object.entries(local))
        if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    }, session);
  }
  if (url) await page.goto(url);
  return page;
}

const stat = async (page) =>
  Promise.all(["#statTotal", "#statEdges", "#statSim"].map((id) => page.locator(id).innerText()));
const frame = async (page) =>
  createHash("sha256")
    .update(await page.locator("canvas#brain").evaluate((c) => c.toDataURL()))
    .digest("hex");
const width = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Same width, same data: the shared component against the untouched original. */
async function compare(page, size) {
  const lab = page.locator(".ghost-root");
  if (surface === "hermes") {
    // Hermes scrolls inside its own container. A tall window shows the whole component.
    await page.setViewportSize({ width: size[0], height: 4200 });
    await page.screenshot({ path: join(evidence, `hermes-${size.join("x")}-full.png`) });
  }
  await page.addStyleTag({
    content: "header,nav,aside,[role=banner]{visibility:hidden!important}",
  });
  // A fractional page position changes text antialiasing. Align the position only.
  const offset = await lab.evaluate((e) => {
    const { top, left, width } = e.getBoundingClientRect();
    const y = top + window.scrollY;
    const { style } = e.getRootNode().host;
    style.width = `${Math.floor(width)}px`;
    style.marginLeft = `${Math.ceil(left) - left}px`;
    style.marginTop = `${Math.ceil(y) - y}px`;
    return Math.ceil(y) - y;
  });
  const box = await lab.boundingBox();
  const original = await open(REFERENCE, { size: [Math.round(box.width), 900] });
  await original.waitForTimeout(200);
  await page.waitForTimeout(200);
  const a = PNG.sync.read(await original.locator("body").screenshot());
  const b = PNG.sync.read(await lab.screenshot());
  await original.context().close();
  const same = a.width === b.width && a.height === b.height;
  let changed = 0;
  let max = 0;
  if (same)
    // The last row is a fraction of a pixel high, so the host page shows through it.
    for (let i = 0; i < a.data.length - a.width * 4; i += 4) {
      const d = Math.max(...[0, 1, 2].map((k) => Math.abs(a.data[i + k] - b.data[i + k])));
      if (d > 2) changed++;
      max = Math.max(max, d);
    }
  const result = {
    surface,
    viewport: size.join("x"),
    alignedBy: Number(offset.toFixed(3)),
    original: `${a.width}x${a.height}`,
    component: `${b.width}x${b.height}`,
    maxChannelDifference: same ? max : null,
    pixelsOver2: same ? changed : null,
    share: same ? changed / (a.width * a.height) : null,
  };
  if (!same || result.share > TOLERANCE) {
    await writeFile(join(evidence, `diff-${surface}-${size[0]}-original.png`), PNG.sync.write(a));
    await writeFile(join(evidence, `diff-${surface}-${size[0]}-component.png`), PNG.sync.write(b));
  }
  return result;
}

async function resolutions(url, prepare = async () => {}, lang) {
  const results = await Promise.all(
    SIZES.map(async (size) => {
      const page = await open(null, { size, lang });
      await prepare(page);
      await page.goto(url);
      await page.locator("[data-mode=demo]").or(page.locator(".ghost-root")).first().waitFor();
      if (surface !== "landing") await page.locator("[data-mode=demo]").click();
      await page.locator("#nodeList .node-row").nth(15).waitFor();
      assert.ok((await width(page)) <= 0, "horizontal overflow at " + size);
      await page.waitForTimeout(300);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: join(evidence, `${surface}-${size.join("x")}.png`),
        fullPage: true,
      });
      const result = await compare(page, size);
      assert.deepEqual(page.errors, []);
      await page.context().close();
      return result;
    }),
  );
  await writeFile(
    join(evidence, `visual-${surface}.json`),
    JSON.stringify(results, null, 2) + "\n",
  );
  for (const r of results) {
    console.log("VISUAL", JSON.stringify(r));
    assert.equal(r.component, r.original);
    assert.ok(r.share <= TOLERANCE, "visual difference at " + r.viewport);
  }
  pass("5 resolutions match the original");
}

/** Canvas controls and the interface functions, on synthetic data. */
async function functions(page) {
  const canvas = page.locator("canvas#brain");
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  const at = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  const changes = async (name, action) => {
    const before = await frame(page);
    await action();
    await page.waitForTimeout(60);
    assert.notEqual(await frame(page), before, name);
    pass(name);
  };
  await changes("rotation by drag", async () => {
    await page.mouse.move(...at(0.5, 0.5));
    await page.mouse.down();
    await page.mouse.move(...at(0.6, 0.55), { steps: 4 });
    await page.mouse.up();
  });
  await changes("zoom by wheel", () => page.mouse.wheel(0, -200));
  await changes("zoom button", () => page.locator("#zoomIn").click());
  await changes("keyboard rotation", () => canvas.press("ArrowLeft"));
  await page.locator("#resetView").click();

  const title = page.locator(".detail-title");
  const first = await title.innerText();
  search: for (let y = 0.15; y < 0.8; y += 0.04)
    for (let x = 0.2; x < 0.8; x += 0.025) {
      await page.mouse.click(...at(x, y));
      if ((await title.innerText()) !== first) break search;
    }
  const picked = await title.innerText();
  assert.notEqual(picked, first, "no node reacted to a click");
  assert.equal(await page.locator(".node-row[aria-current=true] .title").innerText(), picked);
  assert.ok((await page.locator("#detail dl").innerText()).includes("Ghost Lab REV 1"));
  pass("node click opens the inspector with provenance", picked);

  await page.locator("#search").fill("github");
  assert.equal(await page.locator("#resultCount").innerText(), "(4)");
  await page.locator("#search").fill("nothing-like-this");
  assert.equal(await page.locator("#nodeList .empty").count(), 1);
  await page.locator("#search").fill("");
  await page.locator("#noneSources").click();
  assert.equal(await page.locator("#resultCount").innerText(), "(0)");
  await page.locator("#allSources").click();
  await page.locator(".source-check input").first().uncheck();
  assert.equal(await page.locator("#resultCount").innerText(), "(13)");
  await page.locator("#allSources").click();
  pass("search, source filters and empty result");

  await page.locator("#historyMode").selectOption("memories");
  assert.equal(await page.locator("#history .event").count(), 16);
  await page.locator("#history .history-btn").last().click();
  await page.locator("#historyMode").selectOption("events");
  pass("history and provenance");

  await page.locator("#autoLink").click();
  assert.deepEqual((await stat(page)).slice(0, 2), ["16", "23"]);
  await page.locator("#clearLinks").click();
  assert.equal((await stat(page))[1], "20");
  await page.locator("#linkFrom").selectOption("m01");
  await page.locator("#linkTo").selectOption("m16");
  await page.locator("#simulate").click();
  await page.locator("#simulate").click();
  assert.equal((await stat(page))[1], "21");
  pass("connection simulation without duplicates");

  const load = async (format, text) => {
    await page.locator("#openImport").click();
    await page.locator("#importFormat").selectOption(format);
    await page.locator("#importText").fill(text);
    await page.locator("#doImport").click();
    const feedback = page.locator("#importFeedback");
    const error = (await feedback.getAttribute("class")).includes("error");
    const message = await feedback.innerText();
    await page.locator("#closeImport").click();
    return { error, message };
  };
  for (const [format, text] of [
    ["json", "{"],
    ["json", '[{"title":"x"}]'],
    ["md", "# only a heading"],
    ["md", "   "],
  ])
    assert.ok((await load(format, text)).error, text);
  assert.equal((await stat(page))[0], "16");
  pass("invalid JSON and Markdown rejected");
  assert.ok(
    !(
      await load(
        "json",
        JSON.stringify([{ title: HOSTILE, content: HOSTILE, source: HOSTILE, tags: [HOSTILE] }]),
      )
    ).error,
  );
  assert.equal(await title.innerText(), HOSTILE.slice(0, 160));
  assert.equal(await page.locator(".ghost-root :is(img,script,iframe,a)").count(), 0);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  pass("hostile content shown as text, not executed");
  assert.ok(!(await load("md", "# One\nalpha\n\n## Two\nbeta")).error);
  assert.equal((await stat(page))[0], "19");

  await page.locator("#openImport").click();
  await page.locator("#fileImport").setInputFiles({
    name: "big.json",
    mimeType: "application/json",
    buffer: Buffer.alloc(1048577, 32),
  });
  await page.locator("#importFeedback.error").waitFor();
  await page.keyboard.press("Escape");
  assert.ok(!(await page.locator("#importModal").isVisible()));
  pass("valid Markdown, oversized file rejected, Escape closes the dialog");

  const save = async (id) => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator(id).click()]);
    return readFile(await download.path(), "utf8");
  };
  const exported = await save("#exportJson");
  const data = JSON.parse(exported);
  assert.deepEqual(
    [data.schema, data.liveWrites, data.memories.length, data.connections.length],
    ["neurosa-ghost-lab/1", 0, 19, 21],
  );
  assert.ok((await save("#exportMd")).includes("## Two"));
  await page.locator("#reset").click();
  assert.deepEqual((await stat(page)).slice(0, 2), ["16", "20"]);
  assert.ok(!(await load("json", exported)).error);
  assert.equal((await stat(page))[0], "19");
  pass("export, reset and re-import");

  const big = (from) =>
    JSON.stringify(
      Array.from({ length: 45 }, (_, i) => ({
        title: `Big ${from + i}`,
        content: `${from + i} `.padEnd(19000, "word "),
      })),
    );
  for (const from of [0, 45, 90]) assert.ok(!(await load("json", big(from))).error);
  await page.locator("#linkFrom").selectOption({ index: 0 });
  await page.locator("#linkTo").selectOption({ index: 150 });
  await page.locator("#simulate").click();
  const before = (await stat(page)).slice(0, 2);
  const downloads = [];
  page.on("download", (file) => downloads.push(file));
  await page.locator("#exportJson").click();
  await page.waitForTimeout(3000);
  const total = Number(/-of-(\d+)\.json$/.exec(downloads[0].suggestedFilename())[1]);
  assert.ok(total > 1);
  assert.equal(new Set(downloads.map((file) => file.suggestedFilename())).size, total);
  await page.locator("#reset").click();
  for (const file of downloads.reverse()) {
    const content = await readFile(await file.path(), "utf8");
    assert.ok(!(await load("json", content)).error, file.suggestedFilename());
  }
  assert.deepEqual((await stat(page)).slice(0, 2), before);
  pass(`session over 1 MB exported as ${total} files and restored`);
  assert.deepEqual(page.errors, []);
}

async function motionAndTouch(url, prepare = async () => {}) {
  const page = await open(null, {
    size: [390, 844],
    motion: "no-preference",
    hasTouch: true,
    isMobile: true,
  });
  await prepare(page);
  await page.goto(url);
  if (surface !== "landing") await page.locator("[data-mode=demo]").click();
  const canvas = page.locator("canvas#brain");
  await canvas.scrollIntoViewIfNeeded();
  const first = await frame(page);
  await page.waitForTimeout(400);
  assert.notEqual(await frame(page), first);
  pass("automatic rotation");
  await page.locator("#rotate").click();
  await page.waitForTimeout(200); // the frame already scheduled is still drawn
  const still = await frame(page);
  await page.waitForTimeout(200);
  assert.equal(await frame(page), still);
  const box = await canvas.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x: box.x + x, y: box.y + box.height / 2 }],
    });
  await touch("touchStart", 100);
  for (const x of [120, 150, 190]) await touch("touchMove", x);
  await touch("touchEnd");
  assert.notEqual(await frame(page), still);
  pass("touch rotation");
  await page.context().close();
}

async function start(command, args, options, ready) {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (b) => (output += b));
  child.output = () => output;
  cleanups.push(
    () =>
      new Promise((done) => {
        if (child.exitCode !== null || child.signalCode !== null) return done();
        child.once("close", done);
        child.kill();
      }),
  );
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw Error("Process ended: " + output.slice(-2000));
    if (await ready(output)) return child;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw Error("Process not ready: " + output.slice(-2000));
}
const answers = (url) =>
  fetch(url).then(
    (r) => r.status < 500,
    () => false,
  );
async function web(port) {
  await start(
    process.execPath,
    ["starter/test-support/web.mjs", String(port)],
    { cwd: join(root, "ui") },
    () => answers(`http://127.0.0.1:${port}/`),
  );
  return `http://127.0.0.1:${port}`;
}

/** Real Brain API on a private database: "personal" holds two linked documents. */
async function brain(apiPort, uiPort) {
  const dir = await mkdtemp(join(tmpdir(), "ghost-e2e-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const runtime = await startRuntime(dir, { apiPort, uiPort });
  let closed = false;
  runtime.stop = async () => {
    if (!closed) await runtime.close();
    closed = true;
  };
  cleanups.push(runtime.stop);
  for (const [title, content] of [
    ["GHOST_CEL", "Cel projektu " + HOSTILE],
    ["GHOST_DECYZJA", "Wynika z [[GHOST_CEL]]"],
  ]) {
    const saved = await runtime.api("brain/remember", { projectId: "personal", title, content });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
  }
  // Every row of every table, the hash-chained event ledger included.
  const database = (await readdir(join(dir, "data"))).find((name) => name.endsWith(".db"));
  runtime.fingerprint = () => {
    const db = new Database(join(dir, "data", database), { readonly: true });
    try {
      const hash = createHash("sha256");
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY 1");
      let rows = 0;
      for (const { name } of tables.all())
        for (const row of db.prepare(`SELECT * FROM "${name}"`).raw().iterate()) {
          hash.update(name + JSON.stringify(row));
          rows++;
        }
      return `${rows} rows, SHA-256 ${hash.digest("hex")}`;
    } finally {
      db.close();
    }
  };
  runtime.dir = dir;
  return runtime;
}

/** Memory Read and Simulation against the real Brain API, then loss of the connection. */
async function live(page, runtime, secret) {
  await page
    .locator("#readState[data-state=ready]")
    .waitFor()
    .catch(async (error) => {
      await page.screenshot({ path: join(evidence, `failure-${surface}.png`) });
      console.error(page.url().split(/[?#]/)[0], page.errors);
      throw error;
    });
  assert.equal((await stat(page))[0], "2");
  assert.equal(await page.locator("#labStatus").innerText(), "READ ONLY · BRAIN API");
  const relations = Number((await stat(page))[1]);
  for (const id of ["#openImport", "#simulate", "#autoLink", "#clearLinks"])
    assert.ok(await page.locator(id).isDisabled(), id);
  await page.locator(".node-row", { hasText: "GHOST_CEL" }).first().click();
  assert.ok((await page.locator(".memory-content").innerText()).includes("<script>"));
  assert.equal(await page.locator(".ghost-root :is(img,script,iframe,a)").count(), 0);
  assert.ok((await page.locator("#detail dl").innerText()).includes("Brain API · "));
  await page.screenshot({ path: join(evidence, `${surface}-memory-read.png`), fullPage: true });
  pass("LIVE read of the real Brain API", `2 memories, ${relations} source relations`);

  const before = runtime.fingerprint();
  const from = page.requests.length;
  await page.locator("[data-mode=simulation]").click();
  assert.equal((await stat(page))[0], "2");
  await page.locator("#simulate").click();
  await page.locator("#openImport").click();
  await page.locator("#importText").fill("# SIM_ONLY\nlocal");
  await page.locator("#doImport").click();
  await page.locator("#closeImport").click();
  assert.equal((await stat(page))[0], "3");
  await page.screenshot({ path: join(evidence, `${surface}-simulation.png`), fullPage: true });
  assert.ok(!page.requests.slice(from).some((r) => r.includes("SIM_ONLY")));
  assert.equal(runtime.fingerprint(), before);
  pass("simulation leaves the whole database unchanged", before);
  page.keep = true;
  await page.locator("[data-mode=read]").click();
  assert.equal((await stat(page))[0], "3");
  assert.equal(await page.locator("[data-mode=simulation]").getAttribute("aria-pressed"), "true");
  page.keep = false;
  await page.locator("[data-mode=read]").click();
  assert.equal((await stat(page))[0], "2");
  pass("leaving an edited simulation asks first");

  if (secret) {
    const seen = page.requests.join("\n") + (await page.content());
    assert.ok(!seen.includes(secret));
    pass("token never reaches the browser");
  }
}
async function lost(page) {
  await page.locator("#readState[data-state=offline]").waitFor({ timeout: 30000 });
  assert.equal((await stat(page))[0], "0");
  assert.ok((await page.locator("#labNotice").innerText()).startsWith("OFFLINE"));
  assert.equal(await page.locator("#liveLabel").innerText(), "OFFLINE");
  assert.ok(!(await page.locator(".ghost-root").innerText()).includes("GHOST_CEL"));
  await page.screenshot({ path: join(evidence, `${surface}-offline.png`), fullPage: true });
  pass("lost connection shows OFFLINE without data");
}

/** Withdrawn access must clear data that is already on the screen. The API here is a stub. */
async function revoked(url) {
  const page = await open(null, { lang: "pl" });
  let granted = true;
  const doc = {
    documentId: "d1",
    title: "REVOKED_DOC",
    content: "x",
    updatedAt: NOW,
    deletedAt: null,
  };
  await page.route("**/brain-api/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname.split("/api/v1/")[1];
    if (path.startsWith("projects/")) return route.fulfill({ status: 403, json: {} });
    if (path === "brain/status") return route.fulfill({ json: { brainId: "Stub" } });
    if (path === "documents") return route.fulfill({ json: { documents: granted ? [doc] : [] } });
    return route.fulfill({
      json: { ...doc, tags: [], links: [], path: "p", sourceType: "API", revision: 1 },
    });
  });
  await page.goto(url);
  await page.getByLabel("Token odczytu Brain API").fill("synthetic-token");
  await page.getByRole("button", { name: "Połącz odczyt" }).click();
  await page.locator(".node-row", { hasText: "REVOKED_DOC" }).waitFor();
  granted = false;
  await page.locator(".node-row").waitFor({ state: "detached", timeout: 20000 });
  assert.ok(!(await page.locator(".ghost-root").innerText()).includes("REVOKED_DOC"));
  assert.deepEqual(page.errors, []);
  pass("withdrawn project access clears the view (STUB API)");
  await page.context().close();
}

/** Phone pairing against a stand-in: the real pair-computer server is not in this repository. */
async function pairing(url) {
  const calls = [];
  const server = createServer((request, response) => {
    calls.push(`${request.method} ${request.url}`);
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Access-Control-Allow-Headers", "content-type");
    response.setHeader("Content-Type", "application/json");
    if (request.method === "OPTIONS") return response.end();
    response.end(
      JSON.stringify(
        request.url === "/pair/start"
          ? { code: "TEST42", qrSvg: "<svg id='pairqr' viewBox='0 0 9 9'></svg>", expiresAt: NOW }
          : { claimed: calls.filter((c) => c === "POST /pair/status").length > 1 },
      ),
    );
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  cleanups.push(() => new Promise((done) => server.close(done)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const page = await open(`${url}/?pair=${base}`, { lang: "en" });
  await page.getByRole("button", { name: "Generate QR code" }).first().click();
  await page.getByText("TEST42").waitFor();
  assert.equal(await page.locator("#pairqr").count(), 1);
  await page.getByText("Done", { exact: false }).first().waitFor();
  assert.deepEqual(page.errors, []);
  pass("QR pairing flow against a STUB pairing server (not LIVE)");
  await page.context().close();
}

const suites = {
  async landing() {
    const url = await web(4392);
    await Promise.all([
      resolutions(url),
      motionAndTouch(url),
      (async () => {
        const page = await open(url);
        await page.getByText("DEMO MODE — NO PRODUCTION MEMORY ACCESS.", { exact: true }).waitFor();
        await functions(page);
        const foreign = page.requests.filter(
          (r) => /brain-api|\/bridge\/|8644|api\/v1/.test(r) || !r.includes(url),
        );
        assert.deepEqual(
          foreign.filter(
            (r) => !/ (blob:|data:|https:\/\/fonts\.(googleapis|gstatic)\.com\/)/.test(r),
          ),
          [],
        );
        assert.ok(!page.requests.some((r) => r.startsWith("POST")));
        pass(
          "no request to a memory service",
          `${page.requests.length} requests: this site and its existing web fonts`,
        );
        await page.context().close();
      })(),
      (async () => {
        const page = await open(url);
        await page.locator("header").getByRole("button", { name: "English" }).click();
        await page.getByRole("heading", { name: "Look inside an agent's memory." }).waitFor();
        await page.getByRole("button", { name: "Generate QR code" }).first().waitFor();
        assert.equal(await page.locator(".ghost-root h2").first().innerText(), "Memory explorer");
        assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
        const polish = await page.evaluate(() => {
          const read = (node) =>
            [...node.childNodes].flatMap((n) =>
              n.nodeType === 3
                ? n.parentElement?.closest?.("style,script")
                  ? []
                  : [n.data]
                : [...(n.shadowRoot ? read(n.shadowRoot) : []), ...read(n)],
            );
          const labels = [
            ...document.querySelectorAll("[aria-label],[placeholder],[title]"),
          ].flatMap((e) =>
            ["aria-label", "placeholder", "title"].map((name) => e.getAttribute(name) ?? ""),
          );
          return [...read(document.body), ...labels].filter((s) => /[ąćęłńóśźż]/i.test(s));
        });
        console.log("POLISH_LEFT_IN_EN", JSON.stringify(polish));
        assert.ok(
          polish.every((s) => /pilotaż|Język/.test(s)),
          "only the stored demo record and the switch label stay Polish",
        );
        await page.screenshot({ path: join(evidence, "landing-en.png"), fullPage: true });
        await page.reload();
        await page.getByRole("heading", { name: "Look inside an agent's memory." }).waitFor();
        await page.locator("header").getByRole("button", { name: "Polski" }).click();
        await page.getByRole("heading", { name: "Zajrzyj do pamięci agenta." }).waitFor();
        assert.deepEqual(page.errors, []);
        pass("PL/EN switch, remembered after reload");
      })(),
      pairing(url),
    ]);
  },

  async console() {
    const [url, runtime] = await Promise.all([web(4393), brain(18744, 18678)]);
    const tab = "/konsola?tab=ghost";
    const local = runtime.origin + tab;
    const page = await open(local, { lang: "pl" });
    await page.locator("#readState[data-state=blocked]").waitFor();
    assert.equal((await stat(page))[0], "0");
    await page.screenshot({ path: join(evidence, "console-blocked.png"), fullPage: true });
    pass("unpaired session is BLOCKED without data");
    await page.evaluate(
      (code) =>
        fetch("/bridge/pair", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Neurosa": "local" },
          body: JSON.stringify({ code }),
        }),
      runtime.pair,
    );
    await page.locator("#refreshRead").click();
    await live(page, runtime, runtime.control.operatorToken);

    await Promise.all([
      resolutions(url + tab, undefined, "pl"),
      motionAndTouch(url + tab),
      revoked(url + tab),
      (async () => {
        const demo = await open(url + tab, { lang: "pl" });
        await demo.locator("#readState[data-state=blocked]").waitFor();
        await demo.getByLabel("Token odczytu Brain API").fill("synthetic-invalid-token");
        await demo.getByRole("button", { name: "Połącz odczyt" }).click();
        await demo.locator("#readState[data-state=offline]").waitFor();
        assert.equal((await stat(demo))[0], "0");
        pass("hosting without a Brain API is OFFLINE");
        await demo.locator("[data-mode=demo]").click();
        await functions(demo);
      })(),
      (async () => {
        await runtime.api("projects/personal/state");
        await runtime.stop();
        await lost(page);
      })(),
    ]);
  },

  async hermes() {
    const hermes = process.env.GHOST_HERMES_DIR;
    assert.ok(hermes, "GHOST_HERMES_DIR is required");
    const access = part === "access";
    const runtime = access ? await brain(18746, 18681) : await brain(18745, 18679);
    const home = join(runtime.dir, "hermes");
    const plugin = join(home, "plugins/neurosa-memory");
    await mkdir(join(home, "plugins"), { recursive: true });
    await cp(join(root, "plugins/neurosa-memory"), plugin, { recursive: true });
    await writeFile(
      join(home, "config.yaml"),
      "plugins:\n  enabled: [neurosa-memory]\nmemory:\n  provider: neurosa-memory\n",
    );
    const token = runtime.control.operatorToken;
    const secrets = (project) =>
      writeFile(
        join(home, ".env"),
        `NEUROSA_API_TOKEN=${token}\nNEUROSA_API_URL=http://127.0.0.1:${runtime.apiPort}\nNEUROSA_PROJECT_ID=${project}\n`,
        { mode: 0o600 },
      );
    await secrets(access ? "foreign" : "personal");
    const port = access ? 18682 : 18680;
    const url = `http://127.0.0.1:${port}`;
    const env = { PATH: process.env.PATH, HOME: runtime.dir, HERMES_HOME: home };
    const args = ["-m", "hermes_cli.main", "dashboard", "--skip-build", "--isolated", "--no-open"];
    // Hermes prints its one-use sign-in link to a terminal only, so give it one.
    const command = [join(hermes, ".venv/bin/python"), ...args, "--port", String(port)].join(" ");
    let stopHermes;
    const serve = async () => {
      const process = await start(
        "script",
        ["-qefc", `echo "PID $$"; exec ${command}`, "/dev/null"],
        { cwd: hermes, env: { ...env, TERM: "xterm" } },
        (output) => /one-use link[\s\S]*http:\/\/\S+\s/.test(output),
      );
      const pid = Number(process.output().match(/PID (\d+)/)[1]);
      // Stopping `script` alone would leave the dashboard behind.
      stopHermes = () =>
        new Promise((done) => {
          if (process.exitCode !== null) return done();
          process.once("close", done);
          globalThis.process.kill(pid);
        });
      cleanups.push(stopHermes);
      const link = process.output().match(/one-use link[\s\S]*?(http:\/\/\S+)/)[1];
      session = undefined;
      const signed = await open(link);
      // The host's telemetry question covers a phone screen. Decline it.
      const decline = signed.getByRole("button", { name: "No thanks" });
      await signed.getByText("Ghost Memory Lab").first().waitFor({ state: "attached" });
      await signed.waitForTimeout(1500); // the page redirects once more after sign-in
      if (await decline.isVisible()) await decline.click();
      session = {
        cookies: await signed.context().cookies(),
        storage: await signed.evaluate(() => ({ ...sessionStorage })),
        local: await signed.evaluate(() => ({ ...localStorage })),
      };
      await signed.context().close();
      return process;
    };
    // Hermes also starts a detached gateway. Stop only processes of this test's own home.
    cleanups.push(async () => {
      for (const pid of (await readdir("/proc")).filter((name) => /^\d+$/.test(name))) {
        const environ = await readFile(`/proc/${pid}/environ`, "utf8").catch(() => "");
        if (environ.split("\0").includes(`HERMES_HOME=${home}`)) process.kill(Number(pid));
      }
    });
    await serve();
    const denied = await fetch(`${url}/api/plugins/neurosa-memory/snapshot`);
    assert.ok(
      [401, 403].includes(denied.status),
      "backend open without a session: " + denied.status,
    );
    pass("plugin backend needs a dashboard session", "HTTP " + denied.status);

    const tab = url + "/neurosa-ghost";
    if (access) await accessChecks();
    else await memoryChecks();

    // A project outside of the grant must stay closed for the same credential.
    async function accessChecks() {
      const foreign = await open(tab, { lang: "en" });
      await foreign.locator("#readState[data-state=blocked]").waitFor();
      assert.ok((await foreign.locator("#readState").innerText()).includes("HTTP_403"));
      assert.equal((await stat(foreign))[0], "0");
      await foreign.screenshot({ path: join(evidence, "hermes-blocked.png"), fullPage: true });
      pass("foreign project is BLOCKED without data");
      await secrets("personal");
      await stopHermes();
      await serve();
      const again = await open(tab, { lang: "pl" });
      await again.locator("#readState[data-state=ready]").waitFor();
      await runtime.stop();
      await lost(again);
    }

    async function memoryChecks() {
      const page = await open(tab, { lang: "pl", size: [1440, 900] });
      await live(page, runtime, token);
      await page.locator("[data-lang=en]").click();
      assert.equal(await page.locator(".ghost-root h2").first().innerText(), "Memory explorer");
      await page.reload();
      await page.locator(".ghost-root h2", { hasText: "Memory explorer" }).waitFor();
      await page.locator("[data-lang=pl]").click();
      assert.equal(await page.locator(".ghost-root h2").first().innerText(), "Eksplorator pamięci");
      pass("PL/EN switch, remembered after reload");
      await Promise.all([
        resolutions(tab, undefined, "pl"),
        motionAndTouch(tab),
        page
          .locator("[data-mode=demo]")
          .click()
          .then(() => functions(page)),
      ]);
    }
  },
};

let status = 0;
try {
  assert.ok(suites[surface], "Usage: ghost-browser.mjs landing|console|hermes [evidence]");
  await suites[surface]();
  console.log(`RESULT ${surface} PASS`);
} catch (error) {
  status = 1;
  console.error(`RESULT ${surface} FAIL`, error);
} finally {
  for (const cleanup of cleanups.reverse())
    await cleanup().catch((e) => console.error("CLEANUP", e.message));
}
process.exit(status);
