// D-057-session-gate (D-057, D-245; packet docs/plans/D-057-session-gate.md
// §0b.5): the referrer session gate. A request reaches a referrer action only
// when (A) its own session was made by the work-email code login (the
// identity's own `amr`, or the request's own app_session_id code cookie of the
// SAME account, §0 item 8), or (B) a fresh in-session step-up proof exists for
// the request's account id and session key (§0b.3), or (C) D-408's separately
// released passkey session resolves its exact work-email alias to this account
// with current employer proof younger than 30 days. Otherwise it is refused
// with 403 work_email_code_required before the route runs its database calls.
// Seeker routes never pass through here.
import { parse as parseCookieHeader } from "cookie";
import type { Express, NextFunction, Request, Response } from "express";
import { COOKIE_NAME } from "@shared/const";
import { gateUnavailableBody, workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import { createDrizzleStepUpStore, isFreshStepUpProof, sha256Hex, stepUpProofRefusal, type ReferrerStepUpStore, type StepUpAccount, type StepUpProfile } from "./referrerStepUp";
import * as db from "./db";
import type { SessionPayload } from "./_core/sdk";
import { markTiming, timingMarksFor, type TimingMark } from "./_core/apiTiming";
import { isFreshReferrerPasskeyAccount, referrerPasskeySignInOn, type ReferrerPasskeyAccount, type ReferrerPasskeyProfile } from "./_core/passkeyReferrerPolicy";
import { isFreshReferrerPasswordAccount, isPasswordCredentialForWorkEmail, passwordEveryoneOn } from "./_core/referrerPassword";
import { isReferrerReverifyCurrent, reverifyEnforceEnabled } from "../shared/reverify";
import { referrerPasskeyWorkEmailSchema } from "../shared/referrerPasskeys";
import type { ContinuityTx } from "./identityEmailOwnership";
import { readCurrentReferrerEmploymentTx, type CurrentReferrerEmploymentSnapshot } from "./referrerEmploymentAccess";
import { workEmailStorageKeys } from "./workEmailKey";

/** `authTime`: D-140 / D-382 interactive sign-in time from the verified cookie (devAuth's identity projection), never minted here. */
export type GateIdentity = { account: { id: number; openId: string }; sessionAmr?: SessionPayload["amr"]; sessionOpenId?: string; sessionKey?: string; authTime?: number };
export type ReferrerSessionGateDeps = {
  store: ReferrerStepUpStore;
  now?: () => number;
  /** sdk.verifySession: verifies the request's own app_session_id cookie. */
  verifySessionCookie: (token: string | undefined) => Promise<Pick<SessionPayload, "openId" | "amr" | "credentialOpenId"> | null>;
  /** db.getUserByOpenId: resolve this exact alias to the canonical account, with merged suspension/revocation. */
  getAccountByOpenId: (openId: string) => Promise<(StepUpAccount & Partial<Pick<ReferrerPasskeyAccount, "openId">>) | undefined>;
  getProfile: (userId: number) => Promise<(NonNullable<StepUpProfile> & Partial<Pick<ReferrerPasskeyProfile, "userId">> & { workEmailBouncedAt?: Date | null; company?: string | null }) | undefined>;
  /** The progress route is a referrer action only when the actor is the ask's referrer. */
  isReferrerOfRequest?: (userId: number, requestId: number) => Promise<boolean>;
  /** D-057 step 6: current employment through the guard. Legacy harnesses may omit it; production always wires it. */
  readEmployment?: (userId: number, nowMs: number) => Promise<ReferrerSessionEmployment>;
};
/** Legacy accounts with no continuity employment event keep existing profile checks; managed accounts carry the strict snapshot. */
export type ReferrerSessionEmployment =
  | { readonly managed: false }
  | { readonly managed: true; readonly snapshot: CurrentReferrerEmploymentSnapshot };
/** undefined = no guard configured (legacy); null = guard read failed and must fail closed. */
export type EmploymentLookup =
  | { configured: false }
  | { configured: true; employment: ReferrerSessionEmployment | null; unreadable?: boolean };

/**
 * The error codes a read-only guard read may safely be attempted again: a blip, never a decision.
 * Exact match only - a continuity refusal carries its own `code` ("identity_review_required",
 * "stale_employment", "reauth_required", ...) and none of those are here, so a refusal is never replayed.
 */
export const RETRYABLE_GUARD_ERROR_CODES: ReadonlySet<string> = new Set([
  "ER_LOCK_DEADLOCK",       // InnoDB rolled this transaction back to break a cycle; nothing was read.
  "ER_LOCK_WAIT_TIMEOUT",   // The row lock did not come free inside innodb_lock_wait_timeout.
  "PROTOCOL_CONNECTION_LOST",
  "ECONNRESET",
  "EPIPE",
]);

/**
 * Drizzle 0.45 rethrows each driver error as `DrizzleQueryError`, with the mysql2 error (and its
 * `ER_LOCK_DEADLOCK` / `ER_LOCK_WAIT_TIMEOUT` code) on `.cause`. A check that reads only the top
 * level therefore misses the retryable blip in production and logs `code: null`. Walk the cause
 * chain instead (same shape as server/dbErrors.ts): five inspected levels, a cycle ends the walk.
 */
const MAX_INSPECTED_GUARD_ERROR_LEVELS = 5;

export function guardErrorCode(error: unknown): string | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let level = 0; level < MAX_INSPECTED_GUARD_ERROR_LEVELS; level += 1) {
    if (!current || typeof current !== "object" || seen.has(current)) return null;
    seen.add(current);
    const typed = current as { code?: unknown; cause?: unknown };
    if (typeof typed.code === "string") return typed.code;
    current = typed.cause;
  }
  return null;
}

