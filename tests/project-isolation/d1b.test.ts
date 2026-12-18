import { randomUUID } from "node:crypto";
import { BrainApiServer, parseCredentials, type BrainApiCredential } from "@neurosa/brain-api";
import { compileSource } from "@neurosa/compiler";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";
import { SharedKnowledge } from "@neurosa/workspace/knowledge";
import { test, expect } from "vitest";

const token = randomUUID();
const actor = { agentId: "synthetic", token, scopes: ["admin"] } as const;
const read = { projectId: "A", read: true, write: false };
const write = { projectId: "B", read: false, write: true };
const scoped = { ...actor, projectAccess: [read, write] };
const ir = compileSource(
  "brain Grants { region R { neuron N { threshold: 0.5 } } }",
  "grants.nsa",
).ir;
for (const [name, value] of Object.entries({
  duplicate: [read, read],
  wildcard: [{ ...read, projectId: "*" }],
  blank: [{ ...read, projectId: " " }],
  malformed: [{ ...read, read: "false" }],
  typo: [{ ...read, extra: true }],
  unknownMode: "all",
  null: null,
})) {
  test("reject invalid grants / " + name, () => {
    expect(() => parseCredentials([{ ...actor, projectAccess: value }])).toThrow();
  });
}
test("credential configuration is snapshotted", () => {
  const grant = { ...read };
  const result = parseCredentials([{ ...actor, projectAccess: [grant] }]);
  grant.write = true;
  expect(result[0]!.projectAccess).toEqual([read]);
});
test("duplicate identity rejected", () => {
  expect(() => parseCredentials([actor, { ...actor, token: randomUUID() }])).toThrow();
  expect(() => parseCredentials([actor, { ...actor, agentId: "second" }])).toThrow();
});

async function check(
  credential: BrainApiCredential,
  path: string,
  body: unknown,
  status: number,
  method = body ? "POST" : "GET",
) {
  const db = new SqliteRuntimeRepository(":memory:");
  const runtime = new NeurosaRuntime(db);
  runtime.load(ir);
  const k = new SharedKnowledge(db, "Grants");
  const d = k.write("other", {
    title: "HiddenTitle",
    content: "HiddenBody",
    projectId: "C",
    path: "other.md",
  }).document;
  k.startSession(actor.agentId, "old", "C", "other");
  const before = runtime.listEvents().length;
  const api = new BrainApiServer(runtime, db, { credentials: [credential] });
  try {
    const { url } = await api.start({ host: "127.0.0.1", port: 0 });
    const response = await fetch(url + "/api/v1/" + path.replace("{id}", d.documentId), {
      method,
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(3000),
    });
    const text = await response.text();
    expect(response.status, text).toBe(status);
    expect(text).not.toContain("HiddenBody");
    if (status === 403) {
      expect(JSON.parse(text)).toMatchObject({ code: "BRAK_UPRAWNIEŃ" });
      expect(runtime.listEvents()).toHaveLength(before);
      expect(db.listDocuments()).toEqual([d]);
      expect(db.getSession("old")?.status).toBe("OPEN");
    }
    expect(runtime.verifyLedger().valid).toBe(true);
  } finally {
    await api.close();
    runtime.close();
  }
}
const input = { title: "Demo", content: "Demo", projectId: "B" };
const query = { query: "Demo", mode: "CURRENT", projectId: "A" };
test("admin without grants denied", () => check(actor, "brain/recall", query, 403));
test("empty grants deny writes", () =>
  check({ ...actor, projectAccess: [] }, "brain/remember", input, 403));
test("read grant allows history", () =>
  check(scoped, "brain/recall", { ...query, mode: "HISTORY" }, 200));
test("read grant denies write", () =>
  check(scoped, "brain/remember", { ...input, projectId: "A" }, 403));
test("write grant allows observe", () => check(scoped, "brain/observe", input, 201));
test("write grant denies read", () =>
  check(scoped, "brain/recall", { ...query, projectId: "B" }, 403));
test("global scope still required", () =>
  check({ ...scoped, scopes: ["memory:read"] }, "brain/remember", input, 403));
test("missing project never implies shared", () =>
  check(
    { ...actor, projectAccess: [{ ...write, projectId: "shared" }] },
    "brain/remember",
    { title: "x", content: "x" },
    403,
  ));
test("custom path deferred", () =>
  check(scoped, "brain/remember", { ...input, path: "other.md" }, 403));
test("project search allowed", () =>
  check(scoped, "documents?mode=CURRENT&projectId=A&q=Demo", null, 200));
test("project search denied", () =>
  check(scoped, "documents?mode=CURRENT&projectId=B&q=Demo", null, 403));
test("actionable follows grants", () =>
  check(
    scoped,
    "brain/recall",
    { ...query, mode: "ACTIONABLE", scope: "CALL", projectId: "C" },
    403,
  ));
test("old session read checked", () => check(scoped, "sessions/old", null, 403));
test("old session completion checked", () =>
  check(scoped, "sessions/old/complete", { entries: [] }, 403));
test("session creation checked", () =>
  check(scoped, "sessions", { sessionId: "new", projectId: "C", provider: "test" }, 403));
for (const method of ["GET", "PATCH", "DELETE"])
  test("document by ID deferred / " + method, () =>
    check(scoped, "documents/{id}", null, 403, method),
  );
