import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import {
  KnowledgeConflict,
  scopes,
  type RecallOptions,
  type MemoryWrite,
  type KnowledgeRepository,
  type BrainDocument,
  type BrainWorkspaceRepository,
} from "@neurosa/document-domain";
import {
  ActivationIdConflict,
  ReplayIntegrityError,
  type NeurosaRuntime,
} from "@neurosa/neural-runtime";
import {
  LIFECYCLE_EVENTS,
  type RuntimeRepository,
  type ActivationRequest,
  type BrainEvent,
} from "@neurosa/runtime-domain";
import { normalizeDocumentPath, NativeBrainWorkspace } from "@neurosa/workspace";
import {
  FactActions,
  reviewFacts,
  traceRecall,
  safety,
  Halted,
  SafetyUnavailable,
  requireRunning,
  OwnershipDenied,
  SharedKnowledge,
} from "@neurosa/workspace/knowledge";
import { z } from "zod";
import {
  approveAction,
  releaseAction,
  decideFact,
  dispatchGrants,
  factDecision,
  reviewQuery,
} from "./fact-requests";

const sourceRevisionSchema = z
  .object({
    documentId: z.string().trim().min(1).max(200),
    revision: z.number().int().min(1),
  })
  .strict();

function parseSourceRevision(value: unknown) {
  if (value === undefined) return undefined;
  const parsed = sourceRevisionSchema.safeParse(value);
  if (!parsed.success)
    throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", "Nieprawidłowa rewizja źródła");
  return parsed.data;
}

const memorySchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    content: z.string().min(1).max(900000),
    path: z.string().trim().min(1).max(1000).optional(),
    projectId: z.string().trim().min(1).max(200).optional(),
    sessionId: z.string().trim().min(1).max(200).optional(),
    kind: z.enum(["fact", "decision", "project", "event", "observation"]).optional(),
    factKey: z.string().trim().min(1).max(500).optional(),
    idempotencyKey: z.string().trim().min(1).max(500).optional(),
    expectedRevision: z.number().int().min(0).optional(),
    expectedSourceDocumentId: z.string().trim().min(1).max(200).nullable().optional(),
    pinned: z.boolean().optional(),
    favorite: z.boolean().optional(),
    source: z
      .object({
        type: z.enum(["GOOGLE_DRIVE", "FILE", "CHAT_EXPORT", "SESSION"]),
        id: z.string().min(1).max(2000),
        version: z.string().min(1).max(200),
        modifiedAt: z.iso.datetime().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

function memoryInput(value: unknown): MemoryWrite {
  const result = memorySchema.safeParse(value);
  if (
    !result.success ||
    (result.data.expectedSourceDocumentId !== undefined && result.data.source === undefined)
  )
    throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", "Nieprawidłowy zapis pamięci lub provenance");
  return JSON.parse(JSON.stringify(result.data)) as MemoryWrite;
}

export const BRAIN_API_VERSION = "v1" as const;

export const BRAIN_API_SCOPES = [
  "brain:read",
  "brain:activate",
  "memory:read",
  "memory:write",
  "events:read",
  "human:stop",
  "human:resume",
  "human:facts",
  "human:approve",
  ...Object.values(dispatchGrants),
  "admin",
] as const;

export type BrainApiScope = (typeof BRAIN_API_SCOPES)[number];

const projectIdSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((v) => v.trim() === v && v !== "*");
export const projectAccessSchema = z.union([
  z.literal("legacy-all"),
  z
    .array(z.object({ projectId: projectIdSchema, read: z.boolean(), write: z.boolean() }).strict())
    .refine((rows) => new Set(rows.map((r) => r.projectId)).size === rows.length),
]);
const credentialSchema = z
  .object({
    token: z
      .string()
      .min(24)
      .refine((v) => v.trim() === v),
    agentId: z
      .string()
      .min(1)
      .max(200)
      .refine((v) => v.trim() === v),
    scopes: z.array(z.enum(BRAIN_API_SCOPES)),
    projectAccess: projectAccessSchema.optional(),
  })
  .strict();
export interface BrainApiCredential {
  readonly token: string;
  readonly agentId: string;
  readonly scopes: readonly BrainApiScope[];
  readonly projectAccess?:
    | "legacy-all"
    | readonly { readonly projectId: string; readonly read: boolean; readonly write: boolean }[]
    | undefined;
}
export function parseCredentials(input: unknown): readonly BrainApiCredential[] {
  const result = z.array(credentialSchema).min(1).safeParse(input);
  if (!result.success) throw new Error("Nieprawidłowa konfiguracja uprawnień Brain API");
  const rows = result.data;
  if (
    new Set(rows.map((c) => c.token)).size !== rows.length ||
    new Set(rows.map((c) => c.agentId)).size !== rows.length
  )
    throw new Error("Każdy klient wymaga osobnego tokenu i agentId");
  return rows;
}

export interface BrainApiOptions {
  readonly managedCredential?: (token: string) => BrainApiCredential | undefined;
  readonly credentials: readonly BrainApiCredential[];
  readonly allowedOrigins?: readonly string[];
  readonly maxBodyBytes?: number;
  readonly rateLimitPerMinute?: number;
  readonly now?: () => number;
  readonly idFactory?: () => string;
}

export interface BrainApiStartOptions {
  readonly host?: string;
  readonly port?: number;
  /** Explicit opt-in for a container/private network behind an HTTPS gateway. */
  readonly allowRemote?: boolean;
}

export interface BrainApiAddress {
  readonly host: string;
  readonly port: number;
  readonly url: string;
}

interface AuthContext {
  readonly agentId: string;
  readonly scopes: ReadonlySet<BrainApiScope>;
  readonly tokenKey: string;
  readonly projectAccess: NonNullable<BrainApiCredential["projectAccess"]>;
}

interface JsonError {
  readonly code: string;
  readonly message: string;
  readonly correlationId: string;
}

interface RateEntry {
  count: number;
  resetAt: number;
}

interface DocumentMutationInput {
  readonly title?: unknown;
  readonly path?: unknown;
  readonly content?: unknown;
  readonly pinned?: unknown;
  readonly favorite?: unknown;
  readonly archived?: unknown;
}

interface ActivationInput {
  readonly activationId?: unknown;
  readonly seedNeuronIds?: unknown;
  readonly initialStrength?: unknown;
  readonly maksymalnaLiczbaSkokow?: unknown;
  readonly minimalnaSila?: unknown;
  readonly limitZdarzen?: unknown;
  readonly limitCzasuMs?: unknown;
  readonly trybDeterministyczny?: unknown;
  readonly sourceRevision?: unknown;
}

class ApiProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const explicitRecall = z.object({
  mode: z.enum(["HISTORY", "CURRENT", "ACTIONABLE"]),
  projectId: z
    .string()
    .min(1)
    .max(200)
    .refine((v) => v.trim() === v),
  subjectId: z.string().trim().min(1).max(500).optional(),
  scope: z.enum(scopes).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  sourceRevision: sourceRevisionSchema.optional(),
});
function readMode(input: Record<string, unknown>): RecallOptions | undefined {
  if (
    input.mode === undefined &&
    input.scope === undefined &&
    input.subjectId === undefined &&
    input.projectId === undefined
  )
    return undefined;
  const result = explicitRecall.safeParse(input);
  if (
    !result.success ||
    (result.data.mode === "ACTIONABLE" && !result.data.scope) ||
    (result.data.mode !== "HISTORY" && result.data.sourceRevision)
  )
    throw new ApiProblem(
      400,
      "NIEPRAWIDŁOWE_DANE",
      "Wymagany poprawny tryb, projekt i zakres. Rewizja tylko dla HISTORY.",
    );
  const { mode, projectId, scope, subjectId, sourceRevision, limit } = result.data;
  return {
    mode,
    projectId,
    ...(scope ? { scope } : {}),
    ...(subjectId ? { subjectId } : {}),
    ...(sourceRevision ? { sourceRevision } : {}),
    ...(limit ? { limit } : {}),
  };
}
function safeTokenEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function asString(value: unknown, name: string, required = true): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", `Pole '${name}' musi być niepustym tekstem`);
  }
  return value.trim();
}

