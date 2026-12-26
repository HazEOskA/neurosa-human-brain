import { run, storageReady, isBlockedError } from "./neurosa-store";
import type { HandoffDoc } from "./qr-handoff";
import { prepareBrowserContext, importBrowserContext, listBrowserContext, exportBrowserContext, handoffDocs, importHandoffDocs } from "./browser-context";

export async function browserRequest(op: string, data: object): Promise<unknown> {
  const s = await storageReady();
  if (s.phase !== "ready") throw Error("503");
  try {
    if (op === "state") return run(async state => ({state, halted:state.halted,epoch:0}));
    if (op === "memory/preview") {
      const p = await prepareBrowserContext(data);
      return {sha256:p.sha256, previewId:p.previewId, documents:p.documents, graph:p.graph};
    }
    if (op === "memory/import") {
      const {status,accepted,total,createdDocuments,createdFragments,createdSynapses,graph,ids} = await run((state,now) => importBrowserContext(state,data,now));
      return {status,accepted,total,createdDocuments,createdFragments,createdSynapses,graph,ids};
    }
    if (op === "memory/list") {
      const {total,documents} = await run(async state=>({state,...listBrowserContext(state)}));
      return {total,documents};
    }
    if (op === "memory/export") {
      const {text,count} = await run(async state=>({state,...await exportBrowserContext(state,(data as {ids?: unknown}).ids)}));
      return {text,count};
    }
    if (op === "memory/handoff") {
      const {docs} = await run(async state=>({state,docs:await handoffDocs(state,(data as {ids?: unknown}).ids)}));
      return {docs};
    }
    if (op === "memory/receive") {
      const {created,ids} = await run((state,now) => importHandoffDocs(state,data as {docs: HandoffDoc[]; confirm?: boolean},now));
      return {created,ids};
    }
    throw Error("404");
  } catch(e) { if (isBlockedError(e)) throw Error("423"); throw e; }
}
