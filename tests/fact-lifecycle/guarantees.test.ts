import { test } from "./fixture";
import { NeurosaIngest } from "@neurosa/ingest";
import { draft, both, onlyDraft } from "./scenarios";
import { setup, action, history, clean } from "./mode-fixture";

// The legacy request remains a positive control for the original exposure.
// All runs enforce the same absence assertions on the decision channel.
test("F01 exclusion and targeted query", async ({ lab }) => {
  const { exclude, control } = setup(lab);
  const client = lab.client();
  const query = "DemoFirm follow-up";
  onlyDraft((await client.recall(query, 12000, action)).text);
  exclude();
  onlyDraft((await client.recall(query)).text);
  both((await client.recall("DemoFirm", 12000, history)).text);
  const result = await client.recall(query, 12000, action);
  clean(result);
  expect(result.references).toHaveLength(0);
  control();
  expect((await client.recall("follow-up", 12000, action)).text).toContain("Firma kontrolna");
  console.info("F01", JSON.stringify(result));
});
test("F02 exclusion and limit one", async ({ lab }) => {
  const { exclude, control } = setup(lab);
  const client = lab.client();
  const options = { ...action, limit: 1 };
  onlyDraft((await client.recall("DemoFirm", 12000, options)).text);
  exclude();
  onlyDraft(lab.k.context("DemoFirm", 12000, 1).text);
  clean(await client.recall("DemoFirm", 12000, options));
  const d = control();
  const result = await client.recall("follow-up", 12000, options);
  clean(result);
  expect(result.references).toMatchObject([{ documentId: d.documentId, actionable: true }]);
  expect(result.text).toContain("Firma kontrolna");
  console.info("F02", JSON.stringify(result));
});
test("F03 exclusion after import", async ({ lab }) => {
  const { a, exclude, bind, control } = setup(lab);
  exclude();
  lab.k.update("chatgpt", a.documentId, { archived: true }, 1);
  const client = lab.client();
  await new NeurosaIngest(client).document("Stary plik", draft.content, {
    id: "legacy.md",
    type: "FILE",
    version: "1",
  });
  const copy = lab.db.listDocuments().find((d) => d.content === draft.content)!;
  expect(copy.documentId).not.toBe(a.documentId);
  both((await client.recall("DemoFirm")).text);
  clean(await client.recall("DemoFirm", 12000, action));
  bind("copy", copy.documentId);
  control();
  const result = await client.recall("follow-up", 12000, action);
  clean(result);
  expect(result.text).toContain("Firma kontrolna");
  expect(result.references).toHaveLength(1);
  both((await client.recall("DemoFirm", 12000, history)).text);
  console.info("F03", JSON.stringify(result));
});