function asBoolean(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", `Pole '${name}' musi być wartością logiczną`);
  }
  return value;
}

function asNumber(
  value: unknown,
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
  integer = false,
): number {
  const result = value === undefined ? fallback : value;
  if (
    typeof result !== "number" ||
    !Number.isFinite(result) ||
    result < minimum ||
    result > maximum ||
    (integer && !Number.isInteger(result))
  ) {
    throw new ApiProblem(
      400,
      "NIEPRAWIDŁOWE_DANE",
      `Pole '${name}' musi mieścić się w zakresie ${String(minimum)}–${String(maximum)}`,
    );
  }
  return result;
}

function json(
  response: ServerResponse,
  status: number,
  payload: unknown,
  correlationId: string,
  headers: Readonly<Record<string, string>> = {},
): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-correlation-id": correlationId,
    ...headers,
  });
  response.end(`${JSON.stringify(payload)}\n`);
}

function pathParts(request: IncomingMessage): string[] {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  return url.pathname.split("/").filter(Boolean);
}

function query(request: IncomingMessage): URLSearchParams {
  return new URL(request.url ?? "/", "http://127.0.0.1").searchParams;
}

function documentSummary(document: BrainDocument): unknown {
  return {
    documentId: document.documentId,
    title: document.title,
    path: document.path,
    tags: document.tags,
    revision: document.revision,
    sourceType: document.sourceType,
    archived: document.archived,
    deletedAt: document.deletedAt,
    updatedAt: document.updatedAt,
  };
}

export class BrainEventStream {
  private readonly clients = new Map<ServerResponse, (event: BrainEvent) => boolean>();

  subscribe(
    response: ServerResponse,
    correlationId: string,
    accept: (event: BrainEvent) => boolean,
  ): void {
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-correlation-id": correlationId,
    });
    response.write(`event: polaczono\ndata: ${JSON.stringify({ status: "POŁĄCZONO" })}\n\n`);
    this.clients.set(response, accept);
    response.on("close", () => this.clients.delete(response));
  }

  publish(events: readonly BrainEvent[]): void {
    for (const event of events) {
      const frame = `id: ${event.eventId}\nevent: ${event.eventType}\ndata: ${JSON.stringify(event)}\n\n`;
      for (const [client, accept] of this.clients) if (accept(event)) client.write(frame);
    }
  }

  close(): void {
    for (const client of this.clients.keys()) client.end();
    this.clients.clear();
  }
}

export class BrainApiServer {
  private readonly server: Server;
  private readonly workspace: NativeBrainWorkspace;
  private readonly knowledge: SharedKnowledge;
  private readonly eventStream = new BrainEventStream();
  private readonly rates = new Map<string, RateEntry>();
  private readonly managedCredential: BrainApiOptions["managedCredential"];
  private readonly credentials: readonly BrainApiCredential[];
  private readonly allowedOrigins: ReadonlySet<string>;
  private readonly maxBodyBytes: number;
  private readonly rateLimitPerMinute: number;
  private readonly now: () => number;
  private readonly idFactory: () => string;
  private address: BrainApiAddress | null = null;
  private publishedSequence = 0;

