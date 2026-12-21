// D-057-referrer-continuity.routes (packet steps 2 and 8): server-selected continuity source and session authority.
// The source binding (canonical person/user, selected session digest, revocation epoch and expected employment
// version) comes only from the request's verified credential and the locked owner rows, never from a body or a guess.
import { eq } from "drizzle-orm";
import { parse as parseCookieHeader } from "cookie";
import type { Request } from "express";
import { COOKIE_NAME } from "@shared/const";
import { sessionRevocations } from "../drizzle/schema";
import { continuitySourceBindingSchema, type ContinuitySourceBinding } from "../shared/referrerContinuity";
import type { DevIdentity } from "./_core/devAuth";
import type { ContinuityTx } from "./identityEmailOwnership";
import { assertFreshContinuitySession } from "./referrerContinuityAuth";
import { ContinuityStorageError } from "./referrerContinuityRows";
import { ContinuityRefusalError, lockContinuityUserTx, readContinuityEmploymentTx } from "./referrerContinuityState";
import type { ContinuityContext } from "./referrerContinuityStore";
import { sha256Hex } from "./referrerStepUp";

export type ContinuityRequestSource = {
  readonly identity: DevIdentity;
  readonly source: ContinuitySourceBinding;
  readonly assertSessionTx: ContinuityContext["assertSessionTx"];
};
export type ContinuitySourceOwner = {
  readonly userId: number;
  readonly personId: number;
  readonly revocationEpoch: number;
};
export type ContinuitySourceDeps = {
  resolveIdentity: (req: Request) => Promise<DevIdentity | undefined>;
  now?: () => Date;
  /** Non-locking discovery. The continuity store rechecks the exact owner pair under its own locks. */
  loadOwner?: (identity: DevIdentity) => Promise<ContinuitySourceOwner | null>;
  loadEmploymentVersion?: (input: { personId: number; userId: number; now: Date }) => Promise<number>;
  /** Selected session-chain id for the in-transaction log-out revocation check. */
  resolveChainId?: (req: Request, identity: DevIdentity) => Promise<string | null>;
  isChainRevoked?: (tx: ContinuityTx, sessionChainId: string) => Promise<boolean>;
};

const CHAIN_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** `app:<ssid>` names its own chain; a hosted `workos:<sid>` session keeps its chain in the app cookie. */
function chainIdFromSessionKey(sessionKey: string | undefined): string | null {
  if (!sessionKey?.startsWith("app:")) return null;
  const chain = sessionKey.slice(4);
  return CHAIN_UUID.test(chain) ? chain : null;
}

async function defaultResolveChainId(req: Request, identity: DevIdentity): Promise<string | null> {
  const fromKey = chainIdFromSessionKey(identity.sessionKey);
  if (fromKey) return fromKey;
  if (!identity.sessionKey) return null;
  const token = parseCookieHeader(req.headers.cookie ?? "")[COOKIE_NAME];
  if (!token) return null;
  try {
    const { sdk } = await import("./_core/sdk");
    const session = await sdk.verifySession(token);
    if (!session) return null;
    const key = session.sid ? `workos:${session.sid}` : session.ssid ? `app:${session.ssid}` : undefined;
    return key === identity.sessionKey && session.ssid ? session.ssid : null;
  } catch { return null; }
}

async function defaultLoadOwner(identity: DevIdentity): Promise<ContinuitySourceOwner | null> {
  const { getUserByOpenId } = await import("./db");
  const account = await getUserByOpenId(identity.account.openId);
  if (!account || account.suspended) return null;
  if (account.id !== identity.account.id) return null;
  if (!account.canonicalPersonId) throw new ContinuityRefusalError("identity_review_required");
  const epoch = account.sessionsValidAfter instanceof Date ? account.sessionsValidAfter.getTime() : NaN;
  if (!Number.isSafeInteger(epoch) || epoch < 0) throw new ContinuityStorageError();
  // getUserByOpenId already merges the canonical person's revocation boundary and suspension.
  return { userId: account.id, personId: account.canonicalPersonId, revocationEpoch: epoch };
}

