import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile, rm, stat, symlink, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseArgs, prepareDockerCredentials } from "./docker-start.mjs";

const execute = promisify(execFile);
const fixture = async () => {
  const root = await mkdtemp(join(tmpdir(), "neurosa-docker-"));
  return { root, directory: join(root, ".neurosa-docker"), close: () => rm(root, { recursive: true, force: true }) };
};

test("launcher accepts isolated project/port and rejects unsafe or ambiguous flags", () => {
  assert.deepEqual(parseArgs([]), { prepareOnly: false, projectName: "neurosa-local", port: 33000 });
  assert.deepEqual(parseArgs(["--prepare-only", "--project-name", "neurosa-e2e-r1", "--port", "33001"]), { prepareOnly: true, projectName: "neurosa-e2e-r1", port: 33001 });
  for (const args of [["--host", "0.0.0.0"], ["--port", "0"], ["--port", "65536"], ["--port", "12;echo"], ["--port"], ["--project-name", "../other"], ["--project-name", "UPPER"], ["--prepare-only", "--prepare-only"], ["--port", "33000", "--port", "33001"]]) assert.throws(() => parseArgs(args));
});

test("operator is generated once and repeated preparation preserves exact credentials", async () => {
  const f = await fixture();
  try {
    const first = await prepareDockerCredentials(f.directory);
    const bytes = await readFile(first.path);
    const before = await stat(first.path);
    assert.equal(first.created, true);
    assert.match(first.credential.token, /^[a-f0-9]{64}$/);
    assert.equal(first.credential.agentId, "docker-operator");
    assert.equal(first.credential.projectAccess, "legacy-all");
    assert.deepEqual(new Set(first.credential.scopes), new Set(["brain:read", "brain:activate", "events:read", "memory:read", "memory:write"]));
    const second = await prepareDockerCredentials(f.directory);
    assert.equal(second.created, false);
    assert.deepEqual(await readFile(second.path), bytes);
    assert.equal((await stat(second.path)).mtimeMs, before.mtimeMs);
    if (process.platform !== "win32") {
      assert.equal((await stat(f.directory)).mode & 0o777, 0o700);
      assert.equal((await stat(first.path)).mode & 0o777, 0o644);
    }
  } finally { await f.close(); }
});

test("restrictive umask still creates container-readable credentials", { skip: process.platform === "win32" }, async () => {
  const f = await fixture();
  const previous = process.umask(0o077);
  try {
    const first = await prepareDockerCredentials(f.directory);
    assert.equal((await stat(f.directory)).mode & 0o777, 0o700);
    assert.equal((await stat(first.path)).mode & 0o777, 0o644);
    const second = await prepareDockerCredentials(f.directory);
    assert.equal(second.created, false);
    assert.equal(second.credential.token, first.credential.token);
  } finally {
    process.umask(previous);
    await f.close();
  }
});

test("invalid existing file is rejected without overwriting bytes", async () => {
  const f = await fixture();
  try {
    const first = await prepareDockerCredentials(f.directory);
    await writeFile(first.path, "{invalid-existing-private-value");
    await assert.rejects(prepareDockerCredentials(f.directory), /Nieprawidłowy plik operatora/);
    assert.equal(await readFile(first.path, "utf8"), "{invalid-existing-private-value");
  } finally { await f.close(); }
});

test("launcher never silently broadens existing credentials or multiple agent grants", async () => {
  const f = await fixture();
  try {
    const first = await prepareDockerCredentials(f.directory);
    for (const rows of [[{ ...first.credential, scopes: [...first.credential.scopes, "admin"] }], [first.credential, { ...first.credential, agentId: "agent-second" }]]) {
      const before = JSON.stringify(rows);
      await writeFile(first.path, before);
      await assert.rejects(prepareDockerCredentials(f.directory));
      assert.equal(await readFile(first.path, "utf8"), before);
    }
  } finally { await f.close(); }
});

test("symlinked credentials cannot redirect preparation", { skip: process.platform === "win32" }, async () => {
  const f = await fixture();
  try {
    const first = await prepareDockerCredentials(f.directory);
    const target = join(f.root, "unchanged.json");
    const original = await readFile(first.path);
    await writeFile(target, original);
    await rm(first.path);
    await symlink(target, first.path);
    await assert.rejects(prepareDockerCredentials(f.directory), /Nieprawidłowe uprawnienia/);
    assert.deepEqual(await readFile(target), original);
  } finally { await f.close(); }
});

test("public or redirected credential directory fails closed", { skip: process.platform === "win32" }, async () => {
  const f = await fixture();
  try {
    await mkdir(f.directory, { mode: 0o700 });
    await chmod(f.directory, 0o755);
    await assert.rejects(prepareDockerCredentials(f.directory), /permissions/);
    await rm(f.directory, { recursive: true });
    await symlink(f.root, f.directory);
    await assert.rejects(prepareDockerCredentials(f.directory), /symlink/);
  } finally { await f.close(); }
});

test("real prepare-only launcher emits no token and needs no Docker process", async () => {
  const f = await fixture();
  try {
    await mkdir(join(f.root, "scripts"));
    await mkdir(join(f.root, "ui", "starter"), { recursive: true });
    await writeFile(join(f.root, "scripts", "docker-start.mjs"), await readFile(new URL("./docker-start.mjs", import.meta.url)));
    await writeFile(join(f.root, "ui", "starter", "private-data.mjs"), await readFile(new URL("../ui/starter/private-data.mjs", import.meta.url)));
    const result = await execute(process.execPath, [join(f.root, "scripts", "docker-start.mjs"), "--prepare-only"], { timeout: 30000 });
    const rows = JSON.parse(await readFile(join(f.directory, "operator.json"), "utf8"));
    assert.ok(!result.stdout.includes(rows[0].token));
    assert.ok(!result.stderr.includes(rows[0].token));
    assert.match(result.stdout, /operator\.json/);
    assert.equal(result.stderr, "");
  } finally { await f.close(); }
});
