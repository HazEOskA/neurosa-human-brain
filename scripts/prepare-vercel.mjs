import { cp, readFile, readdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = join(root, 'ui', '.vercel', 'output');
const target = join(root, '.vercel', 'output');
const config = JSON.parse(await readFile(join(source, 'config.json'), 'utf8'));
if (config.version !== 3 || !Array.isArray(config.routes)) throw new Error('VERCEL_BUILD_OUTPUT_V3_REQUIRED');
// Only the generated Build Output API tree is copied. Local bridge/private
// runtime state, project credentials and backend SQLite are never input here.
async function check(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (/^\.env(?:\.|$)|\.db(?:-wal|-shm)?$|^brain\.db$|^credentials\.json$/i.test(entry.name))
      throw new Error('PRIVATE_FILE_IN_WEB_OUTPUT');
    if (entry.isSymbolicLink()) throw new Error('SYMLINK_IN_WEB_OUTPUT_REQUIRES_REVIEW');
    if (entry.isDirectory()) await check(join(directory, entry.name));
  }
}
await check(source);
await rm(target, { recursive: true, force: true });
await cp(source, target, { recursive: true, force: true });
if (await readFile(join(source, 'config.json'), 'utf8') !== await readFile(join(target, 'config.json'), 'utf8'))
  throw new Error('VERCEL_OUTPUT_COPY_MISMATCH');
console.log(JSON.stringify({ status: 'VERCEL_BUILD_OUTPUT_PREPARED_NOT_DEPLOYED', persistence: 'browser-indexeddb', brain_api: false, output: '.vercel/output' }));
