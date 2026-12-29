import { randomUUID } from "node:crypto";
import { BrainApiServer, type BrainApiCredential } from "@neurosa/brain-api";
import { compileSource } from "@neurosa/compiler";
import {
  GhostReadError,
  probeBrainMemory,
  readBrainMemory,
  readFailure,
  snapshotView,
} from "@neurosa/ghost-ui";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";
import { SharedKnowledge } from "@neurosa/workspace/knowledge";
import { afterEach, beforeEach, expect, test } from "vitest";
import { stillReadable } from "../../packages/neurosa-ghost-ui/src/read";
import { STRINGS } from "../../packages/neurosa-ghost-ui/src/strings";

const reader = (agentId: string, projectId?: string): BrainApiCredential => ({
  agentId,
  token: randomUUID(),
  scopes: ["brain:read", "memory:read"],
  projectAccess: projectId === undefined ? [] : [{ projectId, read: true, write: false }],
});
const a = reader("a", "A");
const b = reader("b", "B");
const none = reader("none");
const unscoped = { ...reader("legacy"), projectAccess: "legacy-all" as const };

let db: SqliteRuntimeRepository;
let runtime: NeurosaRuntime;
let api: BrainApiServer;
let base: string;
let methods: string[];

beforeEach(async () => {
  db = new SqliteRuntimeRepository(":memory:");
  runtime = new NeurosaRuntime(db);
  runtime.load(
    compileSource("brain Ghost { region R { neuron N { threshold: 0.5 } } }", "g.nsa").ir,
  );
  const knowledge = new SharedKnowledge(db, "Ghost");
  const write = (title: string, content: string, projectId: string) =>
    knowledge.write("seed", { title, content, projectId, path: `${projectId}/${title}.md` });
  write("Cel", "treść A #plan", "A");
  write("Decyzja", "zobacz [[Cel]]", "A");
  write("Obcy", "SECRET_B", "B");
  api = new BrainApiServer(runtime, db, { credentials: [a, b, none, unscoped] });
  base = (await api.start({ host: "127.0.0.1", port: 0 })).url + "/api/v1/";
  methods = [];
});
afterEach(async () => {
  await api.close();
  runtime.close();
});

const get = (credential: BrainApiCredential) => async (path: string) => {
  methods.push("GET");
  const response = await fetch(base + path, {
    headers: { authorization: "Bearer " + credential.token },
  });
  if (!response.ok) throw readFailure(response.status);
  return response.json() as Promise<unknown>;
};
const read = (credential: BrainApiCredential, projectId: string | null = null) =>
  readBrainMemory(get(credential), projectId);

test("reads only the granted project and writes nothing", async () => {
  const documents = db.listDocuments();
  const events = runtime.listEvents().length;
  const snapshot = await read(a, "A");
  expect(snapshot.documents.map((d) => d.title).sort()).toEqual(["Cel", "Decyzja"]);
  expect(JSON.stringify(snapshot)).not.toContain("SECRET_B");
  expect(JSON.stringify(snapshot)).not.toContain(a.token);
  expect((await read(b)).documents.map((d) => d.title)).toEqual(["Obcy"]);

  const view = snapshotView(snapshot, STRINGS.pl);
  expect(view.memories).toHaveLength(2);
  expect(view.edges).toHaveLength(1);

  expect(new Set(methods)).toEqual(new Set(["GET"]));
  expect(db.listDocuments()).toEqual(documents);
  expect(runtime.listEvents()).toHaveLength(events);
  expect(runtime.verifyLedger().valid).toBe(true);
});

test.each([
  ["foreign project", a, "B", "HTTP_403"],
  ["no grants", none, "A", "HTTP_403"],
  ["unrestricted token", unscoped, "A", "UNSCOPED_TOKEN"],
  ["unknown token", reader("x", "A"), "A", "HTTP_401"],
] as const)("blocks: %s", async (_, credential, project, code) => {
  const error = await read(credential, project).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(GhostReadError);
  expect(error).toMatchObject({ state: "blocked", code });
});

test("the probe notices withdrawn access while brain:read still works", async () => {
  const before = await read(a, "A");
  expect((await probeBrainMemory(get(a), "A")).documentIds).toHaveLength(2);
  const restart = async (changed: Partial<BrainApiCredential>) => {
    await api.close();
    api = new BrainApiServer(runtime, db, { credentials: [{ ...a, ...changed }] });
    base = (await api.start({ host: "127.0.0.1", port: 0 })).url + "/api/v1/";
    await get(a)("brain/status");
  };
  const denied = { state: "blocked", code: "HTTP_403" };

  await restart({ projectAccess: [] });
  await expect(probeBrainMemory(get(a), "A")).rejects.toMatchObject(denied);
  await expect(probeBrainMemory(get(a))).rejects.toMatchObject(denied);

  await restart({ projectAccess: [{ projectId: "B", read: true, write: false }] });
  await expect(probeBrainMemory(get(a), "A")).rejects.toMatchObject(denied);
  const { memories } = snapshotView(before, STRINGS.pl);
  expect(stillReadable(await probeBrainMemory(get(a)), memories)).toBe(false);

  await restart({ scopes: ["brain:read"] });
  await expect(probeBrainMemory(get(a), "A")).rejects.toMatchObject(denied);
  await expect(probeBrainMemory(get(a))).rejects.toMatchObject(denied);
});
