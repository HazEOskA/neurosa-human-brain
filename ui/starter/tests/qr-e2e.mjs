// Prawdziwa przeglądarka na zbudowanym handlerze Vercel: nadawca -> obraz QR -> dekoder -> osobne urządzenie.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium, devices } = require(process.env.N8_PLAYWRIGHT_MODULE || "playwright");
const jsQR = require("jsqr");
const ui = fileURLToPath(new URL("../../", import.meta.url));
const evidence = process.env.N8_UI_EVIDENCE_DIR;
if (evidence) await mkdir(evidence, { recursive: true });
const port = Number(process.env.N8_TEST_WEB_PORT || 4391);
const child = spawn(process.execPath, ["starter/test-support/web.mjs", String(port)], { cwd: ui, stdio: ["ignore", "pipe", "inherit", "ipc"] });
await new Promise((ok, no) => { child.stdout.once("data", ok); child.once("exit", no); });
const origin = "http://127.0.0.1:" + port;
const browser = await chromium.launch({ executablePath: process.env.N8_BROWSER_EXECUTABLE || undefined });
const shot = (page, name) => evidence && page.screenshot({ path: join(evidence, name), fullPage: false });
const requests = [], errors = [];
const watch = (page) => {
  page.setDefaultTimeout(15000);
  page.on("request", (r) => requests.push(r.url() + " " + (r.postData() ?? "") + " " + JSON.stringify(r.headers())));
  page.on("pageerror", (e) => errors.push(e.message));
  return page;
};
async function scan(page) {
  await page.getByTestId("qr-image").waitFor();
  const raw = await page.getByTestId("qr-image").evaluate(async (img) => {
    await img.decode();
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height); return { w: c.width, h: c.height, d: Array.from(d.data) };
  });
  const code = jsQR(Uint8ClampedArray.from(raw.d), raw.w, raw.h);
  assert.ok(code, "QR nieczytelny"); return code.data;
}
async function store(page, text) {
  await page.getByLabel("Historia lub odpowiedź AI").fill(text);
  await page.getByRole("button", { name: "Sprawdź podgląd" }).click();
  await page.getByRole("checkbox", { name: /Potwierdzam zapis/ }).check();
  await page.getByRole("button", { name: "Zapisz w NeurOSA" }).click();
  await page.getByText(/IndexedDB potwierdziła zapis 1\/1/).waitFor();
}
try {
  const desk = watch(await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage());
  await desk.goto(origin); await desk.getByText("Połączono · IndexedDB", { exact: true }).waitFor();
  assert.equal(await desk.getByRole("button", { name: "Wygeneruj kod QR" }).count(), 0, "przycisk przed zapisem");
  const text = "QR_MARKER_1\n# Lira\n\nBudżet 800 PLN, zażółć 🧠\n";
  await store(desk, text);
  await desk.getByLabel("Twój agent").selectOption("claude");
  await desk.getByRole("button", { name: "Wygeneruj kod QR" }).click();
  const url = await scan(desk);
  await desk.locator("#memory-qr").scrollIntoViewIfNeeded(); await shot(desk, "qr-nadawca.png");

  const phoneContext = await browser.newContext({ ...devices["Pixel 7"], acceptDownloads: true });
  const phone = watch(await phoneContext.newPage());
  await phone.goto(url);
  await phone.getByText("Zapisać tę pamięć na telefonie?").waitFor();
  assert.equal(phone.url(), origin + "/odbierz", "treść została w adresie");
  await shot(phone, "qr-telefon-potwierdzenie.png");
  await phone.getByRole("button", { name: "Zapisz w NeurOSA" }).click();
  await phone.getByText("Pamięć jest na tym urządzeniu").waitFor();
  assert.equal(await phone.getByRole("link", { name: /Otwórz: Claude/ }).getAttribute("href"), "https://claude.ai/new");
  const [download] = await Promise.all([phone.waitForEvent("download"), phone.getByRole("button", { name: "Pobierz plik" }).click()]);
  const file = await readFile(await download.path(), "utf8");
  assert.equal(JSON.parse(file.slice(file.indexOf("[\n")))[0].content, text);
  await shot(phone, "qr-telefon-gotowe.png");
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "poziome przewijanie");
  await phone.reload(); await phone.goto(origin); await phone.getByText(/1 dokumentów w pamięci/).waitFor();

  // Ponowny skan tego samego kodu nie tworzy powtórki.
  const again = watch(await phoneContext.newPage()); await again.goto(url);
  await again.getByRole("button", { name: "Zapisz w NeurOSA" }).click(); await again.getByText(/były już zapisane/).waitFor();

  // Większy kontekst: kilka kodów, każdy w osobnej karcie, od końca.
  const long = "QR_MARKER_2 " + Array.from({ length: 700 }, (_, i) => ((i * 7919 + 13) % 99991).toString(36)).join(" ");
  await store(desk, long);
  await desk.getByLabel("Twój agent").selectOption("custom");
  await desk.getByLabel("Adres agenta").fill("https://moj-agent.example/czat");
  await desk.getByRole("button", { name: "Wygeneruj kod QR" }).click();
  await desk.getByTestId("qr-count").waitFor();
  const total = Number((await desk.getByTestId("qr-count").textContent()).match(/z (\d+)/)[1]); assert.ok(total > 1);
  const codes = [];
  for (let i = 1; i <= total; i++) {
    await desk.getByAltText(`Kod QR ${i} z ${total}`).waitFor();
    let value; for (let t = 0; t < 40; t++) { value = await scan(desk); if (value.split(".")[value.split(".").length - 3] === String(i)) break; await desk.waitForTimeout(50); }
    codes.push(value); if (i < total) await desk.getByRole("button", { name: "Następny kod" }).click();
  }
  const tabs = [];
  for (const c of codes.reverse()) { const t = watch(await phoneContext.newPage()); await t.goto(c); tabs.push(t); if (tabs.length === 1) { await t.getByText(`Odebrano 1 z ${total}`).waitFor(); await shot(t, "qr-telefon-czesci.png"); } }
  await tabs[0].getByText("Zapisać tę pamięć na telefonie?").waitFor(); // pierwsza karta też się dowiedziała
  const last = tabs.at(-1); await last.getByRole("button", { name: "Zapisz w NeurOSA" }).click();
  await last.getByRole("link", { name: /Otwórz: moj-agent\.example/ }).waitFor(); await last.getByText(/Otwórz go tylko, jeśli go znasz/).waitFor();
  assert.equal(await last.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("neurosa.qr.")).length), 0);

  // Uszkodzony kod nie zapisuje niczego.
  const bad = watch(await phoneContext.newPage()); await bad.goto(url.slice(0, -4) + "AAAA"); await bad.getByText(/Suma kontrolna/).waitFor();

  // STOP na telefonie blokuje odbiór.
  await bad.goto(origin + "/konsola?tab=pamiec"); await bad.getByRole("button", { name: "STOP", exact: true }).first().click(); await bad.getByRole("button", { name: /WZNÓW/i }).first().waitFor();
  const stop = watch(await phoneContext.newPage()); await stop.goto(url); await stop.getByRole("button", { name: "Zapisz w NeurOSA" }).click(); await stop.getByText(/STOP: zapis/).waitFor();

  const data = url.split("#")[1].slice(25, 80);
  assert.equal(requests.filter((r) => r.includes("QR_MARKER") || r.includes(data)).length, 0, "treść w żądaniu sieciowym");
  assert.deepEqual(errors, []);
  const result = { status: "PASS", kodow_w_duzym: total, zadan_z_trescia: 0, bledow_strony: 0, przegladarka: browser.version() };
  if (evidence) await writeFile(join(evidence, "qr-e2e.json"), JSON.stringify(result, null, 2));
  console.log("QR_E2E_PASS " + JSON.stringify(result));
} finally { await browser.close(); child.kill(); }