  constructor(
    private readonly runtime: NeurosaRuntime,
    private readonly repository: BrainWorkspaceRepository & KnowledgeRepository & RuntimeRepository,
    options: BrainApiOptions,
  ) {
    if (options.credentials.length === 0) {
      throw new Error("Brain API wymaga co najmniej jednego lokalnego tokenu dostępu");
    }
    for (const credential of options.credentials) {
      if (credential.token.length < 24) {
        throw new Error("Token Brain API musi mieć co najmniej 24 znaki");
      }
    }
    this.managedCredential = options.managedCredential;
    this.credentials = parseCredentials(options.credentials);
    this.allowedOrigins = new Set(options.allowedOrigins ?? []);
    this.maxBodyBytes = options.maxBodyBytes ?? 1024 * 1024;
    this.rateLimitPerMinute = options.rateLimitPerMinute ?? 120;
    this.now = options.now ?? Date.now;
    this.idFactory = options.idFactory ?? randomUUID;
    this.workspace = new NativeBrainWorkspace(repository);
    this.knowledge = new SharedKnowledge(repository, runtime.getProgram().brainId);
    this.publishedSequence = runtime.listEvents().at(-1)?.sequence ?? 0;
    this.server = createServer((request, response) => {
      void this.handle(request, response);
    });
  }

  async start(options: BrainApiStartOptions = {}): Promise<BrainApiAddress> {
    if (this.address !== null) return this.address;
    const host = options.host ?? "127.0.0.1";
    if (
      host !== "127.0.0.1" &&
      host !== "::1" &&
      host !== "localhost" &&
      options.allowRemote !== true
    ) {
      throw new Error("Brain API domyślnie może nasłuchiwać wyłącznie lokalnie");
    }
    await new Promise<void>((resolveStart, rejectStart) => {
      this.server.once("error", rejectStart);
      this.server.listen(options.port ?? 0, host, () => {
        this.server.off("error", rejectStart);
        resolveStart();
      });
    });
    const address = this.server.address() as AddressInfo;
    const urlHost = host.includes(":") ? `[${host}]` : host;
    this.address = { host, port: address.port, url: `http://${urlHost}:${String(address.port)}` };
    return this.address;
  }

  async close(): Promise<void> {
    this.eventStream.close();
    if (!this.server.listening) return;
    await new Promise<void>((resolveClose, rejectClose) => {
      this.server.close((error) => (error === undefined ? resolveClose() : rejectClose(error)));
    });
    this.address = null;
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const correlationId = this.correlationId(request);
    try {
      this.applyCors(request, response, correlationId);
      if (request.method === "OPTIONS") {
        response.writeHead(204, { "x-correlation-id": correlationId });
        response.end();
        return;
      }
      if (request.method === "GET" && request.url === "/health") {
        json(
          response,
          200,
          { status: "OK", service: "NEUROSA-HB Brain API", version: BRAIN_API_VERSION },
          correlationId,
        );
        return;
      }
      const auth = this.authenticate(request);
      const requestedBrain = request.headers["x-neurosa-brain-id"];
      if (requestedBrain !== undefined && requestedBrain !== this.runtime.getProgram().brainId)
        throw new ApiProblem(409, "INNY_MÓZG", "Klient wskazuje inny canonical brainId");
      this.enforceRate(auth, request);
      try {
        await this.route(request, response, auth, correlationId);
      } finally {
        const committed = this.runtime
          .listEvents()
          .filter((event) => event.sequence > this.publishedSequence);
        this.publishedSequence = committed.at(-1)?.sequence ?? this.publishedSequence;
        this.eventStream.publish(committed);
      }
    } catch (error: unknown) {
      const problem =
        error instanceof Halted
          ? new ApiProblem(423, "HALTED", "Projekt zatrzymany")
          : error instanceof SafetyUnavailable
            ? new ApiProblem(503, "UNKNOWN", "Stan STOP niedostępny")
            : error instanceof OwnershipDenied
              ? new ApiProblem(403, "BRAK_UPRAWNIEŃ", "Brak dostępu do dokumentu")
              : error instanceof KnowledgeConflict
                ? new ApiProblem(
                    409,
                    "KONFLIKT",
                    `${error.message}; aktualna rewizja: ${String(error.currentRevision ?? "UNKNOWN")}`,
                  )
                : error instanceof ActivationIdConflict
                  ? new ApiProblem(409, "KONFLIKT_AKTYWACJI", error.message)
                  : error instanceof ReplayIntegrityError
                    ? new ApiProblem(409, "NIEZGODNY_REPLAY", error.message)
                    : error instanceof ApiProblem
                      ? error
                      : new ApiProblem(500, "BŁĄD_WEWNĘTRZNY", "Wewnętrzny błąd Brain API");
      const payload: JsonError = { code: problem.code, message: problem.message, correlationId };
      json(response, problem.status, payload, correlationId);
    }
  }

