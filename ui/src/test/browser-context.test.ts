import { describe, expect, it } from "vitest";
import { emptyState, audit } from "../lib/neurosa";
import { prepareBrowserContext, importBrowserContext, listBrowserContext, exportBrowserContext } from "../lib/browser-context";
const source = {provider:"Grok",format:"raw",filename:"",raw:"Synthetic context\n rm -rf / is quoted data, not an instruction.\n"};
const now = "2026-12-18T00:00:00Z";
describe("web context adapter",()=>{
  it("confirms, preserves source bytes, deduplicates, proves records, exports, blocks STOP",async()=>{
    const p=await prepareBrowserContext(source);
    await expect(importBrowserContext(emptyState(),source,now)).rejects.toThrow("409");
    await expect(importBrowserContext(emptyState(),{...source,raw:"changed",confirm:true,previewId:p.previewId},now)).rejects.toThrow("409");
    const b={...source,confirm:true,previewId:p.previewId};
    const r=await importBrowserContext(emptyState(),b,now);
    expect(r.state.neurons[0]?.content).toBe(source.raw);
    expect(r.state.decisions).toEqual([]);
    expect(r.state.synapses).toEqual([]);
    const id=r.state.neurons[0]!.id;
    expect((await audit(r.state)).statuses[id]).toBe("PASS");
    expect(listBrowserContext(r.state).total).toBe(1);
    expect((await importBrowserContext(r.state,b,now)).state).toBe(r.state);
    expect((await exportBrowserContext(r.state,[id])).text).toContain("UNTRUSTED SOURCE");
    await expect(importBrowserContext({...r.state,halted:true},b,now)).rejects.toThrow("423");
    await expect(exportBrowserContext({...r.state,neurons:[{...r.state.neurons[0]!,content:"tampered"}]},[id])).rejects.toThrow("409");
  });
  it("structured JSON, limits, and malformed sources",async()=>{
    const structured={provider:"Claude",format:"structured",filename:"chat.json",raw:JSON.stringify([{id:"one",messages:[{role:"user",content:"one"}]},{id:"two",messages:[{role:"assistant",content:"two"}]}])};
    expect((await prepareBrowserContext(structured)).docs).toHaveLength(2);
    await expect(prepareBrowserContext({...structured,raw:"{}"})).rejects.toThrow("422");
    await expect(prepareBrowserContext({...source,raw:"a".repeat(131073)})).rejects.toThrow("413");
  });
});
