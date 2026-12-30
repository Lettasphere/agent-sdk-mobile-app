/**
 * Who may answer a tool-approval request (observing is not consent).
 *
 * The cloud app-server delivers every approval request to each connection of
 * the agent, so this session's hook also fires for runs other clients started.
 * A session answers only for a run it owns — ownership is its OWN activity, the
 * latch ChatSession sets at send and clears at settle — never the run gauge:
 * the device is one per agent, so its isProcessing and pendingControlRequests
 * move with OTHER clients' runs too. For a request this session does not own
 * we abstain: never resolve, show no prompt, leave the decision to the
 * initiating client. Allow would authorize a stranger's tool call; deny would
 * hijack the run; an unanswered prompt here would deny it on timeout.
 */

/** The run states that can only follow from this session's own activity. Any
 * other vocabulary is not "ours" by default (no fail-open on unknown strings). */
export const OWNED_RUN_STATES = ["running", "awaiting_approval", "aborting"] as const;
export type OwnedRunState = (typeof OWNED_RUN_STATES)[number];

export function isOwnedRunState(run: string): run is OwnedRunState {
  return (OWNED_RUN_STATES as readonly string[]).includes(run);
}

export type ApprovalAnswer =
  | { behavior: "allow"; updatedPermissions?: unknown[] }
  | { behavior: "deny"; message: string };

/** The observer's answer: none. The promise never settles and nothing is shown. */
export function abstainApproval(toolName: string, conversationId: string): Promise<ApprovalAnswer> {
  console.log(
    `[PERM] ABSTAIN ${conversationId.slice(-8)} tool=${toolName} — not this session's run; the initiating client decides`,
  );
  return new Promise<ApprovalAnswer>(() => {});
}
