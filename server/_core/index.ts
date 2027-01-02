import { registerCompanyClaimRoutes } from "../companyClaimRoutes";
import { enqueueBillingReview, listBillingReview0187Summary, listBillingReviewOutboxRows } from "../billingReviewOutbox";
import { reconcileParkedInvoices } from "../billingReviewReconcile";
import { createDrizzleReconcileStore } from "../billingReviewReconcileStore";
import { jsonBodyError } from "../bodyErrors";
import { initServerSentry, captureServerError, flushServerSentry, isServerSentryActive, scrubSentryPath, sentryErrorMiddleware } from "../sentry";
import { registerJobLinkPreviewRoutes } from "../jobLinkPreviewRoutes";
import { createJobLinkCatalogLookup, createJobLinkCatalogPreviewByUrlLookup } from "../jobLinkCatalogLookup";
import { registerReasonsCoachRoutes } from "../reasonsCoachRoutes";
import { createReasonsCoachService } from "../reasonsCoachProvider";
import type { CoachDatabase } from "../reasonsCoachBudgetAuthority";
import { registerInviteUnfurlRoutes } from "../inviteUnfurlRoutes";
import { registerCompanyCoverageRoutes } from "../companyCoverageRoutes";
import { registerResumeAutofillRoutes } from "../resumeAutofillRoutes";
import { feedbackOffSwitchGate, registerFeedbackRoutes } from "../feedbackRoutes";
import { createFeedbackStore } from "../feedbackStore";
import { createFeedbackStatusStore } from "../feedbackStatusStore";
import { createFeedbackScreenshotStore } from "../feedbackScreenshotStore";
import { configuredFeedbackR2Provider } from "../feedbackScreenshotR2";
import { getDb } from "../db";
import { poolBusyRefusalFacts } from "../db";

initServerSentry();
if (process.env.NODE_ENV !== "production") {
  console.info(`[Sentry] server reporting ${isServerSentryActive() ? "ACTIVE" : "INACTIVE (set SENTRY_DSN to enable)"}`);
}
import { registerAdminSmokeFixture } from "../adminSmokeFixture";
import "./envBoot";
import { readFile } from "node:fs/promises";
import express from "express";
import { createServer } from "http";
import net from "net";
import { applyE2eServerTimeouts } from "./httpServerTimeouts";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerDbDocumentRoute, registerStorageProxy } from "./storageProxy";
import { dbStorageGet, dbStoragePut } from "../storageDb";
import { appRouter } from "../routers";
import { dataUrlToBuffer, sanitizeDocumentName } from "../documentUpload";
import { getDataExportFile, getLatestDataExport, requestDataExport } from "../dataExport";
import { dbStorageGetBytes } from "../storageDb";
import { storageDelete as forgeStorageDelete, storageGetBytes as forgeStorageGetBytes, storageGetSignedUrl as forgeStorageGetSignedUrl, storagePut as forgeStoragePut } from "../storage";
import { r2Configured, storageDelete as r2StorageDelete, storageGetBytes as r2StorageGetBytes, storagePut as r2StoragePut, storageGetSignedUrl as r2StorageGetSignedUrl } from "../storageCloudflare";

// Document storage: Cloudflare R2 when configured (production), legacy Forge
// proxy otherwise (managed dev). Same storagePut/storageGetSignedUrl contract.
// Storage adapter selection: R2 when configured, managed Forge otherwise.
// When NEITHER backend is configured (fresh deployments), fall back to the
// authenticated document proxy route so detail views never 500.
const usingDbStorage = !r2Configured() && !(process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY);
const storageGetSignedUrl = r2Configured()
  ? r2StorageGetSignedUrl
  : process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY
    ? forgeStorageGetSignedUrl
    : async (key: string) => `/api/documents/by-key/${encodeURIComponent(key)}`;
