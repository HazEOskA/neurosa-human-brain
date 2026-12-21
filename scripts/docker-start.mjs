import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertPrivateDirectory } from "../ui/starter/private-data.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const operatorScopes = ["brain:read", "brain:activate", "events:read", "memory:read", "memory:write"];

export function parseArgs(args) {
  const options = { prepareOnly: false, projectName: "neurosa-local", port: 33000 };
  const seen = new Set();
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (!["--prepare-only", "--project-name", "--port"].includes(arg) || seen.has(arg)) {
      throw new Error("Nieznana lub powtórzona opcja uruchomienia Dockera");
    }
    seen.add(arg);
    if (arg === "--prepare-only") options.prepareOnly = true;
    else {
      const value = args[++index];
      if (arg === "--project-name") {
        if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(value)) {
          throw new Error("Nieprawidłowa nazwa projektu Compose");
        }
        options.projectName = value;
      } else {
        if (typeof value !== "string" || !/^\d+$/.test(value) || Number(value) < 1024 || Number(value) > 65535) {
          throw new Error("Port musi być liczbą z zakresu 1024–65535");
        }
        options.port = Number(value);
      }
    }
  }
  return options;
}

function operator(rows) {
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error("Plik Dockera wymaga jednego operatora");
  const credential = rows[0];
  if (
    !credential || typeof credential !== "object" || Array.isArray(credential) ||
    Object.keys(credential).sort().join(",") !== "agentId,projectAccess,scopes,token" ||
    credential.agentId !== "docker-operator" || credential.projectAccess !== "legacy-all" ||
    typeof credential.token !== "string" || credential.token.length < 32 || credential.token !== credential.token.trim() ||
    !Array.isArray(credential.scopes) || credential.scopes.length !== operatorScopes.length ||
    new Set(credential.scopes).size !== operatorScopes.length ||
    !credential.scopes.every(scope => operatorScopes.includes(scope))
  ) throw new Error("Istniejąca konfiguracja operatora różni się od kontraktu; pozostawiono ją bez zmian");
  return credential;
}

export async function prepareDockerCredentials(directory) {
  let createdDirectory = false;
  try { await mkdir(directory, { mode: 0o700 }); createdDirectory = true; }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  await assertPrivateDirectory(directory, createdDirectory);
  const path = join(directory, "operator.json");
  const candidate = [{ token: randomBytes(32).toString("hex"), agentId: "docker-operator", scopes: operatorScopes, projectAccess: "legacy-all" }];
  let created = false;
  try {
    // The parent is private (0700 / protected Windows ACL). The read-only bind
    // needs a readable file for container uid1000, irrespective of the host uid.
    await writeFile(path, JSON.stringify(candidate, null, 2) + "\n", { flag: "wx", mode: 0o644 });
    if (process.platform !== "win32") await chmod(path, 0o644);
    created = true;
  } catch (error) { if (error.code !== "EEXIST") throw error; }
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 ||
      (process.platform !== "win32" && (stat.uid !== process.getuid() || (stat.mode & 0o022) !== 0 || (stat.mode & 0o004) === 0))) {
    throw new Error("Nieprawidłowe uprawnienia pliku operatora; pozostawiono go bez zmian");
  }
  let rows;
  try { rows = JSON.parse(await readFile(path, "utf8")); }
  catch { throw new Error("Nieprawidłowy plik operatora; pozostawiono go bez zmian"); }
  return { path, created, credential: operator(rows) };
}

function command(args, env) {
  return new Promise((done, reject) => {
    const child = spawn("docker", args, { cwd: root, env, shell: false, stdio: "inherit", windowsHide: true });
    child.once("error", () => reject(new Error("Docker jest niedostępny. Sprawdź Docker Desktop i wtyczkę Compose.")));
    child.once("exit", code => code === 0 ? done() : reject(new Error(`Docker zakończył polecenie z kodem ${code}`)));
  });
}

export async function verifyGateway(baseUrl, token) {
  const request = (path, authenticated = false) => fetch(new URL(path, baseUrl), {
    signal: AbortSignal.timeout(10000),
    ...(authenticated ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  });
  const health = await request("/brain-api/health");
  if (!health.ok) throw new Error("Brain API nie osiągnęło gotowości przez gateway");
  const anonymous = await request("/brain-api/api/v1/brain/status");
  if (anonymous.status !== 401) throw new Error("Brak potwierdzonej ochrony tokenem Brain API");
  const response = await request("/brain-api/api/v1/brain/status", true);
  if (!response.ok) throw new Error("Operator nie może odczytać statusu Brain API");
  const status = await response.json();
  if (status.brainId !== "OsaBrain" || status.ledgerValid !== true) throw new Error("Status mózgu lub łańcuch dowodów jest nieprawidłowy");
  const page = await request("/mozg");
  if (!page.ok || !page.headers.get("content-type")?.includes("text/html")) throw new Error("Interfejs mózgu nie jest dostępny");
  return { health: true, authenticationRequired: true, brainStatus: true, frontendHttp: true };
}

export async function startDocker(options) {
  const directory = join(root, ".neurosa-docker");
  const credentials = await prepareDockerCredentials(directory);
  console.log(`Plik operatora: ${credentials.path} (${credentials.created ? "utworzony" : "zachowany"}). Token nie jest wypisywany.`);
  if (options.prepareOnly) return;
  const env = { ...process.env, NEUROSA_HTTP_PORT: String(options.port), NEUROSA_DOCKER_DIR: directory };
  const compose = ["compose", "--project-name", options.projectName, "--file", join(root, "compose.yaml")];
  await command([...compose, "config", "--quiet"], env);
  await command([...compose, "up", "--build", "--detach", "--wait", "--wait-timeout", "180"], env);
  const baseUrl = `http://127.0.0.1:${options.port}`;
  const result = await verifyGateway(baseUrl, credentials.credential.token);
  console.log(`NeurOSA: ${baseUrl}/mozg`);
  console.log(`Kontrola HTTP: ${JSON.stringify(result)}. Odbiór interakcji 3D i trwałości danych wymaga testu E2E.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await startDocker(parseArgs(process.argv.slice(2))); }
  catch (error) { console.error(`NeurOSA Docker: ${error.message}`); process.exitCode = 1; }
}
