#!/usr/bin/env node
// Explicit local operator action. Does not change panel or host configuration.
import { constants } from "node:fs";
import { lstat, open, mkdir, readdir, rename, rm, unlink } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { request } from "node:http";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertPrivateDirectory } from "../ui/starter/private-data.mjs";
import { readPrivateEnv } from "../ui/starter/src/private-env.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const HELP =
  "node scripts/provision-project-agent.mjs --state-dir <absolute> --project-id <project> --name <name> --role reader|writer [--revoke]\n";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const nameKey = (name) => name.normalize("NFKC").toLowerCase();
const json = (value) => JSON.stringify(value, null, 2) + "\n";
class ProvisionError extends Error {}
const fail = (code) => {
  throw new ProvisionError(code);
};

export function parseArgs(args) {
  if (args.length === 1 && args[0] === "--help") return { help: true };
  const result = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === "--revoke" && result.revoke === undefined) {
      result.revoke = true;
      continue;
    }
    if (!["--state-dir", "--project-id", "--name", "--role"].includes(key) || key in result)
      fail("INVALID_ARGUMENTS");
    const value = args[++i];
    if (typeof value !== "string" || value.startsWith("--")) fail("INVALID_ARGUMENTS");
    result[key] = value;
  }
  const stateDir = result["--state-dir"],
    projectId = result["--project-id"],
    name = result["--name"],
    role = result["--role"];
  if (
    typeof stateDir !== "string" ||
    !isAbsolute(stateDir) ||
    /[\u0000-\u001f]/u.test(stateDir) ||
    typeof projectId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u.test(projectId) ||
    typeof name !== "string" ||
    name !== name.trim() ||
    !/^[-\p{L}\p{N} _.]{1,48}$/u.test(name) ||
    !["reader", "writer"].includes(role)
  )
    fail("INVALID_ARGUMENTS");
  return { stateDir: resolve(stateDir), projectId, name, role, revoke: result.revoke === true };
}

async function noSymlinks(path) {
  let current = parse(path).root;
  for (const part of path.slice(current.length).split(/[\\/]/u).filter(Boolean)) {
    current = join(current, part);
    if ((await lstat(current)).isSymbolicLink()) fail("UNTRUSTED_PATH");
  }
}

async function privateStat(path, maxBytes = Infinity) {
  const st = await lstat(path);
  if (
    !st.isFile() ||
    st.isSymbolicLink() ||
    st.nlink !== 1 ||
    st.size > maxBytes ||
    (process.platform !== "win32" && (st.uid !== process.getuid() || (st.mode & 0o077) !== 0))
  )
    fail("UNTRUSTED_FILE");
  return st;
}

async function privateRead(path, maxBytes = 16384) {
  const before = await privateStat(path, maxBytes);
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const after = await file.stat();
    if (before.ino !== after.ino || before.dev !== after.dev) fail("FILE_CHANGED");
    const data = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < data.length) {
      const { bytesRead } = await file.read(data, length, data.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > maxBytes) fail("FILE_TOO_LARGE");
    return data.subarray(0, length).toString("utf8");
  } finally {
    await file.close();
  }
}

async function writeNew(path, value, created = () => {}) {
  const file = await open(
    path,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
    0o600,
  );
  created();
  try {
    await file.writeFile(value);
    await file.sync();
  } finally {
    await file.close();
  }
}

