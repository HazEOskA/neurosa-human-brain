import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, requiredNode, installPlan, installationFingerprint, installationReady } from "./one.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
test("one-command root entry and strict CLI flags", () => {
  assert.equal(JSON.parse(readFileSync(join(root, "package.json"))).scripts.start, "node scripts/one.mjs");
  assert.deepEqual(parseArgs([]), { open: true, installOnly: false, demo: false, port: 5178 });
  assert.deepEqual(parseArgs(["--no-open", "--install-only"]), { open: false, installOnly: true, demo: false, port: 5178 });
  assert.deepEqual(parseArgs(["--demo", "--port=5189"]), { open: true, installOnly: false, demo: true, port: 5189 });
  assert.throws(() => parseArgs(["--port=0"]));
  assert.throws(() => parseArgs(["--port=5189", "--port=5190"]));
  assert.throws(() => parseArgs(["--host", "0.0.0.0"]));
  assert.throws(() => parseArgs(["--no-open", "--no-open"]));
});
test("Node version gate", () => {
  for (const v of ["24.0.0", "25.1.0"]) assert.equal(requiredNode(v), true);
  for (const v of ["22.16.0", "24", "invalid", "v24.0.0"]) assert.equal(requiredNode(v), false);
});
test("locked separate installs; no shell or arbitrary version injection", () => {
  assert.deepEqual(installPlan("11.7.0"), [
    { target: "brain", args: ["exec", "--yes", "--package=pnpm@11.7.0", "--", "pnpm", "install", "--frozen-lockfile"] },
    { target: "ui", args: ["ci", "--legacy-peer-deps", "--ignore-scripts"] },
  ]);
  assert.throws(() => installPlan("latest; other-command"));
});
test("cache fails closed; changed lockfile/runtime invalidates", () => {
  const dir = mkdtempSync(join(tmpdir(), "neurosa-one-test-"));
  const put = (path, value = "{}") => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), value); };
  try {
    for (const f of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "ui/package.json", "ui/package-lock.json"]) put(f);
    const fingerprint = installationFingerprint(dir);
    assert.equal(installationReady(dir, fingerprint, null), false);
    assert.equal(installationReady(dir, fingerprint, { fingerprint }), false);
    for (const f of ["node_modules/tsx/package.json", "node_modules/better-sqlite3/package.json", "ui/node_modules/vite/package.json", "ui/node_modules/@lovable.dev/vite-tanstack-config/package.json"]) put(f);
    assert.equal(installationReady(dir, fingerprint, { fingerprint }), true);
    put("ui/package-lock.json", "changed");
    assert.notEqual(installationFingerprint(dir), fingerprint);
    assert.notEqual(installationFingerprint(dir, { version: "v24.1.0", arch: "arm64", platform: "linux" }), fingerprint);
    assert.equal(installationReady(dir, installationFingerprint(dir), { fingerprint }), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
