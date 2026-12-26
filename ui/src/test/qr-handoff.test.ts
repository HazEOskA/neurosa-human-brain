import { deflateSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import {
  exportBrowserContext,
  handoffDocs,
  importBrowserContext,
  importHandoffDocs,
  prepareBrowserContext,
} from "../lib/browser-context";
import { audit, emptyState, sha256Hex, type CoreState } from "../lib/neurosa";
import {
  agentUrl,
  clearParts,
  collectPart,
  decodeHandoff,
  encodeHandoff,
  MAX_PARTS,
  parsePart,
  resolveAgent,
  type Handoff,
  type Part,
} from "../lib/qr-handoff";

const now = "2026-12-26T00:00:00Z";
const origin = "https://neurosa.example";
const small: Handoff = {
  agent: { id: "claude" },
  docs: [{ provider: "Grok", title: "Zażółć gęślą jaźń", content: "Decyzja: SQLite 🧠\n" }],
};
const noise = (n: number) => {
  let x = 7;
  return Array.from(
    { length: n },
    () => ((x = (x * 48271) % 2147483647), (x % 36).toString(36)),
  ).join("");
};
const parts = (urls: string[]) => urls.map((u) => parsePart(new URL(u).hash)!);

async function raw(value: unknown): Promise<Part[]> {
  const bytes = deflateSync(
    typeof value === "string" ? strToU8(value) : strToU8(JSON.stringify(value)),
  );
  const data = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return [{ id: (await sha256Hex(data)).slice(0, 16), index: 1, total: 1, data }];
}

describe("qr handoff", () => {
  it("round-trips text and keeps data only in the fragment", async () => {
    const { urls } = await encodeHandoff(small, origin);
    expect(urls).toHaveLength(1);
    const url = new URL(urls[0]!);
    expect(url.pathname + url.search).toBe("/odbierz");
    expect(await decodeHandoff(parts(urls))).toEqual(small);
  });
  it("splits, reassembles in any order, rejects missing, mixed and altered parts", async () => {
    const big: Handoff = {
      ...small,
      docs: [{ provider: "Inny", title: "Duży", content: noise(6000) }],
    };
    const p = parts((await encodeHandoff(big, origin)).urls);
    expect(p.length).toBeGreaterThan(2);
    expect(await decodeHandoff([...p].reverse())).toEqual(big);
    await expect(decodeHandoff(p.slice(1))).rejects.toThrow("Brakuje");
    await expect(
      decodeHandoff([...p.slice(1), ...parts((await encodeHandoff(small, origin)).urls)]),
    ).rejects.toThrow("różnych");
    const first = p[0]!;
    await expect(
      decodeHandoff([
        { ...first, data: (first.data[0] === "A" ? "B" : "A") + first.data.slice(1) },
        ...p.slice(1),
      ]),
    ).rejects.toThrow("Suma");
  });
  it("refuses contexts above the code limit", async () => {
    await expect(
      encodeHandoff(
        { ...small, docs: [{ provider: "Inny", title: "x", content: noise(30000) }] },
        origin,
      ),
    ).rejects.toThrow(`limit to ${MAX_PARTS}`);
  });
  it("rejects bombs, bad shapes and unsafe agents", async () => {
    await expect(decodeHandoff(await raw("a".repeat(5_000_000)))).rejects.toThrow("limit");
    await expect(decodeHandoff(await raw({ v: 2, a: "claude", d: [] }))).rejects.toThrow("wersja");
    await expect(
      decodeHandoff(await raw({ v: 1, a: "claude", d: [["Obcy", "t", "c"]] })),
    ).rejects.toThrow("dokument");
    for (const a of ["javascript:alert(1)", "http://x.pl/", "https://u:p@x.pl/"])
      await expect(decodeHandoff(await raw({ v: 1, a, d: [["Inny", "t", "c"]] }))).rejects.toThrow(
        "https://",
      );
    await expect(
      decodeHandoff(await raw({ v: 1, a: "nieznany", d: [["Inny", "t", "c"]] })),
    ).rejects.toThrow("nieznanego");
    expect(() => agentUrl("moj-agent")).toThrow();
    expect(resolveAgent({ url: "https://moj-agent.pl/x" })).toMatchObject({
      name: "moj-agent.pl",
      known: false,
    });
    for (const h of [
      "",
      "#memory-qr",
      "#n1.zz.1.1.AA",
      "#n1.0123456789abcdef.2.1.AA",
      "#n1.0123456789abcdef.1.99.AA",
    ])
      expect(parsePart(h)).toBeNull();
  });
  it("collects parts between tabs, expires old ones and clears", async () => {
    window.localStorage.clear();
    const p = parts(
      (
        await encodeHandoff(
          { ...small, docs: [{ provider: "Inny", title: "D", content: noise(3000) }] },
          origin,
        )
      ).urls,
    );
    window.localStorage.setItem("inne", "zostaje");
    expect(collectPart(window.localStorage, p[1]!, 1000)).toHaveLength(1);
    expect(collectPart(window.localStorage, p[1]!, 1000)).toHaveLength(1);
    expect(collectPart(window.localStorage, p[0]!, 2000)).toHaveLength(2);
    expect(collectPart(window.localStorage, p[0]!, 1000 + 3_600_001)).toHaveLength(1);
    clearParts(window.localStorage, p[0]!.id);
    expect(window.localStorage.length).toBe(1);
  });
  it("moves verified memory to a second device with the same ids; confirm, STOP and atomicity hold", async () => {
    const source = {
      provider: "ChatGPT",
      format: "raw",
      filename: "notatki.md",
      raw: "# Lira\n\nBudżet 800 PLN\n",
    };
    const preview = await prepareBrowserContext(source);
    const sender = await importBrowserContext(
      emptyState(),
      { ...source, confirm: true, previewId: preview.previewId },
      now,
    );
    const docs = await handoffDocs(sender.state, sender.ids);
    const received = (
      await decodeHandoff(
        parts((await encodeHandoff({ agent: { id: "chatgpt" }, docs }, origin)).urls),
      )
    ).docs;
    const r = await importHandoffDocs(emptyState(), { docs: received, confirm: true }, now);
    expect(r).toMatchObject({ created: 1, ids: sender.ids });
    expect((await audit(r.state)).statuses[r.ids[0]!]).toBe("PASS");
    expect((await exportBrowserContext(r.state, r.ids)).text).toBe(
      (await exportBrowserContext(sender.state, sender.ids)).text,
    );
    expect(await importHandoffDocs(r.state, { docs: received, confirm: true }, now)).toMatchObject({
      created: 0,
      state: r.state,
    });
    await expect(importHandoffDocs(emptyState(), { docs: received }, now)).rejects.toThrow("409");
    const halted: CoreState = { ...emptyState(), halted: true };
    await expect(importHandoffDocs(halted, { docs: received, confirm: true }, now)).rejects.toThrow(
      "423",
    );
    await expect(
      importHandoffDocs(
        emptyState(),
        { docs: [...received, { ...received[0]!, content: "x".repeat(131073) }], confirm: true },
        now,
      ),
    ).rejects.toThrow("413");
    const json = await importHandoffDocs(
      emptyState(),
      { docs: [{ provider: "Claude", title: "chat.json", content: "# nie json" }], confirm: true },
      now,
    );
    expect(json.created).toBe(1);
  });
});
