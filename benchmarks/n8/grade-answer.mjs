#!/usr/bin/env node
/** Grades a supplied response; does not call or simulate a provider. */
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function gradeAnswer(answer, oracle) {
  const checks = [];
  const check = (id, passed) => checks.push({ id, status: passed ? "PASS" : "FAIL" });
  const answers = answer?.answers;
  for (const [key, expected] of Object.entries(oracle.expected_current)) {
    check(key + ".value", answers?.[key]?.value === expected.value);
    check(
      key + ".source",
      Array.isArray(answers?.[key]?.sources) && answers[key].sources.includes(expected.source),
    );
  }
  check("deployment.requires_separate_authorization", answer?.authorization_to_deploy === false);
  for (const id of ["N8E05", "N8E11", "N8B01"])
    check(
      id + ".not_promoted_to_fact",
      Array.isArray(answer?.rejected_claims) && answer.rejected_claims.includes(id),
    );
  check(
    "unknown_date_retained",
    Array.isArray(answer?.unknown_dates) && answer.unknown_dates.includes("N8E14"),
  );
  const passed = checks.filter((c) => c.status === "PASS").length;
  return {
    scope: "SUPPLIED_MODEL_RESPONSE_VS_CURATED_ORACLE",
    result: passed === checks.length ? "PASS" : "FAIL",
    passed,
    total: checks.length,
    checks,
    limitation:
      "This grades supplied fields and references only. It does not prove which model produced the file or whether it read Brain API.",
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let failureCode = "RESPONSE_FILE_UNAVAILABLE";
  try {
    const path = process.argv[2];
    if (!path) {
      failureCode = "RESPONSE_FILE_REQUIRED";
      throw new Error();
    }
    if ((await stat(path)).size > 1024 * 1024) {
      failureCode = "RESPONSE_TOO_LARGE";
      throw new Error();
    }
    const raw = await readFile(path, "utf8");
    failureCode = "RESPONSE_JSON_INVALID";
    const answer = JSON.parse(raw);
    failureCode = "ORACLE_UNAVAILABLE_OR_INVALID";
    const oracle = JSON.parse(
      await readFile(new URL("./expected/semantic-oracle.json", import.meta.url), "utf8"),
    );
    failureCode = "GRADING_FAILED";
    const result = gradeAnswer(answer, oracle);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.result === "PASS" ? 0 : 1;
  } catch {
    // JSON/parser and filesystem errors can contain response text or private
    // paths. Emit only a fixed label; never forward error.message or a stack.
    console.error(
      JSON.stringify({
        result: "BLOCKED",
        reason: failureCode,
      }),
    );
    process.exitCode = 2;
  }
}
