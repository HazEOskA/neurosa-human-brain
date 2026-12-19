import { execFileSync } from "node:child_process";
import { mkdir, lstat, writeFile, readFile, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join, isAbsolute, resolve } from "node:path";

// Keep durable data outside source. Private runtime credentials persist separately.
export function personalDirectory(env = process.env) {
  if (env.NEUROSA_DATA_DIR) {
    if (!isAbsolute(env.NEUROSA_DATA_DIR)) throw Error("NEUROSA_DATA_DIR must be absolute");
    return resolve(env.NEUROSA_DATA_DIR);
  }
  const base = process.platform === "win32" ? env.LOCALAPPDATA : homedir();
  if (!base || !isAbsolute(base)) throw Error("Missing local user profile directory");
  return join(base, process.platform === "win32" ? "NeurOSA-One-v1" : ".neurosa-one-v1");
}

// Windows chmod is not an ACL. Apply an explicit, protected DACL only to newly
// created directories; verify existing directories without modifying them.
function windowsPrivate(dir, fresh) {
  const root = process.env.SystemRoot;
  if (!root || !isAbsolute(root)) throw Error("Cannot verify Windows directory ACL");
  const script = `
$ErrorActionPreference='Stop'
$p=$env:NEUROSA_PRIVATE_CHECK_PATH
$item=Get-Item -LiteralPath $p -Force
if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid directory' }
$user=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$system=[System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$admin=[System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
$allowed=@($user.Value,$system.Value,$admin.Value)
if($env:NEUROSA_PRIVATE_CHECK_NEW -eq '1') {
  $acl=[System.Security.AccessControl.DirectorySecurity]::new()
  $acl.SetOwner($user)
  $acl.SetAccessRuleProtection($true,$false)
  foreach($sid in @($user,$system)) {
    $rule=[System.Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
    $acl.AddAccessRule($rule)
  }
  Set-Acl -LiteralPath $p -AclObject $acl
}
$acl=Get-Acl -LiteralPath $p
if(-not $acl.AreAccessRulesProtected -or $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $user.Value) { throw 'Untrusted owner or inherited ACL' }
$rules=$acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])
foreach($rule in $rules) { if($rule.AccessControlType -eq 'Allow' -and $allowed -notcontains $rule.IdentityReference.Value) { throw 'Untrusted ACL' } }
$own=@($rules | Where-Object { $_.IdentityReference.Value -eq $user.Value -and $_.AccessControlType -eq 'Allow' -and ($_.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -eq [System.Security.AccessControl.FileSystemRights]::FullControl })
if($own.Count -lt 1 -or -not ($own | Where-Object { ($_.InheritanceFlags -band [System.Security.AccessControl.InheritanceFlags]::ContainerInherit) -and ($_.InheritanceFlags -band [System.Security.AccessControl.InheritanceFlags]::ObjectInherit) })) { throw 'Owner access missing' }
foreach($name in @('brain.db','brain.db-wal','brain.db-shm','brain.db-journal','runtime.json','agents.json')) {
  $file=Join-Path $p $name
  if(Test-Path -LiteralPath $file) {
    $i=Get-Item -LiteralPath $file -Force
    if($i.PSIsContainer -or ($i.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Untrusted database file' }
    $a=Get-Acl -LiteralPath $file
    if($a.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $user.Value) { throw 'Untrusted database owner' }
    foreach($r in $a.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])) { if($r.AccessControlType -eq 'Allow' -and $allowed -notcontains $r.IdentityReference.Value) { throw 'Untrusted database ACL' } }
  }
}
`;
  try {
    execFileSync(join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], {
      env: { ...process.env, NEUROSA_PRIVATE_CHECK_PATH: dir, NEUROSA_PRIVATE_CHECK_NEW: fresh ? "1" : "0" },
      stdio: "ignore", timeout: 15000, windowsHide: true,
    });
  } catch { throw Error("Private Windows directory ACL verification failed"); }
}