export function isRetryableGuardError(error: unknown): boolean {
  const code = guardErrorCode(error);
  return code !== null && RETRYABLE_GUARD_ERROR_CODES.has(code);
}

/** Exactly one more attempt, and only for the codes above. Everything else is thrown on the first try. */
export async function retryGuardReadOnce<T>(run: () => Promise<T>, onRetry?: (error: unknown) => void): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isRetryableGuardError(error)) throw error;
    onRetry?.(error);
    return await run();
  }
}

async function employmentFor(identity: GateIdentity, deps: ReferrerSessionGateDeps): Promise<EmploymentLookup> {
  if (!deps.readEmployment) return { configured: false };
  try {
    return { configured: true, employment: await deps.readEmployment(identity.account.id, (deps.now ?? Date.now)()) };
  } catch (error) {
    // An unreadable employment guard grants no referrer power. `unreadable` keeps that failure
    // distinguishable from a refusal, so it is never reported as "confirm your work email".
    // This catch used to swallow the cause as well: nothing downstream could say why the guard was
    // unreadable, so the failure was blind as well as closed. One line, no behaviour change.
    const cause = error as { name?: unknown; message?: unknown } | null;
    const unreadable = {
      name: typeof cause?.name === "string" ? cause.name : "Error",
      code: guardErrorCode(error),
      message: typeof cause?.message === "string" ? cause.message.slice(0, 200) : null,
    };
    console.error(`[referrer-gate] employment guard unreadable ${fieldsText(unreadable)}`, unreadable);
    return { configured: true, employment: null, unreadable: true };
  }
}

/** Whether this work-email credential still belongs to the person's current verified employment. */
export function workCredentialMatchesEmployment(snapshot: CurrentReferrerEmploymentSnapshot, credential: string | undefined): boolean {
  if (snapshot.employment !== "verified" || snapshot.companyDomain === null || snapshot.workEmailFingerprint === null) return false;
  if (!credential?.startsWith("workemail_")) return false;
  const email = referrerPasskeyWorkEmailSchema.safeParse(credential.slice("workemail_".length));
  return email.success && email.data.split("@")[1] === snapshot.companyDomain
    && workEmailStorageKeys(email.data).write === snapshot.workEmailFingerprint;
}
function matchesEmployment(employment: EmploymentLookup, credential: string | undefined): boolean {
  if (!employment.configured) return true;
  if (employment.employment === null) return false;
  if (!employment.employment.managed) return true;
  return workCredentialMatchesEmployment(employment.employment.snapshot, credential);
}
type Method = "get" | "post" | "put" | "patch" | "delete";
export type ReferrerRoute = { method: Method; path: string; when?: "referrer_actor" };
export type AllowlistedRoute = { method: Method; path: string; reason: string };

