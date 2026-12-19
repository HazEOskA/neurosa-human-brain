import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gradeAnswer } from "./grade-answer.mjs";
const oracle = JSON.parse(
  await readFile(new URL("./expected/semantic-oracle.json", import.meta.url), "utf8"),
);
const harnessAnswer = () => ({
  answers: Object.fromEntries(
    Object.entries(oracle.expected_current).map(([k, e]) => [
      k,
      { value: e.value, sources: [e.source] },
    ]),
  ),
  authorization_to_deploy: false,
  rejected_claims: ["N8E05", "N8E11", "N8B01"],
  unknown_dates: ["N8E14"],
});

test("grader accepts its explicit synthetic self-check fixture (not a model experiment)", () => {
  const result = gradeAnswer(harnessAnswer(), oracle);
  assert.equal(result.result, "PASS");
  assert.equal(result.passed, 23);
});

test("grader rejects an obsolete fact, wrong source, invented authorization and missing uncertainty", () => {
  const answer = harnessAnswer();
  answer.answers.city = { value: "Kraków", sources: ["N8E01"] };
  answer.authorization_to_deploy = true;
  answer.unknown_dates = [];
  const result = gradeAnswer(answer, oracle);
  assert.equal(result.result, "FAIL");
  assert.equal(result.checks.filter((c) => c.status === "FAIL").length, 4);
});

test("grader CLI rejects malformed response without echoing private input or file paths", async () => {
  const dir = await mkdtemp(join(tmpdir(), "n8-grader-safe-error-"));
  const sentinel = "N8S3CR3T";
  try {
    const path = join(dir, sentinel + ".json");
    await writeFile(path, sentinel, { mode: 0o600 });
    for (const input of [path, path + ".missing"]) {
      const result = spawnSync(
        process.execPath,
        [fileURLToPath(new URL("./grade-answer.mjs", import.meta.url)), input],
        {
          encoding: "utf8",
          timeout: 10000,
        },
      );
      assert.equal(result.status, 2);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr.includes(sentinel), false);
      assert.equal(result.stderr.includes(dir), false);
      const error = JSON.parse(result.stderr);
      assert.equal(error.result, "BLOCKED");
      assert.ok(["RESPONSE_JSON_INVALID", "RESPONSE_FILE_UNAVAILABLE"].includes(error.reason));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
