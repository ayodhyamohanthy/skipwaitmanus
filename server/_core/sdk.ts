import { SignJWT, jwtVerify } from "jose";
import { createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import { ENV } from "./env";
import * as db from "../db";
import { isPoolQueueFull } from "../poolQueueFull";
import { isSessionChainRevoked, revokeSessionChain } from "./sessionRevocations";

// D-437: 365-day sliding sessions, renewed daily. Ordinary logout ends one
// durable chain; password reset, suspension and global cutoffs still end access.
const ACCESS_TTL_MS = 365 * 24 * 60 * 60_000;
const RENEW_AFTER_MS = 24 * 60 * 60_000;
const ISSUER = "https://skipwait.me";
const AUDIENCE = "skipwait-web";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const signedIdentitySchema = z.object({
  iss: z.literal(ISSUER), openId: z.string().min(1), appId: z.literal(ENV.appId), sub: z.string().min(1),
  iat: z.number().int().safe(), exp: z.number().int().safe(), jti: z.string().min(1), ssid: z.string().regex(UUID).optional(),
});
const isNonEmptyString = (value: unknown): value is string => typeof value === "string" && value.length > 0;
export type SessionPayload = { openId: string; appId: string; name: string; sid?: string; amr?: "work_email_otp" | "passkey"; ssid?: string; authTime?: number; credentialOpenId?: string };
type SignedSession = { session: SessionPayload & { ssid: string }; issuedAt: number };
type SessionOptions = { expiresInMs?: number; name?: string; sid?: string; amr?: SessionPayload["amr"]; ssid?: string; authTime?: number; credentialOpenId?: string };
/** Only a WorkOS hosted-session id is ever carried in the app token. */
const hostedSid = (value: unknown): string | undefined => typeof value === "string" && /^session_[A-Za-z0-9]+$/.test(value) ? value : undefined;
/** D-057 / D-408: only these exact authentication methods survive; the subject never implies one. */
const sessionAmr = (value: unknown): SessionPayload["amr"] => value === "work_email_otp" || value === "passkey" ? value : undefined;
/** D-057 §0b.2: renewal preserves the chain, never the new cookie's jti. */
// The literal pattern is the 0135 migration's exact CHECK contract (pinned by e2e/session-revocation-schema.e2e.ts); UUID above is the same text.
const sessionChainId = (value: unknown): string | undefined => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value) ? value : undefined;
/** D-140 / D-382: Unix epoch seconds of interactive authentication; positive safe integer. */
const safeAuthTime = (value: unknown): number | undefined => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
const credentialIdentity = (value: unknown): string | undefined => typeof value === "string" && value.length > 0 && value.length <= 64 && !/\s/.test(value) ? value : undefined;

/**
 * AUTH-session-read-transient-503 (#7693): a signed, unexpired session whose durable account or revocation read failed,
 * so it could not be checked. Never a reason to authorize; it carries no cookie, openId, email or provider detail.
 */
export class SessionReadUnavailableError extends Error {
  constructor() { super("SESSION_READ_UNAVAILABLE"); this.name = "SessionReadUnavailableError"; }
}

/** BUG-8041: mysql2 refuses a waiter with "Queue limit reached" when the request pool's queue is full. */
function isPoolQueueFullError(error: unknown): boolean {
  return isPoolQueueFull(error);
}

// BUG-8041: a page's parallel API calls can briefly fill the request pool's waiter queue, and session verification
// reads on the same pool. A full-queue refusal is transient capacity pressure, not a bad session; without a retry it
// made resolveDevIdentity answer "no identity" and every REST route answer a signed-in person 401. Retry only that
// refusal, a few times with a short wait; every other read failure still fails closed at once.
const SESSION_POOL_BUSY_RETRY_MS = [150, 350, 600] as const;
async function retrySessionReadOnPoolBusy<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try { return await run(); }
    catch (error) {
      if (attempt >= SESSION_POOL_BUSY_RETRY_MS.length || !isPoolQueueFullError(error)) throw error;
      await new Promise(resolve => setTimeout(resolve, SESSION_POOL_BUSY_RETRY_MS[attempt]));
    }
  }
}

class SDKServer {
  private getSessionSecret() { return new TextEncoder().encode(ENV.cookieSecret); }

  private async readAccount(openId: string) {
    try { return await db.getUserByOpenId(openId); }
    catch { throw new Error("SESSION_ACCOUNT_UNAVAILABLE"); }
  }

