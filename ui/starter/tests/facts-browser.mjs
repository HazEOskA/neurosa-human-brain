import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { startRuntime } from "../test-support/runtime.mjs";
const { chromium } = createRequire(import.meta.url)(
  process.env.N8_PLAYWRIGHT_MODULE || "playwright",
);
const dir = await mkdtemp(join(tmpdir(), "facts-ui-"));
const runtime = await startRuntime(dir, { apiPort: 19459, uiPort: 19460 });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.N8_BROWSER_EXECUTABLE });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const ready = page.waitForResponse((r) => r.url().endsWith("/bridge/state"));
  await page.goto(runtime.origin + "/konsola?tab=pamiec");
  await ready;
  await page.getByPlaceholder("Kod PAIR z terminala").fill(runtime.pair);
  await page.getByRole("button", { name: "Połącz", exact: true }).click();
  await page.getByPlaceholder("Nowa obserwacja").fill("Followup Synthetic");
  await page.getByText("Zapisz w Brain API").click();
  await page.getByText(/Zapis potwierdzony/).waitFor();
  const panel = page.locator("#cykl-faktow");
  await panel.getByLabel("Zapytanie agenta").fill("Followup");
  await panel.getByText("Sprawdź odczyt").click();
  await panel.getByText("Followup Synthetic").click();
  await panel.getByLabel("Identyfikator podmiotu").fill("DemoFirm");
  for (const [label, status] of [
    ["register", "Rejestracja"],
    ["open", "Otwarcie"],
    ["close", "Zamknięcie"],
    ["reopen", "Wznowienie"],
    ["exclude-subject", "Wykluczenie podmiotu"],
  ]) {
    if (label !== "register") await panel.getByLabel("Zmiana stanu").selectOption(label);
    await panel.getByLabel("Powód decyzji").fill("review " + label);
    await panel.getByText("Potwierdź decyzję").click();
    await panel.getByText(status, { exact: true }).waitFor();
    console.log(status);
  }
  await panel.getByText("Pominięto w odczycie").waitFor();
  await panel.getByText("Wykonaj odczyt i zapisz ślad").click();
  await panel.getByText(/ostatnie ślady .1/).click();
  await panel.getByText(/Pominięto · Wykluczenie/).waitFor();
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "overflow " + width,
    );
  }
  assert.deepEqual(errors, []);
  console.log("PASS", browser.version());
} finally {
  await browser?.close();
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
}
