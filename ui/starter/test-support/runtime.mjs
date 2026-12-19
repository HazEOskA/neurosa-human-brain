import { spawn, execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readPrivateEnv } from "../src/private-env.mjs";
import { ReadOnlyBrain } from "../src/client.mjs";
import { configFromEnv } from "../src/config.mjs";

const ui = fileURLToPath(new URL("../../", import.meta.url));

/** Real isolated processes and private temporary credentials; no simulated HTTP. */
export async function startRuntime(dir, options = {}) {
  const apiPort = options.apiPort ?? Number(process.env.N8_TEST_API_PORT ?? 18644);
  const uiPort = options.uiPort ?? Number(process.env.N8_TEST_UI_PORT ?? 18578);
  const origin = `http://127.0.0.1:${uiPort}`;
  const child = spawn(process.execPath, ["local.mjs", "..", "--personal", `--port=${uiPort}`], {
    cwd: ui,
    env: { ...process.env, NEUROSA_DATA_DIR: join(dir, "data"), NEUROSA_STATE_DIR: join(dir, "control"), NEUROSA_API_PORT: String(apiPort) },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let output = "", errors = "";
  child.stdout.on("data", b => { output += b; });
  child.stderr.on("data", b => { errors += b; });
  const close = () => new Promise((resolve, reject) => {
    if (child.exitCode !== null) return child.exitCode === 0 ? resolve() : reject(Error("Runtime exit " + child.exitCode));
    const timeout = setTimeout(() => { child.kill(); reject(Error("Runtime shutdown timeout")); }, 15000);
    child.once("exit", code => { clearTimeout(timeout); code === 0 ? resolve() : reject(Error("Runtime shutdown exit " + code)); });
    if (child.connected) child.send({ close: true }); else child.kill();
  });
  try {
    await new Promise((resolve, reject) => {
      const done = error => { clearTimeout(deadline); clearInterval(timer); error ? reject(error) : resolve(); };
      const deadline = setTimeout(() => done(Error("Runtime startup timeout")), 45000);
      const timer = setInterval(() => {
        if (output.includes("PAIR ") && output.includes("STARTER_MCP ")) done();
        else if (child.exitCode !== null) done(Error("Runtime failed: " + errors.replace(/[a-f0-9]{48}/g, "[REDACTED]")));
      }, 50);
      child.once("error", done);
    });
    const configPath = output.match(/STARTER_MCP (.+)/)[1].trim();
    const config = configPath === "REVOKED" ? null : JSON.parse(await readFile(configPath, "utf8"));
    const env = config ? await readPrivateEnv(config.mcpServers["neurosa-readonly"].args.at(-1)) : null;
    const control = JSON.parse(await readFile(join(dir, "control/runtime.json"), "utf8"));
    const api = async (path, body, token = control.operatorToken, method = body ? "POST" : "GET") => {
      const response = await fetch(`http://127.0.0.1:${apiPort}/api/v1/${path}`, {
        method, headers: { authorization: "Bearer " + token, "content-type": "application/json", "idempotency-key": randomUUID() },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10000),
      });
      return { status: response.status, body: await response.json() };
    };
    const pair = output.match(/PAIR ([a-f0-9]+)/)[1];
    let cookie;
    const bridge = async (op, body = {}) => {
      if (!cookie && op !== "pair") {
        const paired = await bridge("pair", { code: pair });
        if (paired.status !== 200) throw Error("Runtime pairing failed");
      }
      const response = await fetch(origin + "/bridge/" + op, {
        method: "POST", headers: { Origin: origin, "X-Neurosa": "local", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
        body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
      });
      if (op === "pair" && response.ok) cookie = response.headers.get("set-cookie").split(";")[0];
      return { status: response.status, body: await response.json() };
    };
    return { api, bridge, close, origin, apiPort, config, configPath, control, env, pair, reader: env ? new ReadOnlyBrain(configFromEnv(env)) : null };
  } catch (error) { await close().catch(() => {}); throw error; }
}

/** STDIO MCP adapter test, not a Claude/Hermes/Codex host or model session. */
export async function callMcp(entry, name, args) {
  const messages = [
    { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "N8 real transport test", version: "1" } } },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
    { id: 3, method: "tools/call", params: { name, arguments: args } },
  ].map(m => JSON.stringify({ jsonrpc: "2.0", ...m })).join("\n") + "\n";
  const stdout = await new Promise((resolve, reject) => {
    const child = execFile(entry.command, entry.args, { timeout: 15000, maxBuffer: 1024 * 1024 }, (error, output) => error ? reject(Error("MCP process failed")) : resolve(output));
    child.stdin.on("error", reject); child.stdin.end(messages);
  });
  const replies = stdout.trim().split("\n").map(line => JSON.parse(line));
  return { initialized: replies.find(r => r.id === 1), tools: replies.find(r => r.id === 2), call: replies.find(r => r.id === 3) };
}
