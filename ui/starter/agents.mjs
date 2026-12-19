import { execFile } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, rmSync, unlinkSync, existsSync, lstatSync, openSync, fsyncSync, closeSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readPrivateEnv } from "./src/private-env.mjs";
import { connectReader } from "./connect.mjs";

async function probe({ command, args }, role, projectId) {
  const query = "NEUROSA_DEMO_CANARY_20261218";
  const messages = [
    {
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "console", version: "1" },
      },
    },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
    {
      id: 3,
      method: "tools/call",
      params: {
        name: "neurosa_recall",
        arguments: role === "reader" ? { query } : { query, projectId, mode: "HISTORY" },
      },
    },
  ];
  const raw = await new Promise((resolve, reject) => {
    const child = execFile(
      command,
      args,
      { timeout: 10000, maxBuffer: 512000, env: { PATH: process.env.PATH } },
      (err, out) => (err ? reject(err) : resolve(out)),
    );
    child.stdin.on("error", reject);
    child.stdin.end(
      messages.map((m) => JSON.stringify({ jsonrpc: "2.0", ...m })).join("\n") + "\n",
    );
  });
  const replies = raw
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const result = (id) => replies.find((r) => r.id === id)?.result;
  const r = result(3);
  if (
    !result(1)?.serverInfo ||
    result(2)?.tools?.length !== (role === "reader" ? 2 : 5) ||
    !r ||
    r.isError
  )
    throw Error();
  const data = r.structuredContent ?? JSON.parse(r.content[0].text);
  if (
    typeof data.text !== "string" ||
    !Array.isArray(data.references) ||
    (projectId === "demo-a" && (!data.text.includes(query) || !data.references.length)) ||
    data.projectId !== projectId ||
    data.mode !== "HISTORY"
  )
    throw Error();
}

