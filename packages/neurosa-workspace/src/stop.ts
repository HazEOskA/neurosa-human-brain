import { KnowledgeConflict } from "@neurosa/document-domain";
import type { RuntimeRepository } from "@neurosa/runtime-domain";
import { HashChainLedger } from "@neurosa/event-ledger";

export class Halted extends Error {}
export class SafetyUnavailable extends Error {}
type Command = { actorId: string; key: string; reason: string; epoch?: number };
type RecordData = Command & { brainId: string; projectId: string; generation: number };
const initial = { epoch: 0, halted: false, eventId: null as string | null };
function scan(repo: RuntimeRepository, brainId: string) {
  const states = new Map<string, typeof initial>();
  const receipts = new Map<string, RecordData>();
  for (const event of repo.listEvents()) {
    if (event.eventType !== "HUMAN_STOP" && event.eventType !== "HUMAN_RESUME") continue;
    const row = event.payload as RecordData;
    if (!row || row.brainId !== brainId || !row.projectId) throw new SafetyUnavailable();
    const previous = states.get(row.projectId) ?? initial;
    const halted = event.eventType === "HUMAN_STOP";
    if (
      row.generation !== previous.epoch + 1 ||
      (!halted && (!previous.halted || row.epoch !== previous.epoch))
    )
      throw new SafetyUnavailable();
    states.set(row.projectId, { halted, epoch: row.generation, eventId: event.eventId });
    receipts.set(JSON.stringify([row.projectId, row.actorId, row.key]), row);
  }
  return { states, receipts };
}
// Caller holds the same verified transaction as the mutation.
export function requireRunning(repo: RuntimeRepository, brainId: string, projectId?: string) {
  const { states } = scan(repo, brainId);
  if (
    projectId === undefined
      ? [...states.values()].some((s) => s.halted)
      : states.get(projectId)?.halted
  )
    throw new Halted();
}
export function safety(
  repo: RuntimeRepository,
  brainId: string,
  projectId: string,
  command?: Command,
) {
  return repo.atomic(() => {
    if (!repo.verifyLedger().valid) throw new SafetyUnavailable();
    const { states, receipts } = scan(repo, brainId);
    const state = states.get(projectId) ?? initial;
    if (!command) return state;
    const old = receipts.get(JSON.stringify([projectId, command.actorId, command.key]));
    if (old) {
      if (old.reason !== command.reason || old.epoch !== command.epoch)
        throw new KnowledgeConflict("Konflikt klucza sterowania");
      return state;
    }
    const halted = command.epoch === undefined;
    if (!halted && (!state.halted || command.epoch !== state.epoch))
      throw new KnowledgeConflict("Nieaktualne wznowienie");
    const epoch = state.epoch + 1;
    const event = new HashChainLedger(repo).append(halted ? "HUMAN_STOP" : "HUMAN_RESUME", null, {
      ...command,
      brainId,
      projectId,
      generation: epoch,
    });
    return { halted, epoch, eventId: event.eventId };
  });
}