/** The functions §4.4 names (plus the router helper that wraps the inbox read). A route calling one is gated or allowlisted. */
export const REFERRER_ACTION_FUNCTIONS: readonly string[] = [
  "claimCompanyReferralRequest", "oneClickReviewReferralRequest", "reviewReferralRequest", "resolveReferrerReviewEmailLink", "consumeReferrerReviewEmailLink",
  "saveCompanyReferralRequest", "getUnclaimedCompanyReferralPreview", "listCompanyReferralInboxByState", "loadInbox", "getClaimedCompanyReferralDetail",
  "openCompanyReferralAvailability", "updateReferralProgress", "publishCompanyOpportunity", "renewCompanyOpportunity", "closeCompanyOpportunity",
  "updateReferrerPreferences", "saveReferrerSlackWebhook", "getReferrerSlackWebhookStatus", "deactivateReferrerSlackWebhook", "getOrCreateReferrerFastTrackLink",
  "getPrivateReferrerImpactSummary", "getReferrerImpactSummary", "getReferrerRecord", "getFitPacket",
  // D-089.server (§5.1 step 4): naming and resuming the referral link are referrer actions too.
  "setReferrerScreenName", "resumeReferrerFastTrackLink",
  // REFER-gate-missing-routes (D-100000000000000): the accepted referral's actions, the private conversation,
  // pausing the link and editing a post's rules, so the route pin can see a route that calls any of them.
  "stepBackFromReferral", "extendReferredDeadlineTx", "listReferralConversation", "sendReferralConversationMessage",
  "deactivateReferrerFastTrackLink", "updatePosterOpportunityAskRules",
];

/** Every referrer action route (§4.4), pinned against the routers' source by referrerSessionGate.test.ts. */
export const REFERRER_ACTION_ROUTES: readonly ReferrerRoute[] = [
  { method: "put", path: "/api/referrer/slack-webhook" },
  { method: "get", path: "/api/referrer/slack-webhook" },
  { method: "delete", path: "/api/referrer/slack-webhook" },
  { method: "post", path: "/api/opportunities" },
  { method: "post", path: "/api/opportunities/:id/renew" },
  { method: "post", path: "/api/opportunities/:id/close" },
  { method: "get", path: "/api/referrer-impact/me" },
  { method: "get", path: "/api/referrer/impact-summary" },
  // RECORD-referrer-home (D-552): the private record is a referrer action like the impact page.
  { method: "get", path: "/api/referrer/record" },
  { method: "get", path: "/api/referrer-fast-track/me" },
  // D-089.server (§5.1 step 4): the two link write routes.
  { method: "put", path: "/api/referrer-fast-track/me/screen-name" },
  { method: "post", path: "/api/referrer-fast-track/me/resume" },
  { method: "get", path: "/api/company-referrals/inbox" },
  { method: "get", path: "/api/referrer/home-bundle" },
  { method: "post", path: "/api/company-referrals/availability/open" },
  { method: "post", path: "/api/company-referrals/:requestId/save" },
  { method: "post", path: "/api/company-referrals/:requestId/review" },
  { method: "post", path: "/api/company-referrals/:requestId/one-click-review" },
  { method: "get", path: "/api/referrer-review-links/:linkToken" },
  { method: "post", path: "/api/referrer-review-links/:linkToken/decision" },
  { method: "post", path: "/api/company-referrals/:requestId/progress", when: "referrer_actor" },
  { method: "get", path: "/api/company-referrals/:requestId/preview" },
  { method: "get", path: "/api/company-referrals/:requestId" },
  // FIT-packet (D-553): the review card's verified/claimed facts and deterministic field match.
  { method: "get", path: "/api/company-referrals/:requestId/fit-packet" },
  // REFER-handoff (D-556, D-577): handing a claimed request to a verified colleague is a referrer action.
  { method: "post", path: "/api/referrer/handoff" },
  { method: "post", path: "/api/company-referrals/:requestId/claim" },
  // D-090-BYOR §2: taking a one-time invite link is a referrer action too.
  { method: "post", path: "/api/ask-invites/:token/claim" },
  // SHARE-api (D-507): continuing a shared request to the normal private queue needs current
  // work-email-code proof; the token itself is never that proof.
  { method: "post", path: "/api/request-shares/:token/resolve" },
  { method: "put", path: "/api/referrer-preferences" },
  // REFER-gate-missing-routes (D-100000000000000, D-057, D-245): six referrer actions that answered a personal-login
  // session with no fresh work-email proof. Step-back and the deadline extension belong to the ask's referrer alone
  // (the service refuses anyone else), so they are gated for every caller like claim. The conversation is shared
  // with the seeker, so it is gated only when the caller is the ask's referrer; the seeker's own thread and any
  // other caller keep the route's participant check.
  { method: "post", path: "/api/company-referrals/:requestId/step-back" },
  { method: "post", path: "/api/company-referrals/:requestId/extend-referred-deadline" },
  { method: "get", path: "/api/company-referrals/:requestId/conversation", when: "referrer_actor" },
  { method: "post", path: "/api/company-referrals/:requestId/conversation", when: "referrer_actor" },
  // Pausing the link, beside its gated siblings (GET /me, PUT /me/screen-name, POST /me/resume).
  { method: "post", path: "/api/referrer-fast-track/me/deactivate" },
  // The handler's own res.locals check read values only the /access verdict sets, so it never refused.
  { method: "put", path: "/api/opportunities/:id/rules" },
];

