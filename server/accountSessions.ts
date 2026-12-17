// "Where you're signed in" (queue task 7b). Sessions are the caller's own hosted AuthKit sessions, listed live
// from WorkOS for the WorkOS user ids linked to the caller's account. Nothing is stored here, and no raw IP or
// precise location is returned. Every id the client sends is checked against the caller's own list first.
import type { Express, Request, Response } from "express";
import { and, eq, gt, inArray, isNull, ne } from "drizzle-orm";
import { referrerContinuityIntents, users, webPushDeliveries, webPushSubscriptions } from "../drizzle/schema";
import { MAX_PUSH_GENERATION } from "../shared/pushNotifications";
import { getDb } from "./db";
import { sessionChainIdFromSessionKey, withPushRecipientGate } from "./pushNotificationStore";
import { createDrizzleStepUpStore, sha256Hex } from "./referrerStepUp";

export type HostedSession = { id: string; status?: string; userAgent?: string | null; createdAt?: string | null; updatedAt?: string | null; expiresAt?: string | null };
export type SessionsApi = {
  listSessions: (userId: string) => Promise<{ data?: HostedSession[] }>;
  revokeSession: (payload: { sessionId: string }) => Promise<unknown>;
};
export type SessionRow = { id: string; device: string; lastActive: string | null; signedInAt: string | null; current: boolean };

/** Plain "Chrome on macOS" style label from a User-Agent. Falls back to "Unknown device". */
export function describeUserAgent(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\/|CriOS\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? "Unknown device";
}

export async function listOwnSessions(api: SessionsApi, workosUserIds: readonly string[], currentSid: string | null): Promise<SessionRow[]> {
  const rows: SessionRow[] = [];
  for (const userId of workosUserIds) {
    const page = await api.listSessions(userId);
    for (const session of Array.isArray(page.data) ? page.data : []) {
      if (session.status && session.status !== "active") continue;
      rows.push({ id: session.id, device: describeUserAgent(session.userAgent), lastActive: session.updatedAt ?? session.createdAt ?? null, signedInAt: session.createdAt ?? null, current: currentSid !== null && session.id === currentSid });
    }
  }
  return rows.sort((a, b) => Number(b.current) - Number(a.current) || (Date.parse(b.lastActive ?? "") || 0) - (Date.parse(a.lastActive ?? "") || 0));
}

export type AccountSessionDeps = {
  resolveIdentity: (req: Request) => Promise<{ account: { id: number }; sessionKey?: string } | undefined>;
  listWorkosSubjects: (userId: number) => Promise<string[]>;
  api: () => SessionsApi | undefined;
  currentSessionId: (req: Request) => Promise<string | null>;
  record?: (input: { actorUserId: number; action: string; outcome: "success" | "denied" | "failure"; resourceType: string; metadata?: Record<string, unknown> }) => void;
  /** PUSH-integration: cancel push bindings of the other devices being signed out (never the current chain). */
  revokePushForOtherSessions?: (input: { actorUserId: number; keepSessionChainId?: string }) => Promise<void>;
  /** D-057-referrer-continuity.revocation: end another hosted session's pending continuity intents and step-up. */
  revokeOtherSessionProofs?: (input: { actorUserId: number; hostedSessionId: string }) => Promise<number>;
};

const UNAVAILABLE = "Session management is unavailable right now";
export const LAG_NOTE = "A device you sign out may stay signed in for up to 30 minutes.";

/** Revokes every active push binding of the person except the calling device's chain, under the recipient gate. */
export async function revokeOtherDevicePushBindings(input: { actorUserId: number; keepSessionChainId?: string }): Promise<void> {
  const keepSessionChainId = input.keepSessionChainId;
  if (!keepSessionChainId) return;
  const db = await getDb(); if (!db) return;
  const user = (await db.select({ canonicalPersonId: users.canonicalPersonId }).from(users).where(eq(users.id, input.actorUserId)).limit(1))[0];
  const canonicalPersonId = user?.canonicalPersonId;
  if (!canonicalPersonId) return;
  const now = new Date();
  await db.transaction(async tx => withPushRecipientGate(tx as never, [canonicalPersonId], async () => {
    const rows = await tx.select({ id: webPushSubscriptions.id, generation: webPushSubscriptions.generation })
      .from(webPushSubscriptions).where(and(
        eq(webPushSubscriptions.canonicalPersonId, canonicalPersonId),
        eq(webPushSubscriptions.state, "active"),
        ne(webPushSubscriptions.sessionChainId, keepSessionChainId),
      )).for("update");
    for (const row of rows) {
      if (row.generation >= MAX_PUSH_GENERATION) continue;
      await tx.update(webPushSubscriptions).set({
        state: "revoked", generation: row.generation + 1, encryptedEndpointEnvelope: null,
        encryptionKeyFingerprint: null, updatedAt: now,
      }).where(and(eq(webPushSubscriptions.id, row.id), eq(webPushSubscriptions.generation, row.generation)));
    }
    if (rows.length) {
      await tx.update(webPushDeliveries).set({
        state: "suppressed", terminalAt: now, leaseId: null, leaseExpiresAt: null, providerOutcome: null, updatedAt: now,
      }).where(and(
        inArray(webPushDeliveries.subscriptionId, rows.map(row => row.id)),
        inArray(webPushDeliveries.state, ["pending", "leased"]),
        isNull(webPushDeliveries.submissionAt),
      ));
    }
  }, now));
}

