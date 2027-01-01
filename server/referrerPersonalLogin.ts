import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  CONTINUITY_INTENT_TTL_MS, REFERRER_CONTINUITY_ENABLED, continuityIntentActionSchema, continuityIntentSchema, continuityOperationIdSchema,
  continuityOperationResponseSchema, personalLoginStartSchema, personalPasswordConfirmSchema, type ContinuityIntent, type ContinuityOperationResponse,
  type ContinuityRefusal, type ContinuitySourceBinding, type PersonalLoginStart, type PersonalPasswordConfirm,
} from "../shared/referrerContinuity";
import type { PasswordEmailStanding } from "./_core/passwordResponses";
import {
  exchangeGoogleLinkCode, googleLinkAuthorizationUrl, LinkProofError, linkResetTokenDigest, newContinuityLinkChallenge, parseContinuityLinkState,
  continuityLinkStateDigest, personalLinkEmail, personalLinkResetUrl, requestPasswordLinkReset, setPasswordForLink,
  type GoogleLinkFacts, type LinkGoogleClient, type LinkPasswordClient, type PasswordLinkFacts,
} from "./_core/workosLinkProof";
import { getDb } from "./db";
import type { TransactionalEmailInput, TransactionalEmailResult } from "./emailDelivery";
import { ContinuityOwnershipError, type ContinuityTx } from "./identityEmailOwnership";
import {
  assertPersonalEmailAvailableTx, assertPersonalLinkSourceTx, assertPersonalLinkStartLimitTx, assertWorkosSubjectAvailableTx,
  attachPersonalLoginTx, findOwnedIntentTx,
} from "./identityLinkStore";
import {
  cancelContinuityIntentTx, createContinuityIntentTx, pinContinuityTargetTx, readContinuityIntentTx, recordContinuityAttemptTx,
  recordContinuityProofTx, type ContinuityContext,
} from "./referrerContinuityStore";
import { ContinuityRefusalError } from "./referrerContinuityState";

/**
 * D-057 personal-login linking service (Google or email + password), behind REFERRER_CONTINUITY_ENABLED ("true" in wrangler.jsonc and VITE_REFERRER_CONTINUITY_ENABLED "true" in deploy-pages.yml; false is the one-line rollback).
 * Services only: no route is mounted, no existing callback changes, and nothing here signs anyone in, mints or
 * installs a session or cookie, or calls completeWorkosLogin / resolveLoginIdentity. The proven login is attached
 * to the caller's own canonical user; the caller's account, openId, wallet, requests, referrals and roles stay.
 * Provider calls run outside database transactions; every transaction rechecks the selected source session.
 */
export interface PersonalLoginSource {
  /** Derived by the integration row from the credential-selected session, never from a request body. */
  source: ContinuitySourceBinding;
  /** Must recheck fresh interactive (15 min) and actual scoped/global session revocation inside the transaction. */
  assertSessionTx: ContinuityContext["assertSessionTx"];
}
export interface PersonalLoginDependencies {
  enabled?: () => boolean;
  now?: () => Date;
  /** Existing read-only standing lookup (server/passwordAccountLookup.ts, "password" rule). */
  emailStanding(email: string): Promise<PasswordEmailStanding>;
  password: LinkPasswordClient;
  /** The existing configured WorkOS callback URI; no new redirect setting. */
  google: { readonly client: LinkGoogleClient; readonly clientId: string; readonly redirectUri: string };
  origin(): string | undefined;
  /** SkipWait's existing transactional sender. */
  sendEmail(input: TransactionalEmailInput): Promise<TransactionalEmailResult>;
}
export class PersonalLoginRefusalError extends ContinuityRefusalError {
  constructor(code: ContinuityRefusal, readonly retryAfterSeconds: number | null = null) {
    super(code);
    this.name = "PersonalLoginRefusalError";
  }
}
export type PersonalLoginStartResult = { readonly response: ContinuityOperationResponse; readonly authorizationUrl: string | null };
const googleCallbackSchema = z.strictObject({ state: z.string().max(512), code: z.string().max(2048).optional(), error: z.string().max(256).optional() });
export type GoogleLinkCallback = z.input<typeof googleCallbackSchema>;
const MAX_ATTEMPTS = 5;

