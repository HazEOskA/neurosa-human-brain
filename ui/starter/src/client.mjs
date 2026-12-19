import { ConnectError, validateConfig } from './config.mjs';

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const invalid = (message) => { throw new ConnectError('CONTRACT', message); };

async function boundedJson(response) {
  if (!/^application\/json(?:\s*;|$)/iu.test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    invalid('Brain API did not return application/json.');
  }
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    invalid('Brain API response exceeds the local size limit.');
  }
  if (!response.body) invalid('Brain API returned an empty response.');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        invalid('Brain API response exceeds the local size limit.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch { invalid('Brain API returned invalid JSON or UTF-8.'); }
}

function checkIdentity(value, brainId) {
  if (!record(value) || value.brainId !== brainId)
    invalid('Brain identity is missing or does not match NEUROSA_BRAIN_ID.');
  if (value.ledgerValid !== true)
    invalid('Ledger integrity was not confirmed by Brain API.');
}

export class ReadOnlyBrain {
  #config;
  constructor(options) { this.#config = validateConfig(options); }

  async #request(route, body) {
    // Both endpoints are fixed in the two public methods. No generic request,
    // sessions, write methods or configurable HTTP methods are exposed.
    let response;
    try {
      response = await fetch(`${this.#config.baseUrl}/api/v1/brain/${route}`, {
        method: body === undefined ? 'GET' : 'POST',
        redirect: 'error',
        headers: {
          authorization: `Bearer ${this.#config.token}`,
          'x-neurosa-brain-id': this.#config.brainId,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        signal: AbortSignal.timeout(this.#config.timeoutMs),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ConnectError('HTTP', `Brain API rejected the request (HTTP ${response.status}).`, response.status);
      }
      return await boundedJson(response);
    } catch (error) {
      if (error instanceof ConnectError) throw error;
      throw new ConnectError('TRANSPORT', 'Cannot read local Brain API: connection, redirect, TLS or timeout error.');
    }
  }

  async status() {
    const result = await this.#request('status');
    checkIdentity(result, this.#config.brainId);
    if (result.version !== 'v1' || result.status !== 'GOTOWY' ||
        typeof result.sourceHash !== 'string' || !/^[a-f0-9]{64}$/u.test(result.sourceHash) ||
        !['regions', 'neurons', 'synapses'].every(k => Number.isSafeInteger(result[k]) && result[k] >= 0))
      invalid('Unexpected Brain API status contract.');
    return result;
  }

  async recall(query, maxChars = this.#config.maxChars) {
    if (typeof query !== 'string' || !query.trim() || query.length > 4000)
      throw new ConnectError('INPUT', 'query must contain 1–4000 characters.');
    if (!Number.isSafeInteger(maxChars) || maxChars < 512 || maxChars > 64000)
      throw new ConnectError('INPUT', 'maxChars must be an integer between 512 and 64000.');
    const mode = this.#config.profile === 'n8-history' ? 'HISTORY' : 'CURRENT';
    const policy = this.#config.profile !== 'shared-v1'
      ? { mode, projectId: this.#config.projectId, scope: 'ALL_ACTIONS' } : {};
    const result = await this.#request('recall', { query, includeCore: true, maxChars, ...policy });
    checkIdentity(result, this.#config.brainId);
    if (typeof result.text !== 'string' || result.text.length > maxChars ||
        !Array.isArray(result.references) || result.references.length > 1000 ||
        typeof result.ledgerHead !== 'string' || !/^[a-f0-9]{64}$/u.test(result.ledgerHead) ||
        typeof result.truncated !== 'boolean')
      invalid('Unexpected bounded recall contract.');
    for (const reference of result.references) {
      if (!record(reference) || typeof reference.documentId !== 'string' || !reference.documentId ||
          !Number.isSafeInteger(reference.revision) || reference.revision < 1 ||
          typeof reference.contentHash !== 'string' || !/^[a-f0-9]{64}$/u.test(reference.contentHash))
        invalid('Recall reference has no valid document, revision or content hash.');
    }
    if (this.#config.profile === 'shared-v1') {
      if (['mode', 'projectId', 'scope', 'legacy'].some(key => Object.hasOwn(result, key)))
        invalid('Recall uses an N4 policy. Configure an explicit project profile; no fallback is allowed.');
    } else {
      if (result.mode !== mode || result.projectId !== this.#config.projectId ||
          result.scope !== 'ALL_ACTIONS' || (Object.hasOwn(result, 'legacy') && result.legacy !== false) ||
          result.references.some(r => r.mode !== mode || r.actionable !== false))
        invalid('N4 recall policy mismatch. No shared-memory fallback is allowed.');
    }
    return result;
  }
}
