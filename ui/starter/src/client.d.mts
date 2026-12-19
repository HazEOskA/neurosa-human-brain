export interface ReaderOptions {
  baseUrl?: string;
  token: string;
  brainId: string;
  profile?: 'shared-v1' | 'n4-current' | 'n8-history';
  projectId?: string;
  timeoutMs?: number;
  maxChars?: number;
}
export interface BrainStatus {
  status: 'GOTOWY';
  version: 'v1';
  brainId: string;
  sourceHash: string;
  regions: number;
  neurons: number;
  synapses: number;
  ledgerValid: true;
}
export interface MemoryReference {
  documentId: string;
  revision: number;
  contentHash: string;
  title?: string;
  path?: string;
  source?: unknown;
  mode?: 'CURRENT' | 'HISTORY';
  actionable?: false;
  [key: string]: unknown;
}
export interface BrainContext {
  brainId: string;
  ledgerValid: true;
  text: string;
  references: MemoryReference[];
  ledgerHead: string;
  truncated: boolean;
  mode?: 'CURRENT' | 'HISTORY';
  projectId?: string;
  scope?: 'ALL_ACTIONS';
  legacy?: false;
}
export class ReadOnlyBrain {
  constructor(options: ReaderOptions);
  status(): Promise<BrainStatus>;
  recall(query: string, maxChars?: number): Promise<BrainContext>;
}