const refuse = (code: ContinuityRefusal): never => { throw new PersonalLoginRefusalError(code); };
const response = (intent: ContinuityIntent): ContinuityOperationResponse => continuityOperationResponseSchema.parse({
  version: 1, operationId: intent.operationId, intentId: intent.intentId, expiresAt: intent.expiresAt, state: intent.state,
  ...(intent.state === "committed" ? { result: intent.result } : {}),
});
const personal = (intent: ContinuityIntent | null): ContinuityIntent => intent && (intent.target.kind === "google" || intent.target.kind === "password") ? intent : refuse("proof_invalid");

export function createReferrerPersonalLoginService(deps: PersonalLoginDependencies) {
  const enabled = deps.enabled ?? (() => REFERRER_CONTINUITY_ENABLED);
  const clock = deps.now ?? (() => new Date());
  const context = (from: PersonalLoginSource, now = clock()): ContinuityContext => ({ source: from.source, assertSessionTx: from.assertSessionTx, now });
  const requireEnabled = () => { if (!enabled()) refuse("not_available"); };
  const run = async <T>(work: (tx: ContinuityTx) => Promise<T>): Promise<T> => {
    const db = await getDb();
    if (!db) return refuse("provider_unavailable");
    return db.transaction(work);
  };
  /** One closed refusal type at the service boundary (provider and ownership refusals keep their codes). */
  const guarded = <S, V, R>(work: (from: S, value: V) => Promise<R>) => async (from: S, value: V): Promise<R> => {
    try {
      return await work(from, value);
    } catch (error) {
      if (error instanceof LinkProofError) throw new PersonalLoginRefusalError(error.code, error.retryAfterSeconds);
      if (error instanceof ContinuityOwnershipError) throw new PersonalLoginRefusalError(error.code);
      throw error;
    }
  };
  const readOwned = (from: PersonalLoginSource, selector: { intentId: string } | { operationId: string }) =>
    run(tx => readContinuityIntentTx(tx, context(from), selector)).then(personal);
  /** After a provider failure: a concurrent request may already have proven or committed this intent. */
  const settledElsewhere = async (from: PersonalLoginSource, intentId: string) => {
    const current = await readOwned(from, { intentId });
    return current.state === "proven" || current.state === "committed" ? current : null;
  };
  const attach = async (from: PersonalLoginSource, intentId: string) => response((await run(tx => attachPersonalLoginTx(tx, context(from), intentId))).intent);

  function pending(source: ContinuitySourceBinding, operationId: string, target: ContinuityIntent["target"], stateDigest: string, now: Date) {
    return continuityIntentSchema.parse({ version: 1, operationId, intentId: randomUUID(), target, source, stateDigest,
      createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + CONTINUITY_INTENT_TTL_MS).toISOString(), attempts: 0, state: "pending",
      proof: null, result: null, consumedAt: null, cancelledAt: null, expiredAt: null });
  }

  /** Validates source, standing and durable limits before any provider work; an identical retry reuses the
   * pending operation (no second email). A lost Google challenge cannot be rebuilt: start a new operation. */
  async function startPersonalLoginLink(from: PersonalLoginSource, value: PersonalLoginStart): Promise<PersonalLoginStartResult> {
    requireEnabled();
    const input = personalLoginStartSchema.parse(value);
    const sameOperation = (existing: ContinuityIntent) => {
      if (existing.target.kind !== input.method || !("email" in existing.target) || existing.target.email !== input.email) refuse("proof_invalid");
      return { intent: existing, challenge: null };
    };
    // Authorize the selected session (and answer an identical retry) before reading the address's standing.
    const replay = await run(tx => readContinuityIntentTx(tx, context(from), { operationId: input.operationId }));
    if (replay) return { response: response(sameOperation(replay).intent), authorizationUrl: null };
    if ((await deps.emailStanding(input.email)) === "referrer_work_email") refuse("proof_invalid");
    if (input.method === "password" && !deps.origin()) refuse("provider_unavailable");
    const start = await run(async tx => {
      const ctx = context(from);
      const existing = await readContinuityIntentTx(tx, ctx, { operationId: input.operationId });
      if (existing) return sameOperation(existing);
      await assertPersonalLinkSourceTx(tx, ctx);
      await assertPersonalLinkStartLimitTx(tx, ctx);
      await assertPersonalEmailAvailableTx(tx, ctx, input.email);
      const { challenge, stateDigest } = newContinuityLinkChallenge();
      const target = input.method === "google"
        ? { kind: "google" as const, email: input.email, expectedWorkosUserId: null }
        : { kind: "password" as const, email: input.email, expectedWorkosUserId: null, resetTokenDigest: null };
      return { intent: await createContinuityIntentTx(tx, ctx, pending(ctx.source, input.operationId, target, stateDigest, ctx.now)), challenge };
    });
    if (!start.challenge) return { response: response(start.intent), authorizationUrl: null };
    if (input.method === "google") {
      return { response: response(start.intent), authorizationUrl: googleLinkAuthorizationUrl(deps.google.client, { redirectUri: deps.google.redirectUri, challenge: start.challenge, email: input.email }) };
    }
    const reset = await requestPasswordLinkReset(deps.password, input.email);
    const pinned = await run(async tx => {
      const ctx = context(from);
      await assertWorkosSubjectAvailableTx(tx, ctx, { workosUserId: reset.workosUserId, email: input.email });
      return pinContinuityTargetTx(tx, ctx, start.intent.intentId, { kind: "password", email: input.email, expectedWorkosUserId: reset.workosUserId, resetTokenDigest: linkResetTokenDigest(reset.resetToken) });
    });
    const origin = deps.origin() ?? refuse("provider_unavailable");
    const message = personalLinkEmail(personalLinkResetUrl(origin, { intentId: pinned.intentId, resetToken: reset.resetToken }));
    const delivery = await deps.sendEmail({ to: input.email, subject: message.subject, text: message.text });
    if (!delivery.sent) refuse("provider_unavailable");
    return { response: response(pinned), authorizationUrl: null };
  }

  /** The owner's explicit submission from the original session spends the token once; a proven intent resumes. */
  async function confirmPersonalPassword(from: PersonalLoginSource, value: PersonalPasswordConfirm): Promise<ContinuityOperationResponse> {
    const input = personalPasswordConfirmSchema.parse(value);
    const known = await readOwned(from, { intentId: input.intentId });
    if (known.target.kind !== "password") return refuse("proof_invalid");
    if (known.state === "committed") return response(known);
    requireEnabled();
    const intent = await run(async tx => {
      const ctx = context(from);
      const current = personal(await readContinuityIntentTx(tx, ctx, { intentId: input.intentId }));
      if (current.state !== "pending") return current;
      if (current.target.kind !== "password" || current.target.resetTokenDigest === null || current.attempts >= MAX_ATTEMPTS) return refuse("proof_invalid");
      await recordContinuityAttemptTx(tx, ctx, current.intentId);
      return current;
    });
    if (intent.state === "pending") {
      const target = intent.target.kind === "password" ? intent.target : refuse("proof_invalid");
      const resetTokenDigest = target.resetTokenDigest ?? refuse("proof_invalid");
      if (linkResetTokenDigest(input.resetToken) !== resetTokenDigest || target.expectedWorkosUserId === null) refuse("proof_invalid");
      let facts: PasswordLinkFacts;
      try {
        facts = await setPasswordForLink(deps.password, { resetToken: input.resetToken, password: input.password });
      } catch (error) {
        const settled = await settledElsewhere(from, intent.intentId);
        if (!settled) throw error;
        return settled.state === "committed" ? response(settled) : attach(from, settled.intentId);
      }
      if (facts.workosUserId !== target.expectedWorkosUserId || facts.email !== target.email || !facts.emailVerified) refuse("proof_invalid");
      const setAt = clock();
      await run(tx => recordContinuityProofTx(tx, context(from, setAt), { version: 1, intentId: intent.intentId, operationId: intent.operationId,
        source: intent.source, stateDigest: intent.stateDigest, provedAt: setAt.toISOString(), kind: "password", workosUserId: facts.workosUserId,
        email: target.email, emailVerified: true, resetTokenDigest,
        setterWitness: { provider: "workos_password", workosUserId: facts.workosUserId, email: target.email, resetTokenDigest,
          inboxDelivered: true, passwordSet: true, setAt: setAt.toISOString() } }));
    }
    return attach(from, intent.intentId);
  }

  /** The existing callback, dispatched by the linking state. Without an authenticated original source the code
   * is never exchanged: the person restarts from the same session (binding is never weakened for redirects).
   * Success records a proof only; attachment is a separate same-source/same-session POST. */
  async function completeGoogleLinkProof(from: PersonalLoginSource | null, value: GoogleLinkCallback): Promise<ContinuityOperationResponse> {
    const input = googleCallbackSchema.parse(value);
    const challenge = parseContinuityLinkState(input.state) ?? refuse("proof_invalid");
    if (!from) return refuse("reauth_required");
    const stateDigest = continuityLinkStateDigest(challenge);
    const intent = await run(async tx => {
      const ctx = context(from);
      const found = await findOwnedIntentTx(tx, ctx.source, { stateDigest });
      const current = personal(found && await readContinuityIntentTx(tx, ctx, { intentId: found.intentId }));
      if (current.target.kind !== "google" || current.stateDigest !== stateDigest) return refuse("proof_invalid");
      if (current.state !== "pending") return current;
      requireEnabled();
      if (current.attempts >= MAX_ATTEMPTS) return refuse("proof_invalid");
      await recordContinuityAttemptTx(tx, ctx, current.intentId);
      return current;
    });
    if (intent.state !== "pending") return response(intent);
    const target = intent.target.kind === "google" ? intent.target : refuse("proof_invalid");
    if (input.error !== undefined || !input.code) return refuse("proof_invalid");
    let facts: GoogleLinkFacts;
    try {
      facts = await exchangeGoogleLinkCode(deps.google.client, { clientId: deps.google.clientId, code: input.code });
    } catch (error) {
      const settled = await settledElsewhere(from, intent.intentId);
      if (!settled) throw error;
      return response(settled);
    }
    if (facts.email !== target.email || (target.expectedWorkosUserId !== null && facts.workosUserId !== target.expectedWorkosUserId)) refuse("proof_invalid");
    return response(await run(async tx => {
      const ctx = context(from);
      await assertWorkosSubjectAvailableTx(tx, ctx, { workosUserId: facts.workosUserId, email: target.email });
      await pinContinuityTargetTx(tx, ctx, intent.intentId, { kind: "google", email: target.email, expectedWorkosUserId: facts.workosUserId });
      return recordContinuityProofTx(tx, ctx, { version: 1, intentId: intent.intentId, operationId: intent.operationId, source: intent.source,
        stateDigest: intent.stateDigest, provedAt: ctx.now.toISOString(), kind: "google", authenticationMethod: "GoogleOAuth",
        workosUserId: facts.workosUserId, email: target.email, emailVerified: true, impersonated: false });
    }));
  }

  async function attachPersonalLogin(from: PersonalLoginSource, value: { intentId: string }): Promise<ContinuityOperationResponse> {
    const { intentId } = continuityIntentActionSchema.parse(value);
    const known = await readOwned(from, { intentId });
    if (known.state === "committed") return response(known);
    requireEnabled();
    return attach(from, intentId);
  }

  /** Owner/session-bound recovery; works with the switch off and after expiry for committed results. */
  async function recoverPersonalLoginLink(from: PersonalLoginSource, value: { operationId: string }): Promise<ContinuityOperationResponse> {
    return response(await readOwned(from, { operationId: continuityOperationIdSchema.parse(value.operationId) }));
  }

  /** Invalidates only the caller's own intent. */
  async function cancelPersonalLoginLink(from: PersonalLoginSource, value: { intentId: string }): Promise<ContinuityOperationResponse> {
    const { intentId } = continuityIntentActionSchema.parse(value);
    await readOwned(from, { intentId });
    return response(await run(tx => cancelContinuityIntentTx(tx, context(from), intentId)));
  }

  return {
    startPersonalLoginLink: guarded(startPersonalLoginLink),
    confirmPersonalPassword: guarded(confirmPersonalPassword),
    completeGoogleLinkProof: guarded(completeGoogleLinkProof),
    attachPersonalLogin: guarded(attachPersonalLogin),
    recoverPersonalLoginLink: guarded(recoverPersonalLoginLink),
    cancelPersonalLoginLink: guarded(cancelPersonalLoginLink),
  };
}
