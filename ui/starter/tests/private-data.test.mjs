import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { personalDirectory, stateDirectory, openPersonal, openRuntimeState } from "../private-data.mjs";

test("explicit data/state paths are independent and require absolute paths",()=>{
  assert.equal(personalDirectory({ NEUROSA_DATA_DIR:join(tmpdir(),"n8-data") }),join(tmpdir(),"n8-data"));
  assert.equal(stateDirectory({ NEUROSA_STATE_DIR:join(tmpdir(),"n8-state") }),join(tmpdir(),"n8-state"));
  assert.throws(()=>personalDirectory({NEUROSA_DATA_DIR:"relative"}));
  assert.throws(()=>stateDirectory({NEUROSA_STATE_DIR:"relative"}));
});
test("restart retains operator token/port, private client/grant dirs and database binding",async()=>{
  const root=await mkdtemp(join(tmpdir(),"n8-state-test-"));
  try {
    const data=await openPersonal(join(root,"data"));
    const first=await openRuntimeState(join(root,"control"),data.path,{port:18644});
    const token=first.operatorToken;
    await rm(data.lock,{recursive:true});
    const reopened=await openPersonal(join(root,"data"));
    const second=await openRuntimeState(join(root,"control"),reopened.path);
    assert.equal(second.operatorToken,token); assert.equal(second.apiPort,18644);
    assert.equal((await readFile(join(root,"control/runtime.json"),"utf8")).includes(token),true);
    await assert.rejects(openRuntimeState(join(root,"control"),reopened.path,{port:18645}));
    await assert.rejects(openRuntimeState(join(root,"control"),join(root,"different.db")));
    await assert.rejects(openPersonal(join(root,"data")),/locked/);
  } finally { await rm(root,{recursive:true,force:true}); }
});