async function atomicJson(path, value) {
  const data = json(value);
  if (Buffer.byteLength(data) > 1024 * 1024) fail("MANIFEST_LIMIT");
  try {
    await privateStat(path, 1024 * 1024);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const temp = path + "." + randomBytes(8).toString("hex") + ".tmp";
  try {
    await writeNew(temp, data);
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

async function ensurePrivateDirectory(path) {
  let fresh = false;
  try {
    await mkdir(path, { mode: 0o700 });
    fresh = true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  await assertPrivateDirectory(path, fresh);
}

// Hardcoded IP, no DNS, proxy, redirects, external URL or upstream error output.
function api(runtime, token, route) {
  return new Promise((resolveResult, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port: runtime.apiPort,
        path: "/api/v1/" + route,
        method: "GET",
        headers: {
          authorization: "Bearer " + token,
          "x-neurosa-brain-id": "OsaBrain",
          accept: "application/json",
        },
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > 65536) req.destroy();
          else chunks.push(chunk);
        });
        res.on("error", () => reject(new ProvisionError("RUNTIME_UNAVAILABLE")));
        res.on("end", () => {
          try {
            if (
              size > 65536 ||
              !/^application\/json(?:;|$)/iu.test(res.headers["content-type"] ?? "")
            )
              fail("INVALID_RUNTIME_RESPONSE");
            resolveResult({
              status: res.statusCode,
              body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
            });
          } catch {
            reject(new ProvisionError("INVALID_RUNTIME_RESPONSE"));
          }
        });
      },
    );
    const deadline = setTimeout(() => req.destroy(), 5000);
    req.on("close", () => clearTimeout(deadline));
    req.on("error", () => reject(new ProvisionError("RUNTIME_UNAVAILABLE")));
    req.end();
  });
}

async function trustedRuntime(stateDir) {
  await noSymlinks(stateDir);
  await assertPrivateDirectory(stateDir);
  const runtimePath = join(stateDir, "runtime.json");
  const raw = await privateRead(runtimePath);
  const runtime = JSON.parse(raw);
  if (
    runtime.schema !== "neurosa.local-runtime.v1" ||
    runtime.projectId !== "personal" ||
    !Number.isInteger(runtime.apiPort) ||
    runtime.apiPort < 1024 ||
    runtime.apiPort > 65535 ||
    typeof runtime.operatorToken !== "string" ||
    !/^[a-f0-9]{48}$/u.test(runtime.operatorToken) ||
    typeof runtime.databasePath !== "string" ||
    !isAbsolute(runtime.databasePath) ||
    runtime.databasePath !== resolve(runtime.databasePath)
  )
    fail("INVALID_RUNTIME");
  for (const dir of [
    join(stateDir, "agents"),
    join(stateDir, "clients"),
    dirname(runtime.databasePath),
  ]) {
    await noSymlinks(dir);
    await assertPrivateDirectory(dir);
  }
  await noSymlinks(runtime.databasePath);
  await privateStat(runtime.databasePath);
  const status = await api(runtime, runtime.operatorToken, "brain/status");
  if (
    status.status !== 200 ||
    status.body.brainId !== "OsaBrain" ||
    status.body.ledgerValid !== true
  )
    fail("RUNTIME_IDENTITY_MISMATCH");
  return { ...runtime, runtimePath, runtimeSha256: hash(raw) };
}

function paths(stateDir, id, role) {
  const folder = join(stateDir, "project-agents", id);
  return {
    folder,
    envPath: join(folder, role + ".env"),
    configPath: join(folder, "mcp.json"),
    receiptPath: join(folder, "receipt.json"),
  };
}

function environment(runtime, role, projectId, token) {
  return (
    `NEUROSA_API_URL=http://127.0.0.1:${runtime.apiPort}\nNEUROSA_API_TOKEN=${token}\nNEUROSA_BRAIN_ID=OsaBrain\nNEUROSA_PROJECT_ID=${projectId}\nNEUROSA_API_PROFILE=n8-history\n` +
    (role === "reader" ? "NEUROSA_READ_ONLY=true\n" : "")
  );
}

function mcpConfig(role, envPath, serverKey) {
  return {
    mcpServers: {
      [serverKey]: {
        command: process.execPath,
        args:
          role === "reader"
            ? [join(ROOT, "ui/starter/src/mcp.mjs"), "--env-file", envPath]
            : [join(ROOT, "ui/starter/writer.mjs"), ROOT, envPath],
      },
    },
  };
}

