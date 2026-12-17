// REACH-backend (D-429): the two reach routes.
//   POST /api/search/company-resolution  admits one explicit company selection: same-origin JSON, 60 a minute per
//                                        client, a neutral 202 {ok:true} for recorded, replayed, skipped and
//                                        excluded alike; 400 invalid, 403 origin, 410 expired, 413 large, 429 rate,
//                                        503 infrastructure
//   GET  /api/admin/reach?weekStart=     the founder's private weekly supply report; administrators only, 60 a
//                                        minute per client before identity is resolved
// Both answer 404 before identity, store or provider work while REACH_TELEMETRY_ENABLED is false, and every answer is
// `private, no-store`. No query, company name, identity, IP, witness or action ID is logged; failures are captured
// as closed codes only.
import type { Express, Request, Response } from "express";
import {
  REACH_ACTION_FUTURE_SKEW_MS, REACH_ACTION_MAX_AGE_MS, REACH_SEARCHER_RETENTION_DAYS, REACH_TELEMETRY_ENABLED,
  reachReportQuerySchemaAt, reachReportSchema, reachResolutionInputSchema, reachResolutionReceiptSchema,
  type ReachReport, type ReachResolutionInput,
} from "../shared/reach";
import { utcWeekStartMs } from "../shared/flowBaseline";
import { reachInviteWeeklyReportUnavailable } from "../shared/reachInvites";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { ENV } from "./_core/env";
import type { CompanyDirectorySource } from "./companyDirectorySource";
import { operatorDomains } from "./flowBaseline";
import { loadReachDirectory, measureReachEvidence, rankReachOutreach, reachDirectorySource, resolveReachCompany, type ReachCompanyReference, type ReachDirectory, type ReachOutreach, type ResolvedReachCompany } from "./reachEvidence";
import { buildReachInviteWeeklyReport } from "./reachInvites";
import { ReachInviteStoreError, type ReachInviteStore, type ReachInviteWeekRows } from "./reachInviteStore";
import { defaultReachStore, ReachStoreError, type ReachSearcherWitness, type ReachStore, type ReachWeekRows } from "./reachStore";
import { classifyReachActor, createReachSigner, createReachWitnessIssuer, hasSuppliedSession, reachIdentitySchema, type ReachIdentity, type ReachSigner, type ReachWitnessIssuer } from "./reachTelemetry";
import { retryAfterSecondsUntil, setRetryAfter } from "./retryAfter";
import { captureServerError } from "./sentry";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const RATE_WINDOW_MS = 60_000;
export const REACH_RATE_LIMIT = 60;
const MAX_CLIENTS = 5_000;
export const REACH_MAX_BODY_BYTES = 4_096;
const PRIVATE = "private, no-store";
const ROUTE = "/api/search/company-resolution";
const ADMIN_ROUTE = "/api/admin/reach";

/** The closed failure codes sent to Sentry: never a raw exception, SQL, value or identity. */
export type ReachFailureCode =
  | "reach_signing_unavailable" | "reach_identity_failed" | "reach_store_unavailable" | "reach_store_write_failed"
  | "reach_store_read_failed" | "reach_store_corrupt" | "reach_directory_unavailable" | "reach_evidence_unknown"
  | "reach_report_invalid" | "reach_unexpected"
  | "reach_invite_store_unavailable" | "reach_invite_store_read_failed" | "reach_invite_store_corrupt";

export type ReachRouteDeps = {
  /** Any identity shape; only the fields the actor rule needs are parsed, never stored. */
  resolveIdentity: (req: Request) => Promise<object | undefined>;
  enabled?: () => boolean;
  signingRoot?: () => string;
  store?: () => Promise<ReachStore | undefined>;
  /** The private invitation-arrival store; absent only for callers that do not collect invites (the honest placeholder stays). */
  inviteStore?: () => Promise<ReachInviteStore | undefined>;
  directorySource?: () => Promise<CompanyDirectorySource>;
  operatorDomains?: () => string[];
  now?: () => number;
  capture?: (code: ReachFailureCode, route: string) => void;
};