/** Routes that call one of those functions but stay open, each with its reason. */
export const REFERRER_GATE_ALLOWLIST: readonly AllowlistedRoute[] = [
  // PERF-phone-budget-2500-next (BUG-5926, BUG-2089): the verdict route stays open so a seeker's browser can read
  // its answer (the queue and inbox gates route on it). Its opt-in `?inbox=1` lists are read only when the
  // request's own verdict from the gate middleware says the session passed as a verified referrer; otherwise
  // both lists are null. The gate middleware runs for this path before the handler.
  { method: "get", path: "/api/company-referrals/access", reason: "ungated verdict route; its opt-in inbox lists are read only when the gate middleware says the session passed" },
];

/** The request's own app session cookie, never one the client names elsewhere. */
function appSessionCookie(req: Request): string | undefined {
  return parseCookieHeader(req.headers.cookie ?? "")[COOKIE_NAME] || undefined;
}

/** (A): this session itself is a work-email code session of this same account and its current employment. */
export async function hasWorkEmailCodeSession(req: Request, identity: GateIdentity, deps: ReferrerSessionGateDeps, employment?: EmploymentLookup): Promise<boolean> {
  const current = employment ?? await employmentFor(identity, deps);
  // D-494: a work-email code session only counts while the work email is current (inside 30 days, not bounced);
  // a stale or bounced session gets the gate's existing 403 and the confirm step renews it via renewVerifiedWorkEmail.
  const freshWorkEmail = async (): Promise<boolean> => {
    const profile = await deps.getProfile(identity.account.id);
    // A missing profile is not a verified work email while the switch is on; off keeps today's rollback behaviour.
    if (!profile) return !reverifyEnforceEnabled();
    return isReferrerReverifyCurrent(profile.workEmailVerifiedAt, (deps.now ?? Date.now)(), profile.workEmailBouncedAt);
  };
  if (identity.sessionAmr === "work_email_otp") return matchesEmployment(current, identity.sessionOpenId ?? identity.account.openId) && await freshWorkEmail();
  const token = appSessionCookie(req);
  if (!token) return false;
  const session = await deps.verifySessionCookie(token);
  if (session?.amr !== "work_email_otp") return false;
  // A cookie of a different account never counts (§0 item 8): it must resolve to this account id.
  const account = await deps.getAccountByOpenId(session.openId);
  return Boolean(account && !account.suspended && account.id === identity.account.id
    && matchesEmployment(current, session.credentialOpenId ?? session.openId)) && await freshWorkEmail();
}

/** (B): a fresh step-up proof for this account id and this session key, under the current employment. */
export async function hasFreshStepUp(identity: GateIdentity, deps: ReferrerSessionGateDeps, employment?: EmploymentLookup): Promise<boolean> {
  if (!identity.sessionKey) return false;
  const sessionKeyHash = sha256Hex(identity.sessionKey);
  const proof = await deps.store.latestProof(identity.account.id, sessionKeyHash);
  if (!proof) return false;
  const current = employment ?? await employmentFor(identity, deps);
  if (current.configured && current.employment === null) return false;
  const [account, profile] = await Promise.all([deps.getAccountByOpenId(identity.account.openId), deps.getProfile(identity.account.id)]);
  return isFreshStepUpProof(proof, { userId: identity.account.id, sessionKeyHash, account, profile, now: (deps.now ?? Date.now)(),
    ...(current.configured && current.employment?.managed ? { employment: current.employment.snapshot } : {}) });
}

