// Reset isolation (audit M01): a per-connection reset must never touch
// another connection's overrides. In-memory AsyncStorage; no device, no server.
import { beforeEach, describe, expect, it, mock } from "bun:test";

const store = new Map<string, string>();
mock.module("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => store.get(key) ?? null,
    setItem: async (key: string, value: string) => { store.set(key, value); },
    getAllKeys: async () => [...store.keys()],
    multiRemove: async (keys: string[]) => { for (const key of keys) store.delete(key); },
  },
}));

const { PermissionCascadeMode, resetServerDownstreamPermissions, resolveEffectivePermission } = await import("./permissions");
const { NotificationMode, resetServerDownstreamNotifications, resolveEffectiveMode } = await import("./notifications");

beforeEach(() => {
  store.clear();
  // Profile B: server-level overrides plus an explicit conversation override.
  store.set("letta.perm.server.B", PermissionCascadeMode.UNRESTRICTED);
  store.set("letta.notif.server.B", NotificationMode.OFF);
  store.set("letta.perm.b1", PermissionCascadeMode.STRICT);
  store.set("letta.notif.b1", NotificationMode.ALL_MESSAGES);
  // Profile A: agent-level plus one conversation override.
  store.set("letta.perm.agent.a", PermissionCascadeMode.ACCEPT_EDITS);
  store.set("letta.notif.agent.a", NotificationMode.ALL_MESSAGES);
  store.set("letta.perm.a1", PermissionCascadeMode.STRICT);
  store.set("letta.notif.a1", NotificationMode.OFF);
  // An older-format key nobody can attribute.
  store.set("letta.permMode.legacy", PermissionCascadeMode.STRICT);
});

describe("per-connection reset stays inside the connection", () => {
  it("keeps profile B's overrides and effective values byte-for-byte", async () => {
    const before = new Map(store);
    await resetServerDownstreamPermissions(["a"], ["a1"]);
    await resetServerDownstreamNotifications(["a"], ["a1"]);
    for (const key of ["letta.perm.server.B", "letta.notif.server.B", "letta.perm.b1", "letta.notif.b1"]) {
      expect(store.get(key)).toBe(before.get(key));
    }
    expect(await resolveEffectivePermission("b1", "b", "B")).toBe(PermissionCascadeMode.STRICT);
    expect(await resolveEffectiveMode("b1", "b", "B")).toBe(NotificationMode.ALL_MESSAGES);
  });

  it("clears the connection's own agent and conversation overrides", async () => {
    const result = await resetServerDownstreamPermissions(["a"], ["a1"]);
    expect(store.has("letta.perm.agent.a")).toBe(false);
    expect(store.has("letta.perm.a1")).toBe(false);
    expect(result.clearedConversationOverrides).toBe(1);
  });

  it("preserves and counts keys it cannot attribute", async () => {
    const result = await resetServerDownstreamPermissions(["a"], ["a1"]);
    expect(store.get("letta.permMode.legacy")).toBe(PermissionCascadeMode.STRICT);
    // b1's override plus the legacy key: two kept, neither owned by A.
    expect(result.keptUnattributedKeys).toBe(2);
  });
});