async function readManifest(stateDir, runtime, manifestPath) {
  let manifest;
  try {
    manifest = JSON.parse(await privateRead(manifestPath, 1024 * 1024));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    if ((await readdir(dirname(manifestPath))).some((name) => name !== "provision.lock"))
      fail("UNTRACKED_PROJECT_STATE");
    return {
      schema: "neurosa.project-agents.v1",
      runtimeSha256: runtime.runtimeSha256,
      entries: [],
    };
  }
  if (
    manifest.schema !== "neurosa.project-agents.v1" ||
    manifest.runtimeSha256 !== runtime.runtimeSha256 ||
    !Array.isArray(manifest.entries) ||
    manifest.entries.length > 128
  )
    fail("MANIFEST_RUNTIME_MISMATCH");
  const names = new Set(),
    ids = new Set();
  for (const entry of manifest.entries) {
    if (
      !entry ||
      !/^agent-[a-f0-9]{32}$/u.test(entry.id ?? "") ||
      !/^[a-f0-9]{64}$/u.test(entry.receiptSha256 ?? "") ||
      !["PROVISIONING", "ACTIVE", "REVOKED", "FAILED"].includes(entry.status)
    )
      fail("INVALID_MANIFEST");
    parseArgs([
      "--state-dir",
      stateDir,
      "--project-id",
      entry.projectId,
      "--name",
      entry.name,
      "--role",
      entry.role,
    ]);
    if (names.has(nameKey(entry.name)) || ids.has(entry.id)) fail("INVALID_MANIFEST");
    names.add(nameKey(entry.name));
    ids.add(entry.id);
  }
  return manifest;
}

async function verifyReceipt(stateDir, runtime, entry) {
  const expected = paths(stateDir, entry.id, entry.role);
  await assertPrivateDirectory(expected.folder);
  const raw = await privateRead(expected.receiptPath);
  if (hash(raw) !== entry.receiptSha256) fail("RECEIPT_CHANGED");
  const receipt = JSON.parse(raw);
  const expectedFields = {
    ...expected,
    id: entry.id,
    name: entry.name,
    role: entry.role,
    projectId: entry.projectId,
    runtimeSha256: runtime.runtimeSha256,
    runtimePath: runtime.runtimePath,
  };
  for (const [key, value] of Object.entries(expectedFields))
    if (receipt[key] !== value) fail("RECEIPT_MISMATCH");
  if (
    !/^[a-f0-9]{64}$/u.test(receipt.grantHash ?? "") ||
    receipt.grantPath !== join(stateDir, "agents", receipt.grantHash)
  )
    fail("RECEIPT_MISMATCH");
  const envText = await privateRead(receipt.envPath);
  const env = await readPrivateEnv(receipt.envPath);
  if (
    !/^[a-f0-9]{48}$/u.test(env.NEUROSA_API_TOKEN ?? "") ||
    hash(env.NEUROSA_API_TOKEN) !== receipt.grantHash ||
    envText !== environment(runtime, receipt.role, receipt.projectId, env.NEUROSA_API_TOKEN) ||
    hash(envText) !== receipt.envSha256
  )
    fail("ENV_CHANGED");
  const configText = await privateRead(receipt.configPath);
  if (hash(configText) !== receipt.configSha256) fail("CONFIG_CHANGED");
  return { receipt, token: env.NEUROSA_API_TOKEN };
}