export async function agents(dir, registry, backend, base, projectId, options = {}) {
  const rows = new Map();
  const index = join(dir, "agents.json");
  const entryFor = (role, folder) => role === "reader"
    ? { command: process.execPath, args: [fileURLToPath(new URL("./src/mcp.mjs", import.meta.url)), "--env-file", join(folder,"reader.env")] }
    : { command: process.execPath, args: [fileURLToPath(new URL("./writer.mjs", import.meta.url)), backend, join(folder,"writer.env")] };
  const save = () => {
    if (!options.persistent) return;
    const temporary = index + "." + randomBytes(8).toString("hex");
    let fd;
    try {
      fd = openSync(temporary, "wx", 0o600);
      writeFileSync(fd, JSON.stringify({ schema:"neurosa.agents.v1", entries:[...rows.values()].filter(r=>!r.pending).map(r=>({ id:r.id,name:r.name,role:r.role,grantHash:r.grantHash,revoked:r.revoked===true })) })+"\n");
      fsyncSync(fd);
      closeSync(fd); fd = undefined;
      renameSync(temporary, index);
    } finally {
      if (fd !== undefined) closeSync(fd);
      rmSync(temporary, { force:true });
    }
  };
  if (options.persistent && existsSync(index)) {
    const st = lstatSync(index);
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || (process.platform !== "win32" && (st.uid!==process.getuid() || (st.mode&0o077)!==0))) throw Error("Untrusted agent index");
    const stored = JSON.parse(readFileSync(index,"utf8"));
    if (stored.schema!=="neurosa.agents.v1" || !Array.isArray(stored.entries) || stored.entries.length>100) throw Error("Invalid persistent agents");
    for (const meta of stored.entries) {
      if (!/^agent-[a-f0-9]{32}$/.test(meta.id) || !/^[a-f0-9]{64}$/.test(meta.grantHash) || typeof meta.name!=="string" || !/^[-\p{L}\p{N} _.]{1,48}$/u.test(meta.name) || typeof meta.revoked!=="boolean" || !["reader","writer"].includes(meta.role) || rows.has(meta.id)) throw Error("Invalid persistent agent");
      const folder=join(dir,meta.id), grant=join(registry,meta.grantHash);
      const row={...meta,folder,grant,pending:false};
      row.revoked = meta.revoked || !existsSync(grant);
      if (!row.revoked) {
        const env=await readPrivateEnv(join(folder,meta.role+".env"));
        if (env.NEUROSA_API_URL!==new URL(base).origin || createHash("sha256").update(env.NEUROSA_API_TOKEN??"").digest("hex")!==meta.grantHash) throw Error("Persistent client configuration mismatch");
        row.config={mcpServers:{[meta.name==="Starter" ? "neurosa-readonly":meta.id]:entryFor(meta.role,folder)}};
        if(meta.role==="reader") {
          row.path=join(folder,"readonly-mcp.json");
          writeFileSync(row.path,JSON.stringify(row.config,null,2)+"\n",{mode:0o600});
        }
      }
      rows.set(meta.id,row);
    }
  }
  const fail = (status) => {
    throw Object.assign(Error(), { status });
  };
  async function create({ role, name, allowWrite }, starter = false) {
    if (
      typeof name !== "string" ||
      !/^[-\p{L}\p{N} _.]{1,48}$/u.test(name.trim()) ||
      !["reader", "writer"].includes(role) ||
      (role === "writer" && allowWrite !== true)
    )
      fail(400);
    name = name.trim();
    if (
      rows.size >= 100 ||
      [...rows.values()].some((r) => r.name.toLowerCase() === name.toLowerCase())
    )
      fail(409);
    const id = "agent-" + randomBytes(16).toString("hex"),
      token = randomBytes(24).toString("hex");
    const grant = join(registry, createHash("sha256").update(token).digest("hex")),
      folder = join(dir, id);
    const options = { mode: 0o600, flag: "wx" };
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(grant, JSON.stringify({ id, role, projectId }), options);
    const row = { id, name, role, grant, grantHash: createHash("sha256").update(token).digest("hex"), folder, pending: true };
    rows.set(id, row);
    try {
      let entry;
      if (role === "reader") {
        row.path = await connectReader(folder, base, projectId, token);
        entry = JSON.parse(readFileSync(row.path, "utf8")).mcpServers["neurosa-readonly"];
      } else {
        const file = join(folder, "writer.env");
        writeFileSync(
          file,
          "NEUROSA_API_URL=" + new URL(base).origin + "\nNEUROSA_API_TOKEN=" + token + "\n",
          options,
        );
        entry = {
          command: process.execPath,
          args: [fileURLToPath(new URL("./writer.mjs", import.meta.url)), backend, file],
        };
      }
      row.config = { mcpServers: { [starter ? "neurosa-readonly" : id]: entry } };
      row.pending = false;
      save();
      return row.path;
    } catch (e) {
      unlinkSync(grant);
      rows.delete(id);
      rmSync(folder, { recursive: true, force: true });
      throw e;
    }
  }
  // An explicit revocation survives restart. Do not silently mint a replacement grant.
  const existingStarter=[...rows.values()].find(r=>r.name==="Starter");
  const starterConfig = existingStarter ? (existingStarter.revoked ? null : existingStarter.path) : await create({ name: "Starter", role: "reader" }, true);
  async function handle(op, b) {
    const fields = {
      list: [],
      create: ["role", "name", "allowWrite"],
      test: ["id"],
      revoke: ["id", "confirm"],
    };
    if (!Object.hasOwn(fields, op) || !b || Object.keys(b).some((k) => !fields[op].includes(k)))
      fail(400);
    if (op === "create") await create(b);
    if (op === "revoke" || op === "test") {
      const r = rows.get(b.id);
      if (!r || r.revoked || r.pending) fail(404);
      if (op === "revoke") {
        if (b.confirm !== true) fail(400);
        unlinkSync(r.grant);
        r.revoked = true;
        delete r.config;
        delete r.verified;
        rmSync(r.folder, { recursive: true, force: true });
        save();
      } else {
        if (r.testing) fail(409);
        r.testing = true;
        delete r.verified;
        try {
          await probe(Object.values(r.config.mcpServers)[0], r.role, projectId);
          if (r.revoked) fail(404);
          r.verified = new Date().toISOString();
        } finally {
          r.testing = false;
        }
      }
    }
    return [...rows.values()]
      .filter((r) => !r.pending)
      .map(({ id, name, role, config, revoked, verified }) => ({
        id,
        name,
        role,
        config,
        revoked,
        verified,
      }));
  }
  return { starterConfig, handle };
}
