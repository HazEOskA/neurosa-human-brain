import { managedReader } from "./managed.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  parseCredentials,
  projectAccessSchema,
  BrainApiServer,
  type BrainApiScope,
  type BrainApiCredential,
} from "@neurosa/brain-api";
import { compileSource } from "@neurosa/compiler";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";
import { listenOptions } from "./config.js";

const listen = listenOptions(process.env);

function scopesFromEnv(): BrainApiScope[] {
  const raw = process.env.NEUROSA_API_SCOPES ?? "";
  return raw
    .split(",")
    .map((scope) => scope.trim())
    .filter(Boolean) as BrainApiScope[];
}

function access(raw: string | undefined) {
  if (raw === undefined) return [];
  if (raw === "legacy-all") return raw;
  try {
    const grants = projectAccessSchema.parse(JSON.parse(raw));
    if (Array.isArray(grants)) return grants;
  } catch {
    /* Do not log configuration values. */
  }
  throw new Error("Nieprawidłowe przydziały projektów");
}
const credentialFile = process.env.NEUROSA_CREDENTIALS_FILE;
let credentials: readonly BrainApiCredential[];
if (credentialFile !== undefined) {
  const raw = await readFile(resolve(credentialFile), "utf8");
  try {
    credentials = parseCredentials(JSON.parse(raw) as unknown);
  } catch {
    throw new Error("Nieprawidłowy plik uprawnień Brain API");
  }
} else {
  const token = process.env.NEUROSA_API_TOKEN;
  if (token === undefined) throw new Error("Ustaw NEUROSA_API_TOKEN lub NEUROSA_CREDENTIALS_FILE");
  credentials = [
    {
      token,
      agentId: process.env.NEUROSA_AGENT_ID ?? "operator-localny",
      scopes: scopesFromEnv(),
      projectAccess: access(process.env.NEUROSA_PROJECT_ACCESS),
    },
  ];
  const osaToken = process.env.NEUROSA_OSA_PROOF_TOKEN;
  if (osaToken !== undefined) {
    if (osaToken.length < 32 || osaToken !== osaToken.trim() || osaToken === token)
      throw new Error("Nieprawidłowy token OSA Proof");
    credentials = [
      ...credentials,
      {
        token: osaToken,
        agentId: "osa-proof-production",
        projectAccess: access(process.env.NEUROSA_OSA_PROOF_PROJECT_ACCESS),
        scopes: ["brain:read", "memory:read", "memory:write"],
      },
    ];
  }
  credentials = parseCredentials(credentials);
}

const sourcePath = resolve(process.env.NEUROSA_BRAIN_SOURCE ?? "examples/minimal-brain/brain.nsa");
const databasePath = resolve(process.env.NEUROSA_DATABASE_PATH ?? ".neurosa/brain.db");
const source = await readFile(sourcePath, "utf8");
const compilation = compileSource(source, sourcePath);
const repository = new SqliteRuntimeRepository(databasePath);
const runtime = new NeurosaRuntime(repository);
runtime.load(compilation.ir);

const managedDir = process.env.NEUROSA_LOCAL_AGENT_DIR;
const managedProject = process.env.NEUROSA_LOCAL_AGENT_PROJECT ?? "demo-a";
if (
  managedDir &&
  (!["demo-a", "personal"].includes(managedProject) ||
    listen.host !== "127.0.0.1" ||
    listen.allowRemote ||
    credentials.some((c) => c.agentId.startsWith("agent-")))
)
  throw Error("Local agent registry requires isolated loopback and reserved agent IDs");
const server = new BrainApiServer(runtime, repository, {
  credentials,
  ...(managedDir ? { managedCredential: managedReader(managedDir, managedProject) } : {}),
  allowedOrigins: (process.env.NEUROSA_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
});

const address = await server.start(listen);

console.log(`NEUROSA-HB Brain API nasłuchuje: ${address.url}`);
console.log(`Mózg: ${compilation.ir.brainId}`);
console.log(`Baza: ${databasePath}`);

// Opt-in staging-only integration probe. Never enabled in production.
// The test uses the running Brain API and its current isolated DB.
// Print only verdict booleans, never tokens, memory contents, or URLs.
const stagingSmokeProject =
  process.env.RAILWAY_PROJECT_ID === "bbfcceb0-cef8-422b-8eb9-b1761b2a670d" &&
  process.env.RAILWAY_ENVIRONMENT_NAME === "staging" &&
  process.env.NEUROSA_DATABASE_PATH === "/data/brain.db";
console.log(
  "NEUROSA_STAGING_SMOKE_CONFIG " +
    (stagingSmokeProject ? "ENABLED" : "DISABLED") +
    " FLAG_" +
    (process.env.NEUROSA_STAGING_MEMORY_SMOKE === "enabled" ? "ENABLED" : "NOT_ENABLED"),
);
if (stagingSmokeProject) {
  void import("./staging-memory-smoke.js")
    .then(({ runStagingMemorySmoke }) =>
      runStagingMemorySmoke({
        origin: "http://127.0.0.1:" + (process.env.NEUROSA_API_PORT ?? process.env.PORT ?? "8080"),
        token: credentials[0]!.token,
        brainId: compilation.ir.brainId,
      }),
    )
    .then((result) => console.log("NEUROSA_STAGING_LIVE_MEMORY_E2E " + result.result))
    .catch(() => console.error("NEUROSA_STAGING_LIVE_MEMORY_E2E FAIL"));
}

let closing: Promise<void> | undefined;
function close(): Promise<void> {
  if (closing) return closing;
  closing = (async () => {
    let status = 0;
    try {
      await server.close();
      runtime.close();
    } catch {
      status = 1;
      console.error("NeurOSA: Brain API shutdown incomplete");
    }
    // Every signal and IPC request shares this same drain barrier. Do not exit
    // early on a repeated close or race pending native work with process.exit.
    process.exitCode = status;
    if (process.connected) process.disconnect?.();
  })();
  return closing;
}

process.on("SIGINT", () => {
  void close();
});
process.on("SIGTERM", () => {
  void close();
});

if (process.send) {
  process.on("message", (msg) => {
    if (msg && typeof msg === "object" && "close" in msg && msg.close === true) void close();
  });
  process.once("disconnect", () => void close());
}
