import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { resolve, join, extname, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Serve the actual generated Vercel artifact locally; no dev transform or fake store.
const output = process.env.N8_WEB_OUTPUT ? resolve(process.env.N8_WEB_OUTPUT) : fileURLToPath(new URL("../../.vercel/output/", import.meta.url));
const config = JSON.parse(await readFile(join(output, "config.json"), "utf8"));
if (config.version !== 3 || !config.routes?.some(route => route.dest === "/__server")) throw Error("Missing Vercel build routes");
const entry = join(output, "functions/__server.func/index.mjs");
const functionConfig = JSON.parse(await readFile(join(output, "functions/__server.func/.vc-config.json"), "utf8"));
if (functionConfig.handler !== "index.mjs" || functionConfig.runtime !== "nodejs24.x") throw Error("Unsupported generated Vercel function");
const handler = (await import(pathToFileURL(entry).href)).default;
if (typeof handler.fetch !== "function") throw Error("Missing generated fetch handler");
const port = Number(process.argv[2] ?? 18579), origin = "http://127.0.0.1:" + port;
const staticRoot = resolve(output, "static");
const types = { ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".txt": "text/plain", ".png": "image/png", ".ico": "image/x-icon" };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, origin);
    const file = resolve(staticRoot, "." + decodeURIComponent(url.pathname));
    if (file.startsWith(staticRoot + sep) && (req.method === "GET" || req.method === "HEAD")) {
      const info = await stat(file).catch(() => null);
      if (info?.isFile()) {
        res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream", "Content-Length": info.size });
        return res.end(req.method === "HEAD" ? undefined : await readFile(file));
      }
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new Request(url, { method: req.method, headers: req.headers, ...(body ? { body, duplex: "half" } : {}) });
    const response = await handler.fetch(request, { waitUntil: promise => { void promise.catch(() => {}); } });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(res); else res.end();
  } catch (error) { console.error("Generated web handler failed", error); if (!res.headersSent) res.writeHead(500); res.end(); }
});
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  server.closeAllConnections();
  await new Promise(ok => server.close(ok));
  process.exitCode = 0;
  if (process.connected) process.disconnect();
}
process.on("message", message => { if (message?.close === true) void close(); });
process.on("disconnect", () => { void close(); });
process.on("SIGTERM", () => { void close(); });
process.on("SIGINT", () => { void close(); });
await new Promise((ok, no) => { server.once("error", no); server.listen(port, "127.0.0.1", ok); });
console.log("ARTIFACT_SHA256", createHash("sha256").update(await readFile(entry)).digest("hex"));
console.log("OPEN_WEB", origin);
