import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { open, temporary, test, type Lab } from "./fixture";
import { draft } from "./scenarios";
const c = { actorId: "operator", reason: "review", expectedRevision: 0 };
function setup(lab: Lab) {
  const l = lab.k.lifecycle("shared");
  l.registerSubject("x", "COMPANY", "x", c);
  const doc = lab.k.write("a", draft).document;
  l.registerFact("x", "f", doc.documentId, 1, c);
  return l;
}
test(
  "D08 competing processes exclude and open same revision",
  () =>
    temporary(async (path) => {
      const lab = await open(path);
      try {
        const l = setup(lab);
        const worker = `
import {SqliteRuntimeRepository} from "@neurosa/storage"
import {SharedKnowledge} from "@neurosa/workspace/knowledge"
const [path,action]=process.argv.slice(1)
const db=new SqliteRuntimeRepository(path)
try{
const l=new SharedKnowledge(db,"Lifecycle").lifecycle("shared")
l[action]("f",{actorId:action,reason:"race",expectedRevision:1})
console.log("accepted")
}catch(e){if(e.status!==409)throw e;console.log("conflict")}finally{db.close()}`;
        const results = await Promise.all(
          ["excludeFact", "openFact"].map((action) =>
            promisify(execFile)(
              process.execPath,
              ["--import", "tsx", "--input-type=module", "-e", worker, path, action],
              { timeout: 10000 },
            ),
          ),
        );
        expect(results.map((r) => r.stdout.trim()).sort()).toEqual(["accepted", "conflict"]);
        expect(l.getFactLifecycle("f")?.revision).toBe(2);
        expect(l.verifyLifecycleConsistency()).toBe("PASS");
      } finally {
        await lab.close();
      }
    }),
  20000,
);
test("stale revision", ({ lab }) => {
  const l = setup(lab);
  l.openFact("f", { ...c, expectedRevision: 1 });
  expect(() => l.closeFact("f", { ...c, expectedRevision: 1 })).toThrow(/revision conflict/);
});
test("repeat exclusion leaves one event", ({ lab }) => {
  const l = setup(lab);
  l.excludeSubject("x", "CALL", c);
  expect(() => l.excludeSubject("x", "CALL", c)).toThrow();
  expect(lab.db.listEvents().filter((e) => e.eventType === "SUBJECT_EXCLUDED")).toHaveLength(1);
});
test("duplicate registration leaves ledger unchanged", ({ lab }) => {
  const l = setup(lab);
  const before = lab.db.listEvents();
  expect(() => l.registerSubject("x", "COMPANY", "x", c)).toThrow();
  expect(lab.db.listEvents()).toEqual(before);
});
test("separate projects cannot claim evidence", ({ lab }) => {
  setup(lab);
  const l = lab.k.lifecycle("other");
  l.registerSubject("x", "COMPANY", "x", c);
  expect(() => l.registerFact("x", "f", lab.db.listDocuments()[0]!.documentId, 1, c)).toThrow(
    /evidence/,
  );
});
test("unchanged receipt on replay", ({ lab }) => {
  const l = setup(lab);
  l.excludeSubject("x", "EMAIL", c);
  const input = { title: "example", content: "again", idempotencyKey: "key" };
  lab.k.write("a", input);
  expect(lab.k.write("a", input).deduplicated).toBe(true);
  expect(l.resolveActionEligibility("x", "EMAIL")).toBe("DENIED");
});