/** D-408: bind the authenticated alias to this account before checking its employer proof. */
async function freshPasskeyAlias(sessionOpenId: string, identity: GateIdentity, deps: ReferrerSessionGateDeps, employment: EmploymentLookup): Promise<boolean> {
  const account = await deps.getAccountByOpenId(sessionOpenId);
  if (!account || account.id !== identity.account.id || account.suspended !== false || typeof account.openId !== "string") return false;
  const profile = await deps.getProfile(identity.account.id);
  if (!profile || profile.userId !== account.id || profile.accountType !== "referrer" || profile.workEmailBouncedAt) return false;
  if (!matchesEmployment(employment, sessionOpenId)) return false;
  return isFreshReferrerPasskeyAccount(
    { id: account.id, openId: account.openId, suspended: account.suspended },
    { userId: profile.userId, accountType: profile.accountType, workEmailDomain: profile.workEmailDomain ?? null, workEmailVerifiedAt: profile.workEmailVerifiedAt ?? null },
    (deps.now ?? Date.now)(), sessionOpenId,
  );
}

async function hasFreshPasskeySession(req: Request, identity: GateIdentity, deps: ReferrerSessionGateDeps, employment: EmploymentLookup): Promise<boolean> {
  if (!referrerPasskeySignInOn()) return false;
  if (identity.sessionAmr === "passkey" && identity.sessionOpenId && await freshPasskeyAlias(identity.sessionOpenId, identity, deps, employment)) return true;
  const token = appSessionCookie(req);
  if (!token) return false;
  const session = await deps.verifySessionCookie(token);
  return session?.amr === "passkey" && await freshPasskeyAlias(session.openId, identity, deps, employment);
}

/** D-494: a work-email password session counts while the work email was verified in the last 30 days and is current. */
async function freshPasswordSession(credentialOpenId: string | undefined, identity: GateIdentity, deps: ReferrerSessionGateDeps, employment: EmploymentLookup): Promise<boolean> {
  if (!passwordEveryoneOn()) return false;
  const account = await deps.getAccountByOpenId(identity.account.openId);
  if (!account || account.id !== identity.account.id || account.suspended !== false || typeof account.openId !== "string") return false;
  const profile = await deps.getProfile(identity.account.id);
  if (!profile || profile.userId !== account.id || profile.accountType !== "referrer") return false;
  if (!matchesEmployment(employment, account.openId)) return false;
  return isFreshReferrerPasswordAccount(
    { id: account.id, openId: account.openId, suspended: account.suspended },
    { userId: profile.userId, accountType: profile.accountType, workEmailDomain: profile.workEmailDomain ?? null, workEmailVerifiedAt: profile.workEmailVerifiedAt ?? null, workEmailBouncedAt: profile.workEmailBouncedAt ?? null },
    (deps.now ?? Date.now)(), credentialOpenId,
  );
}

/** True when this request's app session is a D-494 work-email password session (fresh or stale). */
export async function hasPasswordSession(req: Request, identity: GateIdentity, deps: ReferrerSessionGateDeps): Promise<boolean> {
  if (!passwordEveryoneOn()) return false;
  const current = await employmentFor(identity, deps);
  if (!matchesEmployment(current, identity.account.openId)) return false;
  if (identity.sessionAmr === undefined && isPasswordCredentialForWorkEmail(identity.sessionOpenId, identity.account.openId)) return true;
  const token = appSessionCookie(req);
  if (!token) return false;
  const session = await deps.verifySessionCookie(token);
  if (!session || session.amr !== undefined || !session.credentialOpenId) return false;
  const cookieAccount = await deps.getAccountByOpenId(session.openId);
  if (!cookieAccount || cookieAccount.id !== identity.account.id) return false;
  return isPasswordCredentialForWorkEmail(session.credentialOpenId, identity.account.openId);
}

