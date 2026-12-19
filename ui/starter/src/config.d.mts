import type { ReaderOptions } from './client.mjs';
export const DEFAULT_URL: string;
export const PROFILES: readonly string[];
export class ConnectError extends Error {
  code: string;
  status?: number;
  constructor(code: string, message: string, status?: number);
}
export function configFromEnv(env?: Record<string, string | undefined>): Required<ReaderOptions>;
export function validateConfig(input: ReaderOptions): Required<ReaderOptions>;
export function localBaseUrl(input?: string): string;
export function publicError(error: unknown): { code: string; message: string; status?: number };