  /** Account read for session verification, keeping a full-queue refusal identifiable so it can be retried. */
  private async readVerificationAccount(openId: string) {
    try { return await db.getUserByOpenId(openId); }
    catch (error) {
      if (isPoolQueueFullError(error)) throw error;
      throw new Error("SESSION_ACCOUNT_UNAVAILABLE");
    }
  }

  private legacyChain(claims: z.infer<typeof signedIdentitySchema>): string {
    const bytes = createHmac("sha256", this.getSessionSecret())
      .update(JSON.stringify(["skipwait-session-chain-v1", claims.iss, claims.appId, claims.sub, claims.jti])).digest().subarray(0, 16);
    // A domain-separated UUIDv8 fits the immutable 0135 UUID contract. Neither
    // the legacy jti, subject, cookie nor hosted sid is stored in the receipt.
    bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x80, 6);
    bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
    const hex = bytes.toString("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  /** Cryptographic validation only; this does not authorize a revoked session. */
  private async readSignedSession(cookieValue: string | undefined | null): Promise<SignedSession | null> {
    if (!cookieValue) return null;
    try {
      const { payload } = await jwtVerify(cookieValue, this.getSessionSecret(), { algorithms: ["HS256"], issuer: ISSUER, audience: AUDIENCE });
      const parsed = signedIdentitySchema.safeParse(payload);
      if (!parsed.success || parsed.data.sub !== parsed.data.openId) return null;
      const claims = parsed.data;
      const credentialOpenId = credentialIdentity(payload.credential_open_id);
      if (payload.credential_open_id !== undefined && !credentialOpenId) return null;
      return {
        issuedAt: claims.iat,
        session: {
          openId: claims.openId, appId: claims.appId, name: typeof payload.name === "string" ? payload.name : "",
          sid: hostedSid(payload.sid), amr: sessionAmr(payload.amr), ssid: claims.ssid ?? this.legacyChain(claims),
          authTime: safeAuthTime(payload.auth_time), credentialOpenId: credentialOpenId ?? claims.openId,
        },
      };
    } catch { return null; }
  }

  async createSessionToken(openId: string, options: SessionOptions = {}) {
    // Re-read after signing so suspension, global revocation or chain logout
    // during issuance cannot be reported as a successful sign-in/renewal.
    const before = await this.readAccount(openId);
    if (!before || before.suspended) throw new Error("ACCOUNT_NOT_ACTIVE");
    const hasCredentialOpenId = Object.prototype.hasOwnProperty.call(options, "credentialOpenId");
    const credentialOpenId = credentialIdentity(hasCredentialOpenId ? options.credentialOpenId : openId);
    if (!credentialOpenId) throw new Error("Invalid credential identity");
    if (options.ssid !== undefined && !sessionChainId(options.ssid)) throw new Error("Invalid session chain");
    const ssid = options.ssid ?? randomUUID();
    if (await isSessionChainRevoked(ssid)) throw new Error("SESSION_CHAIN_REVOKED");
    const authTime = "authTime" in options ? safeAuthTime(options.authTime) : Math.floor(Date.now() / 1000);
    const token = await this.signSession({
      openId, appId: ENV.appId, name: options.name || "", sid: hostedSid(options.sid), amr: sessionAmr(options.amr), ssid,
      ...(authTime ? { authTime } : {}), credentialOpenId,
    }, options);
    const after = await this.readAccount(openId);
    if (!after || after.suspended || after.sessionsValidAfter.getTime() !== before.sessionsValidAfter.getTime()) throw new Error("ACCOUNT_NOT_ACTIVE");
    if (await isSessionChainRevoked(ssid)) throw new Error("SESSION_CHAIN_REVOKED");
    return token;
  }

  async signSession(payload: SessionPayload, options: { expiresInMs?: number } = {}) {
    if (payload.appId !== ENV.appId) throw new Error("Session app ID mismatch");
    const hasCredentialOpenId = Object.prototype.hasOwnProperty.call(payload, "credentialOpenId");
    const credentialOpenId = hasCredentialOpenId ? credentialIdentity(payload.credentialOpenId) : undefined;
    if (!isNonEmptyString(payload.openId) || (hasCredentialOpenId && !credentialOpenId)) throw new Error("Invalid session identity");
    if (payload.ssid !== undefined && !sessionChainId(payload.ssid)) throw new Error("Invalid session chain");
    const issuedAt = Math.floor(Date.now() / 1000), expiresInMs = Math.min(options.expiresInMs ?? ACCESS_TTL_MS, ACCESS_TTL_MS);
    return new SignJWT({
      openId: payload.openId, appId: payload.appId, name: payload.name,
      ...(hostedSid(payload.sid) ? { sid: hostedSid(payload.sid) } : {}),
      ...(sessionAmr(payload.amr) ? { amr: sessionAmr(payload.amr) } : {}),
      ...(sessionChainId(payload.ssid) ? { ssid: sessionChainId(payload.ssid) } : {}),
      ...(safeAuthTime(payload.authTime) ? { auth_time: safeAuthTime(payload.authTime) } : {}),
      ...(credentialOpenId ? { credential_open_id: credentialOpenId } : {}),
    }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuer(ISSUER).setAudience(AUDIENCE).setSubject(payload.openId)
      .setIssuedAt(issuedAt).setJti(randomUUID()).setExpirationTime(issuedAt + Math.floor(expiresInMs / 1000)).sign(this.getSessionSecret());
  }

  /**
   * verifySession with the two answers kept apart (AUTH-session-read-transient-503, #7693): an absent, malformed, expired,
   * suspended, reset or revoked session answers null, exactly as verifySession; a failed account or revocation read throws
   * SessionReadUnavailableError, so the caller can say "could not check" instead of "signed out". Both refuse access.
   * One account read serves the whole request: the cookie resolver uses this method so it does not read the account
   * a second time (BUG-8041 — that duplicate doubled each page's session queries and helped fill the request pool).
   * A full-queue refusal is retried briefly before it becomes SessionReadUnavailableError.
   */
  async verifySessionWithAccount(cookieValue: string | undefined | null): Promise<{ session: SessionPayload; account: NonNullable<Awaited<ReturnType<typeof db.getUserByOpenId>>> } | null> {
    const signed = await this.readSignedSession(cookieValue);
    if (!signed) return null;
    const account = await retrySessionReadOnPoolBusy(() => this.readVerificationAccount(signed.session.openId)).catch(() => { throw new SessionReadUnavailableError(); });
    if (!account || account.suspended) return null;
    // Preserve the existing MySQL TIMESTAMP/JWT one-second cutoff semantics.
    if (account.sessionsValidAfter && Math.floor(account.sessionsValidAfter.getTime() / 1000) > signed.issuedAt) return null;
    const revoked = await retrySessionReadOnPoolBusy(() => isSessionChainRevoked(signed.session.ssid)).catch(() => { throw new SessionReadUnavailableError(); });
    return revoked ? null : { session: signed.session, account };
  }

  async verifySessionStrict(cookieValue: string | undefined | null): Promise<SessionPayload | null> {
    const verified = await this.verifySessionWithAccount(cookieValue);
    return verified?.session ?? null;
  }

  /** Fails closed: every caller that only needs yes or no keeps answering null when the session could not be checked. */
  async verifySession(cookieValue: string | undefined | null): Promise<SessionPayload | null> {
    try { return await this.verifySessionStrict(cookieValue); } catch { return null; }
  }

  async renewSessionIfDue(cookieValue: string | undefined | null): Promise<string | null> {
    const signed = await this.readSignedSession(cookieValue);
    if (!signed || Date.now() - signed.issuedAt * 1000 < RENEW_AFTER_MS) return null;
    if (!await this.verifySession(cookieValue)) return null;
    try {
      const session = signed.session;
      const renewed = await this.createSessionToken(session.openId, {
        name: session.name, sid: session.sid, amr: session.amr, ssid: session.ssid,
        authTime: session.authTime, credentialOpenId: session.credentialOpenId,
      });
      // A reset between source verification and issuance must not resurrect its
      // now-invalid source with a newer iat. Chain logout is rechecked here too.
      return await this.verifySession(cookieValue) ? renewed : null;
    } catch { return null; }
  }

  async revokeSession(cookieValue: string | undefined | null): Promise<SessionPayload | null> {
    const signed = await this.readSignedSession(cookieValue);
    if (!signed) return null;
    const account = await this.readAccount(signed.session.openId);
    if (!account || !Number.isSafeInteger(account.id) || account.id <= 0) throw new Error("SESSION_ACCOUNT_UNAVAILABLE");
    try {
      await revokeSessionChain({ sessionChainId: signed.session.ssid, userId: account.id, revokedAt: new Date() });
    } catch { throw new Error("SESSION_REVOCATION_WRITE_FAILED"); }
    // Return trusted cleanup claims on replay, even though verifySession refuses
    // authorization. A caller can retry its own hosted-session revocation.
    return signed.session;
  }
}
export const sdk = new SDKServer();
export const SESSION_ACCESS_TTL_MS = ACCESS_TTL_MS;