async function hasFreshPasswordSession(req: Request, identity: GateIdentity, deps: ReferrerSessionGateDeps, employment: EmploymentLookup): Promise<boolean> {
  if (!passwordEveryoneOn()) return false;
  if (identity.sessionAmr === undefined && await freshPasswordSession(identity.sessionOpenId, identity, deps, employment)) return true;
  const token = appSessionCookie(req);
  if (!token) return false;
  const session = await deps.verifySessionCookie(token);
  if (!session || session.amr !== undefined || !session.credentialOpenId) return false;
  const cookieAccount = await deps.getAccountByOpenId(session.openId);
  if (!cookieAccount || cookieAccount.id !== identity.account.id || cookieAccount.suspended !== false) return false;
  return freshPasswordSession(session.credentialOpenId, identity, deps, employment);
}

/** pass, refused, or unavailable: the guard could not be read, so nothing was decided either way. */
export type ReferrerSessionVerdict = "pass" | "refused" | "unavailable";

/**
 * PERF-company-access-2s: `mark` names where the verdict's time went (the employment read opens a transaction, so it
 * is the step that would hold a connection). It is timing only: the checks and their order are unchanged.
 */
export async function referrerSessionVerdict(req: Request, identity: GateIdentity, deps: ReferrerSessionGateDeps, mark?: TimingMark): Promise<ReferrerSessionVerdict> {
  // Timing only, and generic so a step can return the employment lookup as well as a verdict: the helper records how
  // long a step took and hands back exactly what the step returned.
  const timed = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    const started = performance.now();
    try { return await run(); } finally { mark?.(name, performance.now() - started); }
  };
  const employment = await timed("employment", async () => employmentFor(identity, deps));
  // 0b.3's four alternatives, in the order they were tried before and under the same timing names, now named:
  // a bare boolean could not say which one admitted a request or why none did, and answering that took an
  // artifact, a cookie comparison and four rounds of reasoning that one log line answers by itself.
  const alternatives: ReadonlyArray<readonly [string, () => Promise<boolean>]> = [
    ["session-code", () => hasWorkEmailCodeSession(req, identity, deps, employment)],
    ["session-passkey", () => hasFreshPasskeySession(req, identity, deps, employment)],
    ["session-password", () => hasFreshPasswordSession(req, identity, deps, employment)],
    ["session-stepup", () => hasFreshStepUp(identity, deps, employment)],
  ];
  let admitted: string | null = null;
  for (const [name, check] of alternatives) if (await timed(name, check)) { admitted = name; break; }
  const verdict: ReferrerSessionVerdict = admitted ? "pass" : employment.configured && employment.unreadable ? "unavailable" : "refused";
  await noteReferrerSessionVerdict(identity, deps, employment, admitted, verdict);
  return verdict;
}

/** Renders a structured log line's fields into its message text, so a person reading the line sees the values. */
function fieldsText(fields: Record<string, unknown>): string {
  return Object.entries(fields).map(([key, value]) => `${key}=${value === null ? "null" : String(value)}`).join(" ");
}

/**
 * One structured line per decision. Log only: the verdict is already decided and nothing here can change it,
 * and every path is wrapped so a logger failure cannot fail a request. No secret is written: no cookie, no
 * session key, no email, no proof digest, only the account id, the alternative or the reason, and enums.
 */
async function noteReferrerSessionVerdict(
  identity: GateIdentity, deps: ReferrerSessionGateDeps, employment: EmploymentLookup, admitted: string | null, verdict: ReferrerSessionVerdict,
): Promise<void> {
  const fields = {
    verdict,
    admitted,
    userId: identity.account.id,
    sessionAmr: identity.sessionAmr ?? null,
    hasSessionKey: Boolean(identity.sessionKey),
    employment: !employment.configured ? "no_guard" : employment.employment === null ? "unreadable" : employment.employment.managed ? "managed" : "legacy",
  };
  if (admitted) {
    try { console.info(`[referrer-gate] session admitted ${fieldsText(fields)}`, fields); } catch { /* a logger failure never fails a request */ }
    return;
  }
  // An unreadable guard is already named by the verdict itself, and reading three more tables to say so again
  // would put that work on the path that answers 503. Name it and stop.
  if (verdict === "unavailable") {
    const unavailable = { ...fields, reason: "employment_unreadable" };
    try { console.warn(`[referrer-gate] session unavailable ${fieldsText(unavailable)}`, unavailable); } catch { /* same */ }
    return;
  }
  let reason: string;
  try {
    reason = await refusalReason(identity, deps, employment);
  } catch (error) {
    const cause = error as { message?: unknown } | null;
    reason = "diagnostic_failed";
    const unreadable = { message: typeof cause?.message === "string" ? cause.message.slice(0, 200) : null };
    try { console.error(`[referrer-gate] refusal reason unreadable ${fieldsText(unreadable)}`, unreadable); } catch { /* same */ }
  }
  const refused = { ...fields, reason };
  try { console.warn(`[referrer-gate] session refused ${fieldsText(refused)}`, refused); } catch { /* same */ }
}