export async function assertPrivateDirectory(dir, fresh = false) {
  const st = await lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink()) throw Error("Private directory must not be a symlink");
  if (process.platform === "win32") windowsPrivate(dir, fresh);
  else if (st.uid !== process.getuid() || (st.mode & 0o077) !== 0) throw Error("Private directory permissions must be 0700");
}

export async function openPersonal(dir = personalDirectory()) {
  let fresh = false;
  try { const created = await mkdir(dir, { mode: 0o700, recursive: true }); fresh = created !== undefined; }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  await assertPrivateDirectory(dir, fresh);
  const lock = join(dir, "running.lock");
  try { await mkdir(lock, { mode: 0o700 }); }
  catch (error) {
    if (error.code === "EEXIST") throw Error("Personal memory locked. Verify the previous process has stopped before removing running.lock.");
    throw error;
  }
  try {
    await writeFile(join(lock, "pid"), String(process.pid), { mode: 0o600, flag: "wx" });
    const path = join(dir, "brain.db");
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      try {
        const st = await lstat(path + suffix);
        if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || (process.platform !== "win32" && (st.uid !== process.getuid() || (st.mode & 0o077) !== 0))) throw Error("Untrusted SQLite file");
      } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    try { await writeFile(path, "", { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    return { path, lock };
  } catch (error) { await rm(lock, { recursive: true, force: true }); throw error; }
}


export function stateDirectory(env = process.env) {
  if (env.NEUROSA_STATE_DIR) {
    if (!isAbsolute(env.NEUROSA_STATE_DIR)) throw Error("NEUROSA_STATE_DIR must be absolute");
    return resolve(env.NEUROSA_STATE_DIR);
  }
  // The default control directory is stable even when the large DB moves to D.
  return personalDirectory({ ...env, NEUROSA_DATA_DIR: undefined });
}

export async function openRuntimeState(dir, databasePath, options = {}) {
  const created = await mkdir(dir, { recursive: true, mode: 0o700 });
  await assertPrivateDirectory(dir, created !== undefined);
  const port = options.port === undefined ? undefined : Number(options.port);
  if (port !== undefined && (!Number.isInteger(port) || port < 1024 || port > 65535)) throw Error("Invalid stable API port");
  const file = join(dir, "runtime.json");
  const candidate = { schema: "neurosa.local-runtime.v1", databasePath: resolve(databasePath), projectId: "personal", apiPort: port ?? 8644, operatorToken: randomBytes(24).toString("hex") };
  try { await writeFile(file, JSON.stringify(candidate) + "\n", { mode: 0o600, flag: "wx" }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  const st = await lstat(file);
  if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || (process.platform !== "win32" && (st.uid !== process.getuid() || (st.mode & 0o077) !== 0))) throw Error("Untrusted runtime configuration");
  let config;
  try { config = JSON.parse(await readFile(file, "utf8")); }
  catch { throw Error("Invalid private runtime configuration"); }
  if (config.schema !== candidate.schema || config.databasePath !== candidate.databasePath || config.projectId !== "personal" ||
      !Number.isInteger(config.apiPort) || config.apiPort < 1024 || config.apiPort > 65535 ||
      !/^[a-f0-9]{48}$/.test(config.operatorToken) || (port !== undefined && config.apiPort !== port))
    throw Error("Runtime configuration differs from requested data/port; preserve data and explicitly reconcile configuration");
  const registry = join(dir, "agents");
  const registryCreated = await mkdir(registry, { mode: 0o700 }).then(()=>true).catch(error=>{ if(error.code === "EEXIST") return false; throw error; });
  await assertPrivateDirectory(registry, registryCreated);
  const clients = join(dir, "clients");
  const clientsCreated = await mkdir(clients, { mode: 0o700 }).then(()=>true).catch(error=>{ if(error.code === "EEXIST") return false; throw error; });
  await assertPrivateDirectory(clients, clientsCreated);
  return { ...config, directory: dir, registry, clients };
}
