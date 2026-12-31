import { createHash } from "node:crypto";
import {
  actionPayload,
  KnowledgeConflict,
  type FactAction,
  type KnowledgeRepository,
} from "@neurosa/document-domain";
import { HashChainLedger } from "@neurosa/event-ledger";
import type { BrainEvent, RuntimeRepository } from "@neurosa/runtime-domain";
import { FactLifecycle } from "./lifecycle";
import { Halted, safety } from "./stop";

type Repo = KnowledgeRepository & RuntimeRepository;
interface Approval {
  brainId: string;
  projectId: string;
  actionId: string;
  factId: string;
  subjectId: string;
  scope: FactAction["scope"];
  principalId: string;
  approvedBy: string;
  reason: string;
  payloadHash: string;
  factEventId: string;
  epoch: number;
  expiresAt: number;
}

export class FactActions {
  constructor(
    private repo: Repo,
    private brainId: string,
    private projectId: string,
    private now: () => number,
  ) {}

  private binding(action: FactAction) {
    const { epoch, halted } = safety(this.repo, this.brainId, this.projectId);
    if (halted) throw new Halted();
    const lifecycle = new FactLifecycle(this.repo, this.brainId, this.projectId);
    const fact = lifecycle.getFactLifecycle(action.factId);
    if (
      !fact ||
      fact.subjectId !== action.subjectId ||
      fact.revision !== action.factRevision ||
      lifecycle.resolveActionEligibility(action.subjectId, action.scope, action.factId) !==
        "ELIGIBLE"
    ) {
      throw new KnowledgeConflict("Brak aktualnego, dopuszczonego faktu");
    }
    return {
      factEventId: fact.ledgerEventId,
      epoch,
      payloadHash: createHash("sha256").update(actionPayload(action)).digest("hex"),
    };
  }

  private approvals() {
    return this.repo
      .listEvents()
      .filter((e) => e.eventType === "FACT_ACTION_APPROVED")
      .map((event) => ({
        event,
        row: event.payload as Approval,
      }))
      .filter(({ row }) => row.brainId === this.brainId && row.projectId === this.projectId);
  }
  private consumed(id: string) {
    return this.repo
      .listEvents()
      .some(
        (e) =>
          e.eventType === "FACT_ACTION_RELEASED" &&
          (e.payload as { authorizationId: string }).authorizationId === id,
      );
  }
  private receipt(event: BrainEvent, row: Approval) {
    return { authorizationId: event.eventId, ...row };
  }

  approve(action: FactAction, principalId: string, approvedBy: string, reason: string) {
    return this.repo.atomic(() => {
      if (principalId === approvedBy) throw new KnowledgeConflict("Wymagany odrębny wykonawca");
      const binding = this.binding(action);
      const old = this.approvals().find(({ row }) => row.actionId === action.actionId);
      if (old) {
        if (
          old.row.principalId !== principalId ||
          old.row.approvedBy !== approvedBy ||
          old.row.reason !== reason ||
          old.row.payloadHash !== binding.payloadHash ||
          old.row.epoch !== binding.epoch ||
          old.row.factEventId !== binding.factEventId ||
          this.now() >= old.row.expiresAt ||
          this.consumed(old.event.eventId)
        ) {
          throw new KnowledgeConflict("Wykorzystany lub nieaktualny identyfikator akcji");
        }
        return this.receipt(old.event, old.row);
      }
      const row: Approval = {
        brainId: this.brainId,
        projectId: this.projectId,
        actionId: action.actionId,
        factId: action.factId,
        subjectId: action.subjectId,
        scope: action.scope,
        principalId,
        approvedBy,
        reason,
        ...binding,
        expiresAt: this.now() + 300_000,
      };
      const event = new HashChainLedger(this.repo).append("FACT_ACTION_APPROVED", null, row);
      return this.receipt(event, row);
    });
  }

  release(action: FactAction, authorizationId: string, principalId: string) {
    // The eligibility read and single-use handoff share SQLite's immediate transaction.
    return this.repo.atomic(() => {
      const binding = this.binding(action);
      const approval = this.approvals().find(({ event }) => event.eventId === authorizationId);
      if (
        !approval ||
        approval.row.principalId !== principalId ||
        approval.row.payloadHash !== binding.payloadHash ||
        approval.row.factEventId !== binding.factEventId ||
        approval.row.epoch !== binding.epoch ||
        this.now() >= approval.row.expiresAt ||
        this.consumed(authorizationId)
      ) {
        throw new KnowledgeConflict("Brak ważnej jednorazowej zgody na tę akcję");
      }
      const consumedAt = this.now();
      if (consumedAt >= approval.row.expiresAt) throw new KnowledgeConflict("Zgoda wygasła");
      const event = new HashChainLedger(this.repo).append("FACT_ACTION_RELEASED", null, {
        brainId: this.brainId,
        projectId: this.projectId,
        actionId: action.actionId,
        factId: action.factId,
        authorizationId,
        principalId,
        payloadHash: binding.payloadHash,
        consumedAt,
      });
      return {
        ...this.receipt(approval.event, approval.row),
        releaseEventId: event.eventId,
        consumedAt,
      };
    });
  }
}
