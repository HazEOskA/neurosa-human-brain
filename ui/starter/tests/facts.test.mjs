import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRuntime } from "../test-support/runtime.mjs";

test("operator, task worker and exclusion across restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "facts-"));
  const start = () => startRuntime(dir, { apiPort: 19455, uiPort: 19456 });
  let runtime = await start();
  try {
    async function send(op, body) {
      const result = await runtime.bridge(
        op,
        op === "fact-review" ? body : { ...body, confirm: true },
      );
      assert.equal(result.status, 200, op + " " + result.status);
      return result.body;
    }
    const { id } = await send("write", {
      key: randomUUID(),
      title: "Followup",
      content: "Followup synthetic",
    });
    const { factId } = await send("fact-decisions", {
      operation: "register",
      subjectId: "demo",
      documentId: id,
      documentRevision: 1,
      reason: "checked",
    });
    await send("fact-decisions", {
      operation: "open",
      factId,
      expectedRevision: 1,
      reason: "checked",
    });
    const action = {
      actionId: randomUUID(),
      scope: "TASK_CREATION",
      subjectId: "demo",
      factRevision: 2,
      factId,
      target: "local",
      content: "synthetic task",
    };
    const approve = () =>
      send("action-approvals", { principalId: "task-worker-local", action, reason: "checked" });
    const first = await approve();
    const execute = (approval) =>
      runtime.bridge("action-task", {
        confirm: true,
        authorizationId: approval.authorizationId,
        action,
      });
    const results = await Promise.all([execute(first), execute(first)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.ok(results.find((r) => r.status === 200).body.taskDocumentId);
    action.actionId = randomUUID();
    const second = await approve();
    await send("fact-decisions", {
      operation: "exclude-subject",
      factId,
      expectedRevision: 2,
      scope: "ALL_ACTIONS",
      reason: "human decision",
    });
    await runtime.close();
    runtime = await start();
    assert.equal((await execute(second)).status, 409);
    const trace = await send("fact-trace", {
      traceFactId: factId,
      query: "Followup",
      mode: "ACTIONABLE",
      scope: "TASK_CREATION",
    });
    assert.equal(trace.references.length, 0);
    const report = await send("fact-review", {});
    assert.equal(report.recent[0].id, trace.traceId);
    assert.equal(report.recent[0].data.reason, "SUBJECT_EXCLUDED");
    assert.equal(report.records.length, 2);
  } finally {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  }
});