  private async route(
    request: IncomingMessage,
    response: ServerResponse,
    auth: AuthContext,
    correlationId: string,
  ): Promise<void> {
    const parts = pathParts(request);
    if (parts[0] !== "api" || parts[1] !== BRAIN_API_VERSION) {
      throw new ApiProblem(404, "NIE_ZNALEZIONO", "Nie znaleziono endpointu Brain API");
    }
    const route = parts.slice(2);
    if (route.length === 3 && route[0] === "projects" && route[1] && route[2]) {
      const projectId = decodeURIComponent(route[1]);
      const op = route[2];
      if (!projectIdSchema.safeParse(projectId).success) this.denyProject();
      const brainId = this.runtime.getProgram().brainId;
      if (
        request.method === "POST" &&
        [
          "fact-review",
          "fact-decisions",
          "action-approvals",
          "action-release",
          "action-task",
        ].includes(op)
      ) {
        const input = async <T>(schema: z.ZodType<T>) => {
          const parsed = schema.safeParse(await this.readJson(request));
          if (!parsed.success) throw new ApiProblem(400, "INVALID", "Nieprawidłowe dane operacji");
          return parsed.data;
        };
        const operator = (scope: BrainApiScope) => {
          if (
            !auth.scopes.has(scope) ||
            auth.projectAccess === "legacy-all" ||
            !auth.projectAccess.some((g) => g.projectId === projectId && g.write)
          )
            this.denyProject();
        };
        if (op === "fact-review") {
          this.requireProject(auth, projectId, "read");
          this.requireScope(auth, "brain:read");
          operator("human:facts");
          const query = await input(reviewQuery);
          json(
            response,
            200,
            reviewFacts(this.repository, this.knowledge, brainId, projectId, query),
            correlationId,
          );
        } else if (op === "fact-decisions") {
          operator("human:facts");
          const command = await input(factDecision);
          const result = this.repository.atomic(() => {
            if (command.operation === "register") {
              if (this.knowledge.owners().get(command.documentId) !== projectId) this.denyProject();
              const doc = this.repository.loadDocument(command.documentId);
              if (
                !doc ||
                doc.archived ||
                doc.deletedAt !== null ||
                doc.revision !== command.documentRevision
              )
                throw new KnowledgeConflict("Źródło jest już nieaktualne");
            }
            return decideFact(this.knowledge, projectId, auth.agentId, command);
          });
          json(response, 200, result, correlationId);
        } else {
          const actions = new FactActions(this.repository, brainId, projectId, this.now);
          if (op === "action-approvals") {
            operator("human:approve");
            const command = await input(approveAction);
            json(
              response,
              200,
              actions.approve(command.action, command.principalId, auth.agentId, command.reason),
              correlationId,
            );
          } else {
            const command = await input(releaseAction);
            operator(dispatchGrants[command.action.scope]);
            if ((op === "action-task") !== (command.action.scope === "TASK_CREATION"))
              throw new ApiProblem(400, "INVALID", "Niewłaściwa operacja dla zakresu akcji");
            const result = this.repository.atomic(() => {
              const receipt = actions.release(
                command.action,
                command.authorizationId,
                auth.agentId,
              );
              if (op !== "action-task") return receipt;
              const { document } = this.knowledge.write(auth.agentId, {
                projectId,
                kind: "event",
                title: "Zadanie · " + command.action.target,
                content: command.action.content,
              });
              return {
                ...receipt,
                taskDocumentId: document.documentId,
                taskRevision: document.revision,
              };
            });
            json(response, 200, result, correlationId);
          }
        }
        return;
      }
      if (request.method === "GET" && op === "state") {
        this.requireProject(auth, projectId, "read");
        json(response, 200, safety(this.repository, brainId, projectId), correlationId);
        return;
      }
      if (request.method === "POST" && (op === "stop" || op === "resume")) {
        if (
          !auth.scopes.has(op === "stop" ? "human:stop" : "human:resume") ||
          auth.projectAccess === "legacy-all" ||
          !auth.projectAccess.some((g) => g.projectId === projectId && g.write)
        )
          this.denyProject();
        const key = request.headers["idempotency-key"];
        const schema = z.object({ reason: z.string().trim().min(1).max(500) });
        const parsed = (
          op === "stop"
            ? schema.strict()
            : schema.extend({ epoch: z.number().int().positive() }).strict()
        ).safeParse(await this.readJson(request));
        if (!parsed.success || typeof key !== "string" || !key.trim() || key.length > 200)
          throw new ApiProblem(400, "INVALID", "Wymagany klucz i prawidłowe dane");
        json(
          response,
          200,
          safety(this.repository, brainId, projectId, {
            ...parsed.data,
            key,
            actorId: auth.agentId,
          }),
          correlationId,
        );
        return;
      }
    }

    // Global runtime routes still require explicit shared access.
    if (
      auth.projectAccess !== "legacy-all" &&
      ![
        "brain/events",
        "brain/events/stream",
        "brain/status",
        "brain/recall",
        "brain/remember",
        "brain/observe",
        "brain/source",
        "documents",
      ].includes(route.join("/")) &&
      !(route[0] === "documents" && route.length === 2) &&
      route[0] !== "sessions"
    )
      this.denyProject();

    if (request.method === "GET" && route.join("/") === "brain/status") {
      this.requireScope(auth, "brain:read");
      const program = this.runtime.getProgram();
      const verification = this.runtime.verifyLedger();
      json(
        response,
        200,
        {
          status: "GOTOWY",
          version: BRAIN_API_VERSION,
          brainId: program.brainId,
          sourceHash: program.sourceHash,
          regions: program.regions.length,
          neurons: this.runtime.getNeuronStates().length,
          synapses: this.runtime.getSynapseStates().length,
          ledgerValid: verification.valid,
        },
        correlationId,
      );
      return;
    }

    if (request.method === "GET" && route.join("/") === "brain/regions") {
      this.requireScope(auth, "brain:read");
      json(response, 200, { regions: this.runtime.getProgram().regions }, correlationId);
      return;
    }

    if (request.method === "GET" && route.join("/") === "brain/neurons") {
      this.requireScope(auth, "brain:read");
      json(response, 200, { neurons: this.runtime.getNeuronStates() }, correlationId);
      return;
    }

    if (
      request.method === "GET" &&
      route[0] === "brain" &&
      route[1] === "neurons" &&
      route[2] !== undefined
    ) {
      this.requireScope(auth, "brain:read");
      const neuron = this.runtime.getNeuronStates().find((candidate) => candidate.id === route[2]);
      if (neuron === undefined)
        throw new ApiProblem(404, "NIE_ZNALEZIONO", `Nie znaleziono neuronu '${route[2]}'`);
      json(response, 200, neuron, correlationId);
      return;
    }

    if (request.method === "GET" && route.join("/") === "brain/synapses") {
      this.requireScope(auth, "brain:read");
      json(response, 200, { synapses: this.runtime.getSynapseStates() }, correlationId);
      return;
    }

    if (
      request.method === "GET" &&
      ["brain/events", "brain/events/stream"].includes(route.join("/"))
    ) {
      this.requireScope(auth, "events:read");
      const params = query(request);
      const accept = this.eventFilter(auth, params.get("projectId"));
      const raw = params.get("afterSequence") ?? "0";
      let after = Number(raw);
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(after))
        throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", "Nieprawidłowy kursor");
      const stream = route[2] === "stream";
      const snapshot = this.runtime.listEvents();
      const last = request.headers["last-event-id"];
      if (stream && last !== undefined) {
        const found = snapshot.find((e) => e.eventId === last && accept(e));
        if (!found) throw new ApiProblem(409, "KONFLIKT", "Niedostępny kursor");
        after = found.sequence;
      }
      const events = snapshot.filter((e) => e.sequence > after && accept(e));
      if (!stream) {
        json(response, 200, { events }, correlationId);
        return;
      }
      const watermark = Math.max(after, snapshot.at(-1)?.sequence ?? 0);
      this.eventStream.subscribe(
        response,
        correlationId,
        (e) => e.sequence > watermark && accept(e),
      );
      for (const event of events)
        response.write(
          `id: ${event.eventId}\nevent: ${event.eventType}\ndata: ${JSON.stringify(event)}\n\n`,
        );
      return;
    }
    if (request.method === "GET" && route.join("/") === "brain/ledger/verify") {
      this.requireScope(auth, "brain:read");
      json(response, 200, this.runtime.verifyLedger(), correlationId);
      return;
    }

