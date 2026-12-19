import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { prepareMemory, memoryBridge, MAX_DOCUMENT_BYTES } from "../memory-bridge.mjs";
const h = (s) => createHash("sha256").update(s).digest("hex");
const base = { provider: "Grok", format: "raw", raw: "Synthetic history", filename: "" };
const parser = (v, p) => v.map(x => ({ id:x.id, title:x.title, content:p+":"+x.content }));
const reject = (status) => (e) => e.status === status;

test("raw, JSON, structured preview and stable source identity", () => {
  const p = prepareMemory(base, parser);
  assert.equal(p.docs[0].content, base.raw);
  assert.equal(p.docs[0].source.version, h(base.raw));
  assert.deepEqual(p, prepareMemory(base, parser));
  assert.notEqual(p.previewId, prepareMemory({ ...base, provider:"Gemini" }, parser).previewId);
  assert.throws(() => prepareMemory({ ...base, filename:"broken.json" }, parser), reject(422));
  assert.throws(() => prepareMemory({ ...base, raw: "a".repeat(MAX_DOCUMENT_BYTES+1) }, parser), reject(413));
  assert.throws(() => prepareMemory({ ...base, raw:"  " }, parser), reject(400));
  const structured = { ...base, provider:"ChatGPT", format:"structured", raw:JSON.stringify([{id:"1",title:"A",content:"x"}]) };
  assert.equal(prepareMemory(structured, parser).docs[0].content, "ChatGPT:x");
  assert.throws(() => prepareMemory({...structured,raw:JSON.stringify([{id:"1",title:"A",content:"x"},{id:"1",title:"B",content:"y"}])}, parser), reject(422));
});

test("import requires confirmation, preview binding, STOP, and bounded export", async () => {
  let halted = false, writes = 0;
  const stored = new Map();
  const api = async (path, body) => {
    if(path.startsWith("brain/source?")) {
      const q = new URLSearchParams(path.slice(path.indexOf("?")+1)), d = stored.get(q.get("id"));
      return { projectId:"personal", source:{type:q.get("type"),id:q.get("id")}, documentId:d?.documentId??null,revision:d?.revision??0,contentHash:d?.contentHash??null };
    }
    if(path === "documents") return { documents:[...stored.values()] };
    if(path.startsWith("documents/")) return stored.get(decodeURIComponent(path.slice(10)));
    assert.equal(path,"brain/observe");
    assert.equal(body.projectId,"personal"); assert.equal(body.kind,"observation");
    assert.equal(body.expectedRevision,stored.get(body.source.id)?.revision??0);
    assert.equal(body.expectedSourceDocumentId,stored.get(body.source.id)?.documentId??null);
    writes++;
    const id = body.source.id;
    const doc = { documentId:id, revision:1, title:body.title, content:body.content, sourceType:"FILE_IMPORT", contentHash:body.source.version, archived:false, deletedAt:null };
    stored.set(id,doc);
    return { status:"ZAPAMIĘTANO", document:doc };
  };
  const bridge = memoryBridge({ api, state:async()=>({halted}), projectId:"personal", personal:true, parser });
  const p = await bridge("preview",base);
  assert.equal(writes,0);
  await assert.rejects(bridge("import",{...base,previewId:p.previewId}), reject(409));
  await assert.rejects(bridge("import",{...base,provider:"Gemini",previewId:p.previewId,confirm:true}), reject(409));
  halted=true;
  assert.equal((await bridge("import",{...base,previewId:p.previewId,confirm:true})).failedStatus,423);
  assert.equal(writes,0);
  halted=false;
  const result=await bridge("import",{...base,previewId:p.previewId,confirm:true});
  assert.equal(result.status,"STORED"); assert.equal(writes,1);
  assert.equal(result.receipts[0].readback,true);
  const repeated=await bridge("import",{...base,previewId:p.previewId,confirm:true});
  assert.equal(repeated.status,"STORED"); assert.equal(repeated.receipts[0].deduplicated,true); assert.equal(writes,1);
  const list=await bridge("list",{}); assert.equal(list.total,1);
  const out=await bridge("export",{ids:[result.receipts[0].id]}); assert.equal(out.count,1); assert.ok(out.text.includes(base.raw)); assert.ok(out.text.includes("UNTRUSTED SOURCE"));
  await assert.rejects(bridge("export",{ids:["foreign"]}), reject(403));
  const demo = memoryBridge({api,state:async()=>({halted:false}),projectId:"demo-a",personal:false,parser});
  await assert.rejects(demo("preview",base),reject(409));
});

test("changed source requires a fresh revision-bound preview and verified canonical readback", async () => {
  let doc, writes=0, corrupt=false;
  const api=async(path,body)=>{
    if(path.startsWith("brain/source?")) { const q=new URLSearchParams(path.split("?")[1]); return { projectId:"personal",source:{type:"CHAT_EXPORT",id:q.get("id")},documentId:doc?.documentId??null,revision:doc?.revision??0,contentHash:doc?.contentHash??null }; }
    if(path.startsWith("documents/")) return corrupt ? {...doc,content:"Corrupted readback"} : doc;
    assert.equal(path,"brain/observe");
    assert.equal(body.expectedRevision,doc?.revision??0);
    assert.equal(body.expectedSourceDocumentId,doc?.documentId??null);
    writes++;
    doc={documentId:"source-doc",revision:(doc?.revision??0)+1,title:body.title,content:body.content,contentHash:body.source.version,sourceType:"FILE_IMPORT",archived:false,deletedAt:null};
    return {status:"ZAPAMIĘTANO",document:doc};
  };
  const bridge=memoryBridge({api,state:async()=>({halted:false}),projectId:"personal",personal:true,parser});
  const source=(content)=>({...base,format:"structured",raw:JSON.stringify([{id:"stable-conversation",title:"Budget",content}])});
  const first=source("Budget 1000"), changed=source("Budget corrected to 800"), concurrent=source("Concurrent correction 750");
  const p1=await bridge("preview",first); assert.equal(p1.documents[0].action,"CREATE");
  assert.equal((await bridge("import",{...first,previewId:p1.previewId,confirm:true})).status,"STORED");
  const stale=await bridge("preview",changed); assert.equal(stale.documents[0].revision,1);
  const p2=await bridge("preview",concurrent);
  assert.equal((await bridge("import",{...concurrent,previewId:p2.previewId,confirm:true})).status,"STORED");
  const rejected=await bridge("import",{...changed,previewId:stale.previewId,confirm:true});
  assert.equal(rejected.failedStatus,409); assert.equal(rejected.accepted,0); assert.equal(writes,2);
  const fresh=await bridge("preview",changed); assert.equal(fresh.documents[0].revision,2); assert.notEqual(fresh.previewId,stale.previewId);
  assert.equal((await bridge("import",{...changed,previewId:fresh.previewId,confirm:true})).receipts[0].revision,3);
  const corruptInput=source("Fourth correction");
  const p3=await bridge("preview",corruptInput); corrupt=true;
  const unverified=await bridge("import",{...corruptInput,previewId:p3.previewId,confirm:true});
  assert.equal(unverified.status,"PARTIAL"); assert.equal(unverified.accepted,0); assert.equal(unverified.failedStatus,409);
});
