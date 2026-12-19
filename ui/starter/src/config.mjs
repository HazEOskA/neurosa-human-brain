/** Local-only configuration. No secrets are read at import time. */
export const DEFAULT_URL = 'http://127.0.0.1:8644';
export const PROFILES = Object.freeze(['shared-v1', 'n4-current', 'n8-history']);

export class ConnectError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'ConnectError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

const fail = (message) => { throw new ConnectError('CONFIG', message); };

export function localBaseUrl(input = DEFAULT_URL) {
  // Match the original spelling too: URL normalization must not admit 127.1,
  // hexadecimal addresses, userinfo, paths or an unexpected network target.
  if (typeof input !== 'string' ||
      !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::([1-9][0-9]{0,4}))?\/?$/iu.test(input)) {
    fail('NEUROSA_API_URL must be a loopback origin: localhost, 127.0.0.1 or [::1].');
  }
  let url;
  try { url = new URL(input); } catch { fail('Invalid NEUROSA_API_URL or port.'); }
  // Avoid DNS resolution of the name localhost. HTTPS keeps normal certificate
  // verification; a certificate must cover the selected loopback IP.
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  return url.origin;
}

function integer(value, name, fallback, min, max) {
  if (value === undefined || value === '') return fallback;
  if (!/^[0-9]+$/u.test(String(value))) fail(`${name} must be an integer.`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max)
    fail(`${name} must be between ${min} and ${max}.`);
  return parsed;
}

export function validateConfig(input) {
  if (input === null || typeof input !== 'object') fail('Client configuration is required.');
  const baseUrl = localBaseUrl(input.baseUrl);
  const token = input.token;
  if (typeof token !== 'string' || token.length < 24 || token.length > 4096 ||
      !/^[A-Za-z0-9._~+/=-]+$/u.test(token) ||
      /^(?:replace|change|example|wstaw|your[_-]?token)/iu.test(token)) {
    fail('Provide a private reader token (24–4096 safe ASCII characters), not a placeholder.');
  }
  const brainId = input.brainId;
  if (typeof brainId !== 'string' || brainId.length > 200 ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(brainId)) {
    fail('NEUROSA_BRAIN_ID is required and must be a safe identifier.');
  }
  const profile = input.profile ?? 'shared-v1';
  if (!PROFILES.includes(profile)) fail('NEUROSA_API_PROFILE must be shared-v1, n4-current or n8-history.');
  const projectId = input.projectId ?? '';
  if (profile === 'shared-v1' && projectId !== '')
    fail('shared-v1 has shared memory: projectId is not authorization. Select n4-current explicitly for N4.');
  if (profile !== 'shared-v1' && (typeof projectId !== 'string' ||
      projectId.length > 200 || !projectId.trim() || projectId !== projectId.trim() ||
      /[\u0000-\u001f\u007f]/u.test(projectId))) {
    fail('Project recall requires NEUROSA_PROJECT_ID and a matching server-side read grant.');
  }
  return Object.freeze({
    baseUrl, token, brainId, profile, projectId,
    timeoutMs: integer(input.timeoutMs, 'NEUROSA_TIMEOUT_MS', 10000, 50, 60000),
    maxChars: integer(input.maxChars, 'NEUROSA_MAX_CHARS', 12000, 512, 64000),
  });
}

export function configFromEnv(env = process.env) {
  if (env.NEUROSA_READ_ONLY !== undefined && env.NEUROSA_READ_ONLY !== 'true')
    fail('This Starter only supports NEUROSA_READ_ONLY=true.');
  return validateConfig({
    baseUrl: env.NEUROSA_API_URL ?? DEFAULT_URL,
    token: env.NEUROSA_API_TOKEN,
    brainId: env.NEUROSA_BRAIN_ID,
    profile: env.NEUROSA_API_PROFILE ?? 'shared-v1',
    projectId: env.NEUROSA_PROJECT_ID ?? '',
    timeoutMs: env.NEUROSA_TIMEOUT_MS,
    maxChars: env.NEUROSA_MAX_CHARS,
  });
}

/** Never print an upstream message, response body, stack or token. */
export function publicError(error) {
  if (error instanceof ConnectError) {
    return { code: error.code, message: error.message,
      ...(Number.isInteger(error.status) ? { status: error.status } : {}) };
  }
  return { code: 'UNEXPECTED', message: 'Unexpected local error. Inspect the local setup without sharing credentials.' };
}
