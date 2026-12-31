import { randomUUID, createHash } from "node:crypto";
import {
  scopes,
  actionPayload,
  type FactAction,
  type RecallOptions,
  type AgentSession,
  type MemoryWrite,
} from "@neurosa/document-domain";
import { z } from "zod";

export const CONNECT_PROVIDERS = ["chatgpt", "claude", "gemini", "grok", "osa", "other"] as const;
const contextSchema = z.object({
  mode: z.enum(["HISTORY", "CURRENT", "ACTIONABLE"]).optional(),
  legacy: z.boolean().optional(),
  projectId: z.string().optional(),
  scope: z.enum(scopes).optional(),
  restrictions: z
    .array(z.object({ subjectId: z.string(), scope: z.enum(scopes), ledgerEventId: z.string() }))
    .optional(),
  brainId: z.string(),
  ledgerValid: z.boolean(),
  text: z.string(),
  ledgerHead: z.string(),
  traceId: z.string().optional(),
  references: z.array(z.unknown()),
  truncated: z.boolean(),
});
export type BrainContext = z.infer<typeof contextSchema>;
const sessionSchema = z.object({
  sessionId: z.string(),
  agentId: z.string(),
  projectId: z.string(),
  provider: z.string(),
  status: z.enum(["OPEN", "COMPLETED"]),
  createdAt: z.string(),
  completedAt: z.string().optional(),
});
export class BrainConnectionError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export interface ConnectOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly brainId: string;
  readonly provider: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}
