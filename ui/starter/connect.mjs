import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ReadOnlyBrain } from "./src/client.mjs";
import { configFromEnv } from "./src/config.mjs";
import { readPrivateEnv } from "./src/private-env.mjs";

export async function connectReader(dir, base, projectId, token) {
  const envFile = join(dir, "reader.env");
  const configFile = join(dir, "readonly-mcp.json");
  const options = { mode: 0o600, flag: "wx" };
  const env = {
    NEUROSA_API_URL: new URL(base).origin,
    NEUROSA_API_TOKEN: token,
    NEUROSA_BRAIN_ID: "OsaBrain",
    NEUROSA_READ_ONLY: "true",
    NEUROSA_API_PROFILE: "n8-history",
    NEUROSA_PROJECT_ID: projectId,
  };
  configFromEnv(env);
  await writeFile(
    envFile,
    Object.entries(env)
      .map(([k, v]) => k + "=" + v + "\n")
      .join(""),
    options,
  );
  const reader = new ReadOnlyBrain(configFromEnv(await readPrivateEnv(envFile)));
  await reader.status();
  const result = await reader.recall("NeurOSA");
  if (projectId === "demo-a" && (!result.text.includes("NEUROSA_DEMO_CANARY_20261218") || !result.references.length))
    throw Error("Starter demo marker missing");
  const entry = {
    command: process.execPath,
    args: [fileURLToPath(new URL("./src/mcp.mjs", import.meta.url)), "--env-file", envFile],
  };
  await writeFile(
    configFile,
    JSON.stringify({ mcpServers: { "neurosa-readonly": entry } }, null, 2) + "\n",
    options,
  );
  return configFile;
}