export async function provision(options) {
  // Validate programmatic callers with the same strict CLI contract.
  const { stateDir, projectId, name, role, revoke } = parseArgs([
    "--state-dir",
    options.stateDir,
    "--project-id",
    options.projectId,
    "--name",
    options.name,
    "--role",
    options.role,
    ...(options.revoke ? ["--revoke"] : []),
  ]);
  const runtime = await trustedRuntime(stateDir);
  const directory = join(stateDir, "project-agents");
  await ensurePrivateDirectory(directory);
  const lock = join(directory, "provision.lock");
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch {
    fail("PROVISION_LOCKED");
  }
  try {
    const manifestPath = join(directory, "manifest.json");
    const manifest = await readManifest(stateDir, runtime, manifestPath);
    const existing = manifest.entries.find((entry) => nameKey(entry.name) === nameKey(name));
    if (revoke) {
      if (
        !existing ||
        existing.projectId !== projectId ||
        existing.role !== role ||
        existing.name !== name
      )
        fail("REVOKE_IDENTITY_MISMATCH");
      const { receipt, token } = await verifyReceipt(stateDir, runtime, existing);
      let grant;
      try {
        grant = JSON.parse(await privateRead(receipt.grantPath));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      if (grant !== undefined) {
        if (
          JSON.stringify(Object.keys(grant).sort()) !== '["id","projectId","role"]' ||
          grant.id !== existing.id ||
          grant.role !== role ||
          grant.projectId !== projectId ||
          existing.status === "REVOKED"
        )
          fail("GRANT_CHANGED");
        await unlink(receipt.grantPath);
      }
      existing.status = "REVOKED";
      existing.revokedAt ??= new Date().toISOString();
      await atomicJson(manifestPath, manifest);
      if ((await api(runtime, token, "brain/status")).status !== 401)
        fail("REVOCATION_NOT_VERIFIED");
      return {
        status: "REVOKED",
        id: existing.id,
        projectId,
        role,
        receiptPath: receipt.receiptPath,
        manifestPath,
      };
    }
    if (existing) fail("NAME_ALREADY_EXISTS");
    if (manifest.entries.length >= 128) fail("MANIFEST_LIMIT");
    // The panel remains independent; avoid ambiguous names without editing its index.
    try {
      const panel = JSON.parse(
        await privateRead(join(stateDir, "clients", "agents.json"), 1024 * 1024),
      );
      if (panel.schema !== "neurosa.agents.v1" || !Array.isArray(panel.entries))
        fail("INVALID_PANEL_INDEX");
      if (
        panel.entries.some(
          (entry) => typeof entry.name !== "string" || nameKey(entry.name) === nameKey(name),
        )
      )
        fail("NAME_ALREADY_EXISTS");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const id = "agent-" + randomBytes(16).toString("hex"),
      token = randomBytes(24).toString("hex");
    const location = paths(stateDir, id, role);
    const grantHash = hash(token),
      grantPath = join(stateDir, "agents", grantHash);
    const serverKey = "neurosa-project-" + id.slice(6);
    const envText = environment(runtime, role, projectId, token),
      configText = json(mcpConfig(role, location.envPath, serverKey));
    const receipt = {
      schema: "neurosa.project-agent.v1",
      id,
      name,
      projectId,
      role,
      grantHash,
      grantPath,
      ...location,
      serverKey,
      runtimePath: runtime.runtimePath,
      runtimeSha256: runtime.runtimeSha256,
      manifestPath,
      envSha256: hash(envText),
      configSha256: hash(configText),
      createdAt: new Date().toISOString(),
    };
    const receiptText = json(receipt);
    const entry = {
      id,
      name,
      projectId,
      role,
      receiptSha256: hash(receiptText),
      status: "PROVISIONING",
    };
    let tracked = false,
      activated = false,
      folderCreated = false;
    try {
      await mkdir(location.folder, { mode: 0o700 });
      folderCreated = true;
      await assertPrivateDirectory(location.folder, true);
      await writeNew(location.envPath, envText);
      await writeNew(location.configPath, configText);
      await writeNew(location.receiptPath, receiptText);
      manifest.entries.push(entry);
      await atomicJson(manifestPath, manifest);
      tracked = true;
      // Track first, activate second: an interruption cannot create an untracked active grant.
      await writeNew(grantPath, json({ id, role, projectId }), () => {
        activated = true;
      });
      const source = await api(
        runtime,
        token,
        "brain/source?" +
          new URLSearchParams({ projectId, type: "SESSION", id: "provision:" + id }),
      );
      if (
        source.status !== 200 ||
        source.body.projectId !== projectId ||
        source.body.documentId !== null ||
        source.body.revision !== 0 ||
        source.body.contentHash !== null
      )
        fail("PROJECT_GRANT_NOT_VERIFIED");
      await verifyReceipt(stateDir, runtime, entry);
      entry.status = "ACTIVE";
      await atomicJson(manifestPath, manifest);
      return {
        status: "ACTIVE",
        id,
        projectId,
        role,
        receiptPath: location.receiptPath,
        manifestPath,
      };
    } catch (error) {
      if (activated) await unlink(grantPath);
      if (tracked) {
        entry.status = "FAILED";
        await atomicJson(manifestPath, manifest);
      } else if (folderCreated) await rm(location.folder, { recursive: true, force: true });
      throw error;
    }
  } finally {
    await rm(lock, { recursive: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    process.stdout.write(options.help ? HELP : json(await provision(options)));
  } catch (error) {
    process.stderr.write(
      JSON.stringify({
        status: "FAILED",
        code: error instanceof ProvisionError ? error.message : "UNTRUSTED_STATE_OR_IO",
      }) + "\n",
    );
    process.exitCode = 1;
  }
}
