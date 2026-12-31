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
 * hijack the run. There is no server-side approval timeout: an abstain simply
 * never answers, and the initiating client's own hook decides.
 */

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