const storagePut = r2Configured() ? r2StoragePut : process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY ? forgeStoragePut : dbStoragePut;
// Server-side byte reads for upload reassembly (never redirects): R2 direct,
// Forge presigned GET, or DB blobs — matching the storagePut selection above.
const storageGetBytes = r2Configured() ? r2StorageGetBytes : process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY ? forgeStorageGetBytes : dbStorageGetBytes;
// ASK-resume-remove (D-1263): object delete for the same three backends. The Forge proxy has no
// delete call and throws; the route logs that failure and still removes the attachment row.
const storageDelete = r2Configured() ? r2StorageDelete : process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY ? forgeStorageDelete : db.deleteDocumentBlob;
import * as db from "../db";
import { applyAgentRequestReviewState } from "../agentRequestReviewState";
import { publicCatalogJobs } from "../testCatalogJobs";
import { getReferralFlowBaseline } from "../flowBaseline";
import { getSignupAttributionSplit } from "../signupAttribution";
import { sql } from "drizzle-orm";
import { createContext } from "./context";
import { registerDevAuthRoutes, resolveDevIdentity } from "./devAuth";
import { restUncheckedSessionAs503 } from "./restSessionUnavailable";
import { serveStatic, setupVite } from "./vite";
import { registerFlagsRoute } from "../flagsRoute";
import { registerPrivateReferralRoutes } from "../privateReferralRoutes";
import { registerOpenToReferralsSeekerRoutes } from "../openToReferralsSeekerRoutes";
import { registerOpenToReferralsInterestRoutes } from "../openToReferralsInterest";
import { registerTwoSidedScoringRoutes } from "../twoSidedScoringRoutes";
import { askInviteFeatureGateMiddleware, registerAskInviteRoutes } from "../askInviteRoutes";
import { requestShareFeatureGateMiddleware, registerRequestShareRoutes } from "../requestShareRoutes";
import { registerReferralProofRoutes } from "../referralProofRoutes";
import { registerSeekerJobAlertsRoutes, seekerJobAlertsFeatureGateMiddleware } from "../seekerJobAlertsRoutes";
import { createLazyCompanyReferralDemandStore, registerCompanyReferralDemandRoutes } from "../companyReferralDemandRoutes";
import { alertChannelsFeatureGateMiddleware, registerAlertChannelsRoutes } from "../alertChannelsRoutes";
import { companyResponseTimeFeatureGateMiddleware, registerCompanyResponseTimeRoutes } from "../companyResponseTimeRoutes";
import { registerWhatsAppWebhookRoutes } from "../whatsappAlertWebhook";
import { registerSeekerRadarRoutes } from "../seekerRadarRoutes";
import { requestShareActivityRow } from "../requestSharing";
import { referralOutcomeFeatureGateMiddleware, registerReferralOutcomeRoutes } from "../referralOutcomeRoutes";
import { preAcceptQuestionFeatureGateMiddleware, registerPreAcceptQuestionRoutes } from "../preAcceptQuestionRoutes";
import { registerPublicProofRoutes } from "../publicProofRoutes";
import { referralDrivesFeatureGateMiddleware, registerReferralDrivesRoutes } from "../referralDrivesRoutes";
import { referralCirclesFeatureGateMiddleware, registerReferralCirclesRoutes } from "../referralCirclesRoutes";
import { createGroupPlanWebhookSettler, registerGroupPlanRoutes } from "../groupPlanRoutes";
import { createPublicCompanyJobsReader, registerJobCatalogRoutesWithDrizzle } from "../jobCatalogRoutes";
import { registerJobExplorerRoutesWithDrizzle } from "../jobExplorerRoutes";
import { registerJobDescriptionRoutesWithDrizzle } from "../jobDescriptionRoutes";
import { registerImpactCardRoutes } from "../impactCardRoutes";
import { registerColleagueInviteRoutes } from "../colleagueInviteRoutes";
import { registerBestBetsRoutes } from "../bestBetsRoutes";
import { registerAtsReferralProofRoutes } from "../atsReferralProof";
import { atsEmployerSubmitFeatureGateMiddleware, registerAtsEmployerRoutes } from "../atsEmployerRoutes";
import { registerOpenToReferralsReferrerRoutes } from "../openToReferralsReferrerRoutes";
import { registerWallCareersPicksRoutes } from "../wallCareersPicksRoutes";
import { registerInsiderPrepNoteRoutes } from "../insiderPrepNote";
import { registerCompanyDirectoryRoutes } from "../companyDirectoryRoutes";
import { registerWallReferrerLinkRoutes } from "../wallReferrerLinkRoutes";
import { registerVerifiedHistoryRoutes } from "../verifiedHistoryRoutes";
import { registerWallJobMarkerRoutes } from "../wallJobMarker";
import { registerSimilarCompaniesRoutes } from "../similarCompanies";
import { registerReferralBonusRoutes } from "../referralBonusRoutes";
import { registerLocationRoutes } from "../locationRoutes";
import { warmJobPlaceResolver } from "../jobPlaces";
import { registerLocationDefaultRoutes } from "../locationDefaultRoutes";
import { registerSearchRoutes } from "../searchRoutes";
import { defaultReachWitnessIssuer, registerReachRoutes } from "../reachRoutes";
import { defaultReachInviteStore } from "../reachInviteStore";
import { registerJobsCoverageRoutes } from "../jobsCoverageRoutes";
import { registerPublicMcpRoutes } from "../publicMcp";
import { registerDiscoveredJobsRoutes } from "../discoveredJobsRoutes";
import { registerCareersSiteRoutes } from "../careersSiteRoutes";
import { defaultCompanySeoService, registerCompanySeoRoutes } from "../companySeoRoutes";
import { startCompanySeoWarmup } from "../companySeoWarm";
import { COMPANY_SEO_ENABLED } from "../../shared/companySeo";
import { ALERTS_DIGEST_ENABLED } from "../../shared/seekerJobAlerts";
import { createUniversalSearch } from "../search";
import { registerSitemapRoutes } from "../sitemapRoutes";
import { registerScheduledJobsRoutes } from "../scheduledJobsRoutes";
import { poolFactsLogLine, rememberPoolFacts } from "../poolFacts";
import { pingDb } from "../healthDbPing";
import { degradationLogLine, takeDegradationCounts } from "../referralTitle";
import { startPrivacyErasureRecoveryLoop } from "../privacyErasureRecoveryTick";
import { dispatchReferralReviewDeliveries } from "../referralReviewDispatch";
import { publicOutboundOrigin } from "./authPostGuard";
import { registerSkippieSeekerRoutes, skippieSeekerAllowed } from "../skippieSeekerRoutes";
import { createSkippieSeekerDeps } from "../skippieSeekerDeps";
import { createSkippieCardStore } from "../skippieMoneyCards";
import { createSkippieAdminDeps } from "../skippieAdminDeps";
import { registerEmployerRoutes } from "../employerRoutes";
import { employerSponsorshipEnabled } from "../billingSettings";
import { registerDmRoutes } from "../dmRoutes";
import { registerFollowRoutes } from "../followRoutes";
import { registerAssistantRoutes } from "../assistantRoutes";
import { registerSeekerAgentRoutes } from "../seekerAgentRoutes";
import { createOAuthAgentGrant, createSeekerAgentSourceDeps, createSeekerAgentStore } from "../seekerAgentDeps";
import { registerOAuthRoutes } from "../oauthRoutes";
import { consumeAuthCode, getOAuthClient, issueAuthCode, registerOAuthClient } from "../oauthStore";
import { registerMcpRoutes } from "../mcpRoutes";
import { registerReferrerSearchRoutes } from "../referrerSearchRoutes";
import { agentPortalAllowed, agentPortalEnabled } from "../agentPortalAccess";
import { resolveAgentBearer } from "../agentGrantAuth";
import { registerProfileRoutes } from "../profileRoutes";
import { registerAskDraftRoutes } from "../askDraftRoutes";
import { registerFunnelStepRoutes } from "../funnelStepRoutes";
import { registerSafetyRoutes } from "../safetyRoutes";
import { registerNoShowRoutes } from "../noShowRoutes";
import { noShowBanEnabled } from "../noShowGate";
import { decideNoShowReport as runNoShowDecision, formatNoShowFiledNotice, type NoShowFiledNotice } from "../noShowService";
import { createNoShowStore, listReferralCalls } from "../noShowStore";
import { issueModerationDecisionAndNotify, listModerationAppealQueue, mergeApprovalQueue, registerAppealRoutes, resolveModerationAppeal } from "../appeals";
import { registerBlocksRoutes } from "../blocksRoutes";
import { createCardValidationPageForUser, reconcileCardValidationFromProvider } from "../cardValidation";
import { registerChargebeeRoutes } from "../chargebeeRoutes";
import { bandedCheckoutStore } from "../bandedCheckoutStore";
import { registerAdminBillingCatalogRoutes } from "../adminBillingCatalog";
import { registerAdminCatalogSyncRoutes } from "../adminCatalogSyncRoutes";
import { registerPlansCatalogRoutes } from "../plansCatalogRoutes";
import { registerAdminBillingLedgerRoutes } from "../adminBillingLedger";
import { registerAdminBillingReviewOutboxRoutes } from "../adminBillingReviewOutbox";
import { registerAdminOtpSendRoutes } from "../adminOtpSends";
import { registerLanguageFunnelRoutes } from "../languageFunnel";
import { registerOpenReferralMetricsRoutes } from "../openToReferralsMetricsRoutes";
import { validateBillingEnvironment } from "../chargebeeEnvironment";
import { pendingHostedPageIdsForPayment } from "../chargebeePendingHostedPages";
import { resolveChargebeeHostedPageForPayment } from "../chargebee";
import { createPaymentRefundAlerter, createPaymentReviewAlerter, createUnmatchedPaymentAlerter, createCardValidationAlerter, createRetiredPlanAlerter, materialErrorAlertMiddleware, sendAdminAlertEmail } from "../errorAlerting";
import { httpErrorCaptureMiddleware, markErrorReported, isClientTrpcCode } from "../httpErrorCapture";
import { globalSecurityHeaders } from "../securityHeaders";
import { draftSmartReferralPitch } from "../ai";
import { sendReferrerReviewEmail } from "../referrerReviewEmail";
import { sendSlotOpenedAlertEmail } from "../slotOpenedAlertEmail";
import { sendTransactionalEmail } from "../emailDelivery";
import { workEmailOtpService } from "../workEmailOtp";
import { createWorkosAuthRoutesRegistrar, currentWorkosSessionId, configuredWorkosClientId, registerGoogleOneTapRoutes, resolveWorkosIdentity, workosConfigured } from "./workosAuth";
import { WorkOS } from "@workos-inc/node";
import { createAccountSessionService, registerAccountSessionRoutes, type AccountSessionDeps } from "../accountSessions";
import { registerAccountPreferenceRoutes } from "../accountPreferences";
import { registerBothRolesPromptRoutes } from "../bothRolesPrompt";
import { registerPushNotificationRoutes } from "../pushNotificationRoutes";
import { startPushDispatchLoop } from "../pushNotificationDelivery";
import { registerPayForwardInsiderRoutes } from "../payForwardInsider";
import { registerWarmPathDomainsRoute } from "../warmPathDomains";
import { registerReferrerOtpLoginRoutes } from "./otpLogin";
import { registerPasskeyLoginRoutes } from "./passkeyLogin";
import { registerReferrerPasskeyLoginRoutes } from "./passkeyReferrer";
import { registerReferrerStepUpRoutes } from "../referrerStepUpRoutes";
import { registerReferrerRecordRoutes } from "../referrerRecordRoutes";
import { registerGivingCardRoutes } from "../givingCardRoutes";
import { registerFitPacketRoutes } from "../fitPacket";
import { registerReferHandoffRoutes } from "../referHandoffRoutes";
import { registerVouchEvidenceRoutes } from "../vouchEvidenceRoutes";
import { registerPitchCardRoutes } from "../pitchCardRoutes";
import { createContinuityGoogleDispatch, registerReferrerContinuityRoutes } from "../referrerContinuityRoutes";
import { setReferrerScreenName } from "../referrerScreenName";
import { registerCompanySlugRedirects } from "../companySlugAliases";
import { registerReviewerLoginRoutes } from "./reviewerLogin";
import { sessionRenewal } from "./sessionRenewal";
import { registerPaymentRoutes, findRazorpayOrdersByReceipt, paypalConfigured, razorpayConfigured, razorpayOrderInPaise } from "../payments";
import { registerPaymentWebhookRoutes } from "../paymentWebhooks";
import { registerWorkosWebhookRoutes } from "../workosWebhooks";
import { registerPasswordAuthRoutes } from "./passwordAuthRoutes";
import { apiTiming } from "./apiTiming";
import { uncheckedSession503 } from "./uncheckedSession503";
import { getLastReconcileAttempt, getLastReconcileError, getLastReconcileResults, isServingReady, startSchemaReconcileRecovery } from "../schemaReconcile";
import { registerHealthRoutes } from "../healthRoutes";
import { aiProviderStatus, reportAiUnconfigured } from "./modelRouter";
import { schemaValidatingGate } from "../schemaValidatingGate";
import { getCompanyDirectoryEntry, listCompanyDirectory } from "../companyDirectory";
import { AssistantPlanRequiredError } from "../planGates";


function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

