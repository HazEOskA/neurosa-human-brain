/** FUNCTION / REGRESSION: MCP framing, allowlist and private env handling.
 * Handler stubs below are not evidence of an upstream integration.
 * Real HTTP + SQLite + MCP evidence lives in integration.test.mjs.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMcpHandler } from '../src/mcp.mjs';
import { readPrivateEnv } from '../src/private-env.mjs';
import { ConnectError } from '../src/config.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const TOKEN = 'synthetic_mcp_token_0123456789abcdef';
const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {
  protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'protocol-test', version: '1' },
} };
const ready = { jsonrpc: '2.0', method: 'notifications/initialized' };
const request = (method, params, id = 2) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
const noCalls = () => ({ status() { assert.fail('Unexpected HTTP operation.'); }, recall() { assert.fail('Unexpected HTTP operation.'); } });

test('MCP initialization ordering, fixed two-tool list and no write instructions', async () => {
  const handler = createMcpHandler(noCalls());
  assert.equal((await handler(request('tools/list'))).error.code, -32002);
  const response = await handler(init);
  assert.equal(response.result.protocolVersion, '2025-06-18');
  assert.equal((await handler(request('tools/list'))).error.code, -32002);
  assert.equal(await handler(ready), undefined);
  const list = (await handler(request('tools/list'))).result.tools;
  assert.deepEqual(list.map(t => t.name), ['neurosa_status', 'neurosa_recall']);
  assert.ok(list.every(t => t.annotations.readOnlyHint && !t.annotations.destructiveHint));
  assert.ok(list.every(t => t.inputSchema.additionalProperties === false));
  assert.equal((await handler(request('tools/list', { _meta: { progressToken: 'list-1' } }))).result.tools.length, 2);
  assert.equal((await handler(request('tools/list', { _meta: 'invalid' }))).error.code, -32602);
  assert.equal((await handler(init)).error.code, -32600);
  assert.equal(await handler({ jsonrpc: '2.0', method: 'unknown-notification' }), undefined);
});

test('MCP direct calls cannot bypass write-tool denial or override the configured project', async () => {
  const handler = createMcpHandler(noCalls());
  await handler(init); await handler(ready);
  for (const name of ['neurosa_start_session', 'neurosa_remember', 'neurosa_complete_session', 'request', '__proto__']) {
    assert.equal((await handler(request('tools/call', { name, arguments: {} }))).error.code, -32602);
  }
  for (const args of [{ query: 'demo', projectId: 'other' }, { query: '' },
    { query: 'demo', maxChars: 511 }, { query: 'demo', maxChars: 64001 }, { query: 'demo', maxChars: 512.5 }]) {
    assert.equal((await handler(request('tools/call', { name: 'neurosa_recall', arguments: args }))).error.code, -32602);
  }
  assert.equal((await handler(request('tools/call', { name: 'neurosa_status', arguments: { token: TOKEN } }))).error.code, -32602);
  assert.equal((await handler(request('tools/list', { cursor: 'not-supported' }))).error.code, -32602);
  assert.equal((await handler(request('resources/list'))).error.code, -32601);
});

test('MCP invalid messages and params fail without calling the API', async () => {
  const handler = createMcpHandler(noCalls());
  for (const value of [null, [], 4, 'text', {}, { ...init, id: null }, { ...init, jsonrpc: '1.0' }]) {
    assert.equal((await handler(value)).error.code, -32600);
  }
  assert.equal((await handler({ ...init, params: {} })).error.code, -32602);
  await handler(init); await handler(ready);
  assert.equal((await handler(request('tools/call', { name: 'neurosa_recall', arguments: [] }))).error.code, -32602);
});

test('MCP results retain references and errors do not echo underlying secrets', async () => {
  const data = { text: 'synthetic memory', references: [{ documentId: 'doc' }], ledgerValid: true };
  const handler = createMcpHandler({ status: async () => data, recall: async () => { throw new Error(TOKEN); } });
  await handler(init); await handler(ready);
  const response = await handler(request('tools/call', { name: 'neurosa_status' }));
  assert.deepEqual(response.result.structuredContent, data);
  assert.deepEqual(JSON.parse(response.result.content[0].text), data);
  const failure = await handler(request('tools/call', { name: 'neurosa_recall', arguments: { query: 'demo' } }));
  assert.equal(failure.result.isError, true);
  assert.ok(!JSON.stringify(failure).includes(TOKEN));
  const unavailable = createMcpHandler({ recall: async () => { throw new ConnectError('HTTP', 'Brain API rejected the request (HTTP 403).', 403); } });
  await unavailable(init); await unavailable(ready);
  const denied = await unavailable(request('tools/call', { name: 'neurosa_recall', arguments: { query: 'demo' } }));
  assert.equal(JSON.parse(denied.result.content[0].text).status, 403);
});

async function subprocess(input, args = [], overrides = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('NEUROSA_')));
  Object.assign(env, { NEUROSA_API_TOKEN: TOKEN, NEUROSA_BRAIN_ID: 'ProtocolOnly' }, overrides);
  const child = spawn(process.execPath, ['src/mcp.mjs', ...args], { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdin.on('error', () => {});
  const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
  try {
    child.stdin.end(input);
    const [code, signal] = await once(child, 'close');
    assert.equal(signal, null);
    assert.ok(!stdout.includes(TOKEN) && !stderr.includes(TOKEN));
    return { code, stderr, messages: stdout.trim() ? stdout.trim().split('\n').map(line => JSON.parse(line)) : [] };
  } finally { clearTimeout(timeout); }
}

test('real MCP process: newline framing, malformed JSON and clean stdout', async () => {
  const input = '{invalid}\n' + [init, ready, request('tools/list'), request('ping', undefined, 3)].map(v => JSON.stringify(v) + '\n').join('');
  const result = await subprocess(input);
  assert.equal(result.code, 0);
  assert.equal(result.stderr, '');
  assert.equal(result.messages.length, 4);
  assert.equal(result.messages[0].error.code, -32700);
  assert.equal(result.messages[2].result.tools.length, 2);
  assert.deepEqual(result.messages[3].result, {});
});

test('real MCP process: oversized line and unfinished frame exit with error', async () => {
  for (const input of ['x'.repeat(65537), 'x'.repeat(65537) + '\n', JSON.stringify(init)]) {
    const result = await subprocess(input);
    assert.equal(result.code, 1);
    assert.equal(result.messages.length, 1);
    assert.ok(result.messages[0].error);
  }
});

test('real MCP process: missing token fails startup without a protocol success', async () => {
  const result = await subprocess('', [], { NEUROSA_API_TOKEN: '' });
  assert.equal(result.code, 1);
  assert.deepEqual(result.messages, []);
  assert.equal(JSON.parse(result.stderr).error.code, 'CONFIG');
});

test('private env: strict file access, no shell execution and no inherited credentials', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'neurosa-private-env-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'reader.env');
  await writeFile(path, `NEUROSA_API_TOKEN=${TOKEN}\nNEUROSA_BRAIN_ID=ProtocolOnly\n`, { mode: 0o600 });
  assert.equal((await readPrivateEnv(path)).NEUROSA_API_TOKEN, TOKEN);
  const result = await subprocess([init, ready, request('tools/list')].map(v => JSON.stringify(v) + '\n').join(''),
    ['--env-file', path], { NEUROSA_API_URL: 'https://remote.invalid', NEUROSA_API_TOKEN: 'bad' });
  assert.equal(result.code, 0, 'Private file settings must not be overridden by inherited credentials.');
  await assert.rejects(readPrivateEnv('relative.env'), { code: 'CONFIG' });
  await writeFile(path, 'NODE_OPTIONS=--inspect\n', { mode: 0o600 });
  await assert.rejects(readPrivateEnv(path), { code: 'CONFIG' });
  if (process.platform !== 'win32') {
    await chmod(path, 0o644);
    await assert.rejects(readPrivateEnv(path), { code: 'CONFIG' });
    await chmod(path, 0o600);
    const link = join(directory, 'link.env');
    await symlink(path, link);
    await assert.rejects(readPrivateEnv(link), { code: 'CONFIG' });
  }
});
