import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { parseConversationExport as browserParser } from "../lib/conversation-export";

// The backend owns a different TS program. Execute its actual Node24 parser
// separately so this behavioral comparison does not impose UI compiler flags on it.
const canonicalUrl = pathToFileURL(resolve(dirname(fileURLToPath(import.meta.url)), "../../../packages/neurosa-ingest/src/conversation-export.ts")).href;
const apiParser = (source: unknown, provider: string) => JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `
  import { readFileSync } from "node:fs";
  const { parseConversationExport } = await import(${JSON.stringify(canonicalUrl)});
  const [source, provider] = JSON.parse(readFileSync(0, "utf8"));
  process.stdout.write(JSON.stringify(parseConversationExport(source, provider)));
`], { input: JSON.stringify([source, provider]), encoding: "utf8" }));

const fixture = (name: string) => JSON.parse(readFileSync(new URL("../../starter/tests/fixtures/" + name, import.meta.url), "utf8"));
const neutral = fixture("context-neutral.json");
describe("browser/API source parser parity", () => {
  it.each(["context-neutral.json", "context-chatgpt.json"])("keeps every event and selected branch identically in %s", name => {
    const source = fixture(name);
    const browser = browserParser(source, "ChatGPT");
    expect(browser).toEqual(apiParser(source, "ChatGPT"));
    for (const event of neutral.events) {
      expect(browser[0]?.content).toContain(event.id);
      expect(browser[0]?.content).toContain(event.text);
    }
    expect(browser[0]?.content).toContain("Gałąź główna (current_node): N8E14");
    expect(browser[0]?.content).toMatch(/## assistant — N8B01\n[^\n]*\nGałąź: ALTERNATE/);
  });
  it.each(["missing", "invalid", "cycle"])("retains unknown branch evidence for %s selection identically", mode => {
    const source = fixture("context-chatgpt.json");
    if (mode === "missing") delete source[0].current_node;
    else if (mode === "invalid") source[0].current_node = "not-present";
    else source[0].mapping.N8E01.parent = "N8E14";
    const browser = browserParser(source, "ChatGPT");
    expect(browser).toEqual(apiParser(source, "ChatGPT"));
    expect(browser[0]?.content).toContain("Gałąź główna (current_node): UNKNOWN");
    for (const event of neutral.events) expect(browser[0]?.content).toContain(event.text);
  });
});