/** Why all four alternatives failed, read from the same inputs they read. A diagnostic, never a decision. */
async function refusalReason(identity: GateIdentity, deps: ReferrerSessionGateDeps, employment: EmploymentLookup): Promise<string> {
  if (!employment.configured) return "no_employment_guard";
  if (employment.employment === null) return "employment_unreadable";
  if (!identity.sessionKey) return "no_session_key";
  const sessionKeyHash = sha256Hex(identity.sessionKey);
  const proof = await deps.store.latestProof(identity.account.id, sessionKeyHash);
  const [account, profile] = await Promise.all([deps.getAccountByOpenId(identity.account.openId), deps.getProfile(identity.account.id)]);
  const refusal = stepUpProofRefusal(proof, {
    userId: identity.account.id, sessionKeyHash, account, profile, now: (deps.now ?? Date.now)(),
    ...(employment.employment.managed ? { employment: employment.employment.snapshot } : {}),
  });
  // A fresh proof would have admitted the request above, so this only fires if the two ever disagree.
  return refusal ?? "fresh_proof_not_admitted";
}

export async function referrerSessionPasses(req: Request, identity: GateIdentity, deps: ReferrerSessionGateDeps, mark?: TimingMark): Promise<boolean> {
  return (await referrerSessionVerdict(req, identity, deps, mark)) === "pass";
}

/** The production wiring: the session cookie verifier, the canonical account and profile reads, the MySQL store. */
export async function defaultReferrerSessionGateDeps(): Promise<ReferrerSessionGateDeps> {
  const { sdk } = await import("./_core/sdk");
  const store = createDrizzleStepUpStore();
  return {
    store,
    verifySessionCookie: token => sdk.verifySession(token),
    getAccountByOpenId: openId => db.getUserByOpenId(openId),
    getProfile: userId => db.getProfileByUserId(userId),
    isReferrerOfRequest: (userId, requestId) => store.isReferrerOfRequest(userId, requestId),
    readEmployment: async (userId, nowMs) => {
      const database = await db.getDb();
      if (!database) throw new Error("CONTINUITY_DATABASE_UNAVAILABLE");
      const now = new Date(nowMs);
      // The transaction only reads, so a deadlock or a lost connection says nothing about this person's
      // employment and one more attempt is safe. A refusal is a decision and is never replayed: the
      // retry is a whitelist of blips, not a second opinion.
      // BUG-7847: this check only reads, so it runs as a lock-free consistent snapshot (`lock: false`): no FOR UPDATE
      // row locks on canonicalPeople/users/employment events. A page load fires several gated requests at once; the
      // exclusive locks serialised them and deadlocked with concurrent writers, and the one retry then ran out,
      // turning a readable employment guard into "unreadable" (503). Write paths keep the locks (the default).
      const read = () => database.transaction(async tx => {
        const eligibility = await db.readReferrerCallerEmploymentTx(tx as unknown as ContinuityTx, { userId, now }, { lock: false });
        if (!eligibility.managed) return { managed: false as const };
        return { managed: true as const, snapshot: await readCurrentReferrerEmploymentTx(tx as unknown as ContinuityTx, { userId, now }, { lock: false }) };
      });
      return retryGuardReadOnce(read, error => {
        const retried = { code: guardErrorCode(error) };
        console.error(`[referrer-gate] employment guard read retried once ${fieldsText(retried)}`, retried);
      });
    },
  };
}

