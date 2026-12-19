import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
// Only called before starting the private demo, never against a running server.
export async function seedDemo(dir, manifest, tsImport) {
  const dbPath = join(dir, "demo.db");
  await writeFile(dbPath, "", { flag: "wx", mode: 0o600 });
  const load = (name) => tsImport("./packages/neurosa-" + name + "/src/index.ts", manifest.href);
  const { SqliteRuntimeRepository } = await load("storage");
  const { NeurosaRuntime } = await load("runtime");
  const { compileSource } = await load("compiler");
  const { SharedKnowledge } = await tsImport(
    "./packages/neurosa-workspace/src/knowledge.ts",
    manifest.href,
  );
  const program = compileSource(
    await readFile(new URL("examples/minimal-brain/brain.nsa", manifest), "utf8"),
    "examples/minimal-brain/brain.nsa",
  ).ir;
  const db = new SqliteRuntimeRepository(dbPath);
  const runtime = new NeurosaRuntime(db);
  try {
    runtime.load(program);
    const memory = new SharedKnowledge(db, program.brainId);
    const { document } = memory.write("demo-seeder", {
      projectId: "demo-a",
      title: "NeurOSA demo",
      content: "Synthetic demo only. NEUROSA_DEMO_CANARY_20261218",
      kind: "fact",
      factKey: "starter-demo",
      pinned: true,
    });
    const ledger = memory.lifecycle("demo-a");
    const review = {
      actorId: "demo-reviewer",
      reason: "Synthetic marker in fresh test database only",
      expectedRevision: 0,
    };
    ledger.registerSubject("project:starter", "PROJECT", "Starter demo", review);
    ledger.registerFact(
      "project:starter",
      "starter-fact",
      document.documentId,
      document.revision,
      review,
    );
    ledger.openFact("starter-fact", { ...review, expectedRevision: 1 });
  } finally {
    runtime.close();
  }
}
