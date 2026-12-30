// Observing is not consent. Ownership is this session's own activity (the latch
// ChatSession sets at send); these are the RN-free pieces — the enumerated owned
// set and the abstain. (ChatSession cannot be loaded under `bun test`: its
// dependency tree reaches react-native's Flow-syntax index.)
import { describe, expect, spyOn, test } from "bun:test";
import { abstainApproval, isOwnedRunState, OWNED_RUN_STATES } from "./approvalOwnership";

const settles = (p: Promise<unknown>) => Promise.race([p, new Promise((r) => setTimeout(() => r("pending"), 40))]);

describe("isOwnedRunState (enumerated, no fail-open)", () => {
  test("running, awaiting approval and aborting are owned states", () => {
    for (const run of OWNED_RUN_STATES) expect(isOwnedRunState(run)).toBe(true);
  });
  test("idle and anything unknown are not owned — a new run-state word never counts as ours by default", () => {
    expect(isOwnedRunState("idle")).toBe(false);
    expect(isOwnedRunState("reconnecting")).toBe(false);
    expect(isOwnedRunState("queued")).toBe(false);
    expect(isOwnedRunState("")).toBe(false);
  });
});

describe("abstainApproval", () => {
  test("never settles — neither allow nor deny is ever sent for another client's run", async () => {
    const log = spyOn(console, "log").mockImplementation(() => {});
    const p = abstainApproval("Bash", "conv-fixture-0001");
    expect(await settles(p)).toBe("pending");
    expect(await settles(p)).toBe("pending");
    log.mockRestore();
  });
  test("records the abstain so an observer's silence is observable, not assumed", () => {
    const log = spyOn(console, "log").mockImplementation(() => {});
    void abstainApproval("Bash", "conv-fixture-0001");
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[PERM\] ABSTAIN ure-0001 tool=Bash — not this session's run/));
    log.mockRestore();
  });
});
