/**
 * Who may answer a tool-approval request (observing is not consent).
 *
 * The cloud app-server delivers every approval request to each connection of
 * the agent, so this session's hook also fires for runs other clients started.
 * This session has no notion of other clients' runs — `snapshot.run` moves only
 * on its own sends and its own stream — so a run of ours being active is the
 * one honest ownership signal: a request that arrives while no run of ours is
 * active belongs to another client. For it we abstain: never resolve, show no
 * prompt, and leave the decision to the initiating client. Allow would
 * authorize a stranger's tool call; deny would hijack the run; an unanswered
 * prompt here would deny it on timeout.
 */
export function ownsActiveRun(snapshotRun: string): boolean {
  return snapshotRun !== "idle";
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