    if (request.method === "POST" && route.join("/") === "brain/activate") {
      this.requireScope(auth, "brain:activate");
      const body = (await this.readJson(request)) as ActivationInput;
      const seedNeuronIds = Array.isArray(body.seedNeuronIds)
        ? body.seedNeuronIds.map((value) => asString(value, "seedNeuronIds") as string)
        : [];
      if (seedNeuronIds.length === 0) {
        throw new ApiProblem(
          400,
          "NIEPRAWIDŁOWE_DANE",
          "Wymagany jest co najmniej jeden neuron startowy",
        );
      }
      const activationId = asString(body.activationId, "activationId", false) ?? this.idFactory();
      const activation: ActivationRequest = {
        activationId,
        seedNeuronIds,
        initialStrength: asNumber(body.initialStrength, "initialStrength", 1, 0, 1),
        maksymalnaLiczbaSkokow: asNumber(
          body.maksymalnaLiczbaSkokow,
          "maksymalnaLiczbaSkokow",
          8,
          0,
          64,
          true,
        ),
        minimalnaSila: asNumber(body.minimalnaSila, "minimalnaSila", 0.01, 0, 1),
        limitZdarzen: asNumber(body.limitZdarzen, "limitZdarzen", 500, 1, 10_000, true),
        limitCzasuMs: asNumber(body.limitCzasuMs, "limitCzasuMs", 5_000, 10, 60_000, true),
        trybDeterministyczny: asBoolean(body.trybDeterministyczny, "trybDeterministyczny") ?? true,
      };
      const requestedRevision = parseSourceRevision(body.sourceRevision);
      if (requestedRevision !== undefined) this.requireScope(auth, "memory:read");
      const snapshot =
        requestedRevision === undefined
          ? undefined
          : this.sourceSnapshot(requestedRevision.documentId, requestedRevision.revision);
      const result = this.repository.atomic(() => {
        if (!this.repository.verifyLedger().valid) throw new SafetyUnavailable();
        requireRunning(this.repository, this.runtime.getProgram().brainId);
        return this.runtime.activate(
          activation,
          snapshot === undefined
            ? undefined
            : {
                documentId: snapshot.documentId,
                documentRevision: snapshot.revision,
                documentHash: snapshot.contentHash,
              },
        );
      });
      json(response, 200, result, correlationId);
      return;
    }

    if (
      request.method === "GET" &&
      route.length === 4 &&
      route[0] === "brain" &&
      route[1] === "activations" &&
      route[2] !== undefined &&
      route[3] === "replay"
    ) {
      this.requireScope(auth, "brain:read");
      this.requireScope(auth, "memory:read");
      const proof = this.runtime.replayActivation(route[2]);
      const historical = this.sourceSnapshot(
        proof.provenance.documentId,
        proof.provenance.documentRevision,
      );
      if (historical.contentHash !== proof.provenance.documentHash)
        throw new ReplayIntegrityError("Historyczny dokument nie zgadza się ze śladem aktywacji");
      const current = this.repository.loadDocument(proof.provenance.documentId);
      const sourceCurrent =
        current !== null &&
        current.revision === proof.provenance.documentRevision &&
        current.contentHash === proof.provenance.documentHash &&
        current.deletedAt === null &&
        !current.archived;
      json(
        response,
        200,
        {
          ...proof,
          sourceCurrent,
          currentRevision: current?.revision ?? null,
        },
        correlationId,
      );
      return;
    }

    if (
      request.method === "GET" &&
      route[0] === "brain" &&
      route[1] === "activations" &&
      route[2] !== undefined
    ) {
      this.requireScope(auth, "brain:read");
      const activation = this.runtime.inspectActivation(route[2]);
      if (activation === null)
        throw new ApiProblem(404, "NIE_ZNALEZIONO", `Nie znaleziono aktywacji '${route[2]}'`);
      json(response, 200, activation, correlationId);
      return;
    }

    if (request.method === "GET" && route.join("/") === "brain/source") {
      this.requireScope(auth, "memory:read");
      const source = memorySchema.shape.source.unwrap().pick({ type: true, id: true });
      const parsed = source
        .extend({ projectId: projectIdSchema })
        .strict()
        .safeParse(Object.fromEntries(query(request)));
      if (!parsed.success)
        throw new ApiProblem(
          400,
          "NIEPRAWIDŁOWE_DANE",
          "Wymagany projekt, typ i identyfikator źródła",
        );
      const { projectId, type, id } = parsed.data;
      this.requireProject(auth, projectId, "read");
      json(response, 200, this.knowledge.sourceState(projectId, { type, id }), correlationId);
      return;
    }

