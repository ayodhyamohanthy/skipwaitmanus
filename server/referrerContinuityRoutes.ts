// D-057-referrer-continuity.routes (packet steps 2 and 8): the authenticated, private, no-store account route
// group under /api/account/referrer-continuity. Source identity/session is server-selected; bodies carry only the
// shared contract fields. Switch-off creation routes refuse before any body, mail or provider effect; owner-bound
// recovery and cancellation stay durable with both switches off. Business logic stays in the linking and
// employment services.
import { rateLimit } from "express-rate-limit";
import type { Express, Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import type { ZodType } from "zod";
import {
  REFERRER_CONTINUITY_ENABLED, REFERRER_CONTINUITY_PATHS, REFERRER_EMPLOYMENT_CHANGE_ENABLED,
  continuityIntentActionSchema, continuityOperationIdSchema, continuityOperationResponseSchema, continuityStateSchema,
  employmentChangeConfirmSchema, employmentChangeStartSchema, employmentGapSchema, personalLoginStartResponseSchema,
  personalLoginStartSchema, personalPasswordConfirmSchema, type ContinuityOperationResponse, type ContinuityState,
} from "../shared/referrerContinuity";
import type { DevIdentity } from "./_core/devAuth";
import { requestIp } from "./_core/passwordLimits";
import type { ContinuityGoogleLinkDispatch } from "./_core/workosSession";
import { getDb } from "./db";
import { referrerContinuityIntents } from "../drizzle/schema";
import { decodeContinuityIntent } from "./referrerContinuityRows";
import type { ContinuityContext } from "./referrerContinuityStore";
import { readContinuityIntentTx } from "./referrerContinuityStore";
import {
  consumeContinuityStartLimits, continuityNoStore, isTrustedContinuityPost, reportContinuityFailure,
  sendContinuityRefusal, sendContinuitySignedOut, type ContinuityStartLimitInput, type ContinuityStartLimitOutcome,
} from "./referrerContinuityAuth";
import { createContinuitySourceResolver, type ContinuityRequestSource, type ContinuitySourceDeps } from "./referrerContinuitySource";
import { ContinuityRefusalError, readContinuityState } from "./referrerContinuityState";
import { captureServerError } from "./sentry";
import type { createReferrerEmploymentService } from "./referrerEmployment";
import { deliverEmploymentHandBackEmails, handBackOldWorkTx } from "./referrerEmploymentHandBack";
import type { createReferrerPersonalLoginService } from "./referrerPersonalLogin";

export type ReferrerPersonalLoginService = ReturnType<typeof createReferrerPersonalLoginService>;
export type ReferrerEmploymentService = ReturnType<typeof createReferrerEmploymentService>;

export type ReferrerContinuityRouteDeps = {
  resolveIdentity: (req: Request) => Promise<DevIdentity | undefined>;
  enabledPersonal?: () => boolean;
  enabledEmployment?: () => boolean;
  now?: () => Date;
  source?: Partial<Omit<ContinuitySourceDeps, "resolveIdentity" | "now">>;
  consumeLimits?: (input: ContinuityStartLimitInput) => Promise<ContinuityStartLimitOutcome>;
  readState?: (userId: number, now: Date) => Promise<ContinuityState>;
  /** Route handlers pass the request (dev origin fallback); the WorkOS callback builds one without it. */
  personalService?: (req?: Request) => Promise<ReferrerPersonalLoginService>;
  employmentService?: () => Promise<ReferrerEmploymentService>;
  captureError?: (error: unknown, context?: Record<string, unknown>) => void;
};

function parseInput<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ContinuityRefusalError("proof_invalid");
  return parsed.data;
}

type ProductionPersonalInput = { origin: () => string | undefined; redirectUri: string };

