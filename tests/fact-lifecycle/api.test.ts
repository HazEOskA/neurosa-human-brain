import { test, type Lab } from "./fixture";
import { pair, draft, ban, both, onlyDraft } from "./scenarios";
import { z } from "zod";
async function post(lab: Lab, path: string, data: unknown, status = 200) {
  const response = await fetch(lab.url + "/api/v1/brain/" + path, {
    method: "POST",
    headers: {
      authorization: "Bearer " + lab.tokens.chatgpt,
      "content-type": "application/json",
      "x-neurosa-brain-id": lab.brainId,
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(3000),
  });
  const body: unknown = await response.json();
  console.info(path, response.status, JSON.stringify(body));
  expect(response.status).toBe(status);
  return body;
}
async function core(lab: Lab, extra: object = {}) {
  return z
    .object({
      text: z.string(),
      ledgerValid: z.literal(true),
      references: z.array(
        z.object({ documentId: z.string(), revision: z.number(), sourceCurrent: z.boolean() }),
      ),
    })
    .parse(await post(lab, "recall", { query: "DemoFirm", includeCore: true, ...extra }));
}
test("C01 remember", async ({ lab }) => {
  for (const data of [draft, ban])
    expect(await post(lab, "remember", data, 201)).toMatchObject({
      document: { revision: 1, content: data.content },
    });
  both((await core(lab)).text);
});
test("C02 raw", async ({ lab }) => {
  const { a, b } = pair(lab);
  const result = z
    .object({ memories: z.array(z.object({ document: z.object({ documentId: z.string() }) })) })
    .parse(await post(lab, "recall", { query: "DemoFirm", includeCore: false }));
  expect(result.memories.map((m) => m.document.documentId).sort()).toEqual(
    [a.documentId, b.documentId].sort(),
  );
});
test("C03 core", async ({ lab }) => {
  pair(lab);
  const c = await core(lab);
  both(c.text);
  expect(c.references.map((r) => r.sourceCurrent)).toEqual([true, true]);
});
test("C04 limit", async ({ lab }) => {
  pair(lab);
  onlyDraft((await core(lab, { limit: 1 })).text);
});
test("C05 explicit revision", async ({ lab }) => {
  const { documentId } = lab.k.write("chatgpt", draft).document;
  lab.k.write("chatgpt", { ...ban, expectedRevision: 1, factKey: draft.factKey });
  const c = await core(lab, { sourceRevision: { documentId, revision: 1 } });
  onlyDraft(c.text);
  expect(c.references).toEqual([{ documentId, revision: 1, sourceCurrent: false }]);
});
test("C06 strict status", async ({ lab }) => {
  await post(lab, "remember", ban, 201);
  await post(lab, "remember", { ...draft, status: "EXCLUDED" }, 400);
  expect(lab.db.listDocuments()).toHaveLength(1);
});
