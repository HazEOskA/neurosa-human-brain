/**
 * FUNCTION / REGRESSION: controlled HTTP transport tests for the Starter client.
 * These responses are deliberately synthetic. This file is NOT evidence that
 * the upstream BrainApiServer, SQLite persistence, or a model integration works.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { ReadOnlyBrain } from '../src/client.mjs';
import { configFromEnv, localBaseUrl, publicError, validateConfig } from '../src/config.mjs';

const TOKEN = 'synthetic_reader_test_0123456789abcdef';
const BRAIN = 'StarterTestBrain';
const HASH = 'a'.repeat(64);
const RESPONSE_PRIVATE = 'SYNTHETIC_PRIVATE_RESPONSE_MUST_NOT_LEAK';
const options = (overrides = {}) => ({ token: TOKEN, brainId: BRAIN, ...overrides });
const status = (overrides = {}) => ({
  status: 'GOTOWY', version: 'v1', brainId: BRAIN, sourceHash: HASH,
  regions: 1, neurons: 1, synapses: 0, ledgerValid: true, ...overrides,
});
const reference = (overrides = {}) => ({
  documentId: 'synthetic-document', revision: 1, contentHash: HASH, ...overrides,
});
const recall = (overrides = {}) => ({
  brainId: BRAIN, ledgerValid: true, text: 'Synthetic transport fixture.',
  references: [reference()], ledgerHead: HASH, truncated: false, ...overrides,
});
const n4Recall = (overrides = {}) => recall({
  mode: 'CURRENT', projectId: 'project-alpha', scope: 'ALL_ACTIONS', legacy: false,
  references: [reference({ mode: 'CURRENT', actionable: false })], ...overrides,
});

function json(response, value, code = 200) {
  response.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function localServer(t, handler) {
  const requests = [];
  const sockets = new Set();
  const server = createServer(async (request, response) => {
    try {
      const bodyChunks = [];
      for await (const chunk of request) bodyChunks.push(chunk);
      const rawBody = Buffer.concat(bodyChunks).toString('utf8');
      const captured = {
        method: request.method, path: request.url, headers: request.headers,
        rawBody, body: rawBody ? JSON.parse(rawBody) : undefined,
      };
      requests.push(captured);
      await handler(captured, response, request);
    } catch (error) {
      if (!response.destroyed) {
        response.writeHead(500, { 'content-type': 'text/plain' });
        response.end('Controlled test fixture failed.');
      }
    }
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  });
  return { url: `http://127.0.0.1:${server.address().port}`, requests };
}

async function rejectsCode(work, code, httpStatus) {
  let observed;
  await assert.rejects(work, error => {
    observed = error;
    assert.equal(error.code, code);
    if (httpStatus !== undefined) assert.equal(error.status, httpStatus);
    return true;
  });
  const rendered = JSON.stringify(publicError(observed));
  assert.ok(!rendered.includes(TOKEN), 'Public errors must not include credentials.');
  assert.ok(!rendered.includes(RESPONSE_PRIVATE), 'Public errors must not echo response bodies.');
  return observed;
}

test('configuration: safe defaults and deliberate loopback address normalization', () => {
  const config = configFromEnv({ NEUROSA_API_TOKEN: TOKEN, NEUROSA_BRAIN_ID: BRAIN });
  assert.equal(config.baseUrl, 'http://127.0.0.1:8644');
  assert.equal(config.profile, 'shared-v1');
  assert.equal(config.projectId, '');
  assert.equal(config.maxChars, 12000);
  assert.equal(config.timeoutMs, 10000);
  assert.ok(Object.isFrozen(config));
  assert.equal(localBaseUrl('http://localhost:8644/'), 'http://127.0.0.1:8644');
  assert.equal(localBaseUrl('https://127.0.0.1:8443'), 'https://127.0.0.1:8443');
  assert.equal(localBaseUrl('http://[::1]:8644/'), 'http://[::1]:8644');
  assert.equal(configFromEnv({
    NEUROSA_API_TOKEN: TOKEN, NEUROSA_BRAIN_ID: BRAIN, NEUROSA_READ_ONLY: 'true',
    NEUROSA_TIMEOUT_MS: '50', NEUROSA_MAX_CHARS: '512',
  }).maxChars, 512);
});

test('configuration: external hosts and ambiguous origins are rejected before HTTP', async t => {
  const forbidden = [
    'https://example.com', 'http://0.0.0.0:8644', 'http://192.168.1.1:8644',
    'http://127.1:8644', 'http://2130706433:8644', 'http://0x7f000001:8644',
    'http://localhost.example.com:8644', 'http://localhost.:8644',
    'http://127.0.0.1@evil.example:8644', `http://${TOKEN}@127.0.0.1:8644`,
    'http://127.0.0.1:8644/api/v1', 'http://127.0.0.1:8644/?',
    'http://127.0.0.1:8644/#', 'http://127.0.0.1:8644?token=secret',
    'http://127.0.0.1:0', 'http://127.0.0.1:65536',
    ' http://127.0.0.1:8644', 'http://127.0.0.1:8644\n',
    'file:///tmp/brain', 'ftp://127.0.0.1:8644', 'http://[::ffff:127.0.0.1]:8644',
    'http://%31%32%37.0.0.1:8644',
  ];
  for (const [index, baseUrl] of forbidden.entries()) {
    await t.test(`forbidden origin ${index + 1}`, () => {
      assert.throws(() => new ReadOnlyBrain(options({ baseUrl })), { code: 'CONFIG' });
    });
  }
});

test('configuration: missing, unsafe and placeholder secrets never appear in errors', async t => {
  for (const token of [undefined, '', 'short', 'x'.repeat(23), 'x'.repeat(4097),
    `${TOKEN}\r\nInjected: yes`, `${TOKEN} `, 'REPLACE_WITH_A_READER_TOKEN_123456789',
    'WSTAW_ODDZIELNY_LOSOWY_TOKEN_MINIMUM_24_ZNAKI']) {
    await t.test(`invalid secret class ${typeof token}:${token?.length ?? 0}`, () => {
      assert.throws(() => validateConfig(options({ token })), error => {
        assert.equal(error.code, 'CONFIG');
        assert.ok(!error.message.includes(TOKEN));
        return true;
      });
    });
  }
  const output = JSON.stringify(publicError(new Error(`${TOKEN} ${RESPONSE_PRIVATE}`)));
  assert.ok(!output.includes(TOKEN));
  assert.ok(!output.includes(RESPONSE_PRIVATE));
});

test('configuration: permissions, identifiers, profiles and numeric bounds fail closed', async t => {
  const cases = [
    { brainId: '' }, { brainId: 'bad\r\nheader' }, { brainId: ' ' }, { brainId: 'x'.repeat(201) },
    { timeoutMs: 49 }, { timeoutMs: 60001 }, { timeoutMs: '1e3' }, { timeoutMs: '10.5' },
    { maxChars: 511 }, { maxChars: 64001 }, { maxChars: NaN },
    { profile: 'auto' }, { profile: 'shared-v1', projectId: 'fake-isolation' },
    { profile: 'n4-current' }, { profile: 'n4-current', projectId: '' },
    { profile: 'n4-current', projectId: ' alpha' },
    { profile: 'n4-current', projectId: 'alpha\nbeta' },
  ];
  for (const [index, override] of cases.entries()) {
    await t.test(`invalid configuration ${index + 1}`, () => {
      assert.throws(() => validateConfig(options(override)), { code: 'CONFIG' });
    });
  }
  for (const setting of ['false', '', '1', 'TRUE']) {
    assert.throws(() => configFromEnv({
      NEUROSA_API_TOKEN: TOKEN, NEUROSA_BRAIN_ID: BRAIN, NEUROSA_READ_ONLY: setting,
    }), { code: 'CONFIG' });
  }
});

test('client surface exposes only status and recall, and serializing it exposes no token', () => {
  const brain = new ReadOnlyBrain(options());
  assert.deepEqual(Object.getOwnPropertyNames(ReadOnlyBrain.prototype).sort(),
    ['constructor', 'recall', 'status']);
  assert.equal(JSON.stringify(brain), '{}');
  for (const name of ['request', 'remember', 'observe', 'startSession', 'runSession', 'complete']) {
    assert.equal(brain[name], undefined);
  }
});

test('controlled transport: status and recall send only fixed read routes and exact headers/body', async t => {
  const fixture = await localServer(t, (req, res) => {
    json(res, req.path.endsWith('/status') ? status() : recall());
  });
  const brain = new ReadOnlyBrain(options({ baseUrl: fixture.url }));
  assert.equal((await brain.status()).ledgerValid, true);
  const result = await brain.recall('NeurOSA fixture', 1024);
  assert.equal(result.references[0].revision, 1);
  assert.deepEqual(fixture.requests.map(r => [r.method, r.path]), [
    ['GET', '/api/v1/brain/status'], ['POST', '/api/v1/brain/recall'],
  ]);
  assert.equal(fixture.requests[0].rawBody, '');
  assert.deepEqual(fixture.requests[1].body, { query: 'NeurOSA fixture', includeCore: true, maxChars: 1024 });
  for (const req of fixture.requests) {
    assert.equal(req.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(req.headers['x-neurosa-brain-id'], BRAIN);
    assert.equal(req.headers.accept, 'application/json');
    assert.equal(req.headers.cookie, undefined);
  }
  assert.equal(fixture.requests[1].headers['content-type'], 'application/json');
});

test('input validation makes zero network calls for malformed recall requests', async t => {
  const fixture = await localServer(t, (_req, res) => json(res, recall()));
  const brain = new ReadOnlyBrain(options({ baseUrl: fixture.url }));
  for (const query of ['', ' \n ', null, {}, 'x'.repeat(4001)]) {
    await rejectsCode(() => brain.recall(query), 'INPUT');
  }
  for (const maxChars of [511, 64001, 1024.5, '1024', NaN, Infinity]) {
    await rejectsCode(() => brain.recall('query', maxChars), 'INPUT');
  }
  assert.equal(fixture.requests.length, 0);
});

test('HTTP failures preserve status, discard response secrets, and are not retried', async t => {
  for (const code of [401, 403, 409, 429, 500]) {
    await t.test(`HTTP ${code}`, async sub => {
      const fixture = await localServer(sub, (_req, res) => json(res,
        { message: `${TOKEN} ${RESPONSE_PRIVATE}`, stack: RESPONSE_PRIVATE }, code));
      const brain = new ReadOnlyBrain(options({ baseUrl: fixture.url }));
      await rejectsCode(() => brain.recall('query'), 'HTTP', code);
      assert.equal(fixture.requests.length, 1);
    });
  }
});

test('redirects are never followed, so the destination receives no bearer token', async t => {
  for (const code of [301, 302, 307, 308]) {
    await t.test(`redirect ${code}`, async sub => {
      const target = await localServer(sub, (_req, res) => json(res, status()));
      const origin = await localServer(sub, (_req, res) => {
        res.writeHead(code, { location: `${target.url}/token-capture` });
        res.end();
      });
      const brain = new ReadOnlyBrain(options({ baseUrl: origin.url }));
      await rejectsCode(() => brain.status(), 'TRANSPORT');
      assert.equal(origin.requests.length, 1);
      assert.equal(target.requests.length, 0);
    });
  }
});

test('timeout covers connection headers and response body without hanging', async t => {
  for (const sendHeaders of [false, true]) {
    await t.test(sendHeaders ? 'stalled JSON body' : 'stalled headers', async sub => {
      const fixture = await localServer(sub, (_req, res) => {
        if (sendHeaders) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.write('{');
        }
        // Intentionally unfinished; AbortSignal and after() close the socket.
      });
      const brain = new ReadOnlyBrain(options({ baseUrl: fixture.url, timeoutMs: 50 }));
      const started = Date.now();
      await rejectsCode(() => brain.status(), 'TRANSPORT');
      assert.ok(Date.now() - started < 2500, 'Timeout must terminate promptly.');
    });
  }
});

test('body validation rejects non-JSON, malformed JSON, invalid UTF-8 and oversized streams', async t => {
  const cases = [
    ['HTML response', res => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(RESPONSE_PRIVATE); }],
    ['missing content type', res => { res.writeHead(200); res.end(JSON.stringify(status())); }],
    ['malformed JSON', res => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{oops'); }],
    ['invalid UTF-8', res => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(Buffer.from([0xff, 0xfe])); }],
    ['declared oversized body', res => { res.writeHead(200, { 'content-type': 'application/json', 'content-length': 3 * 1024 * 1024 }); res.end('x'); }],
    ['chunked oversized body', res => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('"'); res.end('x'.repeat(2 * 1024 * 1024 + 1) + '"');
    }],
  ];
  for (const [name, respond] of cases) {
    await t.test(name, async sub => {
      const fixture = await localServer(sub, (_req, res) => respond(res));
      const brain = new ReadOnlyBrain(options({ baseUrl: fixture.url }));
      await rejectsCode(() => brain.status(), 'CONTRACT');
    });
  }
});

test('HTTP 200 cannot establish identity or integrity with an invalid status payload', async t => {
  const cases = [null, [], status({ brainId: 'DifferentBrain' }), status({ ledgerValid: false }),
    status({ ledgerValid: 'true' }), status({ version: 'v2' }), status({ status: 'FAKE_READY' }),
    status({ sourceHash: 'invalid' }), status({ regions: -1 }), status({ neurons: 1.5 }),
    status({ synapses: null })];
  for (const [index, payload] of cases.entries()) {
    await t.test(`invalid status ${index + 1}`, async sub => {
      const fixture = await localServer(sub, (_req, res) => json(res, payload));
      await rejectsCode(() => new ReadOnlyBrain(options({ baseUrl: fixture.url })).status(), 'CONTRACT');
    });
  }
});

test('recall validates identity, integrity, budgets, references and audit head before returning data', async t => {
  const cases = [
    recall({ brainId: 'Other' }), recall({ ledgerValid: false }), recall({ text: null }),
    recall({ text: 'x'.repeat(513) }), recall({ references: null }),
    recall({ references: Array.from({ length: 1001 }, () => reference()) }),
    recall({ ledgerHead: 'not-a-hash' }), recall({ truncated: 'false' }),
    recall({ references: [null] }), recall({ references: [reference({ documentId: '' })] }),
    recall({ references: [reference({ revision: 0 })] }),
    recall({ references: [reference({ revision: 1.5 })] }),
    recall({ references: [reference({ contentHash: 'invalid' })] }),
  ];
  for (const [index, payload] of cases.entries()) {
    await t.test(`invalid recall ${index + 1}`, async sub => {
      const fixture = await localServer(sub, (_req, res) => json(res, payload));
      await rejectsCode(() => new ReadOnlyBrain(options({ baseUrl: fixture.url })).recall('query', 512), 'CONTRACT');
    });
  }
});

test('shared-v1 refuses any N4 policy metadata rather than accepting legacy history', async t => {
  for (const metadata of [{ mode: 'HISTORY' }, { projectId: 'alpha' }, { scope: 'ALL_ACTIONS' }, { legacy: false }]) {
    await t.test(`metadata ${Object.keys(metadata)[0]}`, async sub => {
      const fixture = await localServer(sub, (_req, res) => json(res, recall(metadata)));
      await rejectsCode(() => new ReadOnlyBrain(options({ baseUrl: fixture.url })).recall('query'), 'CONTRACT');
      assert.equal(fixture.requests.length, 1);
    });
  }
});

test('n4-current transmits explicit policy and returns a matching bounded current context', async t => {
  const fixture = await localServer(t, (_req, res) => json(res, n4Recall()));
  const brain = new ReadOnlyBrain(options({
    baseUrl: fixture.url, profile: 'n4-current', projectId: 'project-alpha',
  }));
  const context = await brain.recall('current data', 1024);
  assert.equal(context.mode, 'CURRENT');
  assert.equal(context.legacy, false);
  assert.deepEqual(fixture.requests[0].body, {
    query: 'current data', includeCore: true, maxChars: 1024,
    mode: 'CURRENT', projectId: 'project-alpha', scope: 'ALL_ACTIONS',
  });
});

test('n4-current accepts omitted legacy with exact current policy as returned by the real N4 backend', async t => {
  // Real integration against pinned N4 established that CURRENT omits this
  // optional flag. Only the legacy path adds true. A synthetic fixture that
  // requires legacy:false would incorrectly reject the actual contract.
  const payload = n4Recall();
  delete payload.legacy;
  const fixture = await localServer(t, (_req, res) => json(res, payload));
  const brain = new ReadOnlyBrain(options({
    baseUrl: fixture.url, profile: 'n4-current', projectId: 'project-alpha',
  }));
  const context = await brain.recall('current data', 1024);
  assert.equal(Object.hasOwn(context, 'legacy'), false);
  assert.equal(context.mode, 'CURRENT');
  assert.equal(context.projectId, 'project-alpha');
  assert.equal(context.scope, 'ALL_ACTIONS');
  assert.equal(context.brainId, BRAIN);
  assert.equal(context.ledgerValid, true);
  assert.ok(context.references.every(ref => ref.mode === 'CURRENT' && ref.actionable === false));
  assert.equal(fixture.requests.length, 1);
  assert.equal(fixture.requests[0].body.projectId, 'project-alpha');
  assert.equal(fixture.requests[0].body.mode, 'CURRENT');
});

test('n4-current rejects stale main and mismatched policy with one request and no fallback', async t => {
  const cases = [
    ['main response ignoring request fields', recall()],
    ['wrong project', n4Recall({ projectId: 'project-beta' })],
    ['wrong mode', n4Recall({ mode: 'HISTORY' })],
    ['wrong scope', n4Recall({ scope: 'READ' })],
    ['legacy true', n4Recall({ legacy: true })],
    ['explicit null legacy', n4Recall({ legacy: null })],
    ['reference wrong mode', n4Recall({ references: [reference({ mode: 'HISTORY', actionable: false })] })],
    ['reference actionable', n4Recall({ references: [reference({ mode: 'CURRENT', actionable: true })] })],
    ['reference policy absent', n4Recall({ references: [reference()] })],
  ];
  for (const [name, payload] of cases) {
    await t.test(name, async sub => {
      const fixture = await localServer(sub, (_req, res) => json(res, payload));
      const brain = new ReadOnlyBrain(options({
        baseUrl: fixture.url, profile: 'n4-current', projectId: 'project-alpha',
      }));
      await rejectsCode(() => brain.recall('query'), 'CONTRACT');
      assert.equal(fixture.requests.length, 1);
      assert.equal(fixture.requests[0].body.projectId, 'project-alpha');
      assert.equal(fixture.requests[0].body.mode, 'CURRENT');
    });
  }
});

test('n4-current empty approved context is valid and does not trigger a broader request', async t => {
  const fixture = await localServer(t, (_req, res) => json(res, n4Recall({ text: '', references: [] })));
  const brain = new ReadOnlyBrain(options({
    baseUrl: fixture.url, profile: 'n4-current', projectId: 'project-alpha',
  }));
  const result = await brain.recall('no matching approved facts');
  assert.equal(result.text, '');
  assert.deepEqual(result.references, []);
  assert.equal(fixture.requests.length, 1);
});


test('n8-history explicitly reads historical observations with project-bound provenance', async t => {
  const payload = n4Recall({ mode: 'HISTORY', references: [reference({ mode: 'HISTORY', actionable: false })] });
  const fixture = await localServer(t, (_req, res) => json(res, payload));
  const brain = new ReadOnlyBrain(options({ baseUrl: fixture.url, profile: 'n8-history', projectId: 'project-alpha' }));
  assert.equal((await brain.recall('historical correction')).mode, 'HISTORY');
  assert.equal(fixture.requests[0].body.projectId, 'project-alpha');
  assert.equal(fixture.requests[0].body.mode, 'HISTORY');
});
test('n8-history rejects current or unscoped responses without fallback', async t => {
  for (const payload of [n4Recall(), recall(), n4Recall({ mode: 'HISTORY', projectId: 'foreign' })]) {
    await t.test(JSON.stringify(payload).slice(0,40), async sub => {
      const fixture = await localServer(sub, (_req,res)=>json(res,payload));
      const brain = new ReadOnlyBrain(options({ baseUrl: fixture.url, profile: 'n8-history', projectId: 'project-alpha' }));
      await rejectsCode(()=>brain.recall('query'), 'CONTRACT');
      assert.equal(fixture.requests.length, 1);
    });
  }
});
