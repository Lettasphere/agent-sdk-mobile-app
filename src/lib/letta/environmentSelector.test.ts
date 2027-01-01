// Every selector form the shared type allows must resolve — anything else fell through to
// "no computer", a forbidden sandbox, and "Can't reach Letta Cloud" (30 Dec, on device).
// Matching policy (Uncia, reviews 4982/4987): exact name before any normalized comparison;
// online row preferred among one device's rows; ambiguity measured across ALL rows; {id}
// is the environment record id; nothing is persisted.
import { describe, expect, test } from "bun:test";
import type { ComputerSummary } from "./api";
import { classifyEnvironmentError, resolveEnvironmentSelector } from "./environmentSelector";

const computer = (o: Partial<ComputerSummary> & { deviceId: string; name: string }): ComputerSummary =>
  ({ id: `env-${o.deviceId.slice(0, 4)}`, connectionId: `conn-${o.deviceId.slice(0, 4)}`, status: "online", ...o }) as ComputerSummary;
const DESKTOP = computer({ deviceId: "f9143082-cf9c-410d-9766-f829c2b5fe96", name: "Dark-Bow-String-64" });
const PHONE = computer({ deviceId: "92a1e2e2-647c-42c1-b92a-6a2682d99298", name: "galaxy-zfold-7" });
const list = [DESKTOP, PHONE];
const leases = (r: ReturnType<typeof resolveEnvironmentSelector>) => (r.kind === "computer" ? r.connectionId : r);

describe("object forms", () => {
  test("preferred {deviceId, connectionId, name} resolves to the current lease", () => {
    expect(leases(resolveEnvironmentSelector({ deviceId: DESKTOP.deviceId, connectionId: "stale-lease", name: DESKTOP.name }, list))).toBe(DESKTOP.connectionId);
  });
  test("{deviceId} resolves; {id} is the environment record id, not the device id", () => {
    expect(leases(resolveEnvironmentSelector({ deviceId: PHONE.deviceId }, list))).toBe(PHONE.connectionId);
    expect(leases(resolveEnvironmentSelector({ id: DESKTOP.id }, list))).toBe(DESKTOP.connectionId);
    expect(resolveEnvironmentSelector({ id: DESKTOP.deviceId }, list)).toMatchObject({ kind: "unavailable", reason: "unknown" });
  });
  test("{connectionId} whose lease rotated falls back to its name", () => {
    expect(leases(resolveEnvironmentSelector({ connectionId: "old-lease", name: "dark-bow-string-64" }, list))).toBe(DESKTOP.connectionId);
  });
  test("{name} resolves exactly, case-insensitively", () => {
    expect(leases(resolveEnvironmentSelector({ name: "Galaxy-ZFold-7" }, list))).toBe(PHONE.connectionId);
  });
  test("a deviceId with a desktop-manager scheme prefix resolves on its subject", () => {
    expect(leases(resolveEnvironmentSelector({ deviceId: `desktop:${DESKTOP.deviceId}` }, list))).toBe(DESKTOP.connectionId);
    expect(leases(resolveEnvironmentSelector({ deviceId: `desktop:${DESKTOP.connectionId}` }, list))).toBe(DESKTOP.connectionId);
  });
  test("an unresolvable deviceId says so and asks for a pick", () => {
    expect(resolveEnvironmentSelector({ deviceId: "dev-gone" }, list)).toMatchObject({ kind: "unavailable", reason: "unknown" });
  });
  test("a {deviceId} form that also carries the display name falls back to that name (Uncia 4988)", () => {
    expect(leases(resolveEnvironmentSelector({ deviceId: "dev-old", connectionId: "conn-old", name: "Dark-Bow-String-64" }, list))).toBe(DESKTOP.connectionId);
    expect(leases(resolveEnvironmentSelector({ deviceId: "desktop:old", name: DESKTOP.name }, list))).toBe(DESKTOP.connectionId);
  });
  test("a scheme-prefixed lease resolves on every path that takes a lease", () => {
    expect(leases(resolveEnvironmentSelector({ connectionId: `desktop:${DESKTOP.connectionId}` }, list))).toBe(DESKTOP.connectionId);
    expect(leases(resolveEnvironmentSelector(`desktop:${DESKTOP.connectionId}`, list))).toBe(DESKTOP.connectionId);
  });
});