async function defaultLoadEmploymentVersion(input: { personId: number; userId: number; now: Date }): Promise<number> {
  const { getDb } = await import("./db");
  const db = await getDb();
  if (!db) throw new ContinuityRefusalError("provider_unavailable");
  return db.transaction(async tx => {
    // Common lock order (person then user) before reading the versioned employment state.
    await lockContinuityUserTx(tx, input.userId, input.personId);
    return (await readContinuityEmploymentTx(tx, input.personId, input.userId, input.now)).employmentVersion;
  });
}

async function defaultIsChainRevoked(tx: ContinuityTx, sessionChainId: string): Promise<boolean> {
  const rows = await tx.select({ userId: sessionRevocations.userId }).from(sessionRevocations)
    .where(eq(sessionRevocations.sessionChainId, sessionChainId)).limit(1);
  return rows.length > 0;
}

/** The same selected-session rules the store calls inside every transaction, without needing a transaction. */
export function assertContinuitySessionAuthority(input: {
  identity: DevIdentity;
  expected: { userId: number; sessionKeyDigest: string };
  now: Date;
  chainRevoked: boolean;
}): void {
  if (!input.identity.sessionKey || sha256Hex(input.identity.sessionKey) !== input.expected.sessionKeyDigest) throw new ContinuityRefusalError("session_mismatch");
  if (input.expected.userId !== input.identity.account.id) throw new ContinuityRefusalError("session_mismatch");
  // Recheck freshness at the transaction's own time: a slow provider call cannot keep an old sign-in alive.
  assertFreshContinuitySession(input.identity, input.now);
  if (input.chainRevoked) throw new ContinuityRefusalError("reauth_required");
}

export function createContinuitySourceResolver(deps: ContinuitySourceDeps) {
  const clock = deps.now ?? (() => new Date());
  const loadOwner = deps.loadOwner ?? defaultLoadOwner;
  const loadEmploymentVersion = deps.loadEmploymentVersion ?? defaultLoadEmploymentVersion;
  const resolveChainId = deps.resolveChainId ?? defaultResolveChainId;
  const isChainRevoked = deps.isChainRevoked ?? defaultIsChainRevoked;

  /**
   * A verified credential, a fresh interactive sign-in (15 min) and an active owner pair are required.
   * Signed out is null; a missing session key or stale sign-in is a closed refusal, never a guessed digest.
   */
  async function resolveSource(req: Request): Promise<ContinuityRequestSource | null> {
    const now = clock();
    const identity = await deps.resolveIdentity(req);
    if (!identity) return null;
    const sessionKey = identity.sessionKey;
    if (!sessionKey) throw new ContinuityRefusalError("reauth_required");
    assertFreshContinuitySession(identity, now);
    const owner = await loadOwner(identity);
    if (!owner) return null;
    if (owner.userId !== identity.account.id) throw new ContinuityRefusalError("session_mismatch");
    const employmentVersion = await loadEmploymentVersion({ personId: owner.personId, userId: owner.userId, now });
    const source = continuitySourceBindingSchema.parse({
      sourcePersonId: owner.personId, sourceUserId: owner.userId, sessionKeyDigest: sha256Hex(sessionKey),
      sourceRevocationEpoch: owner.revocationEpoch, expectedEmploymentVersion: employmentVersion,
    });
    const chainId = await resolveChainId(req, identity);
    const assertSessionTx: ContinuityContext["assertSessionTx"] = async (tx, asserted, txNow) => {
      if (asserted.sourcePersonId !== owner.personId) throw new ContinuityRefusalError("session_mismatch");
      const chainRevoked = chainId ? await isChainRevoked(tx, chainId) : false;
      assertContinuitySessionAuthority({ identity, expected: { userId: asserted.sourceUserId, sessionKeyDigest: asserted.sessionKeyDigest }, now: txNow, chainRevoked });
    };
    return { identity, source, assertSessionTx };
  }

  return { resolveSource };
}
