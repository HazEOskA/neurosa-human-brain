export const actionScopes = ["FOLLOW_UP", "EMAIL", "CALL", "TASK_CREATION"] as const;
export type ActionScope = (typeof actionScopes)[number];
export interface FactAction {
  readonly actionId: string;
  readonly factId: string;
  readonly subjectId: string;
  readonly factRevision: number;
  readonly scope: ActionScope;
  readonly target: string;
  readonly content: string;
}

// Fixed field order is part of the approval wire contract.
export function actionPayload(action: FactAction): string {
  return JSON.stringify([
    action.actionId,
    action.factId,
    action.factRevision,
    action.subjectId,
    action.scope,
    action.target,
    action.content,
  ]);
}