async function buildProductionPersonalService(input: ProductionPersonalInput): Promise<ReferrerPersonalLoginService> {
  const [
    { createReferrerPersonalLoginService }, { passwordEmailStanding }, { WorkOS }, { configuredWorkosClientId },
    { sendTransactionalEmail },
  ] = await Promise.all([
    import("./referrerPersonalLogin"), import("./passwordAccountLookup"), import("@workos-inc/node"),
    import("./_core/workosAuth"), import("./emailDelivery"),
  ]);
  const clientId = configuredWorkosClientId();
  const apiKey = (process.env.WORKOS_API_KEY ?? "").trim();
  if (!apiKey) throw new ContinuityRefusalError("provider_unavailable");
  const userManagement = new WorkOS(apiKey, { clientId }).userManagement;
  return createReferrerPersonalLoginService({
    emailStanding: passwordEmailStanding,
    password: userManagement,
    google: { client: userManagement, clientId, redirectUri: input.redirectUri },
    origin: input.origin,
    sendEmail: sendTransactionalEmail,
  });
}

async function defaultPersonalService(req: Request): Promise<ReferrerPersonalLoginService> {
  const { publicOutboundOrigin } = await import("./_core/authPostGuard");
  let origin: string | undefined;
  try { origin = publicOutboundOrigin(req); } catch { origin = undefined; }
  const redirectUri = (process.env.WORKOS_REDIRECT_URI ?? "").trim() || `${req.protocol}://${req.get("host")}/api/auth/workos/callback`;
  return buildProductionPersonalService({ origin: () => origin, redirectUri });
}

async function defaultEmploymentService(): Promise<ReferrerEmploymentService> {
  const [{ createReferrerEmploymentService }, { workEmailOtpService }, { deliverWaitingAsksToReferrer }] = await Promise.all([
    import("./referrerEmployment"), import("./workEmailOtp"), import("./db"),
  ]);
  return createReferrerEmploymentService({
    otp: {
      sendCode: (email, context) => workEmailOtpService.sendCode(email, { ...(context.ip ? { ip: context.ip } : {}), plane: "w" }),
      verifyCode: (email, code, context) => workEmailOtpService.verifyCode(email, code, context),
      issueEnrollmentReceipt: (email, userId) => workEmailOtpService.issueEnrollmentReceipt(email, userId),
    },
    handBackOldWorkTx,
    deliverCurrentCompany: async changed => { await deliverWaitingAsksToReferrer(changed.userId, changed.companyDomain); },
    deliverEmploymentHandBack: async input => {
      const result = await deliverEmploymentHandBackEmails({ leaverUserId: input.leaverUserId, operationId: input.operationId,
        companyDomain: input.companyDomain, disposition: input.disposition, now: input.now });
      if (result.failed > 0) captureServerError(new Error("REFERRER_CONTINUITY_HANDBACK_EMAIL_FAILED"), {
        area: "referrer_continuity", stage: "hand_back_email", operationId: input.operationId, failed: result.failed,
      });
    },
    reportDeliveryFailure: async failed => {
      captureServerError(new Error("REFERRER_CONTINUITY_DELIVERY_FAILED"), {
        area: "referrer_continuity", stage: "deliver_current_company",
        employmentVersion: failed.employmentVersion, operationId: failed.operationId,
      });
    },
  });
}

/** The owned intent's kind decides which service owns recovery/cancellation (personal vs employment). */
async function ownedIntentKind(
  current: ContinuityRequestSource,
  selector: { intentId: string } | { operationId: string },
  now: Date,
): Promise<"personal" | "employment" | null> {
  const db = await getDb();
  if (!db) throw new ContinuityRefusalError("provider_unavailable");
  const context: ContinuityContext = { source: current.source, assertSessionTx: current.assertSessionTx, now };
  return db.transaction(async tx => {
    const intent = await readContinuityIntentTx(tx, context, selector);
    if (!intent) return null;
    return intent.target.kind === "google" || intent.target.kind === "password" ? "personal" as const : "employment" as const;
  });
}

/** Agent-acting read (D-443 (2), AGENT-ACT-referrer-continuity): the grant owner's own continuity
 * operation selected by user id, not a request session. Reuses the person route's ownership rule
 * (the intent belongs to the account that started it) and the same `continuityOperationResponseSchema`
 * boundary. An invalid or another account's operation id answers null so the caller answers 404
 * without revealing whether it exists. */