// Runtime activation anchor: rollback after billing startup guard failure.
async function startServer() {
  validateBillingEnvironment();
  const app = express();
  const server = createServer(app);
  applyE2eServerTimeouts(server);
  // Boot-time schema auto-reconcile: the running server owns its DATABASE_URL,
  // so it heals missing columns itself. Fire-and-forget — a slow or unreachable
  // DB must never delay or crash boot; /api/health reports the flag as-is.
  // Recovery retries read-only validation with backoff until it passes.
  startSchemaReconcileRecovery();
  warmJobPlaceResolver();
  // Managed deployments terminate TLS at a trusted reverse proxy. This lets
  // req.hostname and req.protocol reflect the canonical public host/protocol.
  // `true` stays intentional: the Worker (src/worker.ts, shared/clientIp.ts)
  // deletes every client-supplied forwarding header, writes one X-Forwarded-For
  // from Cloudflare's CF-Connecting-IP, and fixes X-Forwarded-Host and
  // X-Forwarded-Proto to the zone host and https, so req.ip, req.hostname and
  // req.protocol cannot be spoofed. Any route that reaches this server without
  // passing through that Worker would trust caller-supplied forwarding headers
  // and reopen the rate-limit bypass. Do not add a direct-to-container path
  // without re-applying withEdgeClientIp (or change this setting).
  app.set("trust proxy", true);
  app.disable("x-powered-by");
  app.use(globalSecurityHeaders);
  // BUG-7986: a REST route whose session read could not be checked answers the retryable 503, not a 401 "signed out".
  app.use(restUncheckedSessionAs503);
  // Crawler reads bypass sessions and activity observers; the route captures only closed errors.
  // Server-Timing on /api answers (never on /api/auth/*) and a slow-answer log line: server/_core/apiTiming.ts.
  // PERF-api-transport (30 Dec 2026): mounted before the route registrations below, not after them. It used to sit
  // further down, so every route registered earlier - including /api/jobs/:id, the one route in the performance row
  // with no timing - answered without the header, while the health routes registered after it carried one.
  app.use("/api", apiTiming);
  // BUG-8040 (#8040): a raw /api route whose identity check could not complete because a durable session read failed
  // answers a retryable 503, never the route's 401 "Sign in ..." to a signed-in person; tRPC already answers 503.
  app.use("/api", uncheckedSession503);
  registerInviteUnfurlRoutes(app);
  // ACTIVATION-coverage-before-resume (#99): the coarse coverage answer /start shows before the resume.
  registerCompanyCoverageRoutes(app);
  // Every API 5xx must reach Sentry and the owner, sign-in and webhooks included.
  app.use(httpErrorCaptureMiddleware);
  app.use(materialErrorAlertMiddleware);
  // Provider gateway webhooks (Razorpay HMAC, PayPal signature API) register
  // before the global JSON parser: the Razorpay handler must HMAC the exact
  // raw request bytes the provider signed, so it parses its own body.
  registerPaymentWebhookRoutes(app, { record: db.recordOperationalActivity, recordGatewayEvent: db.recordGatewayPaymentEvent, applyUnlockRefund: db.applyEmployerUnlockRefund, fulfillUnlockCredits: input => db.fulfillUnlockCreditPurchase({ ...input, pack: input.pack as Parameters<typeof db.fulfillUnlockCreditPurchase>[0]["pack"] }) });
  // WorkOS identity webhooks (user.deleted/user.updated) register before the
  // global JSON parser for the same reason: the WorkOS-Signature covers the
  // exact raw bytes, so this route parses its own body.
  registerWorkosWebhookRoutes(app, { record: entry => { void db.recordOperationalActivity(entry).catch(() => undefined); }, suspendUserByWorkosId: db.suspendUserByWorkosId, updateUserProfileByWorkosId: db.updateUserProfileByWorkosId });
  // ALERTS-channels (D-571): Meta WhatsApp webhook (GET verification, signed raw-body POST STOP).
  // Registered before the global JSON parser because X-Hub-Signature-256 covers the exact raw bytes.
  registerWhatsAppWebhookRoutes(app, { recordActivity: db.recordOperationalActivity });
  // WorkOS AuthKit is the only production auth authority. The callback route
  // (server/_core/workosAuth.ts) verifies the AuthKit session and issues the
  // app_session_id JWT; resolveWorkosIdentity loads the upserted user for it.
  // When WorkOS keys are absent entirely (fresh clone, offline demo, CI), the
  // local dev session keeps the app usable without granting any production
  // identity.
  const resolveIdentity = workosConfigured()
    ? resolveWorkosIdentity
    : async (req: express.Request) => {
    const identity = await resolveDevIdentity(req);
    if (!identity) return undefined;
    return { account: identity.account, primaryEmail: identity.primaryEmail, emailAddresses: identity.emailAddresses, sessionAmr: identity.sessionAmr, sessionKey: identity.sessionKey, sessionOpenId: identity.sessionOpenId };
  };
  registerJobLinkPreviewRoutes(app, {
    resolveEmployerDomainFromTargetUrl: db.resolveEmployerDomainFromTargetUrl,
    lookupCatalogJob: createJobLinkCatalogLookup(),
    lookupCatalogJobByUrl: createJobLinkCatalogPreviewByUrlLookup(),
  });
  // Coach routes read REASONS_COACH_ENABLED: "true" in wrangler.jsonc since RELEASE-nine-switches; the web surface stays hidden by VITE_REASONS_COACH_ENABLED "false" (deploy-pages.yml).
  registerReasonsCoachRoutes(app, {
    resolveIdentity,
    service: createReasonsCoachService({ database: async () => (await db.getDb()) as unknown as CoachDatabase | null }),
  });
  registerResumeAutofillRoutes(app, { resolveIdentity, storageGetBytes });
  registerJobExplorerRoutesWithDrizzle(app);
  // SEARCH-full-description (D-465 (6)): 404 while JOB_FULL_DESCRIPTION_ENABLED is false; construction reads nothing.
  registerJobDescriptionRoutesWithDrizzle(app);
  // BYOR off must answer before body parsers and session renewal can reach any user/database state.
  app.use(askInviteFeatureGateMiddleware);
  // SHARE-api (D-507): sharing off answers 404 before body parsers, session renewal or identity work,
  // and token routes always carry the no-referrer/no-robots headers from this first boundary.
  app.use(requestShareFeatureGateMiddleware);
  // OUTCOME-api (D-426): outcomes off answers 404 before body parsers, session renewal or identity work.
  app.use(referralOutcomeFeatureGateMiddleware);
  // CLARIFY-backend (D-475): pre-accept clarification off answers 404 before body parsers, session renewal or identity work.
  app.use(preAcceptQuestionFeatureGateMiddleware);
  // DRIVE-backend (D-177/D-476): drives off answers 404 before body parsers, session renewal or identity work.
  app.use(referralDrivesFeatureGateMiddleware);
  // CIRCLE-backend (D-476): circles off answers 404 before body parsers, session renewal or identity work.
  app.use(referralCirclesFeatureGateMiddleware);
  // FEEDBACK-api off (default) answers 404 before any body parser, auth or storage work.
  app.use(feedbackOffSwitchGate);
  // ALERTS-backend (D-455/D-475) off answers 404 before body parsers, session renewal or identity work,
  // and the unsubscribe token route carries the no-referrer/no-robots headers from this first boundary.
  app.use(seekerJobAlertsFeatureGateMiddleware);
  // ALERTS-channels (D-571) off answers 404 before body parsers, session renewal or identity work;
  // both ALERTS_CHANNELS_ENABLED and WHATSAPP_ALERTS_ENABLED must be true for the WhatsApp endpoints.
  app.use(alertChannelsFeatureGateMiddleware);
  // SEEKER-wait-backend (D-438) off answers 404 before body parsers, session renewal or identity work,
  // and every answer is private, no-store.
  app.use(companyResponseTimeFeatureGateMiddleware);
  // ATS-EMPLOYER-submit (D-179/D-553) off answers 404 before body parsers, session renewal or identity work,
  // and every answer is private, no-store.
  app.use(atsEmployerSubmitFeatureGateMiddleware);
    // Public control-plane bodies stay small. The two deprecated JSON document
  // routes opt into their own authenticated, bounded parser at registration.
  const smallJson = express.json({ limit: "256kb" });
  app.use((req, res, next) => {
    if (req.path === "/api/documents" || req.path === "/api/documents/opaque") return next();
    smallJson(req, res, error => error ? res.status(jsonBodyError(error).status).json(jsonBodyError(error).body) : next());
  });
  const smallForm = express.urlencoded({ limit: "256kb", extended: true });
  app.use((req, res, next) => smallForm(req, res, error => error ? res.status(413).json({ error: "Request body is too large" }) : next()));

// Liveness is process-only; readiness gates on schema reconciliation. The
// legacy endpoint stays 200-compatible for existing SHA verification clients.
/**
 * HEALTH-latency-wiring (30 Dec 2026): /api/health/latency read dbRoundTripMs:null and samplesMs:[] on every
 * deployed read while the rest of the process was talking to MySQL, so the diagnostic reported a broken database
 * that was not broken. This asks for the database handle through the named import the rest of the server uses,
 * and says in the log which failure it was, so the next read of that route is evidence rather than a guess.
 *
 * P0-health-latency-db-ping (D-500000, 30 Dec 2026): the ping's SELECT also read Threads_connected and
 * Max_used_connections with the system-variable @@ prefix, but those are MySQL status variables: SELECT @@ on
 * them throws "Unknown system variable" (ERROR 1193) on every call. `pingDb` now reads the two system variables
 * through the query builder (from dual) and the two connection counts from performance_schema.global_status, and
 * still hands the row to rememberPoolFacts for the hourly [pool-facts] line.
 */
async function pingDatabaseRoundTrip() {
  const d = await getDb();
  if (!d) {
    console.warn("[health-latency] no database handle");
    throw new Error("no db");
  }
  try {
    const row = await pingDb(d);
    if (row) rememberPoolFacts(row);
    return row ?? undefined;
  } catch (error) {
    console.warn("[health-latency] ping failed:", error instanceof Error ? error.message : error);
    throw error;
  }
}

// AI-UNCONFIGURED-LOUD (owner, 1 Jan 2027): say it at boot, once, naming what is missing. A deployment that answers
// every AI surface from a fallback is broken configuration, and a broken deployment should not be quiet.
reportAiUnconfigured();

registerHealthRoutes(app,{aiProvider:()=>aiProviderStatus().configured?"configured":"unconfigured",poolBusy:poolBusyRefusalFacts,resolveIdentity,commitSha:async()=>{try{return(await readFile("commit-sha.txt","utf8")).trim()}catch{return""}},isReady:isServingReady,lastError:getLastReconcileError,lastAttempt:getLastReconcileAttempt,dbPing:pingDatabaseRoundTrip,productProbe:async()=>{const t0=Date.now();const rows=await listCompanyDirectory();const directoryMs=Date.now()-t0;const slug=Array.isArray(rows)?rows[0]?.slug:undefined;const t1=Date.now();if(slug)await getCompanyDirectoryEntry(slug);return{directoryMs,pageMs:Date.now()-t1}}});


  // DEPLOY-validating-503 (28 Dec 2026): while boot's schema validation is still being retried, product routes
  // answer a retryable 503 instead of throwing on tables the validation has not confirmed yet. Registered after the
  // health doors, which it also exempts by path, so /api/health and /api/health/ready keep reporting the real state.
  app.use("/api", schemaValidatingGate());

  registerAdminSmokeFixture(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  let sessionsApi: WorkOS | undefined;
  const sessionsApiFactory = () => { if (!workosConfigured()) return undefined; sessionsApi ??= new WorkOS(process.env.WORKOS_API_KEY!, { clientId: configuredWorkosClientId() }); return sessionsApi.userManagement as never; };
  const recordSessionActivity: NonNullable<AccountSessionDeps["record"]> = input => { void db.recordOperationalActivity(input as never)?.catch?.(() => undefined); };
  registerAccountSessionRoutes(app, {
    resolveIdentity,
    listWorkosSubjects: db.listWorkosSubjectsForUser,
    api: sessionsApiFactory,
    currentSessionId: currentWorkosSessionId,
    record: recordSessionActivity,
  });

  registerAccountPreferenceRoutes(app, { resolveIdentity, getPreferences: db.getAccountPreferences, savePreferences: db.saveAccountPreferences });
  // PUSH-backend (D-427/D-435): device push routes read WEB_PUSH_ENABLED ("true" in wrangler.jsonc, VITE_WEB_PUSH_ENABLED "true" in deploy-pages.yml); false is the one-line rollback and the off path remains.
  registerPushNotificationRoutes(app, { resolveIdentity });
  // MOBILE-both-prompt (D-414): a read only; 404 while BOTH_ROLES_PROMPT is off.
  registerBothRolesPromptRoutes(app, { resolveIdentity });
  // OPEN-seeker-optin (D-425, D-471): seeker consent routes; 404 while OPEN_TO_REFERRALS_ENABLED is off.
  registerOpenToReferralsSeekerRoutes(app, { resolveIdentity });
  // OPEN-interest-inbox (D-425, D-471, D-480): seeker interest inbox and decision routes; 404 while off.
  registerOpenToReferralsInterestRoutes(app, { resolveIdentity });
  registerPayForwardInsiderRoutes(app, { resolveIdentity });
  // WARM-ui (D-475): the person's own verified work domains for /warm-paths; 404 while WARM_PATH_FINDER_ENABLED is off.
  registerWarmPathDomainsRoute(app, { resolveIdentity });
  registerImpactCardRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  registerColleagueInviteRoutes(app, { resolveIdentity });
  // MATCH-best-bets (D-456, D-475): 404 while BEST_BETS_ENABLED is off, before identity or any read.
  registerBestBetsRoutes(app, { resolveIdentity });
  // ATS-CONFIRM-backend-ui (D-179/D-475): private receipt status/upload; 404 before identity while the switch is off.
  registerAtsReferralProofRoutes(app, { resolveIdentity });
  // ATS-EMPLOYER-submit (D-179/D-553): employer ATS connection, seeker consent and referrer send; session-gated,
  // 404 while ATS_EMPLOYER_SUBMIT_ENABLED is off, private no-store.
  registerAtsEmployerRoutes(app, { resolveIdentity });
  // OPEN-referrer-cards (D-425/D-471): 404 while OPEN_TO_REFERRALS_ENABLED is off, before identity or data reads.
  registerOpenToReferralsReferrerRoutes(app, { resolveIdentity });
  // WALL-refer-from-careers (D-568): a verified referrer ticks open jobs from their own verified employer's catalog.
  registerWallCareersPicksRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  registerInsiderPrepNoteRoutes(app, { resolveIdentity });

  // Dev session routes read JSON bodies, so they register after the parsers.
  // WorkOS AuthKit takes precedence over the dev fallback when configured.
  // Referrer OTP-first login is a public surface, always registered.
  app.use("/api", sessionRenewal);
  registerReferrerOtpLoginRoutes(app);
  registerGoogleOneTapRoutes(app);
  registerPasskeyLoginRoutes(app, { resolveIdentity });
  // D-408 (2): work-email-bound referrer passkeys, behind their own off switch.
  registerReferrerPasskeyLoginRoutes(app, { resolveIdentity });
  // D-057-session-gate: the in-session work-email step-up and the referrer session gate, before the routes it guards.
  registerReferrerStepUpRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // RECORD-referrer-home (D-552): the referrer's private record, guarded by the session gate above.
  registerReferrerRecordRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // GIVING-card (D-557): the referrer's opt-in public giving card, off by default and revocable.
  registerGivingCardRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // FIT-packet (D-553): the review card's verified/claimed facts and deterministic field match.
  registerFitPacketRoutes(app, { resolveIdentity });
  // REFER-handoff (D-556, D-577): a claim holder hands one pending request to a verified colleague with one line.
  registerReferHandoffRoutes(app, { resolveIdentity });
  // VOUCH-backend (D-572): verified past-employer routes and the one referrer evidence read (404 while off).
  registerVouchEvidenceRoutes(app, { resolveIdentity, storageGetBytes });
  // PITCH-card (D-556): the signed-in seeker's real profile facts for prefilling their pitch card.
  registerPitchCardRoutes(app, { resolveIdentity });
  // D-057-referrer-continuity.routes: the private account route group and the WorkOS callback's linking dispatch.
  const continuityRouteDeps = { resolveIdentity };
  registerReferrerContinuityRoutes(app, continuityRouteDeps);
  registerReviewerLoginRoutes(app);
  // Seeker email + password (D-049) registers with the WorkOS routes; without WorkOS keys it answers 503.
  if (workosConfigured()) createWorkosAuthRoutesRegistrar({ continuity: createContinuityGoogleDispatch(continuityRouteDeps) })(app);
  else { registerDevAuthRoutes(app); registerPasswordAuthRoutes(app, { client: null }); }
  registerAskInviteRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // SHARE-api (D-507): owner preview/create/metadata/revoke, minimal public landing and the
  // work-email-code-gated continuation; REQUEST_SHARING_ENABLED is true (shared/requestSharing.ts) and false is the one-line rollback.
  registerRequestShareRoutes(app, {
    resolveIdentity,
    recordActivity: activity => db.recordOperationalActivity(requestShareActivityRow(activity)),
  });
  // ALERTS-backend (D-455/D-475): saved job search CRUD and the unauthenticated one-click unsubscribe;
  // released by ALERTS-referrer-joins (ALERTS_DIGEST_ENABLED true); false is the one-line rollback.
  registerSeekerJobAlertsRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // KEYWORD-demand (owner, 23 Dec 2026): "refer me here" at a company with no referrer yet, and the
  // admin ranking that turns it into where to recruit the first referrer.
  registerCompanyReferralDemandRoutes(app, { resolveIdentity, store: createLazyCompanyReferralDemandStore() });
  // ALERTS-channels (D-571): one encrypted alert destination per person; ALERTS_CHANNELS_ENABLED is true (shared/alertChannels.ts), false is the one-line rollback.
  registerAlertChannelsRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // SEEKER-wait-backend (D-438): private first-visibility answer cohorts; COMPANY_RESPONSE_TIME_ENABLED=false
  // is the one-line rollback (404 before identity or storage work, UI renders nothing).
  registerCompanyResponseTimeRoutes(app, { resolveIdentity });
  registerSeekerRadarRoutes(app, { resolveIdentity });
  // OUTCOME-api (D-426): private participant outcome reads/writes and anonymous company counts,
  // released by OUTCOME-tracking; REFERRAL_OUTCOMES_ENABLED=false is the one-line rollback.
  registerReferralOutcomeRoutes(app, { resolveIdentity });
  // CLARIFY-backend (D-475): anonymous pre-accept question/reply behind PRE_ACCEPT_QUESTION_ENABLED (true in shared/preAcceptQuestion.ts; false is the one-line rollback).
  registerPreAcceptQuestionRoutes(app, { resolveIdentity });
  // PROOF-public (D-088, D-426 floors): one public, cached, aggregate-only GET with its source
  // and UTC date. PUBLIC_PROOF_ENABLED=false is the one-line rollback (404, UI renders nothing).
  registerPublicProofRoutes(app, {});
  registerReferralDrivesRoutes(app, { resolveIdentity });
  registerReferralCirclesRoutes(app, { resolveIdentity });
  // GROUP-api (D-413, §6.9): buyer orders/quotes/checkout, candidate claim/delegation/send and
  // recovery routes mount with real storage/provider/identity adapters. Both switches stay off
  // by default; recovery routes keep working while new creation is off (D-042).
  registerGroupPlanRoutes(app, { resolveIdentity });
  // REFERRAL-proof-link (D-556, D-558, D-569): participant list/create/consent/revoke and the
  // token-only public proof read; the token is never proof and every read re-checks eligibility.
  registerReferralProofRoutes(app, { resolveIdentity });
  registerStorageProxy(app);
  registerDbDocumentRoute(app, { resolveIdentity });
  // AUDIT-appeal-path (D-490 B9): public appeal by single-use notice token and the admin appeal answer.
  // Registered before registerPrivateReferralRoutes so /api/admin/approval-queue/moderation_appeal/:id/decision wins.
  registerAppealRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity, originOf: publicOutboundOrigin, getUserEmailById: db.getUserEmailById, createNotification: (userId, title, body) => db.createNotification(userId, "system", title, body) });
  // FLAGS-endpoint (29 Dec 2026): read-only, admin-only, booleans and sources only (server/flagsRoute.ts). It answers
  // "which switches is the served build running with" for an admin, so it sits behind the same admin session
  // /api/admin/users uses. The 28 Dec draft mounted it publicly and called that deliberate; on a public route it hands
  // anyone the product's switch state and the release commit, which is reconnaissance rather than a feature.
  registerFlagsRoute(app, {
    resolveIdentity,
    releaseCommit: async () => { try { return (await readFile("commit-sha.txt", "utf8")).trim() || "legacy"; } catch { return "legacy"; } },
  });
  registerPrivateReferralRoutes(app, { resolveIdentity, dataUrlToBuffer, sanitizeDocumentName, storagePut, storageGetSignedUrl, storageGetBytes, createReferralAttachment: db.createReferralAttachment, getAccessibleReferralAttachment: db.getAccessibleReferralAttachment, createResumeUploadSession: db.createResumeUploadSession, getResumeUploadSession: db.getResumeUploadSession, appendResumeUploadChunk: db.appendResumeUploadChunk, claimResumeUploadFinalization: db.claimResumeUploadFinalization, clearUnattachedResumeUploads: db.clearUnattachedResumeUploads, removeOwnedReferralAttachment: db.removeOwnedReferralAttachment, storageDelete, completeResumeUploadSession: db.completeResumeUploadSession, saveVerifiedWorkEmail: db.saveVerifiedWorkEmail, getVerifiedWorkEmailAccess: db.getVerifiedWorkEmailAccess, fulfillCompanyCoverageInvitation: db.fulfillCompanyCoverageInvitation, createCompanyReferralRequest: db.createCompanyReferralRequest, prepareReferrerReviewEmailNotifications: db.prepareReferrerReviewEmailNotifications, claimReferralReviewDelivery: db.claimReferralReviewDelivery, completeReferralReviewDelivery: db.completeReferralReviewDelivery, resolveReferrerReviewEmailLink: db.resolveReferrerReviewEmailLink, consumeReferrerReviewEmailLink: db.consumeReferrerReviewEmailLink, oneClickReviewReferralRequest: db.oneClickReviewReferralRequest, sendReferrerReviewEmail, saveReferrerSlackWebhook: db.saveReferrerSlackWebhook, getReferrerSlackWebhookStatus: db.getReferrerSlackWebhookStatus, deactivateReferrerSlackWebhook: db.deactivateReferrerSlackWebhook, getActiveReferrerSlackWebhooks: db.getActiveReferrerSlackWebhooks, sendWorkEmailOtp: ({ email, ip }) => workEmailOtpService.sendCode(email, { ip, plane: "w" }), verifyWorkEmailOtp: ({ email, code, ip }) => workEmailOtpService.checkCode(email, code, { ip }), registerWorkEmailOtpFailure: ({ email, code }) => workEmailOtpService.registerFailedAttempt(email, code), issueWorkEmailEnrollmentReceipt: ({ email, userId }) => workEmailOtpService.issueEnrollmentReceipt(email, userId), completeWorkEmailOtpEnrollment: db.completeWorkEmailOtpEnrollment, getSlotOpenedAlertRecipients: db.getSlotOpenedAlertRecipients, sendSlotOpenedAlertEmail, getPublicReferralImpact: db.getPublicReferralImpact, getReferrerImpactSummary: db.getReferrerImpactSummary, getOwnedResumeAttachmentForPitch: db.getOwnedResumeAttachmentForPitch, draftSmartReferralPitch, getOrCreateReferralShareCard: db.getOrCreateReferralShareCard, revokeReferralShareCard: db.revokeReferralShareCard, getPublicReferralShareCard: db.getPublicReferralShareCard, getOrCreateReferrerFastTrackLink: db.getOrCreateReferrerFastTrackLink, getPublicReferrerFastTrackLink: db.getPublicReferrerFastTrackLink, getPublicReferrerFastTrackVanityLink: db.getPublicReferrerFastTrackVanityLink, deactivateReferrerFastTrackLink: db.deactivateReferrerFastTrackLink, setReferrerScreenName: (userId, input) => setReferrerScreenName(userId, input), resumeReferrerFastTrackLink: db.resumeReferrerFastTrackLink, openCompanyReferralAvailability: db.openCompanyReferralAvailability, listCompanyReferralInbox: db.listCompanyReferralInbox, listCompanyReferralInboxByState: db.listCompanyReferralInboxByState, getUnclaimedCompanyReferralPreview: db.getUnclaimedCompanyReferralPreview, listJobSeekerCompanyReferrals: db.listJobSeekerCompanyReferrals, listCoverageInviteCodesForRequests: db.listActiveCoverageInviteCodesForRequests, hasEverCreatedReferralRequest: db.hasEverCreatedReferralRequest, hasEverReviewedReferral: db.hasEverReviewedReferral, reconcileExpiredPendingReferrals: db.reconcileExpiredPendingReferrals, getOpenAskSlots: db.getOpenAskSlots, saveCompanyReferralRequest: db.saveCompanyReferralRequest, withdrawCompanyReferralRequest: db.withdrawCompanyReferralRequest, listRequiresReviewPayments: db.listRequiresReviewPayments, resolveRequiresReviewPayment: db.resolveRequiresReviewPayment, listRecentPayments: db.listRecentPayments, revokeCreditedPaymentCredits: db.revokeCreditedPaymentCredits, getRevenueSummary: db.getRevenueSummary, claimCompanyReferralRequest: db.claimCompanyReferralRequest, getClaimedCompanyReferralDetail: db.getClaimedCompanyReferralDetail, getReferrerPassedRequestState: db.getReferrerPassedRequestState, reviewReferralRequest: db.reviewReferralRequest, updateReferralProgress: db.updateReferralProgress, getApprovedReferralProgressStatus: db.getApprovedReferralProgressStatus, extendReferredDeadlineTx: db.extendReferredDeadlineForUser, stepBackFromReferral: db.stepBackFromReferralForUser, confirmReferredBySeeker: db.confirmReferredBySeekerForUser, lapseReferredTx: db.lapseReferredTx, listReferralConversation: db.listReferralConversation, sendReferralConversationMessage: db.sendReferralConversationMessage, recordLandedJourney: db.recordLandedJourney, listReferrerThankYous: db.listReferrerThankYous, listPublicCompanyOpportunities: db.listPublicCompanyOpportunitiesWithSponsorship, publishCompanyOpportunity: db.publishCompanyOpportunity, listMyCompanyOpportunities: db.listMyCompanyOpportunities, renewCompanyOpportunity: db.renewCompanyOpportunity, closeCompanyOpportunity: db.closeCompanyOpportunity, recordActivity: db.recordOperationalActivity, listOperationalActivity: db.listOperationalActivity, resolveActivityPerson: db.resolveActivityPerson, listPersonRequestTransitions: db.listPersonRequestTransitions, listMyUploadStarts: db.listMyUploadStarts, getReferralFlowHealth: db.getReferralFlowHealth, getReferralFlowBaseline, getSignupAttributionSplit, getCreditLedgerAudit: db.getCreditLedgerAudit, getDomainIntegrity: db.getDomainIntegrity, findUsersForTokenRecovery: db.findUsersForTokenRecovery, listAdminTokenAdjustments: db.listAdminTokenAdjustments, grantAdminTokenAdjustment: db.grantAdminTokenAdjustment, getCreditSummary: db.getTokenWallet, reconcileCardValidation: async (userId: number) => { try { await reconcileCardValidationFromProvider({ userId }); } catch (error) { console.error("[Chargebee] card-validation reconcile failed", error); void createCardValidationAlerter()({ reason: "provider_reconcile_failed" }).catch(() => undefined); } }, getOrCreatePersonalReferralInvite: db.getOrCreatePersonalReferralInvite, claimPersonalReferralInvite: db.claimPersonalReferralInvite, exportUserData: db.exportUserData, requestDataExport: userId => requestDataExport(userId), getLatestDataExport, getDataExportFile: (userId, id) => getDataExportFile(userId, id), listMyPrivacyRequests: db.listMyPrivacyRequests, createPrivacyErasureRequest: db.createPrivacyErasureRequest, listAdminPrivacyRequests: db.listAdminPrivacyRequests, reviewPrivacyRequest: db.reviewPrivacyRequest, listNotifications: db.listNotifications, markNotificationRead: db.markNotificationRead, countRecentMessagesBySender: db.countRecentMessagesBySender, listReferralLedger: db.listReferralLedger, getUserEmailById: db.getUserEmailById, createNotification: db.createNotification, listJobs: publicCatalogJobs(db.listJobs), listSavedRoles: db.listSavedRoles, setSavedRole: db.setSavedRole, listUsersAdmin: db.listUsersAdmin, setUserSuspended: async (userId: number, suspended: boolean, options?: { reason?: string }) => { const result = await db.setUserSuspended(userId, suspended); if (suspended) { try { const issued = await issueModerationDecisionAndNotify({ userId, kind: "suspension", reason: options?.reason?.trim() || "Account suspended by an administrator. Contact support@skipwait.me with questions." }, { createNotification: (uid, title, body) => db.createNotification(uid, "system", title, body) }); void db.recordOperationalActivity({ action: "moderation.decision_issued", outcome: issued.noticeSent ? "success" : "failure", resourceType: "moderation_decision", resourceId: issued.decisionId, metadata: { kind: "suspension", noticeSent: issued.noticeSent } }).catch(() => undefined); } catch { void db.recordOperationalActivity({ action: "moderation.decision_issue_failed", outcome: "failure", resourceType: "user", resourceId: userId, metadata: { kind: "suspension" } }).catch(() => undefined); } } return result; }, listAdminApprovalQueue: async (limit?: number) => mergeApprovalQueue(await db.listAdminApprovalQueue(limit ?? 100), await listModerationAppealQueue(limit ?? 100), limit ?? 100), resolveAdminApproval: async (adminUserId: number, itemKind: "referral_request" | "referrer_enrollment" | "payment" | "employer_application" | "moderation_appeal", itemId: number, decision: "approved" | "rejected", note?: string) => itemKind === "moderation_appeal" ? resolveModerationAppeal(adminUserId, itemId, decision, note) : db.resolveAdminApproval(adminUserId, itemKind as Parameters<typeof db.resolveAdminApproval>[1], itemId, decision, note), sendEmail: async ({ to, subject, html }) => sendTransactionalEmail({ to, subject, html, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() }) });
  // D-174-job-catalog: the route answers "unavailable" while JOB_CATALOG_ENABLED
  // (shared/jobCatalog.ts) is false, and the sync job does nothing.
  registerJobCatalogRoutesWithDrizzle(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // TRUST-scoring-backend (D-478 v1.1): private score summary and anonymized
  // pre-accept readiness; both answer 404 while TRUST_SCORING_ENABLED is false.
  registerTwoSidedScoringRoutes(app, { resolveIdentity });
  // Server-owned company directory: public /api/companies reads and the
  // admin-gated /api/admin/companies writes (server/companyDirectoryRoutes.ts).
  // REACH-backend (D-429): one witness issuer for both search answers; it signs nothing while REACH_TELEMETRY_ENABLED is false.
  const reachWitness = defaultReachWitnessIssuer();
  registerCompanyDirectoryRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity, reachWitness });
  // WALL-job-marker (D-568): public batch read of which job posting links have a live verified-employee post.
  registerWallJobMarkerRoutes(app);
  // WALL-referrer-link (D-568 (3)(c), (4)): opt-in revocable public link per referrer and its public read.
  registerWallReferrerLinkRoutes(app, { resolveIdentity });
  // VERIFIED-history (D-553): private verified work history and its opt-in, revocable, expiring share link.
  registerVerifiedHistoryRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  registerSimilarCompaniesRoutes(app);
  // D-099 slice A (D-374): referral-bonus data, admin entry and reports; 404 while BONUS_PAGES_ENABLED is off.
  registerReferralBonusRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // SEARCH-universal (D-394): one public box for a job title, a job link, a
  // company name or a company website (server/searchRoutes.ts).
  const universalSearch = createUniversalSearch(db.resolveEmployerDomainFromTargetUrl);
  registerSearchRoutes(app, { search: universalSearch, reachWitness });
  // REACH-backend (D-429): POST /api/search/company-resolution and GET /api/admin/reach; both 404 while collection is off.
  // REACH-invite-backend (D-450 (5)): the private invitation-arrival store feeds the two weekly counts into that report.
  registerReachRoutes(app, { resolveIdentity, inviteStore: defaultReachInviteStore });
  // JOBS-coverage-report: administrator-only aggregate stored-catalog snapshot, independent of reach collection.
  registerJobsCoverageRoutes(app, { resolveIdentity });
  // AGENT-PUBLIC-mcp (D-448): public, read-only MCP for any AI assistant; the same public answers, no account, no writes.
  registerPublicMcpRoutes(app, { search: universalSearch, getCompany: getCompanyDirectoryEntry, companyJobs: createPublicCompanyJobsReader() });
  // SEARCH-worldwide-company-jobs (D-423): a worldwide company's jobs from its public board; 404 while DISCOVERED_JOBS_ENABLED is false.
  registerDiscoveredJobsRoutes(app);
  registerLocationRoutes(app);
  // D-514: the visitor's country for the location box; "Use my location" is on (404 if NEAR_ME_ENABLED is set false).
  registerLocationDefaultRoutes(app);
  registerCareersSiteRoutes(app);
  // SEO-company-backend (D-430/D-537): public company SEO documents and publication pages; 404 while COMPANY_SEO_ENABLED is false.
  registerCompanySeoRoutes(app, { service: defaultCompanySeoService });
  // SEO-company-warm (owner, 26 Dec 2026): the same lookup a page open makes, run on the process's own time, so a
  // fresh instance has the document before a crawler asks for it. One slug every few seconds in a cycle, so the
  // six-hour refresh is a stagger rather than a burst across the published pages.
  if (COMPANY_SEO_ENABLED) {
    startCompanySeoWarmup({
      slugs: async () => {
        const slugs: string[] = [];
        let cursor: string | null = null;
        for (let page = 0; page < 20; page += 1) {
          const published = await defaultCompanySeoService().publications(cursor);
          for (const publication of published.publications) {
            // A published document is ready or empty and carries its identity; the union also covers the not-found
            // shape, which has none, so the guard is what makes the slug safe to read.
            const document = publication.document;
            if ("identity" in document && document.identity.kind === "directory") slugs.push(document.identity.slug);
          }
          cursor = published.nextCursor ?? null;
          if (!cursor) break;
        }
        return slugs;
      },
      warm: async (slug) => { await defaultCompanySeoService().lookup({ version: 1, kind: "directory", slug }); },
      log: (message, detail) => console.log(message, detail ?? {}),
    });
  }
  registerCompanyClaimRoutes(app, { resolveIdentity });
  // FEEDBACK-api (D-472): Give Feedback submission, private screenshot upload and admin triage.
  // Every route answers 404 before auth/storage while GIVE_FEEDBACK_ENABLED (shared/feedback.ts) is false.
  registerFeedbackRoutes(app, {
    resolveIdentity,
    getStore: async () => { const database = await getDb(); return database ? createFeedbackStore(database as unknown as Parameters<typeof createFeedbackStore>[0]) : null; },
    getStatusWriter: async () => { const database = await getDb(); return database ? createFeedbackStatusStore(database as unknown as Parameters<typeof createFeedbackStatusStore>[0]) : null; },
    get screenshots() {
      const provider = configuredFeedbackR2Provider();
      if (!provider) return null;
      const screenshotStore = async () => {
        const database = await getDb();
        return database ? createFeedbackScreenshotStore(database as unknown as Parameters<typeof createFeedbackScreenshotStore>[0], provider) : null;
      };
      return {
        upload: async (
          input: Parameters<NonNullable<Awaited<ReturnType<typeof screenshotStore>>>["upload"]>[0],
          bytes: Uint8Array, mimeType: string,
          actor: Parameters<NonNullable<Awaited<ReturnType<typeof screenshotStore>>>["upload"]>[3],
          now: Date,
        ) => {
          const store = await screenshotStore();
          if (!store) return { ok: false as const, status: 503 as const, error: "Feedback is unavailable right now. Please try again." };
          return store.upload(input, bytes, mimeType, actor, now);
        },
        adminUrl: async (feedbackId: number) => {
          const store = await screenshotStore();
          return store ? store.adminUrl(feedbackId) : null;
        },
      };
    },
    recordActivity: db.recordOperationalActivity,
  });
  // skipwait.me/sitemap.xml, /sitemap-pages.xml and /sitemap-jobs.xml route to the Worker (wrangler routes),
  // which forwards them here: the sitemap index and its live child sitemaps read straight from the DB.
  // SEARCH-job-pages-pages (D-545): each open role has its own server-rendered /jobs/<id>-<slug> page, listed
  // in its own child sitemap; the index keeps page and job URLs independently managed.
  registerSitemapRoutes(app, { listCompanySlugs: async () => (await listCompanyDirectory()).companies });
  registerScheduledJobsRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity, logPoolFacts: async (nowMs) => { try { const d = await db.getDb(); if (!d) { console.warn("[pool-facts] unavailable reason=no_database"); return; } const read = pingDb(d); const deadline = new Promise<never>((_resolve, reject) => { const t = setTimeout(() => reject(new Error("pool facts timed out")), 3_000); (t as unknown as { unref?: () => void }).unref?.(); }); const raced = await Promise.race([read, deadline]); if (!raced) { console.warn("[pool-facts] unavailable reason=no_row"); return; } const facts = rememberPoolFacts(raced, nowMs); console.log(poolFactsLogLine(facts, nowMs)); } catch { console.warn("[pool-facts] unavailable reason=read_failed"); } }, logReferralTitleWarns: async () => { console.log(degradationLogLine(takeDegradationCounts())); }, skippie: { enabled: () => process.env.SKIPPIE_ADMIN_ENABLED === "true", deps: () => createSkippieAdminDeps() } }); // Worker cron tick + admin job status
  // Seeker Skippy (D-136..D-142, step 2): ask-only chat. Off unless SKIPPIE_SEEKER_ENABLED=true,
  // and then only for the allowed accounts: SKIPPIE_SEEKER_USER_IDS ids, or "all" for every
  // signed-in account (D-444 convention, D-540).
  // SKIPPY-3: one money-card store per process, shared by the chat turns and the approve route,
  // and the same banded checkout wiring the Chargebee routes use.
  const skippieMoneyCards = createSkippieCardStore();
  const bandedCheckout = bandedCheckoutStore(db.getDb);
  registerSkippieSeekerRoutes(app, {
    resolveIdentity,
    recordActivity: db.recordOperationalActivity,
    enabled: () => process.env.SKIPPIE_SEEKER_ENABLED === "true",
    allowed: userId => skippieSeekerAllowed(userId),
    moneyCards: skippieMoneyCards,
    bandedCheckout: () => bandedCheckout.checkout,
    purchaseEnabled: () => process.env.SKIPPIE_PURCHASE_ENABLED === "true",
    deps: () => {
      // The storagePut selection above is a union of three backends with slightly different
      // signatures (dbStoragePut takes no content type and returns no URL). Adapt once here.
      const put = storagePut as (key: string, data: Buffer, contentType?: string) => Promise<{ key: string; url?: string }>;
      return createSkippieSeekerDeps({
        storagePut: async (key, data, contentType) => { const stored = await put(key, Buffer.from(data), contentType); return { key: stored.key, url: stored.url ?? "" }; },
        storageGetBytes: async key => { const bytes = await storageGetBytes(key); if (!bytes) throw new Error("Stored file is missing."); return bytes; },
        moneyCards: skippieMoneyCards,
      });
    },
    listOwnedResumes: userId => db.listOwnedResumeAttachments(userId),
    afterCreate: (req, actorUserId, result) => dispatchReferralReviewDeliveries({ deps: { prepareReferrerReviewEmailNotifications: db.prepareReferrerReviewEmailNotifications, claimReferralReviewDelivery: db.claimReferralReviewDelivery, completeReferralReviewDelivery: db.completeReferralReviewDelivery, getActiveReferrerSlackWebhooks: db.getActiveReferrerSlackWebhooks }, record: entry => { void db.recordOperationalActivity(entry).catch(() => undefined); }, origin: publicOutboundOrigin(req), result, actorUserId }),
  });
  // B2B monetization surface: employer accounts, unlock credits, anonymized
  // talent discovery, sponsored roles, and contextual partner modules.
  registerEmployerRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity, isEmployer: db.isEmployer, ensureEmployerAccount: db.ensureEmployerAccount, getEmployerAccount: db.getEmployerAccount, listAnonymizedSeekerProfiles: db.listAnonymizedSeekerProfiles, resolveEmployerTalentRef: db.resolveEmployerTalentRef, spendEmployerUnlockCredit: db.spendEmployerUnlockCredit, getUnlockedProfile: db.getUnlockedProfile, requestEmployerTalentIntro: db.requestEmployerTalentIntro, createNotification: db.createNotification, sponsorCompanyOpportunity: db.sponsorCompanyOpportunity, employerSponsorshipEnabled: () => employerSponsorshipEnabled(), endCompanyOpportunitySponsorship: db.endCompanyOpportunitySponsorship, listSponsoredCompanyOpportunities: db.listSponsoredCompanyOpportunities, listEmployerOpportunities: db.listEmployerOpportunities, publishEmployerOpportunity: db.publishEmployerOpportunity, listPartnerModules: db.listPartnerModules, recordPartnerImpression: db.recordPartnerImpression, recordPartnerClick: db.recordPartnerClick, createPartnerModule: db.createPartnerModule, updatePartnerModule: db.updatePartnerModule, listAllPartnerModules: db.listAllPartnerModules, listEmployerSpendHistory: db.listEmployerSpendHistory, prepareUnlockCreditCheckout: db.prepareUnlockCreditCheckout, bindUnlockCreditProviderOrder: db.bindUnlockCreditProviderOrder, markUnlockCheckoutRequiresReview: db.markUnlockCheckoutRequiresReview, findRazorpayOrdersByReceipt, createRazorpayUnlockOrder: razorpayConfigured() ? razorpayOrderInPaise : undefined });
  // Direct messages. With a verified referrer on either side, sending opens only
  // after that referrer accepted a request linking the two (D-012 item 3,
  // server/dmReferrerGate.ts); other members keep thread / mutual follow / plan.
  registerDmRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity, countRecentMessagesBySender: db.countRecentMessagesBySender });
  // X-style follow graph: follow members, see counts, and unlock free mutual-follow messaging.
  registerFollowRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // Assistant access (kit screens 22/23/24/26): connections, API
  // tokens, assistant approvals and the developer app console.
  registerAssistantRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // Skippy step 5 (D-141): seeker agents, draft-only. Off unless SKIPPIE_AGENT_ENABLED.
  const seekerAgentSourceDeps = createSeekerAgentSourceDeps({
    accountSessions: createAccountSessionService({
      listWorkosSubjects: db.listWorkosSubjectsForUser,
      api: sessionsApiFactory,
      record: recordSessionActivity,
    }),
  });
  registerSeekerAgentRoutes(app, {
    enabled: () => process.env.SKIPPIE_AGENT_ENABLED === "true",
    autoSendEnabled: () => process.env.SKIPPIE_AGENT_AUTOSEND_ENABLED === "true",
    allowedUser: userId => agentPortalAllowed(userId),
    resolveIdentity,
    store: createSeekerAgentStore(),
    ...seekerAgentSourceDeps,
  });
  // MCP endpoint for connected assistants (read tools plus propose_ask, which only creates a pending approval) (bearer-token auth, skipwait.me/api/mcp).
  // D-178.gate (D-290 R2): the Skippy agent switch and the account allow-list gate both transports, never a plan.
  const agentGrantStore = createSeekerAgentStore();
  registerMcpRoutes(app, {
    enabled: () => agentPortalEnabled(),
    allowed: db.hasAssistantAccess,
    // D-178.grant (D-290 R1): one verifier for a D-141 grant key and a legacy sw_ token.
    resolveBearer: token => resolveAgentBearer(token, { store: { findGrantByKeyHash: agentGrantStore.findGrantByKeyHash, isPaused: agentGrantStore.isPaused, touchGrantLastUsed: agentGrantStore.touchLastUsed, verifyLegacyBearer: db.verifyAssistantBearer }, allowed: db.hasAssistantAccess }),
    recordActivity: db.recordOperationalActivity,
    searchJobs: publicCatalogJobs(db.listJobs),
    // D-1157: only the grant-backed list_my_requests branch attaches reviewState and filters
    // foreign/blocked rows before the MCP 25-row cap; legacy sw_ tokens keep the old output.
    listRequests: async (userId, options) => {
      const rows = (await db.listReferralRequests(userId)).filter(row => row.jobSeekerId === userId);
      if (!options?.grant) return rows;
      return applyAgentRequestReviewState({ ownerUserId: userId, rows, nowMs: Date.now() });
    },
    listAlerts: userId => db.listSeekerAlerts(userId),
    listResumes: userId => db.listMyUnattachedResumes(userId),
    // AGENT-MCP-read-tools (D-800000): the five read tools reuse the REST grant routes' own
    // source deps, so the same stores and owner-scoped reads answer both doors. A missing
    // database is an honest failure, never an empty list reading like "none".
    getAllowance: userId => {
      if (!seekerAgentSourceDeps.credits) throw new Error("Referral allowance is unavailable");
      return seekerAgentSourceDeps.credits.summary(userId);
    },
    getProfile: async userId => {
      if (!seekerAgentSourceDeps.profile) throw new Error("Profile is unavailable");
      const [mine, setup] = await Promise.all([
        seekerAgentSourceDeps.profile.get(userId),
        seekerAgentSourceDeps.profile.getSetup(userId),
      ]);
      return { displayName: mine.displayName, profile: mine.profile, workItems: mine.workItems, setup };
    },
    listNotifications: async userId => {
      if (!seekerAgentSourceDeps.listNotifications) throw new Error("Notifications are unavailable");
      if (!(await getDb())) throw new Error("Database unavailable");
      return seekerAgentSourceDeps.listNotifications(userId);
    },
    listJobAlerts: userId => {
      if (!seekerAgentSourceDeps.jobAlerts) throw new Error("Saved job searches are unavailable");
      return seekerAgentSourceDeps.jobAlerts.list(userId);
    },
    jobAlertsEnabled: () => seekerAgentSourceDeps.jobAlerts?.enabled?.() ?? ALERTS_DIGEST_ENABLED,
    listSavedRoles: async userId => {
      if (!seekerAgentSourceDeps.savedRoles) throw new Error("Saved roles are unavailable");
      if (!(await getDb())) throw new Error("Database unavailable");
      return seekerAgentSourceDeps.savedRoles.list(userId);
    },
    proposeAsk: (userId, input, grant) => db.proposeAssistantAsk(userId, input, grant),
  });
  // RSEARCH-api (D-460): referrer candidate search and seeker interests; every route answers 404 while REFERRER_SEARCH_ENABLED is false.
  // Seeker routes accept the D-141/D-443 agent grant bearer under the same agent portal gate; referrers use their work-email session.
  registerReferrerSearchRoutes(app, {
    resolveIdentity,
    resolveAgentBearer: async req => {
      if (!agentPortalEnabled()) return undefined;
      const match = /^Bearer (\S+)$/.exec(req.header("authorization") ?? "");
      if (!match) return undefined;
      const result = await resolveAgentBearer(match[1] ?? "", { store: { findGrantByKeyHash: agentGrantStore.findGrantByKeyHash, isPaused: agentGrantStore.isPaused, touchGrantLastUsed: agentGrantStore.touchLastUsed, verifyLegacyBearer: db.verifyAssistantBearer }, allowed: db.hasAssistantAccess }).catch(() => undefined);
      if (!result) return undefined;
      if (!result.ok) return { ok: false, status: result.status, error: result.error };
      const principal = result.principal;
      return principal.kind === "grant"
        ? { ok: true, userId: principal.userId, grant: { grantId: principal.grantId, canDraft: principal.canDraft, canSend: principal.canSend } }
        : { ok: true, userId: principal.userId, grant: { grantId: 0, canDraft: false, canSend: false } };
    },
    recordActivity: db.recordOperationalActivity,
  });
  // OAuth (authorization code + PKCE) so ChatGPT/Claude can connect without pasting a token.
  registerOAuthRoutes(app, {
    enabled: () => agentPortalEnabled(),
    allowed: db.hasAssistantAccess,
    resolveIdentity,
    registerClient: registerOAuthClient,
    getClient: getOAuthClient,
    issueCode: async (userId, input) => { if (!(await db.hasAssistantAccess(userId))) throw new AssistantPlanRequiredError(); return issueAuthCode(userId, input); },
    consumeCode: consumeAuthCode,
    mintToken: async (userId, name, expiresInDays) => ({ token: (await createOAuthAgentGrant({ userId, clientName: name, expiresInDays })).token }),
    recordActivity: db.recordOperationalActivity,
  });
  // Seeker/referrer profiles, work showcases, and shareable public profiles.
  registerAskDraftRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });
  // FUNNEL-drawer-open: the aggregate counter the drawer reports through. Public on purpose -
  // the cohort it exists to count is the one with no session yet (server/funnelStepRoutes.ts).
  registerFunnelStepRoutes(app);
  registerProfileRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity, getMyProfile: db.getMyProfile, updateMyProfile: db.updateMyProfile, listMyWorkItems: db.listMyWorkItems, createWorkItem: db.createWorkItem, updateWorkItem: db.updateWorkItem, deleteWorkItem: db.deleteWorkItem, getPublicProfileByHandle: db.getPublicProfileByHandle });
  // Safety reports and company suggestions intake.
  // NO-SHOW-ban (D-1141): the switch is read once, here, from server/noShowGate.ts, and both the
  // admin decision and the routes below take their answer from it - neither reads the variable itself.
  // With it off the admin Resolve/Dismiss buttons keep their existing behaviour (no ladder to run) and
  // registerNoShowRoutes registers nothing at all.
  const noShowBanOn = noShowBanEnabled();
  registerSafetyRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity, createSafetyReport: db.createSafetyReport, listMySafetyReports: db.listMySafetyReports, createCompanySuggestion: db.createCompanySuggestion, listMyCompanySuggestions: db.listMyCompanySuggestions, listSafetyReportsAdmin: db.listSafetyReportsAdmin, reviewSafetyReport: db.reviewSafetyReport,
    getSafetyReportForDecision: noShowBanOn ? db.getSafetyReportForDecision : undefined,
    decideNoShowReport: noShowBanOn ? async input => {
      const result = await runNoShowDecision({ store: await createNoShowStore() }, input.reviewerUserId, {
        reportId: input.reportId, reportedUserId: input.reportedUserId, reporterUserId: input.reporterUserId, outcome: input.outcome, note: input.note,
      });
      if (!result.ok) throw new Error(result.error);
      return result.value;
    } : undefined, listCompanySuggestionsAdmin: db.listCompanySuggestionsAdmin, reviewCompanySuggestion: db.reviewCompanySuggestion, createNotification: (userId, title, body) => db.createNotification(userId, "system", title, body) });
  // NO-SHOW-notify: a filed report used to land in a queue nobody was told about. The notice goes to the
  // same operational mailbox every other admin alert uses (server/errorAlerting.ts), carries both
  // attendance statements, and is best effort: filing succeeds whether or not the mail does.
  registerNoShowRoutes(app, { resolveIdentity, store: createNoShowStore, recordActivity: db.recordOperationalActivity, listCalls: listReferralCalls,
    notifyOperator: async (notice: NoShowFiledNotice) => { await sendAdminAlertEmail(undefined, formatNoShowFiledNotice(notice)); } });
  // Self-serve user blocks: block by member or by referral conversation.
  registerBlocksRoutes(app, { resolveIdentity, recordActivity: db.recordOperationalActivity });

  // Razorpay (INR domestic) + PayPal (USD global) checkout order creation.
  // Chargebee stays the fallback gateway for subscription management.
  registerPaymentRoutes(app, {
    resolveIdentity,
    record: db.recordOperationalActivity,
  });
  registerAdminBillingCatalogRoutes(app, { resolveIdentity });
  // D-069: admin-only Chargebee catalog sync (dry run, then one owner-triggered apply).
  // The strict recorder refuses the apply when nothing can be written, so no create
  // ever happens without an audit trail.
  registerAdminCatalogSyncRoutes(app, {
    resolveIdentity,
    recordActivity: async entry => {
      if (!(await db.getDb())) throw new Error("Database unavailable");
      await db.recordOperationalActivity(entry);
    },
    reportError: captureServerError,
  });
  registerPlansCatalogRoutes(app);
  registerAdminBillingLedgerRoutes(app, { resolveIdentity, loadRows: db.listBillingLedgerRows });
  // PAY-billing-review-outbox-read (D-1090): admin-gated, read-only view of the billing-review outbox.
  registerAdminBillingReviewOutboxRoutes(app, { resolveIdentity, loadRows: limit => listBillingReviewOutboxRows(limit), load0187Summary: () => listBillingReview0187Summary() });
  // P0-email-code-server: the sign-in send record is written to a table, so it needs a surface a report can read
  // it back from. Admin-gated, read-only, no address or code in the row itself.
  registerAdminOtpSendRoutes(app, { resolveIdentity });
  // D-093.metrics: admin-only language funnel (aggregate only; 404 while capture is off).
  registerLanguageFunnelRoutes(app, { resolveIdentity });
  // OPEN-metrics (D-425, D-531): admin-only pilot metrics; 404 while OPEN_TO_REFERRALS_ENABLED is false.
  registerOpenReferralMetricsRoutes(app, { resolveIdentity, record: db.recordOperationalActivity });
  registerChargebeeRoutes(app, {
    resolveIdentity,
    recordActivity: db.recordOperationalActivity,
    // BANDED-checkout (D-367): routes answer 409 not_on_sale until BANDED_SALES_ENABLED is true.
    banded: bandedCheckout,
    createPaymentIntent: db.createChargebeePaymentIntent,
    fulfillPayment: db.fulfillChargebeePayment,
    createSubscriptionIntent: db.createChargebeeSubscriptionIntent,
    applySubscriptionEvent: db.applyChargebeeSubscriptionEvent,
    recordSubscriptionPaymentEvidence: db.recordSubscriptionPaymentEvidence,
    recordGiftEvent: db.recordGiftProviderEvent,
    listBuyerGifts: db.listBuyerGifts,
    listClaimableGifts: db.listClaimableGiftsForUser,
    claimGift: db.claimGiftSubscription,
    getUserSubscription: db.getUserSubscription,
    markSubscriptionNonRenewing: db.markSubscriptionNonRenewing,
    getPaymentRecovery: db.getChargebeePaymentRecovery,
    getSubscriptionCheckoutIntent: db.getSubscriptionCheckoutIntent,
    markSubscriptionCheckoutIntentCancelled: db.markSubscriptionCheckoutIntentCancelled,
    markSubscriptionCheckoutIntentReview: db.markSubscriptionCheckoutIntentReview,
    markPaymentForReview: db.markChargebeePaymentForReview,
    getCreditSummary: db.getTokenWallet,
    alertPaymentReview: createPaymentReviewAlerter(),
    applyPaymentRefund: db.applyChargebeePaymentRefund,
    alertPaymentRefund: createPaymentRefundAlerter(),
    alertUnmatchedPayment: createUnmatchedPaymentAlerter(),
    // PAY-invoice-queued: the same durable queue the subscription parks use, so an unmatched invoice can be resolved later.
    enqueueBillingReview: input => enqueueBillingReview(input),
    reconcileBillingReview: () => reconcileParkedInvoices(createDrizzleReconcileStore()),
    alertRetiredPlanEvent: createRetiredPlanAlerter(),
    applyCardValidationEvent: db.applyCardValidationEvent,
    alertCardValidationEvent: createCardValidationAlerter(),
    createCardValidationPage: createCardValidationPageForUser,
    alertCardValidationPageError: async () => createCardValidationAlerter()({ reason: "hosted_page_creation_failed" }),
    resolveHostedPage: async input => {
      // A plan checkout and a credit-pack checkout live in different intent tables. Search both,
      // or a paid plan invoice can never find the hosted page that started it.
      const pendingHostedPageIds = await pendingHostedPageIdsForPayment({
        paymentIntents: () => db.listPendingChargebeePaymentIntents(),
        subscriptionIntents: () => db.listPendingChargebeeSubscriptionIntents(),
      });
      return resolveChargebeeHostedPageForPayment({ ...input, pendingHostedPageIds });
    },
    // GROUP-payments (D-413, §6.5): a durably bound group event is owned here and never falls
    // through to legacy buyer crediting; unbound events keep the existing consumer obligations.
    settleGroupPayment: createGroupPlanWebhookSettler(),
  });
  // tRPC API — tRPC handles errors internally and never calls Express
  // error middleware, so report them to Sentry here explicitly.
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      onError({ error, path, req }) {
        // Caller-fixable codes never spend Sentry quota, and a captured
        // error is marked so the finish-hook does not report it twice.
        if (isClientTrpcCode(error.code)) return;
        if (req.res) req.res.locals.errorReported = true;
        captureServerError(error, {
          trpcPath: scrubSentryPath(typeof path === "string" ? `/${path}` : req.path),
          code: error.code,
        });
      },
    })
  );
  // Sentry diagnostics (no secrets in responses): status is safe everywhere;
  // the test sender only exists outside production to avoid event spam.
  app.get("/api/debug/sentry-status", (_req, res) => {
    res.json({ active: isServerSentryActive() });
  });
  if (process.env.NODE_ENV !== "production") {
    app.get("/api/debug/sentry-test", async (_req, res) => {
      const active = isServerSentryActive();
      if (active) {
        captureServerError(new Error("Sentry server test event"), { source: "debug-endpoint" });
        await flushServerSentry();
      }
      res.json({ active, sent: active });
    });
    app.get("/api/debug/sentry-throw", () => {
      throw new Error("Sentry server middleware test throw");
    });
  }
  // Error-reporting middleware sits after every route so forwarded errors are
  // captured by Sentry (when configured) before the final handlers respond.
  app.use(markErrorReported);
  app.use(sentryErrorMiddleware);
  // EXPLORE-clean-slugs: a retired /explore address 301s to the company's current one before the SPA answers.
  registerCompanySlugRedirects(app);
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    // API catch-all: unmatched /api/* paths return JSON 404 instead of SPA HTML
    app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
    await setupVite(app, server);
  } else {
    // API catch-all: unmatched /api/* paths return JSON 404 instead of SPA HTML
    app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
  // PUSH-backend: one startup drain plus the 30-second durable-outbox poll; inert while off.
  startPushDispatchLoop();
  // PRIVACY-erasure-recovery: bounded expiry-purge/recovery tick at least once a minute, even while completion is off.
  if (process.env.NODE_ENV === "production" && process.env.DATABASE_URL) startPrivacyErasureRecoveryLoop();
}

startServer().catch(console.error);