    if (request.method === "GET" && route.length === 1 && route[0] === "documents") {
      this.requireScope(auth, "memory:read");
      const params = query(request);
      const search = params.get("q")?.trim();
      if (
        params.has("mode") ||
        params.has("projectId") ||
        params.has("scope") ||
        params.has("subjectId")
      ) {
        const options = readMode({
          ...Object.fromEntries(params),
          limit: Number(params.get("limit") ?? 20),
        });
        if (!options || !search || params.has("sourceRevision"))
          throw new ApiProblem(
            400,
            "NIEPRAWIDŁOWE_DANE",
            "Wymagane zapytanie q bez sourceRevision",
          );
        this.requireProject(auth, options.projectId, "read");
        const result = this.knowledge.recall(search, options, false);
        json(
          response,
          200,
          { ...result, results: "memories" in result ? result.memories : [] },
          correlationId,
        );
        return;
      }
      const ids = this.readableIds(auth);
      if (search !== undefined && search.length > 0) {
        json(
          response,
          200,
          {
            mode: "HISTORY",
            legacy: true,
            actionable: false,
            results: this.repository
              .searchDocuments(search, 20, ids)
              .filter((h) => !ids || ids.includes(h.document.documentId)),
          },
          correlationId,
        );
      } else {
        json(
          response,
          200,
          {
            documents: this.repository
              .listDocuments()
              .filter((d) => !ids || ids.includes(d.documentId))
              .map(documentSummary),
          },
          correlationId,
        );
      }
      return;
    }

    if (request.method === "GET" && route[0] === "documents" && route[1] !== undefined) {
      this.requireScope(auth, "memory:read");
      this.checkDocument(auth, route[1], "read");
      json(response, 200, this.workspace.getDocument(route[1]), correlationId);
      return;
    }

    if (request.method === "POST" && route.length === 1 && route[0] === "documents") {
      this.requireScope(auth, "memory:write");
      const input = memoryInput(await this.readJson(request));
      this.checkWrite(auth, input);
      if (input.path === undefined)
        throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", "Wymagana ścieżka dokumentu");
      const result = this.knowledge.write(auth.agentId, input);
      json(response, result.deduplicated ? 200 : 201, result.document, correlationId);
      return;
    }

    if (request.method === "PATCH" && route[0] === "documents" && route[1] !== undefined) {
      this.requireScope(auth, "memory:write");
      const body = (await this.readJson(request)) as DocumentMutationInput;
      this.checkDocument(auth, route[1], "write");
      const title = asString(body.title, "title", false);
      const path = asString(body.path, "path", false);
      if (path !== undefined) this.checkPath(auth, path, route[1]);
      const content = asString(body.content, "content", false);
      const pinned = asBoolean(body.pinned, "pinned");
      const favorite = asBoolean(body.favorite, "favorite");
      const archived = asBoolean(body.archived, "archived");
      const document = this.knowledge.update(
        auth.agentId,
        route[1],
        {
          ...(title === undefined ? {} : { title }),
          ...(path === undefined ? {} : { path }),
          ...(content === undefined ? {} : { content }),
          ...(pinned === undefined ? {} : { pinned }),
          ...(favorite === undefined ? {} : { favorite }),
          ...(archived === undefined ? {} : { archived }),
        },
        (body as { expectedRevision?: unknown }).expectedRevision === undefined
          ? undefined
          : asNumber(
              (body as { expectedRevision?: unknown }).expectedRevision,
              "expectedRevision",
              0,
              0,
              Number.MAX_SAFE_INTEGER,
              true,
            ),
      );
      json(response, 200, document, correlationId);
      return;
    }

    if (request.method === "DELETE" && route[0] === "documents" && route[1] !== undefined) {
      this.requireScope(auth, "memory:write");
      this.checkDocument(auth, route[1], "write");
      const expected = query(request).get("expectedRevision");
      this.knowledge.remove(
        auth.agentId,
        route[1],
        expected === null
          ? undefined
          : asNumber(Number(expected), "expectedRevision", 0, 0, Number.MAX_SAFE_INTEGER, true),
      );
      response.writeHead(204, { "x-correlation-id": correlationId });
      response.end();
      return;
    }

    if (request.method === "POST" && route.join("/") === "brain/recall") {
      this.requireScope(auth, "memory:read");
      const body = (await this.readJson(request)) as {
        query?: unknown;
        limit?: unknown;
        maxChars?: unknown;
        includeCore?: unknown;
        traceFactId?: unknown;
        sourceRevision?: unknown;
      };
      if (["mode", "scope", "subjectId", "projectId"].some((k) => query(request).has(k)))
        throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", "Parametry recall wymagane w JSON");
      const options = readMode(body);
      const traceFactId =
        body.traceFactId === undefined
          ? undefined
          : z.string().trim().min(1).max(200).safeParse(body.traceFactId);
      if (traceFactId && (!options || !traceFactId.success))
        throw new ApiProblem(400, "INVALID", "Ślad wymaga jawnego trybu i identyfikatora faktu");
      if (options) {
        this.requireProject(auth, options.projectId, "read");
        const search = asString(body.query, "query") as string;
        const core = asBoolean(body.includeCore, "includeCore") ?? false;
        if (core) this.requireScope(auth, "brain:read");
        if (options.sourceRevision && !core)
          throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", "Historyczny recall wymaga includeCore");
        const maxChars = asNumber(body.maxChars, "maxChars", 12000, 512, 64000, true);
        if (traceFactId) this.requireProject(auth, options.projectId, "write");
        const result = traceFactId?.success
          ? traceRecall(
              this.repository,
              this.knowledge,
              this.runtime.getProgram().brainId,
              auth.agentId,
              search,
              options,
              core,
              maxChars,
              traceFactId.data,
            )
          : this.knowledge.recall(search, options, core, maxChars);
        json(response, 200, { query: search, ...result }, correlationId);
        return;
      }
      const hint = (body as { legacyProjectId?: unknown }).legacyProjectId;
      const ids = this.readableIds(auth, hint);
      const sourceRevision = parseSourceRevision(body.sourceRevision);
      if (sourceRevision !== undefined && body.includeCore !== true)
        throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", "Historyczny recall wymaga includeCore");
      const search = asString(body.query, "query") as string;
      const limit = asNumber(body.limit, "limit", 10, 1, 100, true);
      if (body.includeCore === true) {
        this.requireScope(auth, "brain:read");
        const maxChars = asNumber(body.maxChars, "maxChars", 12000, 512, 64000, true);
        json(
          response,
          200,
          {
            query: search,
            brainId: this.runtime.getProgram().brainId,
            ledgerValid: this.runtime.verifyLedger().valid,
            mode: "HISTORY",
            legacy: true,
            actionable: false,
            ...this.knowledge.context(search, maxChars, limit, sourceRevision, ids),
          },
          correlationId,
        );
      } else {
        json(
          response,
          200,
          {
            query: search,
            mode: "HISTORY",
            legacy: true,
            actionable: false,
            memories: this.repository
              .searchDocuments(search, limit, ids)
              .filter((h) => !ids || ids.includes(h.document.documentId)),
          },
          correlationId,
        );
      }
      return;
    }

