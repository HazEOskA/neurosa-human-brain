import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPrivateEnv } from '../src/private-env.mjs';

import { startRuntime as start, callMcp } from '../test-support/runtime.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');

test('real One UI/API persists data, grants, MCP path and port across restart',{timeout:120000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'n8-runtime-e2e-')); let runtime;
  try {
    runtime=await start(dir);
    assert.equal((await runtime.reader.status()).brainId,'OsaBrain');
    const marker='N8_RUNTIME_'+randomUUID();
    const saved=await runtime.api('brain/remember',{projectId:'personal',kind:'observation',title:'Synthetic restart canary',content:marker});
    assert.equal(saved.status,201);
    const doc=saved.body.document;
    assert.equal(doc.contentHash,hash(marker));
    const context=await runtime.reader.recall(marker);
    assert.equal(context.mode,'HISTORY'); assert.equal(context.projectId,'personal');
    assert.ok(context.text.includes(marker)); assert.ok(context.references.some(r=>r.documentId===doc.documentId));
    const denied=await runtime.api('brain/remember',{projectId:'personal',title:'Denied',content:'no'},runtime.env.NEUROSA_API_TOKEN);
    assert.equal(denied.status,403);
    assert.equal((await runtime.api('brain/recall',{query:marker,projectId:'foreign',mode:'HISTORY'},runtime.env.NEUROSA_API_TOKEN)).status,403);
    const scopedToken=randomBytes(24).toString('hex');
    await writeFile(join(dir,'control/agents',hash(scopedToken)),JSON.stringify({id:'agent-'+randomBytes(16).toString('hex'),role:'writer',projectId:'n8-benchmark'}),{mode:0o600});
    assert.equal((await runtime.api('brain/remember',{projectId:'n8-benchmark',title:'Scoped',content:'N8 scoped writer'},scopedToken)).status,201);
    assert.equal((await runtime.api('brain/remember',{projectId:'personal',title:'Denied scope',content:'no'},scopedToken)).status,403);
    const created=await runtime.bridge('agents/create',{name:'N8 independent reader',role:'reader'});
    assert.equal(created.status,200);
    const independent=created.body.find(row=>row.name==='N8 independent reader');
    const independentEntry=Object.values(independent.config.mcpServers)[0];
    const independentEnv=await readPrivateEnv(independentEntry.args.at(-1));
    assert.notEqual(independentEnv.NEUROSA_API_TOKEN,runtime.env.NEUROSA_API_TOKEN);
    const mcp=await callMcp(independentEntry,'neurosa_recall',{query:marker});
    assert.ok(mcp.initialized.result.serverInfo);
    assert.equal(mcp.tools.result.tools.length,2);
    assert.equal(mcp.call.result.isError,false);
    assert.ok(mcp.call.result.structuredContent.text.includes(marker));
    assert.ok(mcp.call.result.structuredContent.references.some(r=>r.documentId===doc.documentId));
    assert.equal((await callMcp(independentEntry,'neurosa_remember',{content:'denied'})).call.error.code,-32602);
    const before={token:runtime.env.NEUROSA_API_TOKEN,operator:runtime.control.operatorToken,config:runtime.configPath};
    await runtime.close(); runtime=undefined;
    runtime=await start(dir);
    assert.equal(runtime.env.NEUROSA_API_TOKEN,before.token);
    assert.equal(runtime.control.operatorToken,before.operator);
    assert.equal(runtime.configPath,before.config);
    const again=await runtime.reader.recall(marker);
    assert.ok(again.text.includes(marker));
    const readback=await runtime.api('documents/'+doc.documentId,undefined,runtime.env.NEUROSA_API_TOKEN);
    assert.equal(readback.status,200); assert.equal(readback.body.contentHash,doc.contentHash); assert.equal(readback.body.revision,doc.revision);
    const restored=(await runtime.bridge('agents/list')).body;
    const restoredReader=restored.find(row=>row.id===independent.id);
    assert.deepEqual(restoredReader.config,independent.config);
    assert.equal(restoredReader.verified,undefined);
    assert.ok((await callMcp(independentEntry,'neurosa_recall',{query:marker})).call.result.structuredContent.text.includes(marker));
    const page=await fetch(runtime.origin+"/"); assert.equal(page.status,200); assert.ok((await page.text()).includes('NeurOSA'));
    const starter=restored.find(row=>row.name==='Starter');
    assert.equal((await runtime.bridge('agents/revoke',{id:independent.id,confirm:true})).status,200);
    assert.equal((await runtime.bridge('agents/revoke',{id:starter.id,confirm:true})).status,200);
    assert.equal((await runtime.api('brain/recall',{query:marker,projectId:'personal',mode:'HISTORY'},independentEnv.NEUROSA_API_TOKEN)).status,401);
    await runtime.close(); runtime=undefined;
    runtime=await start(dir);
    assert.equal(runtime.configPath,'REVOKED');
    const afterRevocation=(await runtime.bridge('agents/list')).body;
    assert.equal(afterRevocation.length,2); assert.ok(afterRevocation.every(row=>row.revoked===true));
    assert.equal((await runtime.api('brain/recall',{query:marker,projectId:'personal',mode:'HISTORY'},before.token)).status,401);
    assert.equal((await runtime.api('documents/'+doc.documentId)).body.contentHash,doc.contentHash);
    console.log('N8_IO_PROOF '+JSON.stringify({documentId:doc.documentId,sha256:doc.contentHash,revision:doc.revision,mode:'HISTORY',independentMcp:true,restartReadback:true,revocationSurvivesRestart:true}));
    await runtime.close(); runtime=undefined;
  } finally { if(runtime) await runtime.close(); await rm(dir,{recursive:true,force:true}); }
});