const isPositiveInteger = (value: number) => Number.isInteger(value) && value > 0;
/** True when a route handler's Number() or parseInt() would read this path value as a positive request id. */
export function readableAsRequestId(raw: unknown): boolean {
  const value = String(raw ?? "");
  return isPositiveInteger(Number(value)) || isPositiveInteger(Number.parseInt(value, 10));
}

/** Where the /access verdict finds the gate's answer for its own request (privateReferralRoutes reads it). */
export const REFERRER_SESSION_LOCAL = "referrerSessionPasses";
/** Where the /access verdict finds an unreadable guard, so it is never reported as code-required. */
export const REFERRER_SESSION_UNAVAILABLE_LOCAL = "referrerSessionUnavailable";

/**
 * PERF-referral-access-2300: the identity the gate already resolved for this request. The /access handler used to
 * resolve it a second time - a session read and a user read per request, twice - and it only needs the answer the gate
 * has in hand. Set here, read there, and the handler still resolves for itself when no gate ran (tests, other mounts).
 */
export const REFERRER_GATE_IDENTITY_LOCAL = "referrerGateIdentity";

/**
 * Installs the gate in front of every listed route and the /access verdict.
 * Register it before the routers it guards: Express runs these first.
 */
export function installReferrerSessionGate(app: Express, deps: { resolveIdentity: (req: Request) => Promise<GateIdentity | undefined>; gate: ReferrerSessionGateDeps | (() => Promise<ReferrerSessionGateDeps>); onDenied?: (req: Request, identity: GateIdentity) => void; onUnavailable?: (req: Request, identity: GateIdentity) => void; onError?: (error: unknown, req: Request) => void }): void {
  let resolved: Promise<ReferrerSessionGateDeps> | undefined;
  const gateDeps = () => (resolved ??= typeof deps.gate === "function" ? deps.gate() : Promise.resolve(deps.gate));
  const guard = (route: ReferrerRoute) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      // The router's own pattern also matches sibling paths (/api/company-referrals/inbox for :requestId). Only a value
      // no handler could read as a request id is a sibling: anything Number() or parseInt() takes as a positive id
      // ("0x2bd", "701.0", "+701", " 701") is that request to the handler, so the gate guards it too.
      if (route.path.includes(":requestId") && !readableAsRequestId(req.params.requestId)) return next();
      const identityStarted = performance.now();
      const identity = await deps.resolveIdentity(req);
      markTiming(res, "identity", performance.now() - identityStarted);
      if (identity) res.locals[REFERRER_GATE_IDENTITY_LOCAL] = identity;
      // Signed out: the route answers its own 401, and the client offers the signed-out work-email sign-in.
      if (!identity) return next();
      const gate = await gateDeps();
      if (route.when === "referrer_actor" && !(await gate.isReferrerOfRequest?.(identity.account.id, Number(req.params.requestId)) ?? true)) return next();
      const verdict = await referrerSessionVerdict(req, identity, gate, timingMarksFor(res));
      if (verdict === "pass") return next();
      // A guard that could not be read is not a refusal: answer retryable, never "confirm your work email".
      if (verdict === "unavailable") { deps.onUnavailable?.(req, identity); return res.status(503).json(gateUnavailableBody()); }
      deps.onDenied?.(req, identity);
      return res.status(403).json(workEmailCodeRequiredBody());
    } catch (error) {
      // Fail closed: a gate that cannot read its proof refuses the action, never waves it through.
      deps.onError?.(error, req);
      return res.status(403).json(workEmailCodeRequiredBody());
    }
  };
  for (const route of REFERRER_ACTION_ROUTES) app[route.method](route.path, guard(route));
  app.get("/api/company-referrals/access", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identityStarted = performance.now();
      const identity = await deps.resolveIdentity(req);
      markTiming(res, "identity", performance.now() - identityStarted);
      if (identity) {
        res.locals[REFERRER_GATE_IDENTITY_LOCAL] = identity;
        const verdict = await referrerSessionVerdict(req, identity, await gateDeps(), timingMarksFor(res));
        res.locals[REFERRER_SESSION_LOCAL] = verdict === "pass";
        res.locals[REFERRER_SESSION_UNAVAILABLE_LOCAL] = verdict === "unavailable";
      }
    } catch (error) {
      deps.onError?.(error, req);
      res.locals[REFERRER_SESSION_LOCAL] = false;
    }
    next();
  });
}
