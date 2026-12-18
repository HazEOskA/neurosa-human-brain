import { test, open, temporary } from "./fixture";
import { action, history, current, setup, clean, c } from "./mode-fixture";
import { ban, draft, both, onlyDraft, control } from "./scenarios";
import { NeurosaConnect } from "@neurosa/connect";
import Database from "better-sqlite3";

test("legacy is explicitly informational", async ({ lab }) => {
  setup(lab).exclude();
  const result = await lab.client().recall("DemoFirm");
  expect(result).toMatchObject({ legacy: true, mode: "HISTORY" });
  both(result.text);
});
test("CURRENT reports a restriction even when query cannot retrieve decision", async ({ lab }) => {
  const { exclude } = setup(lab, true);
  const client = lab.client();
  const before = await client.recall("DemoFirm", 512, current);
  onlyDraft(before.text);
  expect(before.references).toMatchObject([{ actionable: false, core: true }]);
  exclude();
  for (const opts of [current, { ...current, subjectId: "DEMOFIRM" }]) {
    const result = await client.recall("DemoFirm", 512, opts);
    clean(result);
    expect(result.text).toContain("EXCLUDED");
    expect(result.restrictions).toMatchObject([
      { subjectId: "company:demofirm", scope: "OUTREACH" },
    ]);
  }
});
test("CURRENT only returns approved pins", async ({ lab }) => {
  const { exclude } = setup(lab, true);
  onlyDraft((await lab.client().recall("unrelated", 12000, current)).text);
  expect((await lab.client().recall("unrelated", 12000, action)).references).toEqual([]);
  exclude();
  clean(await lab.client().recall("unrelated", 12000, current));
});
test("HISTORY retains revisions, with no inherited permission", async ({ lab }) => {
  const { a } = setup(lab);
  lab.k.write("a", { ...ban, factKey: draft.factKey, expectedRevision: 1 });
  const client = lab.client();
  const result = await client.recall("DemoFirm", 12000, history);
  expect(result.references).toHaveLength(3);
  const old = await client.recall("DemoFirm", 12000, {
    ...history,
    sourceRevision: { documentId: a.documentId, revision: 1 },
  });
  onlyDraft(old.text);
  expect(old.references).toMatchObject([
    { actionable: false, sourceCurrent: false, eligibility: "REQUIRES_APPROVAL" },
  ]);
  clean(await client.recall("DemoFirm", 12000, action));
  await expect(
    client.recall("DemoFirm", 12000, {
      ...history,
      projectId: "unrelated",
      sourceRevision: { documentId: a.documentId, revision: 1 },
    }),
  ).rejects.toMatchObject({ status: 409 });
});
for (const state of ["CLOSED", "EXCLUDED", "SUPERSEDED"] as const)
  test(state + " excluded across paths", async ({ lab }) => {
    const { l, b, bind } = setup(lab, true);
    const change = { ...c, expectedRevision: 2 };
    if (state === "CLOSED") l.closeFact("draft", change);
    if (state === "EXCLUDED") l.excludeFact("draft", change);
    if (state === "SUPERSEDED") {
      bind("next", b.documentId);
      l.supersedeFact("draft", "next", change);
    }
    for (const includeCore of [true, false]) {
      const result = await lab
        .client()
        .request("brain/recall", "POST", { ...action, includeCore, query: "DemoFirm" });
      expect(JSON.stringify(result)).not.toContain(draft.content);
    }
    const context = await lab.client().recall("DemoFirm", 12000, history);
    expect(context.references).toContainEqual(
      expect.objectContaining({ status: state, actionable: false }),
    );
  });