/** The witness issuer for the two search answers: nothing while collection is off. */
export function defaultReachWitnessIssuer(): ReachWitnessIssuer {
  return createReachWitnessIssuer({ enabled: () => REACH_TELEMETRY_ENABLED, root: () => ENV.cookieSecret });
}

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayTime = (day: string) => Date.parse(`${day}T00:00:00.000Z`);

function addSafely(left: number, right: number): number {
  const sum = left + right;
  if (!Number.isSafeInteger(sum)) throw new RangeError("reach_count_overflow");
  return sum;
}

/** The report payload from one consistent read; the caller parses it strictly before answering. */
export function buildReachReport(input: { now: Date; weekStart: string; rows: ReachWeekRows; outreach: ReachOutreach; inviteRows?: ReachInviteWeekRows }): ReachReport {
  const nowMs = input.now.getTime();
  const startMs = dayTime(input.weekStart);
  const endMs = Math.min(startMs + WEEK_MS, nowMs);
  const weekEndExclusive = new Date(endMs).toISOString();
  const totals = { resolvedSearches: 0, reachableSearches: 0, presentUnavailableSearches: 0, noReferrerSearches: 0, unknownSearches: 0 };
  for (const row of input.rows.companies) {
    totals.resolvedSearches = addSafely(totals.resolvedSearches, row.resolvedSearches);
    totals.reachableSearches = addSafely(totals.reachableSearches, row.reachableSearches);
    totals.presentUnavailableSearches = addSafely(totals.presentUnavailableSearches, row.presentUnavailableSearches);
    totals.noReferrerSearches = addSafely(totals.noReferrerSearches, row.noReferrerSearches);
    totals.unknownSearches = addSafely(totals.unknownSearches, row.unknownSearches);
  }
  const resolved = totals.resolvedSearches;
  const lower = resolved === 0 ? null : totals.reachableSearches / resolved;
  const upper = resolved === 0 ? null : (totals.reachableSearches + totals.unknownSearches) / resolved;
  const collectionStartedAt = input.rows.earliestStartedAt;
  const collectionStartDay = collectionStartedAt?.slice(0, 10);
  const retainedFrom = Math.floor(nowMs / DAY_MS) * DAY_MS - REACH_SEARCHER_RETENTION_DAYS * DAY_MS;
  const dailySignedInSearchers: ReachReport["dailySignedInSearchers"] = [];
  for (let time = startMs; time < endMs && dailySignedInSearchers.length < 7; time += DAY_MS) {
    const dayUtc = utcDay(time);
    const collected = input.rows.collectionDays.find(day => day.dayUtc === dayUtc);
    const epochs = input.rows.searchers.filter(entry => entry.dayUtc === dayUtc);
    let count: number | null = null;
    // A day is countable only when collection ran that day, its witnesses are still retained and one signing key
    // made every hash; otherwise it is unavailable, never zero and never a sum of incompatible hashes.
    if (collected && collected.distinctState === "ok" && time >= retainedFrom && collectionStartDay !== undefined && dayUtc >= collectionStartDay) {
      const only = epochs.length === 1 ? epochs[0] : undefined;
      if (epochs.length === 0) count = 0;
      else if (only && only.hashKeyEpoch === collected.hashKeyEpoch) count = only.count;
    }
    dailySignedInSearchers.push({ dayUtc, count });
  }
  return {
    version: 1,
    generatedAt: input.now.toISOString(),
    weekStart: input.weekStart,
    weekEndExclusive,
    collectionStartedAt,
    ...totals,
    reach: totals.unknownSearches > 0 ? null : lower,
    reachLowerBound: lower,
    reachUpperBound: upper,
    dailySignedInSearchers,
    outreachState: input.outreach.state,
    topCompaniesWithoutReferrers: input.outreach.state === "ok" ? input.outreach.companies : [],
    // D-450 (5): the weekly invitation arrivals from stored coverage and distinct canonical-person arrivals; without
    // an invite store the exact reported week keeps the honest unavailable placeholder with both channels uncovered.
    invitationArrivals: input.inviteRows
      ? buildReachInviteWeeklyReport({ weekStart: input.weekStart, weekEndExclusive, coverage: input.inviteRows.coverage, counts: input.inviteRows.counts })
      : reachInviteWeeklyReportUnavailable({ weekStart: input.weekStart, weekEndExclusive }),
  };
}