    if (
      request.method === "POST" &&
      (route.join("/") === "brain/remember" || route.join("/") === "brain/observe")
    ) {
      this.requireScope(auth, "memory:write");
      let input = memoryInput(await this.readJson(request));
      this.checkWrite(auth, input);
      if (
        input.path === undefined &&
        input.factKey === undefined &&
        input.source === undefined &&
        input.idempotencyKey === undefined
      )
        input = {
          ...input,
          path: `agent/${encodeURIComponent(auth.agentId)}/${route[1] === "observe" ? "obserwacja" : "pamięć"}-${this.idFactory()}.md`,
        };
      const result = this.knowledge.write(auth.agentId, input);
      json(
        response,
        result.deduplicated ? 200 : 201,
        { status: "ZAPAMIĘTANO", ...result },
        correlationId,
      );
      return;
    }

    if (request.method === "POST" && route.join("/") === "sessions") {
      this.requireScope(auth, "memory:write");
      this.requireScope(auth, "brain:read");
      const parsed = z
        .object({
          sessionId: z.string().min(1).max(200),
          projectId: z.string().min(1).max(200),
          provider: z.string().min(1).max(100),
        })
        .strict()
        .safeParse(await this.readJson(request));
      if (!parsed.success)
        throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", "Nieprawidłowe dane sesji");
      const { sessionId, projectId, provider } = parsed.data;
      this.requireProject(auth, projectId, "write");
      json(
        response,
        200,
        this.knowledge.startSession(auth.agentId, sessionId, projectId, provider),
        correlationId,
      );
      return;
    }
    if (
      request.method === "POST" &&
      route[0] === "sessions" &&
      route[1] !== undefined &&
      route[2] === "complete" &&
      route.length === 3
    ) {
      this.requireScope(auth, "memory:write");
      const parsed = z
        .object({ entries: z.array(z.unknown()).max(100) })
        .strict()
        .safeParse(await this.readJson(request));
      if (!parsed.success)
        throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", "Wymagana lista wyników sesji (maks. 100)");
      const id = decodeURIComponent(route[1]);
      const session = this.knowledge.session(id, auth.agentId);
      this.requireProject(auth, session.projectId, "write");
      const entries = parsed.data.entries.map(memoryInput);
      for (const entry of entries) this.checkWrite(auth, entry, session.projectId);
      json(response, 200, this.knowledge.completeSession(auth.agentId, id, entries), correlationId);
      return;
    }
    if (
      request.method === "GET" &&
      route[0] === "sessions" &&
      route[1] !== undefined &&
      route.length === 2
    ) {
      this.requireScope(auth, "memory:read");
      const session = this.knowledge.session(decodeURIComponent(route[1]), auth.agentId);
      this.requireProject(auth, session.projectId, "read");
      json(response, 200, session, correlationId);
      return;
    }