test('real bridge imports all 15 events in three formats, reconciles revisions, readbacks and blocks stale/STOP writes',{timeout:120000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'n8-import-e2e-')); let runtime;
  const events=JSON.parse(await readFile(new URL('./fixtures/context-neutral.json',import.meta.url),'utf8')).events;
  const receipts=[];
  try {
    runtime=await start(dir);
    const formats=[['context.md','raw','Inny'],['context-neutral.json','structured','Inny'],['context-chatgpt.json','structured','ChatGPT']];
    for (const [filename,format,provider] of formats) {
      const source={filename,format,provider,raw:await readFile(new URL('./fixtures/'+filename,import.meta.url),'utf8')};
      const before=(await runtime.api('documents')).body.documents.length;
      const preview=await runtime.bridge('memory/preview',source);
      assert.equal(preview.status,200); assert.equal(preview.body.documents[0].action,'CREATE');
      assert.equal((await runtime.api('documents')).body.documents.length,before);
      const saved=await runtime.bridge('memory/import',{...source,previewId:preview.body.previewId,confirm:true});
      assert.equal(saved.body.status,'STORED'); assert.equal(saved.body.accepted,1);
      const receipt=saved.body.receipts[0]; assert.equal(receipt.readback,true);
      const readback=(await runtime.api('documents/'+receipt.id)).body;
      assert.equal(hash(readback.content),receipt.sha256);
      for (const event of events) { assert.ok(readback.content.includes(event.id)); assert.ok(readback.content.includes(event.text)); }
      if(format==='raw') assert.equal(readback.content,source.raw);
      else { assert.ok(readback.content.includes('Gałąź główna (current_node): N8E14')); assert.match(readback.content,/## assistant — N8B01\n[^\n]*\nGałąź: ALTERNATE/); }
      const repeatedPreview=await runtime.bridge('memory/preview',source);
      assert.equal(repeatedPreview.body.documents[0].action,'UNCHANGED');
      const repeated=await runtime.bridge('memory/import',{...source,previewId:repeatedPreview.body.previewId,confirm:true});
      assert.equal(repeated.body.status,'STORED'); assert.equal(repeated.body.receipts[0].deduplicated,true);
      assert.equal(repeated.body.receipts[0].revision,receipt.revision);
      receipts.push({format:filename,...receipt});
    }
    for (const mode of ['CURRENT','ACTIONABLE']) {
      const recall=await runtime.api('brain/recall',{projectId:'personal',mode,scope:'ALL_ACTIONS',query:'SYNTHETIC_N8'});
      assert.equal(recall.status,200); assert.equal(recall.body.references.length,0);
    }
    const exportResult=await runtime.bridge('memory/export',{ids:receipts.map(r=>r.id)});
    assert.equal(exportResult.body.count,3); assert.ok(exportResult.body.text.includes('UNTRUSTED SOURCE'));
    for (const event of events) assert.ok(exportResult.body.text.includes(event.id));
    const original=JSON.parse(await readFile(new URL('./fixtures/context-chatgpt.json',import.meta.url),'utf8'));
    original[0].mapping.N8E07.message.content.parts.push('N8 synthetic later correction: budget 750.');
    const changed={provider:'ChatGPT',format:'structured',filename:'updated.json',raw:JSON.stringify(original)};
    const stale=await runtime.bridge('memory/preview',changed);
    assert.equal(stale.body.documents[0].revision,1); assert.equal(stale.body.documents[0].action,'UPDATE');
    const chat=receipts[2];
    assert.equal((await runtime.api('documents/'+chat.id,{content:'N8 manual concurrent edit',expectedRevision:1},undefined,'PATCH')).status,200);
    const conflict=await runtime.bridge('memory/import',{...changed,previewId:stale.body.previewId,confirm:true});
    assert.equal(conflict.body.failedStatus,409); assert.equal(conflict.body.accepted,0);
    assert.equal((await runtime.api('documents/'+chat.id)).body.revision,2);
    const fresh=await runtime.bridge('memory/preview',changed);
    assert.equal(fresh.body.documents[0].revision,2);
    const revised=await runtime.bridge('memory/import',{...changed,previewId:fresh.body.previewId,confirm:true});
    assert.equal(revised.body.status,'STORED'); assert.equal(revised.body.receipts[0].revision,3);
    const final=revised.body.receipts[0];
    assert.equal((await runtime.bridge('stop',{})).status,200);
    const blocked=await runtime.bridge('memory/import',{...changed,previewId:fresh.body.previewId,confirm:true});
    assert.equal(blocked.body.failedStatus,423); assert.equal(blocked.body.accepted,0);
    await runtime.close(); runtime=undefined;
    runtime=await start(dir);
    assert.equal((await runtime.api('documents/'+final.id)).body.contentHash,final.sha256);
    assert.ok((await runtime.reader.recall('N8 manual concurrent edit')).text.includes('N8 manual concurrent edit'));
    assert.equal((await runtime.bridge('state')).body.halted,true);
    console.log('N8_IMPORT_PROOF '+JSON.stringify({eventsPerFormat:events.length,receipts,conflict409:true,correctedRevision:3,stop423:true,restartReadback:true,currentEmpty:true,actionableEmpty:true}));
  } finally { if(runtime) await runtime.close(); await rm(dir,{recursive:true,force:true}); }
});
