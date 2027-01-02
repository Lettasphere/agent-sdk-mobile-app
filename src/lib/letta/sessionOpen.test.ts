// The session open is the one await window on a routed conversation: before
// the SDK session exists there is nothing to abort and nothing to close, and
// the environment-list round trip makes that window a real network wait.
// Uncia's gate on #17 measured three failures at the pre-fix head:
//   1. Stop during the open: UI went idle, the message was sent anyway.
//   2. Two concurrent callers (two sends, or a send + setModel): two sessions
//      opened, the first orphaned, both streams feeding one snapshot.
//   3. close() during the open: the session still opened and sent.
// These tests drive the real ChatSession with the SDK client faked at the
// api.ts boundary (listComputers / sdkClient) and the environment list gated
// open by hand, so each window is held as long as the assertions need.
import { afterEach, describe, expect, spyOn, test } from "bun:test";

// ChatSession's import graph reaches react-native's Flow-syntax index (see
// terminalContract.test.ts) — register the virtual-module stubs first.
await import("../../../test/stubNativeModules");

const api = await import("./api");
const { ChatSession } = await import("./ChatSession");

type Gate = () => void;

interface FakeSession {
  id: string;
  stream(): AsyncGenerator<never>;
  onDeviceStatus(listener: (status: unknown) => void): () => void;
  getDeviceStatus(): Promise<{ permissionMode: string; pendingControlRequests: never[] }>;
  send(message: unknown, opts?: unknown): Promise<Record<string, never>>;
  abort(): Promise<void>;
  close(): void;
  listMessages(opts?: unknown): Promise<{ messages: never[] }>;
  updateModel(opts?: unknown): Promise<void>;
  changeDeviceState(opts?: unknown): Promise<void>;
  recoverPendingApprovals(): Promise<void>;
}

const DESKTOP = { id: "env-desk", deviceId: "dev-desk", connectionId: "conn-desk", name: "Desktop", status: "online" as const };

let gate: Gate[] = [];
let sent: string[] = [];
let closed: string[] = [];
let resumeCalls = 0;
let listCalls = 0;
let nextId = 0;
let failLookups = 0;

const computersSpy = spyOn(api, "listComputers").mockImplementation(async () => {
  listCalls++;
  await new Promise<void>((resolve) => gate.push(resolve));
  if (failLookups > 0) {
    failLookups--;
    throw new Error("network down");
  }
  return [DESKTOP];
});

const sdkSpy = spyOn(api, "sdkClient").mockImplementation(() => {
  const fakeClient = {
    computers: { list: async () => ({ computers: [DESKTOP], hasNextPage: false }) },
    conversations: { listMessages: async () => ({ messages: [] }) },
    resumeSession: () => {
      resumeCalls++;
      const id = `s${++nextId}`;
      const session: FakeSession = {
        id,
        async *stream() {
          await new Promise<void>(() => {});
        },
        onDeviceStatus: () => () => {},
        getDeviceStatus: async () => ({ permissionMode: "standard", pendingControlRequests: [] }),
        send: async (message) => {
          sent.push(`${id}:${typeof message === "string" ? message : JSON.stringify(message)}`);
          return {};
        },
        abort: async () => {},
        close: () => {
          closed.push(id);
        },
        listMessages: async () => ({ messages: [] }),
        updateModel: async () => {},
        changeDeviceState: async () => {},
        recoverPendingApprovals: async () => {},
      };
      return session;
    },
    close: async () => {},
  };
  return fakeClient as unknown as ReturnType<typeof api.sdkClient>;
});

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
const release = () => gate.splice(0).forEach((resolve) => resolve());

const profile = {
  id: "p-open",
  type: "cloud",
  name: "Test",
  url: "https://api.letta.com",
  computerSelector: DESKTOP,
  createdAt: 1,
} as never;

function openSession(conversationId: string) {
  return ChatSession.open({ profile, secret: "k" }, conversationId, { selector: DESKTOP });
}

afterEach(() => {
  gate = [];
  sent = [];
  closed = [];
  resumeCalls = 0;
  listCalls = 0;
  nextId = 0;
  failLookups = 0;
});

