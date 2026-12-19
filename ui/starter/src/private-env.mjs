import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { isAbsolute } from 'node:path';
import { ConnectError } from './config.mjs';

/** Local credential file loader, not a shell script. NODE_OPTIONS is not applied. */
export async function readPrivateEnv(path) {
  if (typeof path !== 'string' || !isAbsolute(path))
    throw new ConnectError('CONFIG', 'The MCP environment file path must be absolute.');
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 16384)
      throw new ConnectError('CONFIG', 'The MCP environment file must be a small regular file.');
    if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)
      throw new ConnectError('CONFIG', 'The credential file must be private: chmod 600 <file>.');
    const values = parseEnv(await handle.readFile('utf8'));
    if (Object.keys(values).some(key => !key.startsWith('NEUROSA_')))
      throw new ConnectError('CONFIG', 'The credential file may contain only NEUROSA_ settings.');
    return values;
  } catch (error) {
    if (error instanceof ConnectError) throw error;
    throw new ConnectError('CONFIG', 'Cannot securely read the MCP environment file.');
  } finally { await handle?.close(); }
}
