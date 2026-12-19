import { readPrivateEnv } from "./src/private-env.mjs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
try {
  process.chdir(process.argv[2]);
  const manifest = pathToFileURL(join(process.argv[2], "package.json"));
  const { tsImport } = createRequire(manifest)("tsx/esm/api");
  const { NeurosaConnect } = await tsImport(
    "./packages/neurosa-connect/src/index.ts",
    manifest.href,
  );
  const { serveStdio } = await tsImport("./apps/neurosa-connect/src/mcp.ts", manifest.href);
  const env = await readPrivateEnv(process.argv[3]);
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(env.NEUROSA_API_URL)) throw Error();
  await serveStdio(
    new NeurosaConnect({
      baseUrl: env.NEUROSA_API_URL,
      token: env.NEUROSA_API_TOKEN,
      brainId: "OsaBrain",
      provider: "osa",
      timeoutMs: 4000,
    }),
  );
} catch {
  console.error("Local MCP unavailable");
  process.exitCode = 1;
}