test("unknown or unbound entries never support actions", async ({ lab }) => {
  const { l, b } = setup(lab);
  l.registerFact("company:demofirm", "unconfirmed", b.documentId, 1, c);
  lab.k.write("a", { title: "DemoFirm", content: "unbound", pinned: true });
  const result = await lab.client().recall("DemoFirm", 12000, action);
  onlyDraft(result.text);
  expect(result.text).not.toContain("unbound");
  expect(result.references).toHaveLength(1);
});
test("project and subject filter before FTS and core", async ({ lab }) => {
  const { control: add } = setup(lab, true);
  add();
  const client = lab.client();
  for (const options of [
    { ...action, projectId: "unknown" },
    { ...history, projectId: "another" },
    { ...action, subjectId: "no-match" },
  ]) {
    expect((await client.recall("DemoFirm", 12000, options)).references).toHaveLength(0);
  }
  const result = await client.recall("follow-up", 12000, { ...action, subjectId: "other" });
  clean(result);
  expect(result.text).toContain("Firma kontrolna");
});
test("limit follows filtering, including lexical fallback and many blocked hits", async ({
  lab,
}) => {
  const { exclude, control: add } = setup(lab, true);
  exclude();
  for (let i = 0; i < 24; i++)
    lab.k.write("a", { title: "follow-up", content: "follow-up klient", pinned: true });
  add();
  for (const query of ["follow", "follow-up firma kontrolna dodatkowe słowa"]) {
    const r = await lab.client().recall(query, 512, { ...action, limit: 1 });
    expect(r.text).toContain("Firma kontrolna");
    expect(r.text.length).toBeLessThanOrEqual(512);
    expect(r.references).toHaveLength(1);
    clean(r);
  }
});
test("HTTP raw recall and GET search use the same policy", async ({ lab }) => {
  const { exclude, control: add } = setup(lab, true);
  exclude();
  add();
  const client = lab.client();
  const raw = await client.request("brain/recall", "POST", {
    ...action,
    query: "follow",
    limit: 1,
    includeCore: false,
  });
  const get = await client.request(
    "documents?" + new URLSearchParams({ ...action, q: "follow", limit: "1" }).toString(),
  );
  for (const result of [raw, get]) {
    clean(result);
    expect(JSON.stringify(result)).toContain("Firma kontrolna");
    expect(result).toMatchObject({
      mode: "ACTIONABLE",
      references: [{ actionable: true, subjectId: "other" }],
    });
  }
});
test("session remembers policy and rechecks after exclusion", async ({ lab }) => {
  const { exclude, control: add } = setup(lab);
  const s = await lab.client().startSession("shared", "DemoFirm", "c1", 12000, action);
  onlyDraft(s.context.text);
  exclude();
  add();
  clean(await s.recall("follow-up"));
  expect(s.context.text).toContain("Firma kontrolna");
  await s.complete([]);
  await lab.client().runSession(
    "shared",
    "follow-up",
    (ctx) => {
      clean(ctx);
      expect(ctx.mode).toBe("ACTIONABLE");
      return Promise.resolve({ result: true, memories: [] });
    },
    "c2",
    action,
  );
});
test("channel scoped exclusion", async ({ lab }) => {
  const { l } = setup(lab);
  l.excludeSubject("DemoFirm", "EMAIL", c);
  clean(await lab.client().recall("DemoFirm", 12000, { ...action, scope: "EMAIL" }));
  onlyDraft((await lab.client().recall("DemoFirm", 12000, { ...action, scope: "CALL" })).text);
});
test("invalid inputs do not downgrade to legacy", async ({ lab }) => {
  setup(lab);
  for (const obj of [
    { mode: "wrong" },
    { mode: "ACTIONABLE", projectId: "shared" },
    { scope: "CALL" },
    { ...action, scope: "WRONG" },
    { ...action, projectId: "" },
    { ...action, sourceRevision: { documentId: "x", revision: 1 } },
    { ...current, sourceRevision: { documentId: "x", revision: 1 } },
  ]) {
    await expect(
      lab
        .client()
        .request("brain/recall", "POST", { ...obj, query: "DemoFirm", includeCore: true }),
    ).rejects.toMatchObject({ status: 400 });
  }
});
test("SDK refuses older responses without negotiated mode", async ({ lab }) => {
  const client = new NeurosaConnect({
    baseUrl: lab.url,
    token: lab.tokens.chatgpt,
    brainId: lab.brainId,
    provider: "osa",
    fetch: () =>
      Promise.resolve(
        Response.json({
          brainId: lab.brainId,
          text: control,
          ledgerValid: true,
          references: [],
          truncated: false,
          ledgerHead: "",
        }),
      ),
  });
  await expect(client.recall("follow", 12000, action)).rejects.toThrow(/mismatch/);
});
test("no fallback after projection corruption", () =>
  temporary(async (path) => {
    const lab = await open(path);
    const db = new Database(path);
    try {
      setup(lab).exclude();
      db.exec("DELETE FROM memory_subject_restrictions");
      await expect(lab.client().recall("DemoFirm", 12000, action)).rejects.toMatchObject({
        status: 409,
      });
    } finally {
      db.close();
      await lab.close();
    }
  }));
test("reopen database and verify action and history", () =>
  temporary(async (path) => {
    const first = await open(path);
    try {
      setup(first, true).exclude();
    } finally {
      await first.close();
    }
    const lab = await open(path);
    try {
      clean(await lab.client().recall("DemoFirm", 512, action));
      both((await lab.client().recall("DemoFirm", 12000, history)).text);
    } finally {
      await lab.close();
    }
  }));
test("POST policy cannot be silently ignored in URL", async ({ lab }) => {
  setup(lab);
  await expect(
    lab.client().request("brain/recall?mode=ACTIONABLE", "POST", { query: "DemoFirm" }),
  ).rejects.toMatchObject({ status: 400 });
});
test("invalid session policy creates no session", async ({ lab }) => {
  await expect(
    lab.client().startSession("shared", "DemoFirm", "invalid", 12000, { mode: "ACTIONABLE" }),
  ).rejects.toThrow();
  expect(lab.db.getSession("invalid")).toBeNull();
});
test("registered technical event cannot bypass source filter via short search", async ({ lab }) => {
  const { bind } = setup(lab);
  const doc = lab.k.write("a", {
    title: "Probe",
    content: JSON.stringify({ schema: "osa.memory_event.v1", kind: "CHAT_PROVENANCE" }),
    pinned: true,
  }).document;
  bind("probe", doc.documentId);
  for (const includeCore of [true, false]) {
    expect(
      await lab
        .client()
        .request("brain/recall", "POST", { ...action, includeCore, query: "Probe" }),
    ).toMatchObject({ references: [] });
  }
});
