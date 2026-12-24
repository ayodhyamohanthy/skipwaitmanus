/** Hosted-session revocation. Ordinary logout uses the verified device id; explicit account-wide actions retain the bulk helper. */
type SessionsApi = {
  listSessions: (userId: string) => Promise<{ data?: Array<{ id: string; status?: string }> } & AsyncIterable<{ id: string; status?: string }>>;
  revokeSession: (payload: { sessionId: string }) => Promise<void>;
};

type HostedSessionApi = Pick<SessionsApi, "revokeSession">;

/** D-437: no account enumeration, no fail-soft completion; callers keep the cookie on failure for a retry. */
export async function revokeHostedSession(api: HostedSessionApi | undefined, sid: string | null | undefined, options: { timeoutMs?: number } = {}): Promise<void> {
  if (sid === undefined || sid === null) return;
  if (!/^session_[A-Za-z0-9]+$/.test(sid) || sid.trim() !== sid) throw new Error("HOSTED_SESSION_REVOKE_INVALID_ID");
  if (!api || typeof api.revokeSession !== "function") throw new Error("HOSTED_SESSION_REVOKE_UNAVAILABLE");
  const work = Promise.resolve().then(() => api.revokeSession({ sessionId: sid })).catch(() => { throw new Error("HOSTED_SESSION_REVOKE_FAILED"); });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("HOSTED_SESSION_REVOKE_TIMED_OUT")), options.timeoutMs ?? 4000);
  });
  try { await Promise.race([work, timeout]); } finally { if (timer) clearTimeout(timer); }
}

export async function revokeHostedSessions(api: SessionsApi | undefined, workosUserIds: readonly string[], options: { timeoutMs?: number; log?: (message: string) => void } = {}): Promise<{ revoked: number; failed: number }> {
  const log = options.log ?? (() => {});
  const result = { revoked: 0, failed: 0 };
  if (!api || typeof api.listSessions !== "function" || typeof api.revokeSession !== "function") return result;
  const work = (async () => {
    for (const userId of workosUserIds) {
      try {
        const page = await api.listSessions(userId);
        const sessions = Array.isArray(page.data) ? page.data : [];
        for (const session of sessions) {
          if (session.status && session.status !== "active") continue;
          try { await api.revokeSession({ sessionId: session.id }); result.revoked += 1; } catch { result.failed += 1; }
        }
      } catch { result.failed += 1; }
    }
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>(resolve => { timer = setTimeout(() => { log("hosted session revoke timed out"); resolve(); }, options.timeoutMs ?? 4000); });
  try { await Promise.race([work, timeout]); } finally { if (timer) clearTimeout(timer); }
  return result;
}