export const projectStateSchema = z.object({
  halted: z.boolean(),
  epoch: z.number().int().nonnegative(),
  eventId: z.string().min(1).nullable(),
});
export type ProjectState = z.infer<typeof projectStateSchema>;
export const projectKey = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => v.trim() === v && !["*", ".", ".."].includes(v));
export class NeurosaConnect {
  private readonly fetcher: typeof globalThis.fetch;
  private readonly url: string;
  constructor(private readonly options: ConnectOptions) {
    const url = new URL(options.baseUrl);
    if (url.username || url.password || url.search || url.hash)
      throw new Error("Nieprawidłowy adres Brain API");
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
      throw new Error("Zdalne Brain API wymaga HTTPS");
    if (options.token.length < 24 || !options.brainId.trim() || !options.provider.trim())
      throw new Error("Wymagane token, brainId i provider");
    this.url = options.baseUrl.replace(/\/+$/u, "");
    this.fetcher = options.fetch ?? globalThis.fetch;
  }
  async request(
    path: string,
    method = "GET",
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<unknown> {
    const response = await this.fetcher(`${this.url}/api/v1/${path}`, {
      method,
      redirect: "error",
      headers: {
        authorization: `Bearer ${this.options.token}`,
        "content-type": "application/json",
        "x-neurosa-brain-id": this.options.brainId,
        ...(idempotencyKey === undefined
          ? {}
          : {
              "idempotency-key": z
                .string()
                .regex(/^[!-~]{1,200}$/)
                .parse(idempotencyKey),
            }),
      },
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 15000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      const result = (await response.json().catch(() => null)) as { message?: unknown } | null;
      throw new BrainConnectionError(
        response.status,
        typeof result?.message === "string" ? result.message : `Brain API: HTTP ${response.status}`,
      );
    }
    if (response.status === 204) return null;
    return response.json() as Promise<unknown>;
  }
  private async control(
    projectId: string,
    operation: "state" | "stop" | "resume",
    body?: object,
    key?: string,
  ): Promise<ProjectState> {
    const path = "projects/" + encodeURIComponent(projectKey.parse(projectId)) + "/" + operation;
    return projectStateSchema.parse(
      await this.request(path, operation === "state" ? "GET" : "POST", body, key),
    );
  }
  projectState(projectId: string) {
    return this.control(projectId, "state");
  }
  // Operator-only. Never register these two methods as model tools.
  stopProject(projectId: string, reason: string, idempotencyKey: string) {
    return this.control(projectId, "stop", { reason }, idempotencyKey);
  }
  resumeProject(projectId: string, epoch: number, reason: string, idempotencyKey: string) {
    return this.control(projectId, "resume", { reason, epoch }, idempotencyKey);
  }
  /** Dispatch exactly once per approval. A lost response or a failed delivery requires reconciliation. */
  async dispatchApprovedAction<T>(
    projectId: string,
    authorizationId: string,
    action: FactAction,
    deliver: (
      action: Readonly<FactAction>,
      receipt: { releaseEventId: string; authorizationId: string },
    ) => Promise<T>,
  ): Promise<T> {
    if (action.scope === "TASK_CREATION") throw new Error("Użyj createApprovedTask");
    const payload = Object.freeze({ ...action });
    const receipt = z
      .object({
        brainId: z.literal(this.options.brainId),
        projectId: z.literal(projectId),
        actionId: z.literal(payload.actionId),
        authorizationId: z.literal(authorizationId),
        releaseEventId: z.string().min(1),
        payloadHash: z.literal(createHash("sha256").update(actionPayload(payload)).digest("hex")),
        expiresAt: z.number().int(),
        consumedAt: z.number().int(),
      })
      .parse(
        await this.request(
          "projects/" + encodeURIComponent(projectKey.parse(projectId)) + "/action-release",
          "POST",
          { authorizationId, action: payload },
        ),
      );
    if (receipt.consumedAt >= receipt.expiresAt || Date.now() >= receipt.expiresAt)
      throw new Error("Zgoda wygasła");
    return deliver(payload, receipt);
  }
  async createApprovedTask(projectId: string, authorizationId: string, action: FactAction) {
    if (action.scope !== "TASK_CREATION") throw new Error("Wymagany zakres TASK_CREATION");
    return z
      .object({
        brainId: z.literal(this.options.brainId),
        projectId: z.literal(projectId),
        actionId: z.literal(action.actionId),
        authorizationId: z.literal(authorizationId),
        releaseEventId: z.string().min(1),
        taskDocumentId: z.string().min(1),
        taskRevision: z.number().int().positive(),
      })
      .parse(
        await this.request(
          "projects/" + encodeURIComponent(projectKey.parse(projectId)) + "/action-task",
          "POST",
          { authorizationId, action },
        ),
      );
  }
  async status(): Promise<void> {
    const result = z
      .object({ brainId: z.string(), ledgerValid: z.boolean() })
      .parse(await this.request("brain/status"));
    if (result.brainId !== this.options.brainId || !result.ledgerValid)
      throw new Error("Nieprawidłowy mózg lub uszkodzony ledger");
  }
  async recall(
    query: string,
    maxChars = 12000,
    options?: RecallOptions,
    legacyProjectId?: string,
    traceFactId?: string,
  ): Promise<BrainContext> {
    if (
      options &&
      (!options.mode || !options.projectId || (options.mode === "ACTIONABLE" && !options.scope))
    )
      throw new Error("Invalid recall options");
    const context = contextSchema.parse(
      await this.request("brain/recall", "POST", {
        ...options,
        ...(traceFactId === undefined ? {} : { traceFactId }),
        ...(!options && legacyProjectId !== undefined ? { legacyProjectId } : {}),
        query,
        includeCore: true,
        maxChars,
      }),
    );
    if (context.brainId !== this.options.brainId || !context.ledgerValid)
      throw new Error("Nieprawidłowy mózg lub uszkodzony ledger");
    if (
      options &&
      (context.legacy ||
        context.mode !== options.mode ||
        context.projectId !== options.projectId ||
        context.scope !== (options.scope ?? "ALL_ACTIONS"))
    )
      throw new Error("Recall policy mismatch");
    if (options?.mode === "ACTIONABLE")
      z.array(
        z.object({
          actionable: z.literal(true),
          mode: z.literal("ACTIONABLE"),
          status: z.literal("OPEN"),
          eligibility: z.literal("ELIGIBLE"),
          sourceCurrent: z.literal(true),
        }),
      ).parse(context.references);
    return context;
  }
  async startSession(
    projectId: string,
    query: string,
    sessionId: string = randomUUID(),
    maxChars = 12000,
    options?: Omit<RecallOptions, "projectId">,
  ): Promise<ConnectedSession> {
    if (
      options &&
      (!options.mode ||
        (options.mode === "ACTIONABLE" && !options.scope) ||
        (options.sourceRevision && options.mode !== "HISTORY"))
    )
      throw new Error("Invalid session recall options");
    await this.status();
    const raw = sessionSchema.parse(
      await this.request("sessions", "POST", {
        sessionId,
        projectId,
        provider: this.options.provider,
      }),
    );
    if (raw.status !== "OPEN") throw new Error("Sesja jest już zakończona; użyj nowego sessionId");
    const session = JSON.parse(JSON.stringify(raw)) as AgentSession;
    if (session.projectId !== projectId) throw new Error("Session project mismatch");
    const policy = options ? { ...options, projectId } : undefined;
    return new ConnectedSession(
      this,
      session,
      await this.recall(query, maxChars, policy, projectId),
      policy,
    );
  }
  async remember(input: MemoryWrite): Promise<unknown> {
    await this.status();
    return this.request("brain/remember", "POST", input);
  }
  async observe(input: MemoryWrite): Promise<unknown> {
    await this.status();
    return this.request("brain/observe", "POST", input);
  }
  async complete(sessionId: string, entries: readonly MemoryWrite[]): Promise<unknown> {
    await this.status();
    return this.request(`sessions/${encodeURIComponent(sessionId)}/complete`, "POST", { entries });
  }
  /** Hooks around a model/agent callback. A failed task leaves an OPEN session for recovery. */
  async runSession<T>(
    projectId: string,
    query: string,
    work: (
      context: BrainContext,
      session: ConnectedSession,
    ) => Promise<{ result: T; memories: readonly MemoryWrite[] }>,
    sessionId?: string,
    options?: Omit<RecallOptions, "projectId">,
  ): Promise<T> {
    const session = await this.startSession(projectId, query, sessionId, 12000, options);
    const output = await work(session.context, session);
    await session.complete(output.memories);
    return output.result;
  }
}
export class ConnectedSession {
  constructor(
    private readonly client: NeurosaConnect,
    readonly session: AgentSession,
    public context: BrainContext,
    private readonly policy?: RecallOptions,
  ) {}
  async recall(query: string, maxChars = 12000): Promise<BrainContext> {
    this.context = await this.client.recall(query, maxChars, this.policy, this.session.projectId);
    return this.context;
  }
  remember(input: MemoryWrite): Promise<unknown> {
    return this.client.remember({
      ...input,
      projectId: this.session.projectId,
      sessionId: this.session.sessionId,
    });
  }
  complete(entries: readonly MemoryWrite[]): Promise<unknown> {
    return this.client.complete(this.session.sessionId, entries);
  }
}
