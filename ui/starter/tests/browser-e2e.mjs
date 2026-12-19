import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startRuntime } from "../test-support/runtime.mjs";

const require = createRequire(import.meta.url);
const { chromium: playwright } = require(process.env.N8_PLAYWRIGHT_MODULE || "playwright");
const evidence = resolve(process.env.N8_UI_EVIDENCE_DIR || "ui-browser-evidence");
await mkdir(evidence, { recursive: true });
console.log("BROWSER_STAGE launch");
let launch = { headless: true };
if (process.env.N8_BROWSER_EXECUTABLE) launch.executablePath = process.env.N8_BROWSER_EXECUTABLE;
else if (process.env.N8_CHROMIUM_MODULE) {
  const { default: chromium } = await import(pathToFileURL(resolve(process.env.N8_CHROMIUM_MODULE)).href);
  // Serverless defaults relax browser security. Keep normal origin/CORS behavior
  // so the test exercises the application's existing CSRF checks faithfully.
  const args = chromium.args.filter(arg => !["--disable-web-security", "--allow-running-insecure-content", "--disable-site-isolation-trials"].includes(arg))
    .map(arg => arg.startsWith("--disable-features=") ? "--disable-features=AudioServiceOutOfProcess" : arg);
  launch = { ...launch, executablePath: await chromium.executablePath(), args };
}
const browser = await playwright.launch(launch);
console.log("BROWSER_STAGE launched " + browser.version());
const directory = await mkdtemp(join(tmpdir(), "n8-browser-"));
const results = { schema: "neurosa.browser-evidence.v1", platform: process.platform, browser: browser.version(), local: null, web: null };
const fixtures = new URL("./fixtures/", import.meta.url);
const events = JSON.parse(await readFile(new URL("context-neutral.json", fixtures), "utf8")).events;
const sha256 = value => createHash("sha256").update(value).digest("hex");
let runtime, web;
let activePage;
const diagnostics = { errors: [], responses: [] };