describe("ChatSession environment-routed open", () => {
  test("Stop while the session is opening cancels the send instead of firing it after idle", async () => {
    const s = openSession("conv-stop");
    const sending = s.send("do the thing");
    await flush();
    expect(listCalls).toBe(1);
    expect(resumeCalls).toBe(0);
    expect(s.current().run).toBe("running");

    await s.abort();
    expect(s.current().run).toBe("idle");

    release();
    await sending;
    await flush();

    // The open completed, but the stopped send must not reach the wire: the
    // session exists for the next send, the cancelled message is marked failed.
    expect(sent).toEqual([]);
    expect(s.current().run).toBe("idle");
    const user = s.current().transcript.find((item) => item.kind === "user");
    expect(user && user.kind === "user" ? user.failed : undefined).toBe(true);
    s.close();
  });

  test("a send after a cancelled one opens normally", async () => {
    const s = openSession("conv-after-stop");
    const first = s.send("cancelled");
    await flush();
    await s.abort();
    release();
    await first;

    const second = s.send("go");
    await flush();
    release();
    await second;

    expect(resumeCalls).toBe(1);
    expect(sent).toEqual(["s1:go"]);
    s.close();
  });

  test("two concurrent sends share one open: one name lookup, one session, both messages on it", async () => {
    const s = openSession("conv-concurrent");
    const first = s.send("one");
    const second = s.send("two");
    await flush();
    expect(listCalls).toBe(1);
    expect(resumeCalls).toBe(0);

    release();
    await Promise.all([first, second]);
    await flush();

    expect(listCalls).toBe(1);
    expect(resumeCalls).toBe(1);
    expect(sent).toEqual(["s1:one", "s1:two"]);
    s.close();
    expect(closed).toEqual(["s1"]);
  });

  test("setModel beside a waiting send shares the same open", async () => {
    const s = openSession("conv-model");
    const sending = s.send("hello");
    const model = s.setModel("anthropic/claude-sonnet");
    await flush();
    expect(listCalls).toBe(1);

    release();
    await Promise.all([sending, model]);
    await flush();

    expect(resumeCalls).toBe(1);
    expect(sent).toEqual(["s1:hello"]);
    s.close();
  });

  test("close while the session is opening: nothing opens, nothing is sent", async () => {
    const s = openSession("conv-close");
    const sending = s.send("hello after close");
    await flush();
    expect(listCalls).toBe(1);

    s.close();
    release();
    await sending;
    await flush();

    expect(resumeCalls).toBe(0);
    expect(sent).toEqual([]);
    expect(closed).toEqual([]);
  });

  test("a lookup failure falls back to the stored lease and opens once", async () => {
    failLookups = 1;
    const s = openSession("conv-lookup-fail");
    const first = s.send("first");
    await flush();
    release();
    await first;
    await flush();

    expect(resumeCalls).toBe(1);
    expect(sent).toEqual(["s1:first"]);
    s.close();
  });

  test("a failed open is not cached: the next send retries the open", async () => {
    // No stored lease: {deviceId} alone means a lookup failure has no fallback
    // and openSession throws — the rejection must not stay cached in `opening`.
    const s = ChatSession.open({ profile: { ...(profile as object), computerSelector: { deviceId: DESKTOP.deviceId } }, secret: "k" } as never, "conv-retry-open", {
      selector: { deviceId: DESKTOP.deviceId },
    });
    failLookups = 1;
    const first = s.send("first");
    await flush();
    release();
    await first;
    await flush();
    expect(resumeCalls).toBe(0);
    const failed = s.current().transcript.find((item) => item.kind === "error") as { message?: string } | undefined;
    expect(failed?.message).toContain("Couldn't reach the environment list");

    const second = s.send("second");
    await flush();
    release();
    await second;
    await flush();
    expect(resumeCalls).toBe(1);
    expect(sent).toEqual(["s1:second"]);
    s.close();
  });
});

afterEach(() => {
  computersSpy.mockClear();
  sdkSpy.mockClear();
});

describe("delta gate on d4e9562: Stop-during-open follow-ups", () => {
  const IMG = {
    id: "att-1",
    uri: "file:///img.png",
    data: "aGk=",
    mediaType: "image/png",
    width: 1,
    height: 1,
  } as never;

  test("Retry after a mid-open Stop re-sends the image with the text, not text only", async () => {
    const s = openSession("conv-stop-image");
    const sending = s.send("look at this", [IMG]);
    await flush();
    await s.abort();
    release();
    await sending;
    await flush();

    const user = s.current().transcript.find((item) => item.kind === "user");
    expect(user && user.kind === "user" ? user.failed : undefined).toBe(true);
    // A cancelled bubble is not an in-flight echo: it must not stay dimmed.
    expect(user && user.kind === "user" ? user.pending : undefined).toBeUndefined();
    if (user && user.kind === "user") await s.retrySend(user.id);
    await flush();
    release();
    await flush();

    expect(sent.length).toBe(1);
    expect(sent[0]).toContain('"type":"image"');
    expect(sent[0]).toContain("aGk=");
    expect(sent[0]).toContain("look at this");
    s.close();
  });

  test("Stop then an immediate second send: the cancelled branch does not clobber the new run to idle", async () => {
    const s = openSession("conv-stop-then-send");
    const first = s.send("cancelled");
    await flush();
    expect(listCalls).toBe(1);

    // Stop lands while the open is still in flight...
    await s.abort();
    expect(s.current().run).toBe("idle");
    // ...and the user sends again before the open gates release.
    const second = s.send("second");
    await flush();
    expect(s.current().run).toBe("running");

    release();
    await Promise.all([first, second]);
    await flush();

    // The cancelled send's branch must leave the fresh send's running state.
    expect(s.current().run).toBe("running");
    expect(sent).toEqual(["s1:second"]);
    const users = s.current().transcript.filter((item) => item.kind === "user");
    const cancelled = users.find((u) => u.kind === "user" && u.text === "cancelled");
    expect(cancelled && cancelled.kind === "user" ? cancelled.failed : undefined).toBe(true);
    s.close();
  });

  test("the error path also clears pending so a failed bubble is not left dimmed", async () => {
    failLookups = 1;
    // No stored lease: the lookup failure throws and the echo is marked failed.
    const s2 = ChatSession.open(
      { profile: { ...(profile as object), computerSelector: { deviceId: DESKTOP.deviceId } }, secret: "k" } as never,
      "conv-error-dim",
      { selector: { deviceId: DESKTOP.deviceId } },
    );
    const sending = s2.send("will fail");
    await flush();
    release();
    await sending;
    await flush();
    const user = s2.current().transcript.find((item) => item.kind === "user");
    expect(user && user.kind === "user" ? user.failed : undefined).toBe(true);
    expect(user && user.kind === "user" ? user.pending : undefined).toBeUndefined();
    s2.close();
  });
});
