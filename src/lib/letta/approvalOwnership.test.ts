// Observing is not consent. The ownership rule, and the abstain it gates.
// (ChatSession itself cannot be loaded under `bun test` — its dependency tree
// reaches react-native's Flow-syntax index — so the decision and the abstain
// live in an RN-free module and are tested here; the hook is a two-line call.)
import { describe, expect, spyOn, test } from "bun:test";
import { abstainApproval, ownsActiveRun } from "./approvalOwnership";

const settles = (p: Promise<unknown>) => Promise.race([p, new Promise((r) => setTimeout(() => r("pending"), 40))]);

describe("ownsActiveRun", () => {
  test("a run of ours is active while running, awaiting approval, or aborting", () => {
    for (const run of ["running", "awaiting_approval", "aborting"]) expect(ownsActiveRun(run)).toBe(true);
  });
  test("with no run of ours active, the request belongs to another client", () => {
    expect(ownsActiveRun("idle")).toBe(false);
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