export async function readOwnedContinuityOperation(
  userId: number,
  operationId: string,
): Promise<ContinuityOperationResponse | null> {
  const parsed = continuityOperationIdSchema.safeParse(operationId);
  if (!parsed.success || !Number.isSafeInteger(userId) || userId <= 0) return null;
  const db = await getDb();
  if (!db) throw new ContinuityRefusalError("provider_unavailable");
  return db.transaction(async tx => {
    const row = (await tx.select().from(referrerContinuityIntents).where(and(
      eq(referrerContinuityIntents.sourceUserId, userId),
      eq(referrerContinuityIntents.operationId, parsed.data),
    )).limit(1))[0];
    if (!row || row.sourceUserId !== userId) return null;
    const intent = decodeContinuityIntent(row);
    return continuityOperationResponseSchema.parse({
      version: 1, operationId: intent.operationId, intentId: intent.intentId, expiresAt: intent.expiresAt,
      state: intent.state, ...(intent.state === "committed" ? { result: intent.result } : {}),
    });
  });
}

function employmentSource(current: ContinuityRequestSource, req: Request) {
  return { source: current.source, assertSessionTx: current.assertSessionTx, ip: requestIp(req) };
}

/** The existing WorkOS callback's linking dispatch: the same server-selected source, and the linking service's
 * proof exchange. Wiring this never signs anyone in or installs a cookie. */
export function createContinuityGoogleDispatch(deps: ReferrerContinuityRouteDeps): ContinuityGoogleLinkDispatch {
  const resolver = createContinuitySourceResolver({ ...deps.source, resolveIdentity: deps.resolveIdentity, now: deps.now });
  const personal = async (): Promise<ReferrerPersonalLoginService> => {
    if (deps.personalService) return deps.personalService();
    const { configuredPublicOrigin } = await import("./_core/authPostGuard");
    const origin = configuredPublicOrigin();
    return buildProductionPersonalService({ origin: () => origin, redirectUri: (process.env.WORKOS_REDIRECT_URI ?? "").trim() });
  };
  return {
    async resolveSource(req) {
      const resolved = await resolver.resolveSource(req);
      return resolved ? { source: resolved.source, assertSessionTx: resolved.assertSessionTx } : null;
    },
    async completeGoogleLinkProof(from, value) {
      const service = await personal();
      return service.completeGoogleLinkProof(from, value);
    },
  };
}

