// Observing is not consent. Ownership is this session's own activity (the latch
// ChatSession sets at send); the abstain is the RN-free piece tested here. (ChatSession cannot be loaded under `bun test`: its
// dependency tree reaches react-native's Flow-syntax index.)
import { describe, expect, spyOn, test } from "bun:test";
import { abstainApproval } from "./approvalOwnership";

const settles = (p: Promise<unknown>) => Promise.race([p, new Promise((r) => setTimeout(() => r("pending"), 40))]);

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