async function startWeb() {
  const ui = fileURLToPath(new URL("../../", import.meta.url));
  const port = Number(process.env.N8_TEST_WEB_PORT ?? 18579);
  const child = spawn(process.execPath, ["starter/test-support/web.mjs", String(port)], { cwd: ui, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  let output = "", errors = "";
  child.stdout.on("data", data => { output += data; }); child.stderr.on("data", data => { errors += data; });
  const close = () => new Promise((ok, no) => {
    if (child.exitCode !== null) return child.exitCode === 0 ? ok() : no(Error("Web exit " + child.exitCode));
    const timer = setTimeout(() => { child.kill(); no(Error("Web shutdown timeout")); }, 15000);
    child.once("exit", code => { clearTimeout(timer); code === 0 ? ok() : no(Error("Web shutdown failed")); });
    child.send({ close: true });
  });
  try {
    await new Promise((ok, no) => {
      const done = error => { clearTimeout(deadline); clearInterval(timer); error ? no(error) : ok(); };
      const deadline = setTimeout(() => done(Error("Web startup timeout")), 45000);
      const timer = setInterval(() => { if (output.includes("OPEN_WEB ")) done(); else if (child.exitCode !== null) done(Error("Web startup failed: " + errors)); }, 50);
    });
    return { origin: `http://127.0.0.1:${port}`, close, artifactSha256: output.match(/ARTIFACT_SHA256 ([a-f0-9]{64})/)[1] };
  } catch (error) { await close().catch(() => {}); throw error; }
}

async function snapshot(page) {
  return page.evaluate(async () => {
    const db = await new Promise((ok, no) => { const r = indexedDB.open("neurosa"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const names = ["neurons", "synapses", "proofs", "decisions"];
    const transaction = db.transaction(names, "readonly");
    const values = await Promise.all(names.map(name => new Promise((ok, no) => { const r = transaction.objectStore(name).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); })));
    db.close(); return Object.fromEntries(names.map((name, i) => [name, values[i]]));
  });
}
async function preview(page, source) {
  await page.getByRole("combobox", { name: "Dostawca" }).selectOption(source.provider);
  await page.getByRole("combobox", { name: "Format", exact: true }).selectOption(source.format);
  await page.getByRole("textbox", { name: "Historia lub odpowiedź AI" }).fill(source.raw);
  await page.getByRole("button", { name: "Sprawdź podgląd", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "Podgląd przygotowany. Nic nie zapisano." }).waitFor();
}
async function save(page, store) {
  await page.getByRole("checkbox", { name: /Potwierdzam zapis tych danych/ }).check();
  await page.getByRole("button", { name: "Zapisz w NeurOSA", exact: true }).click();
  await page.getByRole("status").filter({ hasText: store + " potwierdziła zapis" }).waitFor();
}
function observeErrors(page) {
  activePage = page;
  const errors = []; page.on("pageerror", error => { errors.push(error.message); diagnostics.errors.push(error.message); });
  page.on("response", response => { const url = new URL(response.url()); if (url.pathname.startsWith("/bridge/")) diagnostics.responses.push({ path: url.pathname, status: response.status(), origin: response.request().headers()["origin"] ?? null }); });
  return errors;
}
async function mobile(page, name) {
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2), "Mobile content overflows viewport");
  await page.screenshot({ path: join(evidence, name), fullPage: true });
}

try {
  console.log("BROWSER_STAGE runtime");
  runtime = await startRuntime(directory);
  console.log("BROWSER_STAGE runtime-ready");
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
  const page = await context.newPage(); page.setDefaultTimeout(25000);
  const errors = observeErrors(page);
  await page.goto(runtime.origin, { waitUntil: "domcontentloaded" });
  console.log("BROWSER_STAGE local-page");
  await page.getByRole("textbox", { name: "Prompt do przeniesienia pamięci" }).waitFor();
  assert.ok((await page.getByRole("textbox", { name: "Prompt do przeniesienia pamięci" }).inputValue()).includes("Markdown document"));
  await page.getByText("Animacja poglądowa. Zapisane źródła i relacje sprawdzisz w panelu pamięci.", { exact: true }).waitFor();
  await page.getByLabel("Kod PAIR", { exact: true }).fill(runtime.pair);
  await page.getByRole("button", { name: "Połącz pamięć", exact: true }).click();
  await page.getByText("Połączono · trwała SQLite", { exact: true }).waitFor();
  const marker = "N8_BROWSER_" + randomUUID();
  const raw = await readFile(new URL("context.md", fixtures), "utf8") + "\n" + marker + "\n";
  const source = { provider: "ChatGPT", format: "raw", raw };
  await preview(page, source);
  console.log("BROWSER_STAGE local-preview");
  assert.equal((await runtime.api("documents")).body.documents.length, 0);
  assert.equal((await snapshot(page)).neurons.length, 0);
  await save(page, "SQLite");
  console.log("BROWSER_STAGE local-saved");
  const document = (await runtime.api("documents")).body.documents[0];
  const canonical = (await runtime.api("documents/" + document.documentId)).body;
  assert.equal(canonical.content, raw); assert.equal(canonical.contentHash, sha256(raw));
  assert.ok((await runtime.reader.recall(marker)).references.some(ref => ref.documentId === document.documentId));
  assert.equal((await snapshot(page)).neurons.length, 0, "SQLite import must not pretend to populate browser graph");
  await page.getByRole("checkbox", { name: /ChatGPT - Context · r1/ }).check();
  await page.getByRole("button", { name: "Przygotuj kontekst", exact: true }).click();
  const handoff = page.getByRole("textbox", { name: "Kontekst do nowego AI" }); await handoff.waitFor();
  const text = await handoff.inputValue(); assert.equal(JSON.parse(text.slice(text.indexOf("\n{"))).documents[0].content, raw);
  await page.screenshot({ path: join(evidence, "local-import.png"), fullPage: true });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("checkbox", { name: /ChatGPT - Context · r1/ }).waitFor();
  await page.goto(runtime.origin + "/konsola?tab=pamiec", { waitUntil: "domcontentloaded" });
  await page.getByTestId("browser-store-label").waitFor();
  const central = page.getByRole("region", { name: "Pamięć centralna" });
  await central.getByPlaceholder("Szukaj w historii projektu").fill(marker);
  await central.getByRole("button", { name: "Szukaj w API", exact: true }).click();
  await central.locator("pre").filter({ hasText: marker }).waitFor();
  await page.screenshot({ path: join(evidence, "local-console.png"), fullPage: true });
  await central.getByRole("button", { name: "STOP lokalny i centralny", exact: true }).click();
  await central.getByRole("button", { name: "Wznów tylko serwer", exact: true }).waitFor();
  await page.reload({ waitUntil: "domcontentloaded" });
  await central.getByRole("button", { name: "Wznów tylko serwer", exact: true }).waitFor();
  await page.goto(runtime.origin, { waitUntil: "domcontentloaded" });
  await page.getByText("STOP — pamięć osobista", { exact: true }).waitFor();
  await page.getByText(/Zapis do Brain API \/ SQLite jest zablokowany/).waitFor();
  assert.equal(await page.getByText(/Zapis zablokowany przez STOP lub stan magazynu przeglądarki/).count(), 0);
  await preview(page, { ...source, raw: raw + "Blocked new text" });
  await page.getByRole("checkbox", { name: /Potwierdzam zapis tych danych/ }).check();
  assert.equal(await page.getByRole("button", { name: "Zapisz w NeurOSA", exact: true }).isEnabled(), false);
  assert.equal((await runtime.api("documents")).body.documents.length, 1);
  await mobile(page, "local-mobile.png");
  assert.deepEqual(errors, []);
  results.local = { status: "PASS", previewWrites: 0, documentId: document.documentId, sha256: canonical.contentHash, events: events.length, exportExact: true, browserGraphCount: 0, reload: true, stopSurvivesReload: true, pageErrors: errors };
  console.log("LOCAL_BROWSER_PASS " + JSON.stringify(results.local));
  await context.close(); await runtime.close(); runtime = undefined;

  web = await startWeb();
  console.log("BROWSER_STAGE web-ready");
  const webContext = await browser.newContext({ viewport: { width: 1440, height: 950 } });
  const webPage = await webContext.newPage(); webPage.setDefaultTimeout(25000);
  const webErrors = observeErrors(webPage);
  const sourcePosts = [];
  webPage.on("request", request => { if (request.method() === "POST" && request.postData()?.includes("SYNTHETIC_N8")) sourcePosts.push(request.url()); });
  await webPage.goto(web.origin, { waitUntil: "domcontentloaded" });
  await webPage.getByText("Połączono · IndexedDB", { exact: true }).waitFor();
  assert.equal((await snapshot(webPage)).neurons.length, 0);
  const formatProofs = [];
  for (const [filename, format, provider] of [["context.md", "raw", "ChatGPT"], ["context-neutral.json", "structured", "Inny"], ["context-chatgpt.json", "structured", "ChatGPT"]]) {
    const raw = await readFile(new URL(filename, fixtures), "utf8");
    const source = { provider, format, raw };
    const before = await snapshot(webPage);
    await preview(webPage, source);
    assert.deepEqual(await snapshot(webPage), before);
    await save(webPage, "IndexedDB");
    const stored = await snapshot(webPage);
    const previousIds = new Set(before.neurons.map(node => node.id));
    const imported = stored.neurons.find(node => !previousIds.has(node.id) && node.role.startsWith("context_import:"));
    assert.ok(imported);
    for (const event of events) { assert.ok(imported.content.includes(event.id)); assert.ok(imported.content.includes(event.text)); }
    if (format === "raw") assert.equal(imported.content, raw);
    else { assert.ok(imported.content.includes("Gałąź główna (current_node): N8E14")); assert.match(imported.content, /## assistant — N8B01\n[^\n]*\nGałąź: ALTERNATE/); }
    assert.equal(stored.decisions.length, 0);
    await preview(webPage, source); await save(webPage, "IndexedDB");
    assert.deepEqual(await snapshot(webPage), stored);
    formatProofs.push({ format: filename, sourceId: imported.id, contentSha256: sha256(imported.content), events: events.length, previewWrites: 0, deduplicated: true });
  }
  const stored = await snapshot(webPage);
  await webPage.goto(web.origin + "/konsola?tab=pamiec", { waitUntil: "domcontentloaded" });
  const graph = webPage.getByRole("img", { name: "Graf neuronów i synaps" }); await graph.waitFor();
  await webPage.waitForFunction(count => document.querySelectorAll('svg[aria-label="Graf neuronów i synaps"] [role="button"]').length === count, stored.neurons.length);
  assert.equal(await graph.locator("[data-context-edge]").count(), stored.synapses.length);
  await graph.getByRole("button").first().click();
  await webPage.getByTestId("neuron-detail").getByText(/UNTRUSTED SOURCE/).waitFor();
  await webPage.screenshot({ path: join(evidence, "web-graph.png"), fullPage: true });
  await webPage.reload({ waitUntil: "domcontentloaded" });
  await graph.waitFor(); assert.deepEqual(await snapshot(webPage), stored);
  await webPage.goto(web.origin, { waitUntil: "domcontentloaded" });
  await webPage.getByText("Połączono · IndexedDB", { exact: true }).waitFor();
  await webPage.getByRole("checkbox", { name: /ChatGPT - Context · r1/ }).check();
  await webPage.getByRole("button", { name: "Przygotuj kontekst", exact: true }).click();
  const webExport = webPage.getByRole("textbox", { name: "Kontekst do nowego AI" }); await webExport.waitFor();
  const exportText = await webExport.inputValue();
  assert.equal(JSON.parse(exportText.slice(exportText.indexOf("\n[")))[0].content, await readFile(new URL("context.md", fixtures), "utf8"));
  await mobile(webPage, "web-mobile.png");
  await webPage.goto(web.origin + "/konsola?tab=pamiec", { waitUntil: "domcontentloaded" });
  await webPage.getByRole("button", { name: "STOP", exact: true }).first().click();
  await webPage.getByRole("button", { name: /WZNÓW/i }).first().waitFor();
  await webPage.reload({ waitUntil: "domcontentloaded" });
  await webPage.getByRole("button", { name: /WZNÓW/i }).first().waitFor();
  await webPage.goto(web.origin, { waitUntil: "domcontentloaded" });
  await webPage.getByText("STOP — zapis zablokowany", { exact: true }).waitFor();
  await preview(webPage, { provider: "Inny", format: "raw", raw: "Synthetic blocked import" });
  await webPage.getByRole("checkbox", { name: /Potwierdzam zapis tych danych/ }).check();
  assert.equal(await webPage.getByRole("button", { name: "Zapisz w NeurOSA", exact: true }).isEnabled(), false);
  const stopped = await snapshot(webPage); assert.equal(stopped.neurons.length, stored.neurons.length); assert.equal(stopped.synapses.length, stored.synapses.length);
  assert.deepEqual(sourcePosts, []); assert.deepEqual(webErrors, []);
  results.web = { status: "PASS", artifact: "Vercel Build Output v3 / generated fetch handler", handlerSha256: web.artifactSha256, formats: formatProofs, neurons: stored.neurons.length, synapses: stored.synapses.length, proofRecords: stored.proofs.length, decisions: stored.decisions.length, graphMatchesStoredRecords: true, exportExact: true, reload: true, stopSurvivesReload: true, sourcePosts: 0, pageErrors: webErrors };
  console.log("WEB_BROWSER_PASS " + JSON.stringify(results.web));
  await webContext.close();
  await writeFile(join(evidence, "browser-results.json"), JSON.stringify(results, null, 2) + "\n");
} catch (error) {
  results.diagnostics = diagnostics;
  results.visibleStatus = activePage ? await activePage.getByRole("status").allTextContents().catch(() => []) : [];
  if (activePage) await activePage.screenshot({ path: join(evidence, "failure.png"), fullPage: true }).catch(() => {});
  results.error = String(error); await writeFile(join(evidence, "browser-results.json"), JSON.stringify(results, null, 2) + "\n");
  throw error;
} finally {
  if (runtime) await runtime.close(); if (web) await web.close(); await browser.close(); await rm(directory, { recursive: true, force: true });
}