describe("duplicate rows and ambiguity", () => {
  test("an offline row listed before the online row of the same device: online wins, for every form", () => {
    const dup = [computer({ deviceId: "dev-A", name: "box", connectionId: null, status: "offline" }), computer({ deviceId: "dev-A", name: "box" })];
    const live = dup[1]!.connectionId;
    expect(leases(resolveEnvironmentSelector({ deviceId: "dev-A" }, dup))).toBe(live);
    expect(leases(resolveEnvironmentSelector({ deviceId: "dev-A", connectionId: "old", name: "box" }, dup))).toBe(live);
    expect(leases(resolveEnvironmentSelector("box", dup))).toBe(live);
  });
  test("an EXACT display name wins before any suffix-normalized comparison (Uncia 4987)", () => {
    const pair = [computer({ deviceId: "dev-1", name: "Dark-Bow-String-64" }), computer({ deviceId: "dev-2", name: "Dark-Bow-String-64-8" })];
    expect(leases(resolveEnvironmentSelector("Dark-Bow-String-64-8", pair))).toBe(pair[1]!.connectionId);
    expect(leases(resolveEnvironmentSelector("Dark-Bow-String-64", pair))).toBe(pair[0]!.connectionId);
    expect(leases(resolveEnvironmentSelector({ name: "Dark-Bow-String-64-8" }, pair))).toBe(pair[1]!.connectionId);
  });
  test("a dedupe-suffixed stored name resolves to the base name when no exact row exists (the live case)", () => {
    expect(leases(resolveEnvironmentSelector("Dark-Bow-String-64-8", [DESKTOP]))).toBe(DESKTOP.connectionId);
  });
  test("the suffix fallback is ONE-DIRECTIONAL: only the stored name is stripped, and only an exact hit counts (Uncia 4988)", () => {
    const twin = computer({ deviceId: "dev-z", name: "galaxy-zfold" });
    // Stored "galaxy-zfold-07" -> stripped "galaxy-zfold" exactly names a listed machine.
    expect(leases(resolveEnvironmentSelector("galaxy-zfold-07", [PHONE, twin]))).toBe(twin.connectionId);
  });
  test("only ONE suffix group is stripped: a doubly-suffixed stored name never resolves to the base (Uncia 4991)", () => {
    const base = computer({ deviceId: "dev-base", name: "MacBook-Air" });
    expect(resolveEnvironmentSelector("MacBook-Air-2024-8", [base])).toMatchObject({ kind: "unavailable", reason: "unknown" });
    // One strip still resolves: the live case.
    expect(leases(resolveEnvironmentSelector("Dark-Bow-String-64-8", [DESKTOP]))).toBe(DESKTOP.connectionId);
  });
  test("a stored name is never re-routed to a machine that merely shares its base", () => {
    const other = computer({ deviceId: "dev-o", name: "MacBook-Air-2025" });
    for (const stored of ["MacBook-Air-2024", "MacBook-Air-2024-8"]) {
      expect(resolveEnvironmentSelector(stored, [other])).toMatchObject({ kind: "unavailable", reason: "unknown" });
    }
    // No suffix on the stored name: no fallback at all.
    expect(resolveEnvironmentSelector("galaxy-zfold", [PHONE])).toMatchObject({ kind: "unavailable", reason: "unknown" });
  });
  test("two DIFFERENT devices with the same exact name are ambiguous, online or not — never the first row", () => {
    const r = resolveEnvironmentSelector("box", [
      computer({ deviceId: "dev-1", name: "box", connectionId: null, status: "offline" }),
      computer({ deviceId: "dev-2", name: "box", connectionId: null, status: "offline" }),
    ]);
    expect(r).toMatchObject({ kind: "unavailable", reason: "ambiguous" });
  });
  test("a device whose rows are all offline is offline, by name", () => {
    const r = resolveEnvironmentSelector("Old laptop", [computer({ deviceId: "d", name: "Old laptop", connectionId: null, status: "offline" })]);
    expect(r).toMatchObject({ kind: "unavailable", reason: "offline" });
  });
});

describe("legacy string", () => {
  test("a lease string, a device-id string and a scheme-prefixed id resolve", () => {
    expect(leases(resolveEnvironmentSelector(PHONE.connectionId, list))).toBe(PHONE.connectionId);
    expect(leases(resolveEnvironmentSelector(PHONE.deviceId, list))).toBe(PHONE.connectionId);
    expect(leases(resolveEnvironmentSelector(`desktop:${PHONE.deviceId}`, list))).toBe(PHONE.connectionId);
  });
  test("a string that matches nothing says so and asks for a pick", () => {
    const r = resolveEnvironmentSelector("desktop:", list);
    expect(r).toMatchObject({ kind: "unavailable", reason: "unknown" });
    expect((r as { detail: string }).detail).toMatch(/"desktop:" isn't in your computer list\. Pick another environment/);
  });
});

describe("sandbox and classifier", () => {
  test("null (explicit sandbox) and undefined (no selector) both mean the sandbox", () => {
    expect(resolveEnvironmentSelector(null, list)).toEqual({ kind: "sandbox" });
    expect(resolveEnvironmentSelector(undefined, list)).toEqual({ kind: "sandbox" });
  });
  test("environment failures are not network failures", () => {
    expect(classifyEnvironmentError("403 Cloud computers are disabled for this organization. Enable them at https://example")).toBe("environment");
    expect(classifyEnvironmentError("Environment offline: Dark-Bow-String-64 has no live connection. Pick another environment for this conversation.")).toBe("environment");
    expect(classifyEnvironmentError('"Dark-Bow-String-64-8" isn\'t in your computer list. Pick another environment for this conversation.')).toBe("environment");
    expect(classifyEnvironmentError('"galaxy-zfold" matches more than one computer. Pick the environment for this conversation.')).toBe("environment");
  });
  test("a real connectivity failure is a network failure", () => {
    expect(classifyEnvironmentError("TypeError: fetch failed")).toBe("network");
    expect(classifyEnvironmentError('Couldn\'t reach the environment list to resolve "desktop". Check your connection, or pick another environment.')).toBe("network");
  });
});
