import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPrivateEnv } from '../src/private-env.mjs';
import { configFromEnv, ConnectError, publicError } from '../src/config.mjs';

const entries = { http: '../examples/http.mjs', typescript: '../examples/read-memory.ts', check: './check-connection.mjs' };
try {
  const [path, mode, ...extra] = process.argv.slice(2);
  if (!path || !Object.hasOwn(entries, mode ?? '') || extra.length)
    throw new ConnectError('CONFIG', 'Usage: node scripts/run-with-env.mjs <private.env> <http|typescript|check>');
  const values = await readPrivateEnv(resolve(path));
  configFromEnv(values);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('NEUROSA_')));
  const child = spawn(process.execPath, [fileURLToPath(new URL(entries[mode], import.meta.url))], {
    stdio: 'inherit', env: { ...env, ...values },
  });
  child.once('error', () => { console.error('BLOCKED: local example process could not start.'); process.exitCode = 1; });
  child.once('exit', code => { process.exitCode = code ?? 1; });
} catch (error) {
  console.error(JSON.stringify({ result: 'FAIL', error: publicError(error) }));
  process.exitCode = 1;
}
