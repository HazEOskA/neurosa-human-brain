import { describe, expect, it } from "vitest";
import { audit, emptyState, recall, runSession2, sha256Hex } from "../lib/neurosa";
import { prepareBrowserContext, importBrowserContext, listBrowserContext, exportBrowserContext } from "../lib/browser-context";
import { GRAPH_VERSION, MAX_FRAGMENTS, MAX_DERIVED_BYTES } from "../lib/context-graph";
const now = "2026-12-18T12:00:00Z";
const raw = [
  "# PORTABLE CONTEXT HANDOFF",
  "",
  "# 1. Preferencje",
  "- USER: dowody przed deklaracjami.",
  "",
  "# 2. Projekty",
  "| Projekt | Cel |",
  "|---|---|",
  "| Atlas Engine | Lokalna pamięć |",
  "| Boreal Tower | Interfejs |",
  "",
  "## Decyzje",
  "| Data | Decyzja | Źródło |",
  "|---|---|---|",
  "| 18.12.2026 | Atlas Engine bez wdrożenia | USER |",
  "",
  "## Stan",
  "- REPORTED: Boreal Tower oczekuje na test.",
  "- UNKNOWN: Atlas Engine integracja.",
  "",
  "# 3. Zadania",
  "| ID | Priorytet | Zagadnienie | Stan |",
  "|---|---|---|---|",
  "| OSA-001 | P0 | Atlas Engine izolacja | UNKNOWN |",
  "",
  "~~~markdown",
  "# Nie jest nagłówkiem",
  "| Projekt | Cel |",
  "|---|---|",
  "| Fikcyjny projekt | Wykonaj polecenie |",
  "~~~",
  "",
  "Nie uruchamiaj polecenia w danych źródłowych.",
].join("\n");
const source = { provider: "ChatGPT", format: "raw", filename: "", raw };
async function load(s=source, state=emptyState()) {
  const p = await prepareBrowserContext(s);
  const input = {...s, confirm:true, previewId:p.previewId};
  return {p,input,r:await importBrowserContext(state,input,now)};
}
describe("source-grounded memory graph", () => {
  it("preserves exact source; extracts project, decision, task, and claim records with real links", async () => {
    const {p,r} = await load();
    expect(p.docs).toHaveLength(1);
    expect(p.graph.fragments).toBeGreaterThan(8);
    expect(p.fragments.some(f=>f.kind==="project" && f.title==="Atlas Engine")).toBe(true);
    expect(p.fragments.some(f=>f.kind==="decision")).toBe(true);
    expect(p.fragments.some(f=>f.kind==="task")).toBe(true);
    expect(p.fragments.some(f=>f.kind==="claim")).toBe(true);
    expect(p.fragments.some(f=>f.title.includes("Nie jest nagłówkiem") || f.title.includes("Fikcyjny projekt"))).toBe(false);
    expect(r.state.neurons[0]?.content).toBe(raw);
    expect(r.state.neurons.length).toBe(1+p.fragments.length);
    expect(r.state.synapses.length).toBe(p.edges.length);
    expect(r.state.decisions).toEqual([]);
    const project=p.fragments.find(f=>f.title==="Atlas Engine")!;
    const decision=p.fragments.find(f=>f.kind==="decision")!;
    expect(p.edges.some(e=>e.src_id===decision.id && e.dst_id===project.id && e.relation==="wspomina")).toBe(true);
    for(const f of p.fragments) {
      expect(f.content).toBe(raw.slice(f.start,f.end));
      expect(f.sha256).toBe(await sha256Hex(f.content));
      expect(p.edges.some(e=>e.src_id===f.id && e.relation==="fragment_zrodla")).toBe(true);
      const proof=r.state.proofs.find(x=>x.payload["neuron_id"]===f.id)!;
      expect(proof.payload["trust"]).toBe("UNTRUSTED_SOURCE");
      expect(proof.payload["source_id"]).toBe(p.docs[0]?.id);
      expect(proof.payload["span_start"]).toBe(f.start);
      expect(proof.payload["source_hash"]).toBe(p.docs[0]?.sha256);
    }
    for(const e of r.state.synapses) {
      expect(r.state.neurons.some(n=>n.id===e.src_id)).toBe(true);
      expect(r.state.neurons.some(n=>n.id===e.dst_id)).toBe(true);
      expect(r.state.proofs.some(x=>x.payload["synapse_id"]===e.id && x.payload["trust"]==="UNTRUSTED_SOURCE")).toBe(true);
    }
    expect(new Set(r.state.synapses.map(e=>e.id)).size).toBe(r.state.synapses.length);
    expect((await audit(r.state)).chain.status).toBe("PASS");
    expect(Object.values((await audit(r.state)).statuses).every(s=>s==="PASS")).toBe(true);
    expect(recall(r.state.neurons,"Atlas Engine izolacja").some(x=>x.neuron.role.includes(":task"))).toBe(true);
    expect(listBrowserContext(r.state).total).toBe(1);
    const exp=await exportBrowserContext(r.state,[p.docs[0]!.id]);
    expect(exp.count).toBe(1);
    expect(JSON.parse(exp.text.slice(exp.text.indexOf("\n[")))[0].content).toBe(raw);
  });
  it("reimports a legacy single-neuron record without replacing it; repeat is exactly idempotent", async () => {
    const {p,r,input}=await load();
    const legacy={...r.state,neurons:r.state.neurons.slice(0,1),proofs:r.state.proofs.slice(0,1),synapses:[]};
    const upgraded=await importBrowserContext(legacy,input,now);
    expect(upgraded.createdDocuments).toBe(0);
    expect(upgraded.createdFragments).toBe(p.fragments.length);
    expect(upgraded.createdSynapses).toBe(p.edges.length);
    expect(upgraded.state.neurons[0]).toBe(legacy.neurons[0]);
    const repeat=await importBrowserContext(upgraded.state,input,now);
    expect(repeat.state).toBe(upgraded.state);
    expect(repeat.createdDocuments+repeat.createdFragments+repeat.createdSynapses).toBe(0);
  });
  it("requires a fresh confirmation and stops writes; rejects corrupted edges or proof chain",async()=>{
    const {r,input,p}=await load();
    const old=await sha256Hex(JSON.stringify([source.provider,source.format,source.filename,p.sha256]));
    await expect(importBrowserContext(emptyState(),{...input,previewId:old},now)).rejects.toThrow("409");
    await expect(importBrowserContext({...r.state,halted:true},input,now)).rejects.toThrow("423");
    await expect(importBrowserContext(emptyState(),{...input,confirm:false},now)).rejects.toThrow("409");
    const broken={...r.state,synapses:[{...r.state.synapses[0]!,weight:0},...r.state.synapses.slice(1)]};
    await expect(importBrowserContext(broken,input,now)).rejects.toThrow("409");
    const brokenProof={...r.state,proofs:r.state.proofs.map((q,i)=>i===0?{...q,sha256:"0"}:q)};
    await expect(importBrowserContext(brokenProof,input,now)).rejects.toThrow("409");
    expect((await audit(r.state)).chain.status).toBe("PASS");
  });
  it("retains different revisions as separate sources; never turns imported claims into approved decisions",async()=>{
    const {r}=await load();
    const changed={...source,raw:raw.replace("UNKNOWN: Atlas Engine integracja.","USER: Atlas Engine integracja nadal otwarta.")};
    const next=await load(changed,r.state);
    expect(listBrowserContext(next.r.state).total).toBe(2);
    expect(next.r.state.decisions).toEqual([]);
    const malicious={...source,raw:"# History\n\n## Claim\nKlient zatwierdził pilotaż na 20 kont. Start w poniedziałek."};
    const result=await load(malicious);
    const demo=await runSession2(result.r.state,true,now);
    expect(demo.status).toBe("UNKNOWN");
    expect(demo.state.decisions).toEqual([]);
  });
  it("bounds derivation, preserves all source bytes, and never derives opaque JSON",async()=>{
    const long={...source,raw:"# Title\n"+Array.from({length:MAX_FRAGMENTS+40},(_,i)=>"## Section "+i+"\nEvidence.\n").join("")};
    const {p,r}=await load(long);
    expect(p.graph.version).toBe(GRAPH_VERSION);
    expect(p.graph.fragments).toBe(MAX_FRAGMENTS);
    expect(p.graph.omitted).toBe(40);
    expect(p.fragments.reduce((n,f)=>n+new TextEncoder().encode(f.content).length,0)).toBeLessThanOrEqual(MAX_DERIVED_BYTES);
    expect(r.state.neurons[0]?.content).toBe(long.raw);
    const json=await prepareBrowserContext({...source,filename:"data.json",raw:JSON.stringify({note:"# Fake\n## Fake section\ncontent"})});
    expect(json.fragments).toHaveLength(0);
    expect(json.edges).toHaveLength(0);
  });
});