export function registerReferrerContinuityRoutes(app: Express, deps: ReferrerContinuityRouteDeps): void {
  const clock = deps.now ?? (() => new Date());
  const personalOn = deps.enabledPersonal ?? (() => REFERRER_CONTINUITY_ENABLED);
  const employmentOn = deps.enabledEmployment ?? (() => REFERRER_EMPLOYMENT_CHANGE_ENABLED);
  const resolver = createContinuitySourceResolver({ ...deps.source, resolveIdentity: deps.resolveIdentity, now: deps.now });
  const limits = deps.consumeLimits ?? (input => consumeContinuityStartLimits(input));
  const readState = deps.readState ?? ((userId, now) => readContinuityState(userId, now));
  const capture = deps.captureError ?? captureServerError;
  let employment: Promise<ReferrerEmploymentService> | undefined;
  const personalOf = (req: Request) => deps.personalService ? deps.personalService(req) : defaultPersonalService(req);
  const employmentOf = () => (employment ??= deps.employmentService ? deps.employmentService() : defaultEmploymentService());

  const handle = (route: string, work: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
    continuityNoStore(res);
    try { await work(req, res); }
    catch (error) { reportContinuityFailure(res, error, { route }, capture); }
  };
  const admit = async (res: Response, req: Request, input: Omit<ContinuityStartLimitInput, "ip" | "now">): Promise<boolean> => {
    const outcome = await limits({ ...input, ip: requestIp(req), now: clock().getTime() });
    if (outcome.allowed) return true;
    sendContinuityRefusal(res, "rate_limited", outcome.retryAfterSeconds);
    return false;
  };
  /** Per-client transport guard on every route (CodeQL js/missing-rate-limiting); the durable per-person,
   * address and IP admission above remains the gate before mail/provider work. */
  const transportOptions = {
    windowMs: 60_000, limit: 60, standardHeaders: "draft-7" as const, legacyHeaders: false,
    keyGenerator: (req: Request) => requestIp(req),
    handler: (_req: Request, res: Response) => { continuityNoStore(res); sendContinuityRefusal(res, "rate_limited", 60); },
  };

  // GET own state/history: a private read, gated by the personal continuity switch.
  app.get(REFERRER_CONTINUITY_PATHS.state, rateLimit(transportOptions), handle(`GET ${REFERRER_CONTINUITY_PATHS.state}`, async (req, res) => {
    if (!personalOn()) { sendContinuityRefusal(res, "not_available"); return; }
    const identity = await deps.resolveIdentity(req);
    if (!identity) { sendContinuitySignedOut(res); return; }
    res.json(continuityStateSchema.parse(await readState(identity.account.id, clock())));
  }));

  for (const [path, method] of [
    [REFERRER_CONTINUITY_PATHS.personalPasswordStart, "password"],
    [REFERRER_CONTINUITY_PATHS.personalGoogleStart, "google"],
  ] as const) {
    app.post(path, rateLimit(transportOptions), handle(`POST ${path}`, async (req, res) => {
      if (!personalOn()) { sendContinuityRefusal(res, "not_available"); return; }
      if (!isTrustedContinuityPost(req)) { sendContinuityRefusal(res, "session_mismatch"); return; }
      const current = await resolver.resolveSource(req);
      if (!current) { sendContinuitySignedOut(res); return; }
      const input = parseInput(personalLoginStartSchema, req.body ?? {});
      if (input.method !== method) throw new ContinuityRefusalError("proof_invalid");
      if (!await admit(res, req, { scope: "personal", personId: current.source.sourcePersonId, email: input.email })) return;
      const service = await personalOf(req);
      res.json(personalLoginStartResponseSchema.parse(await service.startPersonalLoginLink(current, input)));
    }));
  }

  app.post(REFERRER_CONTINUITY_PATHS.personalPasswordConfirm, rateLimit(transportOptions), handle(`POST ${REFERRER_CONTINUITY_PATHS.personalPasswordConfirm}`, async (req, res) => {
    if (!personalOn()) { sendContinuityRefusal(res, "not_available"); return; }
    if (!isTrustedContinuityPost(req)) { sendContinuityRefusal(res, "session_mismatch"); return; }
    const current = await resolver.resolveSource(req);
    if (!current) { sendContinuitySignedOut(res); return; }
    const input = parseInput(personalPasswordConfirmSchema, req.body ?? {});
    const answer = await (await personalOf(req)).confirmPersonalPassword(current, input);
    res.json(continuityOperationResponseSchema.parse(answer));
  }));

  app.post(REFERRER_CONTINUITY_PATHS.personalConfirm, rateLimit(transportOptions), handle(`POST ${REFERRER_CONTINUITY_PATHS.personalConfirm}`, async (req, res) => {
    if (!personalOn()) { sendContinuityRefusal(res, "not_available"); return; }
    if (!isTrustedContinuityPost(req)) { sendContinuityRefusal(res, "session_mismatch"); return; }
    const current = await resolver.resolveSource(req);
    if (!current) { sendContinuitySignedOut(res); return; }
    const input = parseInput(continuityIntentActionSchema, req.body ?? {});
    const answer = await (await personalOf(req)).attachPersonalLogin(current, input);
    res.json(continuityOperationResponseSchema.parse(answer));
  }));

  app.post(REFERRER_CONTINUITY_PATHS.employmentStart, rateLimit(transportOptions), handle(`POST ${REFERRER_CONTINUITY_PATHS.employmentStart}`, async (req, res) => {
    if (!employmentOn()) { sendContinuityRefusal(res, "not_available"); return; }
    if (!isTrustedContinuityPost(req)) { sendContinuityRefusal(res, "session_mismatch"); return; }
    const current = await resolver.resolveSource(req);
    if (!current) { sendContinuitySignedOut(res); return; }
    const input = parseInput(employmentChangeStartSchema, req.body ?? {});
    if (!await admit(res, req, { scope: "employment", personId: current.source.sourcePersonId, email: input.email })) return;
    const answer = await (await employmentOf()).startEmploymentChange(employmentSource(current, req), input);
    res.json(continuityOperationResponseSchema.parse(answer));
  }));

  app.post(REFERRER_CONTINUITY_PATHS.employmentConfirm, rateLimit(transportOptions), handle(`POST ${REFERRER_CONTINUITY_PATHS.employmentConfirm}`, async (req, res) => {
    if (!employmentOn()) { sendContinuityRefusal(res, "not_available"); return; }
    if (!isTrustedContinuityPost(req)) { sendContinuityRefusal(res, "session_mismatch"); return; }
    const current = await resolver.resolveSource(req);
    if (!current) { sendContinuitySignedOut(res); return; }
    const input = parseInput(employmentChangeConfirmSchema, req.body ?? {});
    const answer = await (await employmentOf()).verifyEmploymentChange(employmentSource(current, req), input);
    res.json(continuityOperationResponseSchema.parse(answer));
  }));

  app.post(REFERRER_CONTINUITY_PATHS.gap, rateLimit(transportOptions), handle(`POST ${REFERRER_CONTINUITY_PATHS.gap}`, async (req, res) => {
    if (!employmentOn()) { sendContinuityRefusal(res, "not_available"); return; }
    if (!isTrustedContinuityPost(req)) { sendContinuityRefusal(res, "session_mismatch"); return; }
    const current = await resolver.resolveSource(req);
    if (!current) { sendContinuitySignedOut(res); return; }
    const input = parseInput(employmentGapSchema, req.body ?? {});
    if (!await admit(res, req, { scope: "gap", personId: current.source.sourcePersonId })) return;
    const answer = await (await employmentOf()).enterEmploymentGap(employmentSource(current, req), input);
    res.json(continuityOperationResponseSchema.parse(answer));
  }));

  // Owner-bound recovery and cancellation stay durable with both creation switches off.
  app.get(REFERRER_CONTINUITY_PATHS.operation, rateLimit(transportOptions), handle(`GET ${REFERRER_CONTINUITY_PATHS.operation}`, async (req, res) => {
    const current = await resolver.resolveSource(req);
    if (!current) { sendContinuitySignedOut(res); return; }
    const operation = continuityOperationIdSchema.safeParse(req.params.operationId);
    if (!operation.success) throw new ContinuityRefusalError("proof_invalid");
    const kind = await ownedIntentKind(current, { operationId: operation.data }, clock());
    if (!kind) throw new ContinuityRefusalError("proof_invalid");
    const answer = kind === "personal"
      ? await (await personalOf(req)).recoverPersonalLoginLink(current, { operationId: operation.data })
      : await (await employmentOf()).recoverEmploymentOperation(current, { operationId: operation.data });
    res.json(continuityOperationResponseSchema.parse(answer));
  }));

  app.post(REFERRER_CONTINUITY_PATHS.cancel, rateLimit(transportOptions), handle(`POST ${REFERRER_CONTINUITY_PATHS.cancel}`, async (req, res) => {
    if (!isTrustedContinuityPost(req)) { sendContinuityRefusal(res, "session_mismatch"); return; }
    const current = await resolver.resolveSource(req);
    if (!current) { sendContinuitySignedOut(res); return; }
    const input = parseInput(continuityIntentActionSchema, req.body ?? {});
    const kind = await ownedIntentKind(current, { intentId: input.intentId }, clock());
    if (!kind) throw new ContinuityRefusalError("proof_invalid");
    const answer = kind === "personal"
      ? await (await personalOf(req)).cancelPersonalLoginLink(current, input)
      : await (await employmentOf()).cancelEmploymentOperation(current, input);
    res.json(continuityOperationResponseSchema.parse(answer));
  }));
}