function createRateLimiter(now: () => number) {
  const hits = new Map<string, { start: number; count: number }>();
  let calls = 0;
  return (key: string): { allowed: true } | { allowed: false; retryAfter: number } => {
    const at = now();
    if (++calls % 100 === 0 || hits.size > MAX_CLIENTS) {
      hits.forEach((value, client) => { if (at - value.start >= RATE_WINDOW_MS) hits.delete(client); });
      while (hits.size > MAX_CLIENTS) {
        const oldest = hits.keys().next().value;
        if (oldest === undefined) break;
        hits.delete(oldest);
      }
    }
    const hit = hits.get(key);
    if (hit && at - hit.start < RATE_WINDOW_MS && hit.count >= REACH_RATE_LIMIT) return { allowed: false, retryAfter: retryAfterSecondsUntil(hit.start + RATE_WINDOW_MS, at) };
    hits.set(key, !hit || at - hit.start >= RATE_WINDOW_MS ? { start: at, count: 1 } : { ...hit, count: hit.count + 1 });
    return { allowed: true };
  };
}

function bodyBytes(req: Request): number {
  const declared = Number(req.get("content-length") ?? 0);
  let serialized = 0;
  try { serialized = Buffer.byteLength(JSON.stringify(req.body ?? null) ?? ""); } catch { serialized = Number.POSITIVE_INFINITY; }
  return Math.max(Number.isFinite(declared) ? declared : Number.POSITIVE_INFINITY, serialized);
}

const storeCode = (error: Error | object): ReachFailureCode =>
  error instanceof ReachStoreError ? error.code : "reach_unexpected";

