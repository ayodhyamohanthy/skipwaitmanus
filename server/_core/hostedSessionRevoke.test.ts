import { describe, expect, it, vi } from "vitest";
import { revokeHostedSession, revokeHostedSessions } from "./hostedSessionRevoke";


describe("revokeHostedSession (this device only)", () => {
  it("revokes the exact verified session without listing any user's sessions", async () => {
    const api = { listSessions: vi.fn(), revokeSession: vi.fn(async () => {}) };
    await revokeHostedSession(api, "session_own123");
    expect(api.revokeSession).toHaveBeenCalledExactlyOnceWith({ sessionId: "session_own123" });
    expect(api.listSessions).not.toHaveBeenCalled();
  });

  it("makes no provider call when the session has no hosted id", async () => {
    const api = { listSessions: vi.fn(), revokeSession: vi.fn() };
    await revokeHostedSession(api, undefined);
    await revokeHostedSession(undefined, undefined);
    expect(api.revokeSession).not.toHaveBeenCalled();
    expect(api.listSessions).not.toHaveBeenCalled();
  });

  it.each(["", "session_", "user_other", "session_bad/value", "session_secret@example.com", "session_x\n"]) ("refuses invalid hosted id %j before provider calls", async sid => {
    const api = { listSessions: vi.fn(), revokeSession: vi.fn() };
    await expect(revokeHostedSession(api, sid)).rejects.toThrow("HOSTED_SESSION_REVOKE_INVALID_ID");
    expect(api.revokeSession).not.toHaveBeenCalled();
    expect(api.listSessions).not.toHaveBeenCalled();
  });

  it("refuses an unavailable provider instead of claiming sign-out", async () => {
    await expect(revokeHostedSession(undefined, "session_own123")).rejects.toThrow("HOSTED_SESSION_REVOKE_UNAVAILABLE");
  });

  it("sanitizes provider failure and permits the same session to be retried", async () => {
    const api = { listSessions: vi.fn(), revokeSession: vi.fn(async () => {}) };
    api.revokeSession.mockRejectedValueOnce(new Error("404 session_own123 secret-token person@example.com"));
    await expect(revokeHostedSession(api, "session_own123")).rejects.toThrow(/^HOSTED_SESSION_REVOKE_FAILED$/);
    await expect(revokeHostedSession(api, "session_own123")).resolves.toBeUndefined();
    expect(api.revokeSession).toHaveBeenCalledTimes(2);
    expect(api.listSessions).not.toHaveBeenCalled();
  });

  it("rejects a timeout without blocking a repeated attempt", async () => {
    vi.useFakeTimers();
    try {
      const api = { listSessions: vi.fn(), revokeSession: vi.fn(async () => {}) };
      api.revokeSession.mockImplementationOnce(() => new Promise<void>(() => {}));
      const failed = expect(revokeHostedSession(api, "session_own123", { timeoutMs: 50 })).rejects.toThrow(/^HOSTED_SESSION_REVOKE_TIMED_OUT$/);
      await vi.advanceTimersByTimeAsync(51);
      await failed;
      await revokeHostedSession(api, "session_own123", { timeoutMs: 50 });
      expect(api.revokeSession).toHaveBeenCalledTimes(2);
      expect(api.listSessions).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});

describe("revokeHostedSessions (sign-out ends the hosted AuthKit session)", () => {
  it("revokes only the active hosted sessions of the signed-out user", async () => {
    const revokeSession = vi.fn(async () => {});
    const listSessions = vi.fn(async () => ({ data: [{ id: "session_a", status: "active" }, { id: "session_b", status: "expired" }, { id: "session_c", status: "revoked" }, { id: "session_d" }] }) as never);
    const outcome = await revokeHostedSessions({ listSessions, revokeSession }, ["user_01"]);
    expect(listSessions).toHaveBeenCalledWith("user_01");
    expect(revokeSession.mock.calls.map(call => (call as unknown as [{ sessionId: string }])[0].sessionId)).toEqual(["session_a", "session_d"]);
    expect(outcome).toEqual({ revoked: 2, failed: 0 });
  });
  it("never throws when WorkOS fails and keeps going", async () => {
    const revokeSession = vi.fn(async ({ sessionId }: { sessionId: string }) => { if (sessionId === "s1") throw new Error("boom"); });
    const listSessions = vi.fn(async (userId: string) => { if (userId === "user_bad") throw new Error("down"); return { data: [{ id: "s1", status: "active" }, { id: "s2", status: "active" }] } as never; });
    const outcome = await revokeHostedSessions({ listSessions, revokeSession }, ["user_bad", "user_ok"]);
    expect(outcome).toEqual({ revoked: 1, failed: 2 });
  });
  it("is a no-op without an API or without linked users", async () => {
    expect(await revokeHostedSessions(undefined, ["user_1"])).toEqual({ revoked: 0, failed: 0 });
    const listSessions = vi.fn();
    expect(await revokeHostedSessions({ listSessions, revokeSession: vi.fn() } as never, [])).toEqual({ revoked: 0, failed: 0 });
    expect(listSessions).not.toHaveBeenCalled();
  });
  it("gives up after the timeout so sign-out is never held up", async () => {
    vi.useFakeTimers();
    const listSessions = vi.fn(() => new Promise(() => {}));
    const pending = revokeHostedSessions({ listSessions: listSessions as never, revokeSession: vi.fn() }, ["user_1"], { timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(60);
    expect(await pending).toEqual({ revoked: 0, failed: 0 });
    vi.useRealTimers();
  });
});