/**
 * D-057-referrer-continuity.revocation (packet step 7): revoking another device
 * ends that hosted session's unconsumed continuity intents and its step-up proof
 * before the provider revoke, so a hosted-revocation lag can never keep a pending
 * sensitive linking operation alive. The caller's own key (`app:<chain>` or its
 * own hosted id) never matches this `workos:<sid>` digest. A store failure is a
 * closed error: the route must not claim the device signed out when its local
 * proof could not be ended.
 */
export async function revokeOtherSessionProofs(input: { actorUserId: number; hostedSessionId: string }): Promise<number> {
  const database = await getDb();
  if (!database) throw new Error("SESSION_PROOF_STORE_UNAVAILABLE");
  const now = new Date();
  const sessionKeyHash = sha256Hex(`workos:${input.hostedSessionId}`);
  const written = await database.update(referrerContinuityIntents)
    .set({ state: "cancelled", cancelledAt: now })
    .where(and(
      eq(referrerContinuityIntents.sourceUserId, input.actorUserId),
      eq(referrerContinuityIntents.sessionKeyDigest, sessionKeyHash),
      inArray(referrerContinuityIntents.state, ["pending", "proven"]),
      gt(referrerContinuityIntents.expiresAt, now),
    ));
  await createDrizzleStepUpStore(async () => database).revokeForSession(input.actorUserId, sessionKeyHash, now);
  return Number((written as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0);
}

export function registerAccountSessionRoutes(app: Express, deps: AccountSessionDeps) {
  async function context(req: Request, res: Response) {
    const identity = await deps.resolveIdentity(req);
    if (!identity) { res.status(401).json({ error: "Sign in to manage your sessions" }); return null; }
    const api = deps.api();
    if (!api) { res.status(503).json({ error: UNAVAILABLE }); return null; }
    res.set("Cache-Control", "private, no-store");
    const userIds = await deps.listWorkosSubjects(identity.account.id);
    const currentSid = await deps.currentSessionId(req);
    return { identity, api, userIds, currentSid };
  }

  app.get("/api/account/sessions", async (req, res) => {
    try {
      const ctx = await context(req, res); if (!ctx) return;
      const sessions = await listOwnSessions(ctx.api, ctx.userIds, ctx.currentSid);
      res.json({ sessions, currentKnown: ctx.currentSid !== null && sessions.some(row => row.current), note: LAG_NOTE });
    } catch { res.status(502).json({ error: "We could not load your sessions" }); }
  });

  app.delete("/api/account/sessions/:id", async (req, res) => {
    try {
      const ctx = await context(req, res); if (!ctx) return;
      const id = String(req.params.id);
      // If we cannot tell which session is this device, a single revoke could sign the caller out of their own session.
      if (!ctx.currentSid) return res.status(409).json({ error: "We could not tell which device you are on, so nothing was signed out. Sign in again and retry." });
      const owned = (await listOwnSessions(ctx.api, ctx.userIds, ctx.currentSid)).find(row => row.id === id);
      if (!owned) return res.status(404).json({ error: "That session is not available" });
      if (owned.current) return res.status(409).json({ error: "This is the device you are using. Use Sign out instead." });
      // End that device's pending sensitive proof before the provider revoke, so the
      // existing hosted-revocation lag is never authorization for a linking operation.
      const revokeProofs = deps.revokeOtherSessionProofs ?? revokeOtherSessionProofs;
      const pendingProofsCancelled = await revokeProofs({ actorUserId: ctx.identity.account.id, hostedSessionId: id });
      try { await ctx.api.revokeSession({ sessionId: id }); }
      catch { return res.status(502).json({ error: "We could not sign out that device", pendingProofsCancelled }); }
      deps.record?.({ actorUserId: ctx.identity.account.id, action: "account.session_revoked", outcome: "success", resourceType: "hosted_session", metadata: { pendingProofsCancelled } });
      res.json({ revoked: 1, pendingProofsCancelled, note: LAG_NOTE });
    } catch { res.status(502).json({ error: "We could not sign out that device" }); }
  });

  app.post("/api/account/sessions/revoke-others", async (req, res) => {
    try {
      const ctx = await context(req, res); if (!ctx) return;
      const sessions = await listOwnSessions(ctx.api, ctx.userIds, ctx.currentSid);
      // Without a known current session we cannot tell which one to keep, so we revoke nothing.
      if (!ctx.currentSid || !sessions.some(row => row.current)) return res.status(409).json({ error: "We could not tell which device you are on, so nothing was signed out. Sign in again and retry." });
      // PUSH-integration: stop notifications on the devices being signed out, keeping this device's chain.
      const revokePush = deps.revokePushForOtherSessions ?? revokeOtherDevicePushBindings;
      await revokePush({ actorUserId: ctx.identity.account.id, keepSessionChainId: sessionChainIdFromSessionKey(ctx.identity.sessionKey) });
      const revokeProofs = deps.revokeOtherSessionProofs ?? revokeOtherSessionProofs;
      let revoked = 0; let failed = 0; let pendingProofsCancelled = 0;
      for (const row of sessions) {
        if (row.current) continue;
        try {
          pendingProofsCancelled += await revokeProofs({ actorUserId: ctx.identity.account.id, hostedSessionId: row.id });
          await ctx.api.revokeSession({ sessionId: row.id });
          revoked += 1;
        } catch { failed += 1; }
      }
      deps.record?.({ actorUserId: ctx.identity.account.id, action: "account.sessions_revoked_others", outcome: failed ? "failure" : "success", resourceType: "hosted_session", metadata: { revoked, failed, pendingProofsCancelled } });
      if (failed && !revoked) return res.status(502).json({ error: "We could not sign out your other devices" });
      res.json({ revoked, failed, pendingProofsCancelled, note: LAG_NOTE });
    } catch { res.status(502).json({ error: "We could not sign out your other devices" }); }
  });
}