export function registerReachRoutes(app: Express, deps: ReachRouteDeps) {
  const enabled = deps.enabled ?? (() => REACH_TELEMETRY_ENABLED);
  const signingRoot = deps.signingRoot ?? (() => ENV.cookieSecret);
  const store = deps.store ?? defaultReachStore;
  const directorySource = deps.directorySource ?? reachDirectorySource;
  const operator = deps.operatorDomains ?? (() => operatorDomains());
  const now = deps.now ?? (() => Date.now());
  const capture = deps.capture ?? ((code: ReachFailureCode, route: string) => captureServerError(new Error(code), { route, code }));
  const limit = createRateLimiter(now);
  /** One per-client budget for each route (60 a minute), spent before any identity, store or directory read. */
  const rateLimited = (req: Request, res: Response, route: string): boolean => {
    const rate = limit(`${route}|${req.ip || "unknown"}`);
    if (rate.allowed) return false;
    setRetryAfter(res, rate.retryAfter);
    res.status(429).json({ error: "Too many requests. Wait a minute and try again." });
    return true;
  };
  const accepted = (res: Response) => res.status(202).json({ ok: true });
  const unavailable = (res: Response, code: ReachFailureCode) => {
    capture(code, ROUTE);
    res.locals.errorReported = true; // The closed code above is the report; the generic 5xx capture stays quiet.
    return res.status(503).json({ error: "We could not record this right now." });
  };

  app.post(ROUTE, async (req, res) => {
    res.set("Cache-Control", PRIVATE);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    // The origin check comes first, so a forged cross-site post never spends a visitor's budget.
    if (!isTrustedAuthPost(req)) return res.status(403).json({ error: "This request must come from SkipWait." });
    if (rateLimited(req, res, ROUTE)) return;
    if (bodyBytes(req) > REACH_MAX_BODY_BYTES) return res.status(413).json({ error: "Request body is too large" });
    const parsed = reachResolutionInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid company resolution" });
    const input: ReachResolutionInput = parsed.data;
    const nowMs = now();
    const actionMs = Date.parse(input.actionAt);
    // Checked before any receipt lookup: a retry past the horizon can never re-admit, even after its receipt is purged.
    if (nowMs - actionMs > REACH_ACTION_MAX_AGE_MS) return res.status(410).json({ error: "This selection is too old to record." });
    if (actionMs - nowMs > REACH_ACTION_FUTURE_SKEW_MS) return res.status(400).json({ error: "Invalid company resolution" });

    let signer: ReachSigner;
    try { signer = createReachSigner(signingRoot()); } catch { return unavailable(res, "reach_signing_unavailable"); }

    // A supplied but unresolved session is excluded, never downgraded to an anonymous measurement.
    const supplied = hasSuppliedSession(req);
    let identity: ReachIdentity | undefined;
    try {
      const raw = await deps.resolveIdentity(req);
      if (raw === undefined) identity = undefined;
      else {
        const checked = reachIdentitySchema.safeParse(raw);
        if (!checked.success) return unavailable(res, "reach_identity_failed");
        identity = checked.data;
      }
    } catch { return unavailable(res, "reach_identity_failed"); }
    const actor = classifyReachActor(identity, supplied, operator());
    if (actor.kind === "excluded") return accepted(res);

    const nowDate = new Date(nowMs);
    let reference: ReachCompanyReference;
    if (input.company.kind === "discovered") {
      const witness = signer.verifyWitness(input.company.witness, input.company.domain, nowDate);
      if (witness === "invalid") return res.status(400).json({ error: "Invalid company resolution" });
      if (witness === "expired") return accepted(res); // A cached pick: skip the measurement, never block or rediscover.
      reference = { kind: "discovered", domain: input.company.domain };
    } else reference = { kind: "directory", slug: input.company.slug };

    let reachStore: ReachStore | undefined;
    try { reachStore = await store(); } catch { reachStore = undefined; }
    if (!reachStore) return unavailable(res, "reach_store_unavailable");
    try {
      if (await reachStore.hasReceipt(input.actionId)) return accepted(res); // Replay: the winner's evidence stands.
    } catch (error) { return unavailable(res, error instanceof Error ? storeCode(error) : "reach_unexpected"); }

    let source: CompanyDirectorySource;
    let resolved: ResolvedReachCompany;
    let directory: ReachDirectory;
    try {
      source = await directorySource();
      directory = await loadReachDirectory(source, operator());
      resolved = resolveReachCompany(directory, reference);
    } catch { return unavailable(res, "reach_directory_unavailable"); }
    if (resolved.kind === "operator" || resolved.kind === "unlisted") return accepted(res);
    const evidence = await measureReachEvidence(source, directory, resolved);
    if (evidence === "unknown") capture("reach_evidence_unknown", ROUTE);

    const effectiveMs = Math.min(actionMs, nowMs);
    const startedAt = new Date(effectiveMs).toISOString();
    const dayUtc = startedAt.slice(0, 10);
    const receipt = reachResolutionReceiptSchema.safeParse({
      actionId: input.actionId, dayUtc, companyKey: resolved.companyKey, evidence,
      expiresAt: new Date(effectiveMs + REACH_ACTION_MAX_AGE_MS).toISOString(),
    });
    if (!receipt.success) return unavailable(res, "reach_unexpected");
    let searcher: ReachSearcherWitness | undefined;
    try {
      searcher = actor.kind === "person" && input.distinctAllowed
        ? { searcherHash: signer.searcherHash(dayUtc, actor.personKey), hashKeyEpoch: signer.keyEpoch }
        : undefined;
    } catch { return unavailable(res, "reach_signing_unavailable"); }
    try {
      await reachStore.admit({ receipt: receipt.data, startedAt, ...(searcher ? { searcher } : {}) });
    } catch (error) { return unavailable(res, error instanceof Error ? storeCode(error) : "reach_unexpected"); }
    return accepted(res);
  });

  app.get(ADMIN_ROUTE, async (req, res) => {
    res.set("Cache-Control", PRIVATE);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    if (rateLimited(req, res, ADMIN_ROUTE)) return;
    const failed = (code: ReachFailureCode) => {
      capture(code, ADMIN_ROUTE);
      res.locals.errorReported = true;
      return res.status(503).json({ error: "The reach report is unavailable right now. Try again in a minute." });
    };
    let raw: object | undefined;
    try { raw = await deps.resolveIdentity(req); } catch { return failed("reach_identity_failed"); }
    if (!raw) return res.status(401).json({ error: "Sign in as an administrator to see this report." });
    const identity = reachIdentitySchema.safeParse(raw);
    if (!identity.success || identity.data.account.role !== "admin") return res.status(403).json({ error: "Only administrators can see this report." });

    const nowMs = now();
    const nowDate = new Date(nowMs);
    const query = reachReportQuerySchemaAt(nowDate).safeParse(req.query);
    if (!query.success) return res.status(400).json({ error: "Choose a UTC Monday from the last 90 days." });
    const weekStart = query.data.weekStart ?? utcDay(utcWeekStartMs(nowMs));
    const startMs = dayTime(weekStart);
    const endMs = Math.min(startMs + WEEK_MS, nowMs);
    // Inclusive days whose start is before the half-open end; an empty week reads no counters at all.
    const lastDay = endMs > startMs ? utcDay(startMs + Math.floor((endMs - 1 - startMs) / DAY_MS) * DAY_MS) : utcDay(startMs - DAY_MS);

    let reachStore: ReachStore | undefined;
    try { reachStore = await store(); } catch { reachStore = undefined; }
    if (!reachStore) return failed("reach_store_unavailable");
    let rows: ReachWeekRows;
    try { rows = await reachStore.readWeek({ firstDay: weekStart, lastDay }); }
    catch (error) { return failed(error instanceof Error ? storeCode(error) : "reach_unexpected"); }

    let inviteRows: ReachInviteWeekRows | undefined;
    if (deps.inviteStore) {
      let inviteStore: ReachInviteStore | undefined;
      try { inviteStore = await deps.inviteStore(); } catch { return failed("reach_invite_store_unavailable"); }
      if (!inviteStore) return failed("reach_invite_store_unavailable");
      try { inviteRows = await inviteStore.readWeek({ weekStart, weekEndExclusive: new Date(endMs).toISOString() }); }
      catch (error) {
        return failed(error instanceof ReachInviteStoreError && error.code === "reach_invite_store_corrupt"
          ? "reach_invite_store_corrupt" : "reach_invite_store_read_failed");
      }
    }

    let outreach: ReachOutreach = { state: "ok", companies: [] };
    if (rows.companies.length) {
      try {
        const source = await directorySource();
        const directory = await loadReachDirectory(source, operator());
        outreach = await rankReachOutreach(source, directory, rows.companies.map(row => ({ companyKey: row.companyKey, resolvedSearches: row.resolvedSearches, noReferrerSearches: row.noReferrerSearches })));
      } catch { outreach = { state: "unavailable" }; }
      if (outreach.state === "unavailable") capture("reach_directory_unavailable", ADMIN_ROUTE);
    }

    let report: ReachReport;
    try { report = buildReachReport({ now: nowDate, weekStart, rows, outreach, ...(inviteRows ? { inviteRows } : {}) }); } catch { return failed("reach_report_invalid"); }
    const checked = reachReportSchema.safeParse(report);
    if (!checked.success) return failed("reach_report_invalid");
    return res.status(200).json(checked.data);
  });
}