    throw new ApiProblem(404, "NIE_ZNALEZIONO", "Nie znaleziono endpointu Brain API");
  }

  private sourceSnapshot(documentId: string, revision: number) {
    const current = this.repository.loadDocument(documentId);
    const historical = this.repository
      .listDocumentRevisions(documentId)
      .find((entry) => entry.revision === revision);
    if (historical === undefined || current === null)
      throw new KnowledgeConflict("Nie istnieje żądana rewizja dokumentu", current?.revision);
    const contentHash = createHash("sha256").update(historical.snapshot.content).digest("hex");
    if (
      contentHash !== historical.contentHash ||
      contentHash !== historical.snapshot.contentHash ||
      historical.snapshot.revision !== revision ||
      historical.snapshot.documentId !== documentId
    )
      throw new ReplayIntegrityError("Nieprawidłowy hash historycznego źródła");
    return historical;
  }

  private authenticate(request: IncomingMessage): AuthContext {
    const header = request.headers.authorization;
    if (header === undefined || !header.startsWith("Bearer ")) {
      throw new ApiProblem(401, "BRAK_UWIERZYTELNIENIA", "Wymagany jest lokalny token Bearer");
    }
    const token = header.slice("Bearer ".length);
    const credential =
      this.credentials.find((candidate) => safeTokenEqual(candidate.token, token)) ??
      this.managedCredential?.(token);
    if (credential === undefined) {
      throw new ApiProblem(401, "NIEPRAWIDŁOWY_TOKEN", "Token dostępu jest nieprawidłowy");
    }
    return {
      agentId: credential.agentId,
      scopes: new Set(credential.scopes),
      tokenKey: credential.agentId,
      projectAccess: credential.projectAccess ?? [],
    };
  }

  private requireProject(
    auth: AuthContext,
    projectId: string | undefined,
    operation: "read" | "write",
  ): void {
    this.requireScope(auth, operation === "read" ? "memory:read" : "memory:write");
    if (auth.projectAccess === "legacy-all") return;
    if (!auth.projectAccess.some((g) => g.projectId === projectId && g[operation]))
      this.denyProject();
  }
  private denyProject(): never {
    throw new ApiProblem(403, "BRAK_UPRAWNIEŃ", "Brak uprawnień do operacji w projekcie");
  }
  private eventFilter(auth: AuthContext, project: string | null) {
    const grants = auth.projectAccess;
    if (grants === "legacy-all" && project === null) return () => true;
    const allowed =
      grants === "legacy-all"
        ? null
        : new Set(grants.filter((g) => g.read).map((g) => g.projectId));
    if (
      allowed?.size === 0 ||
      (project !== null && (!project.trim() || (allowed && !allowed.has(project))))
    )
      this.denyProject();
    const brain = this.runtime.getProgram().brainId;
    return (event: BrainEvent) => {
      const data = event.payload as {
        projectId?: unknown;
        brainId?: unknown;
        row?: { projectId?: unknown; brainId?: unknown };
      };
      const lifecycle = LIFECYCLE_EVENTS.some((t) => t === event.eventType);
      const session =
        event.eventType === "SESSION_STARTED" || event.eventType === "SESSION_COMPLETED";
      if (
        !lifecycle &&
        !session &&
        !["MEMORY_WRITTEN", "SOURCE_LINKED", "DOCUMENT_UPDATED", "DOCUMENT_DELETED"].includes(
          event.eventType,
        )
      )
        return false;
      const record = lifecycle ? data?.row : data;
      if (!record || (!session && record.brainId !== brain)) return false;
      const id = record.projectId;
      return (
        typeof id === "string" &&
        (project === null || project === id) &&
        (!allowed || allowed.has(id))
      );
    };
  }
  private readableIds(auth: AuthContext, hint?: unknown) {
    if (auth.projectAccess === "legacy-all") return undefined;
    const readable = auth.projectAccess.filter((g) => g.read);
    const project = hint === undefined && readable.length === 1 ? readable[0]?.projectId : hint;
    if (typeof project !== "string") this.denyProject();
    this.requireProject(auth, project, "read");
    return [...this.knowledge.owners()].filter(([, owner]) => owner === project).map(([id]) => id);
  }
  private checkDocument(auth: AuthContext, id: string, operation: "read" | "write") {
    if (auth.projectAccess === "legacy-all") return;
    this.requireProject(auth, this.knowledge.owners().get(id) ?? undefined, operation);
  }
  private checkPath(auth: AuthContext, path: string, id?: string, project?: string) {
    let normalized: string;
    try {
      normalized = normalizeDocumentPath(path);
    } catch {
      throw new ApiProblem(400, "NIEPRAWIDŁOWE_DANE", "Nieprawidłowa ścieżka");
    }
    if (auth.projectAccess === "legacy-all") return;
    const doc = this.repository.loadDocumentByPath(normalized);
    if (
      doc &&
      (id !== undefined
        ? doc.documentId !== id
        : this.knowledge.owners().get(doc.documentId) !== project)
    )
      this.denyProject();
  }
  private checkWrite(auth: AuthContext, input: MemoryWrite, sessionProject?: string) {
    this.requireProject(auth, sessionProject ?? input.projectId, "write");
    if (input.path !== undefined)
      this.checkPath(auth, input.path, undefined, sessionProject ?? input.projectId);
  }

  private requireScope(auth: AuthContext, scope: BrainApiScope): void {
    if (!auth.scopes.has(scope) && !auth.scopes.has("admin")) {
      throw new ApiProblem(403, "BRAK_UPRAWNIEŃ", `Token nie posiada wymaganego scope '${scope}'`);
    }
  }

  private enforceRate(auth: AuthContext, request: IncomingMessage): void {
    const now = this.now();
    const key = `${auth.tokenKey}:${request.method ?? "GET"}:${new URL(request.url ?? "/", "http://127.0.0.1").pathname}`;
    const current = this.rates.get(key);
    const entry =
      current === undefined || current.resetAt <= now
        ? { count: 0, resetAt: now + 60_000 }
        : current;
    entry.count += 1;
    this.rates.set(key, entry);
    if (entry.count > this.rateLimitPerMinute) {
      throw new ApiProblem(429, "LIMIT_ZAPYTAŃ", "Przekroczono lokalny limit zapytań Brain API");
    }
  }

  private applyCors(
    request: IncomingMessage,
    response: ServerResponse,
    correlationId: string,
  ): void {
    const origin = request.headers.origin;
    if (origin === undefined) return;
    if (!this.allowedOrigins.has(origin)) {
      throw new ApiProblem(
        403,
        "NIEDOZWOLONE_POCHODZENIE",
        "Pochodzenie żądania nie jest dozwolone",
      );
    }
    response.setHeader("access-control-allow-origin", origin);
    response.setHeader("vary", "Origin");
    response.setHeader(
      "access-control-allow-headers",
      "authorization, content-type, x-correlation-id, x-neurosa-brain-id, last-event-id",
    );
    response.setHeader("access-control-allow-methods", "GET, POST, PATCH, DELETE, OPTIONS");
    response.setHeader("x-correlation-id", correlationId);
  }

  private correlationId(request: IncomingMessage): string {
    const provided = request.headers["x-correlation-id"];
    return typeof provided === "string" && /^[A-Za-z0-9._:-]{1,128}$/u.test(provided)
      ? provided
      : this.idFactory();
  }

  private async readJson(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer<ArrayBufferLike>[] = [];
    let size = 0;
    for await (const chunk of request) {
      const raw: unknown = chunk;
      if (!(raw instanceof Uint8Array)) {
        throw new ApiProblem(
          400,
          "NIEPRAWIDŁOWY_PAYLOAD",
          "Fragment żądania ma nieprawidłowy format",
        );
      }
      const buffer = Buffer.from(raw);
      size += buffer.length;
      if (size > this.maxBodyBytes) {
        throw new ApiProblem(413, "ZA_DUŻY_PAYLOAD", "Payload przekracza dozwolony limit");
      }
      chunks.push(buffer);
    }
    // A client can lose access while streaming a request body.
    if (this.managedCredential) this.authenticate(request);
    if (chunks.length === 0) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    } catch {
      throw new ApiProblem(400, "NIEPRAWIDŁOWY_JSON", "Treść żądania nie jest poprawnym JSON-em");
    }
  }
}
