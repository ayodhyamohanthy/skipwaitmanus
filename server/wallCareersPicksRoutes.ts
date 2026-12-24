// WALL-refer-from-careers (D-568 (3), (5)): a verified referrer ticks open jobs
// from their own employer's verified careers sources; each tick creates one
// D-022 wall post linked to the catalog job's posting link. The server owns the
// company check, idempotency per referrer and job, the 25-open-post cap, closed
// job handling and the employer-policy refusal. Posts stay anonymous unless the
// poster chooses a first name, and are 30-day posts (D-022).
import express, { type Express, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { and, eq, inArray } from "drizzle-orm";
import { catalogJobs, companies, companyDomains, companyJobSources, companyOpportunities, users } from "../drizzle/schema";
import { OPPORTUNITY_TTL_MS, isOpportunityExpired, opportunityExpiresAtFrom, type PublicOpportunityPost } from "../shared/companyOpportunities";
import { workEmailCodeRequiredBody } from "../shared/referrerStepUp";
import {
  WALL_CAREERS_PICKS_ERROR_CODES as CODE,
  WALL_CAREERS_PICKS_PATH,
  WALL_MAX_OPEN_POSTS,
  wallCareersPicksQuerySchema,
  wallCareersPicksResponseSchema,
  wallCareersPicksTickRequestSchema,
  wallCareersPicksTickResponseSchema,
  wallCareersPicksUntickResponseSchema,
} from "../shared/wallCareersPicks";
import { isTrustedAuthPost } from "./_core/authPostGuard";
import { resolveListedCompanyDomainFamily, type CompanyDomainFamily } from "./companyDomainRouting";
import { getDb, getVerifiedWorkEmailAccess, toPublicOpportunityPost } from "./db";
import { jobPlaceFacets } from "./jobPlaceFacets";
import { loadJobPlaceResolver } from "./jobPlaces";
import { checkOpportunityAskRules } from "./opportunityAskRulesStore";
import { defaultReferrerSessionGateDeps, referrerSessionPasses, type GateIdentity, type ReferrerSessionGateDeps } from "./referrerSessionGate";
import { captureServerError } from "./sentry";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

type JobRow = {
  id: number; companyId: number; sourceId: number; title: string; rawLocation: string | null; locations: string;
  workMode: "onsite" | "hybrid" | "remote" | "unknown"; department: string | null; jobFunction: string | null;
  level: number; applyUrl: string; snippet: string; publishedAt: Date | string | null; closedAt: Date | string | null;
};

type PostRow = {
  id: number; ownerId: number; companyDomain: string; kind: "hiring_now" | "walk_in"; roleTitle: string;
  targetRoleUrl: string | null; location: string | null; compensation: string | null; walkInAt: Date | string | null;
  walkInEndsAt: Date | string | null; isActive: boolean; showPosterFirstName: boolean;
  expiresAt: Date | string | null; createdAt: Date | string; askRules: unknown; askRulesVersion: string | null;
};
type OwnerRow = { id: number; name: string | null; email: string | null };
type Employer = { id: number; slug: string; name: string; domain: string; family: CompanyDomainFamily };

export type WallCareersPicksRouteDeps = {
  resolveIdentity: (req: Request) => Promise<GateIdentity | undefined>;
  getAccess?: (userId: number) => Promise<{ workEmailDomain: string } | undefined>;
  gate?: ReferrerSessionGateDeps | (() => Promise<ReferrerSessionGateDeps>);
  now?: () => Date;
  recordActivity?: (input: {
    actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string;
    resourceId?: string | number; metadata?: Record<string, string | number | boolean | null | undefined>;
  }) => Promise<void>;
  /** Test overrides only; production uses 60 requests a minute per route. */
  rateWindowMs?: number;
  rateLimitMax?: number;
};

const DAY_MS = 86_400_000;
const MAX_TITLE = 180;
const MAX_LOCATION = 180;

function fail(res: Response, status: number, code: string, error: string) {
  return res.status(status).json({ code, error });
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toIso(value: Date | string | null | undefined): string | null {
  return toDate(value)?.toISOString() ?? null;
}

function parseLocations(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string" && value.trim().length > 0) : [];
  } catch {
    return [];
  }
}

function expiresAtOf(post: Pick<PostRow, "expiresAt" | "createdAt">): Date {
  return toDate(post.expiresAt) ?? new Date((toDate(post.createdAt) ?? new Date(0)).getTime() + OPPORTUNITY_TTL_MS);
}

function isLivePost(post: Pick<PostRow, "isActive" | "expiresAt" | "createdAt">, nowMs: number): boolean {
  return post.isActive && !isOpportunityExpired(expiresAtOf(post), nowMs);
}

function newestPostFirst(a: PostRow, b: PostRow): number {
  const at = toDate(a.createdAt)?.getTime() ?? 0;
  const bt = toDate(b.createdAt)?.getTime() ?? 0;
  return bt - at || b.id - a.id;
}

function newestJobFirst(a: JobRow, b: JobRow): number {
  const at = toDate(a.publishedAt)?.getTime() ?? null;
  const bt = toDate(b.publishedAt)?.getTime() ?? null;
  if (at !== null && bt !== null && at !== bt) return bt - at;
  if (at === null && bt !== null) return 1;
  if (at !== null && bt === null) return -1;
  return b.id - a.id;
}

function jobLocation(job: JobRow): string | null {
  const raw = job.rawLocation?.trim() || parseLocations(job.locations).join(", ");
  return raw ? raw.slice(0, MAX_LOCATION) : null;
}

function roleTitleOf(job: JobRow): string {
  return job.title.trim().slice(0, MAX_TITLE);
}

function publicPostOf(post: PostRow, owner: OwnerRow | null | undefined): PublicOpportunityPost | null {
  // The one existing public projection (server/db.ts): it parses the strict
  // contract and derives the anonymous or chosen-first-name poster, never
  // carrying owner ids or emails.
  return toPublicOpportunityPost({
    id: post.id, companyDomain: post.companyDomain, kind: post.kind, roleTitle: post.roleTitle,
    targetRoleUrl: post.targetRoleUrl, location: post.location, compensation: post.compensation,
    walkInAt: toDate(post.walkInAt), walkInEndsAt: toDate(post.walkInEndsAt),
    createdAt: toDate(post.createdAt) ?? new Date(0), expiresAt: expiresAtOf(post),
    isActive: post.isActive, showPosterFirstName: post.showPosterFirstName,
    ownerName: owner?.name ?? null, ownerEmail: owner?.email ?? null,
  });
}

function parseJobId(raw: unknown): number | null {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

export function registerWallCareersPicksRoutes(app: Express, deps: WallCareersPicksRouteDeps): void {
  const now = deps.now ?? (() => new Date());
  const getAccess = deps.getAccess ?? (async (userId: number) => {
    if (!await getDb()) throw new Error("Wall career picks database unavailable");
    return getVerifiedWorkEmailAccess(userId);
  });
  let gate: Promise<ReferrerSessionGateDeps> | undefined;
  const loadGate = (): Promise<ReferrerSessionGateDeps> => gate ??= (
    typeof deps.gate === "function" ? deps.gate() : deps.gate ? Promise.resolve(deps.gate) : defaultReferrerSessionGateDeps());
  const record = (entry: Parameters<NonNullable<WallCareersPicksRouteDeps["recordActivity"]>>[0]) => {
    void deps.recordActivity?.(entry).catch(() => undefined);
  };

  const windowMs = deps.rateWindowMs ?? 60_000;
  const tooMany = (_req: Request, res: Response) => {
    res.set("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1000))));
    fail(res, 429, CODE.rateLimited, "Too many changes. Wait a minute and try again.");
  };
  const limitOptions = { windowMs, limit: deps.rateLimitMax ?? 60, standardHeaders: "draft-7" as const, legacyHeaders: false, handler: tooMany };
  const listLimit = rateLimit(limitOptions);
  const tickLimit = rateLimit(limitOptions);
  const untickLimit = rateLimit(limitOptions);

  /** Signed-in verified referrer with a work-email-code, passkey or step-up session; null means the response is sent. */
  async function authorize(req: Request, res: Response): Promise<{ userId: number; workEmailDomain: string } | null> {
    let identity: GateIdentity | undefined;
    try {
      identity = await deps.resolveIdentity(req);
    } catch {
      reportUnavailable(res);
      return null;
    }
    if (!identity) {
      fail(res, 401, CODE.signInRequired, "Sign in with your work email to choose roles.");
      return null;
    }
    let access: { workEmailDomain: string } | undefined;
    try {
      access = await getAccess(identity.account.id);
    } catch {
      reportUnavailable(res);
      return null;
    }
    if (!access?.workEmailDomain) {
      fail(res, 403, CODE.verifyRequired, "Verify your work email before choosing roles.");
      return null;
    }
    let passes = false;
    try {
      passes = await referrerSessionPasses(req, identity, await loadGate());
    } catch {
      passes = false;
    }
    if (!passes) {
      res.status(403).json(workEmailCodeRequiredBody());
      return null;
    }
    return { userId: identity.account.id, workEmailDomain: access.workEmailDomain.trim().toLowerCase() };
  }

  function reportUnavailable(res: Response): void {
    console.error("[WallCareersPicks] request failed", { reason: "request_failed" });
    captureServerError(new Error("Wall career picks unavailable"), { area: "wall_careers_picks", reason: "request_failed" });
    res.locals.errorReported = true;
  }

  async function resolveEmployer(db: Db, workEmailDomain: string): Promise<{ family: CompanyDomainFamily; company: Omit<Employer, "family"> | null }> {
    const family = await resolveListedCompanyDomainFamily(db, workEmailDomain);
    const domains = family.domains.length ? [...family.domains] : [family.primaryDomain];
    const rows = await db.select({ id: companies.id, slug: companies.slug, name: companies.name })
      .from(companyDomains)
      .innerJoin(companies, eq(companies.id, companyDomains.companyId))
      .where(and(inArray(companyDomains.domain, domains), eq(companies.status, "listed")))
      .limit(1);
    const row = rows[0];
    return { family, company: row ? { id: row.id, slug: row.slug, name: row.name, domain: family.primaryDomain } : null };
  }

  async function loadCompanyJobs(db: Db, companyId: number): Promise<JobRow[]> {
    return db.select({
      id: catalogJobs.id, companyId: catalogJobs.companyId, sourceId: catalogJobs.sourceId, title: catalogJobs.title,
      rawLocation: catalogJobs.rawLocation, locations: catalogJobs.locations, workMode: catalogJobs.workMode,
      department: catalogJobs.department, jobFunction: catalogJobs.jobFunction, level: catalogJobs.level,
      applyUrl: catalogJobs.applyUrl, snippet: catalogJobs.snippet, publishedAt: catalogJobs.publishedAt, closedAt: catalogJobs.closedAt,
    }).from(catalogJobs)
      .innerJoin(companyJobSources, eq(companyJobSources.id, catalogJobs.sourceId))
      .where(and(eq(catalogJobs.companyId, companyId), eq(companyJobSources.companyId, companyId), eq(companyJobSources.status, "verified")));
  }

  async function loadPosts(db: Db, userId: number): Promise<PostRow[]> {
    return db.select({
      id: companyOpportunities.id, ownerId: companyOpportunities.ownerId, companyDomain: companyOpportunities.companyDomain,
      kind: companyOpportunities.kind, roleTitle: companyOpportunities.roleTitle, targetRoleUrl: companyOpportunities.targetRoleUrl,
      location: companyOpportunities.location, compensation: companyOpportunities.compensation, walkInAt: companyOpportunities.walkInAt,
      walkInEndsAt: companyOpportunities.walkInEndsAt, isActive: companyOpportunities.isActive,
      showPosterFirstName: companyOpportunities.showPosterFirstName, expiresAt: companyOpportunities.expiresAt,
      createdAt: companyOpportunities.createdAt, askRules: companyOpportunities.askRules, askRulesVersion: companyOpportunities.askRulesVersion,
    }).from(companyOpportunities).where(eq(companyOpportunities.ownerId, userId));
  }

  app.get(WALL_CAREERS_PICKS_PATH, listLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const auth = await authorize(req, res);
    if (!auth) return;
    const parsedQuery = wallCareersPicksQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) return fail(res, 400, CODE.invalidRequest, "Use only a role search and a location.");
    try {
      const db = await getDb();
      if (!db) throw new Error("database unavailable");
      const at = now();
      const nowMs = at.getTime();
      const employer = await resolveEmployer(db, auth.workEmailDomain);
      let posts = await loadPosts(db, auth.userId);
      let company: { slug: string; name: string; domain: string } | null = null;
      let jobs: ReturnType<typeof toWallJob>[] = [];
      let totalOpenJobs = 0;
      let locationFacets: Record<string, number> = {};
      if (employer.company) {
        company = { slug: employer.company.slug, name: employer.company.name, domain: employer.company.domain };
        const allJobs = await loadCompanyJobs(db, employer.company.id);
        const closedUrls = new Set(allJobs.filter(job => job.closedAt !== null).map(job => job.applyUrl));
        const staleIds = posts.filter(post => post.isActive && post.targetRoleUrl !== null && closedUrls.has(post.targetRoleUrl)).map(post => post.id);
        if (staleIds.length > 0) {
          // A closed catalog job closes its posts on the next read/write of this
          // referrer's picks, so a closed posting never stays live on the wall.
          await db.update(companyOpportunities).set({ isActive: false })
            .where(and(eq(companyOpportunities.ownerId, auth.userId), inArray(companyOpportunities.id, staleIds)));
          const stale = new Set(staleIds);
          posts = posts.map(post => stale.has(post.id) ? { ...post, isActive: false } : post);
        }
        const openJobs = allJobs.filter(job => job.closedAt === null).sort(newestJobFirst);
        totalOpenJobs = openJobs.length;
        const q = parsedQuery.data.q.toLowerCase();
        const queried = q ? openJobs.filter(job => job.title.toLowerCase().includes(q) || job.snippet.toLowerCase().includes(q)) : openJobs;
        const places = await loadJobPlaceResolver();
        const matchesLocation = parsedQuery.data.location ? places.matcher(parsedQuery.data.location) : null;
        const filtered = matchesLocation
          ? queried.filter(job => matchesLocation(parseLocations(job.locations), job.workMode))
          : queried;
        locationFacets = jobPlaceFacets(queried.map(job => ({ locations: parseLocations(job.locations), workMode: job.workMode, count: 1 })), places);
        const postsByUrl = new Map<string, PostRow[]>();
        for (const post of posts) {
          if (!post.targetRoleUrl) continue;
          const list = postsByUrl.get(post.targetRoleUrl) ?? [];
          list.push(post);
          postsByUrl.set(post.targetRoleUrl, list);
        }
        jobs = filtered.map(job => toWallJob(job, (postsByUrl.get(job.applyUrl) ?? []).sort(newestPostFirst), nowMs));
      }
      const openPostCount = posts.filter(post => isLivePost(post, nowMs)).length;
      const body = wallCareersPicksResponseSchema.parse({
        company, jobs, totalOpenJobs, openPostCount, maxOpenPosts: WALL_MAX_OPEN_POSTS, facets: { locations: locationFacets },
      });
      return res.json(body);
    } catch (error) {
      captureServerError(error, { area: "wall_careers_picks", route: "GET /api/wall/careers-jobs" });
      return fail(res, 503, CODE.temporarilyUnavailable, "We could not load your company's roles right now. Try again.");
    }
  });

  app.post(`${WALL_CAREERS_PICKS_PATH}/:jobId/tick`, tickLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!isTrustedAuthPost(req)) return fail(res, 403, CODE.forbiddenOrigin, "Use SkipWait to choose the roles you refer for.");
    const auth = await authorize(req, res);
    if (!auth) return;
    const jobId = parseJobId(req.params.jobId);
    if (!jobId) return fail(res, 400, CODE.invalidJob, "That role reference is not valid.");
    const parsed = wallCareersPicksTickRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return fail(res, 400, CODE.invalidRequest, parsed.error.issues[0]?.message ?? "Choose your employer-policy answer and try again.");
    }
    if (parsed.data.policyAnswer === "no") {
      record({ actorUserId: auth.userId, action: "wall_careers_picks.tick_denied", outcome: "denied", resourceType: "catalog_job", resourceId: jobId, metadata: { reason: "employer_policy_no" } });
      return fail(res, 403, CODE.employerPolicyNo, "Your employer's policy comes first. Nothing was posted.");
    }
    const rulesCheck = checkOpportunityAskRules(parsed.data.rules);
    if (!rulesCheck.ok) return fail(res, 400, CODE.invalidRequest, rulesCheck.message);
    try {
      const db = await getDb();
      if (!db) throw new Error("database unavailable");
      const employer = await resolveEmployer(db, auth.workEmailDomain);
      const at = now();
      const nowMs = at.getTime();
      type TickOutcome =
        | { kind: "job_not_found" } | { kind: "not_your_company_job" } | { kind: "job_closed" } | { kind: "job_unavailable" }
        | { kind: "cap_reached"; openPostCount: number }
        | { kind: "created" | "existing" | "reopened"; post: PostRow; owner: OwnerRow | null; openPostCount: number };
      const outcome = await db.transaction(async (tx): Promise<TickOutcome> => {
        // Lock the referrer row so two ticks for the same person cannot race the
        // 25-open-post cap or create two rows for one catalog job.
        const ownerRows = await tx.select({ id: users.id, name: users.name, email: users.email })
          .from(users).where(eq(users.id, auth.userId)).limit(1).for("update");
        const owner = ownerRows[0] ?? null;
        const jobRows = await tx.select({
          id: catalogJobs.id, companyId: catalogJobs.companyId, sourceId: catalogJobs.sourceId, title: catalogJobs.title,
          rawLocation: catalogJobs.rawLocation, locations: catalogJobs.locations, workMode: catalogJobs.workMode,
          department: catalogJobs.department, jobFunction: catalogJobs.jobFunction, level: catalogJobs.level,
          applyUrl: catalogJobs.applyUrl, snippet: catalogJobs.snippet, publishedAt: catalogJobs.publishedAt, closedAt: catalogJobs.closedAt,
          sourceStatus: companyJobSources.status, sourceCompanyId: companyJobSources.companyId,
        }).from(catalogJobs)
          .innerJoin(companyJobSources, eq(companyJobSources.id, catalogJobs.sourceId))
          .where(eq(catalogJobs.id, jobId)).limit(1).for("update");
        const job = jobRows[0];
        if (!job) return { kind: "job_not_found" };
        if (!employer.company || job.companyId !== employer.company.id || job.sourceCompanyId !== employer.company.id) {
          return { kind: "not_your_company_job" };
        }
        const existingPosts = await tx.select({
          id: companyOpportunities.id, ownerId: companyOpportunities.ownerId, companyDomain: companyOpportunities.companyDomain,
          kind: companyOpportunities.kind, roleTitle: companyOpportunities.roleTitle, targetRoleUrl: companyOpportunities.targetRoleUrl,
          location: companyOpportunities.location, compensation: companyOpportunities.compensation, walkInAt: companyOpportunities.walkInAt,
          walkInEndsAt: companyOpportunities.walkInEndsAt, isActive: companyOpportunities.isActive,
          showPosterFirstName: companyOpportunities.showPosterFirstName, expiresAt: companyOpportunities.expiresAt,
          createdAt: companyOpportunities.createdAt, askRules: companyOpportunities.askRules, askRulesVersion: companyOpportunities.askRulesVersion,
        }).from(companyOpportunities).where(eq(companyOpportunities.ownerId, auth.userId));
        const matching = existingPosts.filter(post => post.targetRoleUrl === job.applyUrl).sort(newestPostFirst);
        if (job.closedAt !== null) {
          const toClose = matching.filter(post => post.isActive).map(post => post.id);
          if (toClose.length > 0) {
            await tx.update(companyOpportunities).set({ isActive: false })
              .where(and(eq(companyOpportunities.ownerId, auth.userId), inArray(companyOpportunities.id, toClose)));
          }
          return { kind: "job_closed" };
        }
        if (job.sourceStatus !== "verified") return { kind: "job_unavailable" };
        const livePosts = existingPosts.filter(post => isLivePost(post, nowMs));
        const liveMatching = matching.filter(post => isLivePost(post, nowMs));
        const primaryLive = liveMatching[0];
        if (primaryLive) {
          const duplicateIds = liveMatching.slice(1).map(post => post.id);
          if (duplicateIds.length > 0) {
            await tx.update(companyOpportunities).set({ isActive: false })
              .where(and(eq(companyOpportunities.ownerId, auth.userId), inArray(companyOpportunities.id, duplicateIds)));
            return { kind: "existing", post: primaryLive, owner, openPostCount: livePosts.length - duplicateIds.length };
          }
          return { kind: "existing", post: primaryLive, owner, openPostCount: livePosts.length };
        }
        if (livePosts.length >= WALL_MAX_OPEN_POSTS) return { kind: "cap_reached", openPostCount: livePosts.length };
        const storedRules = rulesCheck.rulesVersion ? { askRules: rulesCheck.rules, askRulesVersion: rulesCheck.rulesVersion } : {};
        const existingRow = matching[0];
        if (existingRow) {
          const reopened = {
            companyDomain: employer.family.primaryDomain, kind: "hiring_now" as const, roleTitle: roleTitleOf(job),
            targetRoleUrl: job.applyUrl, location: jobLocation(job), compensation: null, walkInAt: null, walkInEndsAt: null,
            isActive: true,
            ...(parsed.data.showPosterFirstName === undefined ? {} : { showPosterFirstName: parsed.data.showPosterFirstName === true }),
            expiresAt: opportunityExpiresAtFrom(at), ...storedRules,
          };
          await tx.update(companyOpportunities).set(reopened)
            .where(and(eq(companyOpportunities.id, existingRow.id), eq(companyOpportunities.ownerId, auth.userId)));
          const duplicateIds = matching.filter(post => post.id !== existingRow.id && post.isActive).map(post => post.id);
          if (duplicateIds.length > 0) {
            await tx.update(companyOpportunities).set({ isActive: false })
              .where(and(eq(companyOpportunities.ownerId, auth.userId), inArray(companyOpportunities.id, duplicateIds)));
          }
          const post: PostRow = { ...existingRow, ...reopened };
          return { kind: "reopened", post, owner, openPostCount: livePosts.length + 1 };
        }
        const values = {
          ownerId: auth.userId, companyDomain: employer.family.primaryDomain, kind: "hiring_now" as const,
          roleTitle: roleTitleOf(job), targetRoleUrl: job.applyUrl, location: jobLocation(job), compensation: null,
          walkInAt: null, walkInEndsAt: null, isActive: true, showPosterFirstName: parsed.data.showPosterFirstName === true,
          expiresAt: opportunityExpiresAtFrom(at), createdAt: at, ...storedRules,
        };
        const inserted = await tx.insert(companyOpportunities).values(values);
        const id = Number((inserted as Array<{ insertId?: number }>)[0]?.insertId ?? 0);
        if (!Number.isInteger(id) || id <= 0) throw new Error("opportunity insert returned no id");
        const post: PostRow = { id, ...values, askRules: storedRules.askRules ?? null, askRulesVersion: storedRules.askRulesVersion ?? null };
        return { kind: "created", post, owner, openPostCount: livePosts.length + 1 };
      });

      if (outcome.kind === "job_not_found") return fail(res, 404, CODE.jobNotFound, "This role is no longer available.");
      if (outcome.kind === "not_your_company_job") return fail(res, 403, CODE.notYourCompanyJob, "You can only choose roles at your verified company.");
      if (outcome.kind === "job_closed") return fail(res, 409, CODE.jobClosed, "This role has closed and can't be posted.");
      if (outcome.kind === "job_unavailable") return fail(res, 409, CODE.jobUnavailable, "This role is not available from your company's verified careers source.");
      if (outcome.kind === "cap_reached") return fail(res, 409, CODE.openPostCap, `You can keep ${WALL_MAX_OPEN_POSTS} open posts at once. Untick one to add another.`);
      const publicPost = publicPostOf(outcome.post, outcome.owner);
      if (!publicPost) throw new Error("opportunity post projection failed");
      const created = outcome.kind === "created";
      const reopened = outcome.kind === "reopened";
      record({
        actorUserId: auth.userId, action: created ? "wall_careers_picks.ticked" : reopened ? "wall_careers_picks.reopened" : "wall_careers_picks.tick_replayed",
        outcome: "success", resourceType: "opportunity", resourceId: jobId,
        metadata: { opportunityId: publicPost.id, openPostCount: outcome.openPostCount, policyAnswer: parsed.data.policyAnswer, ruleCount: rulesCheck.rules.length },
      });
      res.status(created ? 201 : 200).json(wallCareersPicksTickResponseSchema.parse({
        picked: true, created, reopened, opportunity: publicPost, openPostCount: outcome.openPostCount, maxOpenPosts: WALL_MAX_OPEN_POSTS,
      }));
    } catch (error) {
      captureServerError(error, { area: "wall_careers_picks", route: "POST /api/wall/careers-jobs/:jobId/tick" });
      return fail(res, 503, CODE.temporarilyUnavailable, "We could not save that role right now. Try again.");
    }
  });

  app.post(`${WALL_CAREERS_PICKS_PATH}/:jobId/untick`, untickLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!isTrustedAuthPost(req)) return fail(res, 403, CODE.forbiddenOrigin, "Use SkipWait to choose the roles you refer for.");
    const auth = await authorize(req, res);
    if (!auth) return;
    const jobId = parseJobId(req.params.jobId);
    if (!jobId) return fail(res, 400, CODE.invalidJob, "That role reference is not valid.");
    try {
      const db = await getDb();
      if (!db) throw new Error("database unavailable");
      const employer = await resolveEmployer(db, auth.workEmailDomain);
      const at = now();
      const nowMs = at.getTime();
      type UntickOutcome = { kind: "job_not_found" } | { kind: "not_your_company_job" } | { kind: "done"; closed: boolean; opportunityId: number | null; openPostCount: number };
      const outcome = await db.transaction(async (tx): Promise<UntickOutcome> => {
        await tx.select({ id: users.id }).from(users).where(eq(users.id, auth.userId)).limit(1).for("update");
        const jobRows = await tx.select({ id: catalogJobs.id, companyId: catalogJobs.companyId, applyUrl: catalogJobs.applyUrl })
          .from(catalogJobs).where(eq(catalogJobs.id, jobId)).limit(1).for("update");
        const job = jobRows[0];
        if (!job) return { kind: "job_not_found" };
        if (!employer.company || job.companyId !== employer.company.id) return { kind: "not_your_company_job" };
        const existingPosts = await tx.select({
          id: companyOpportunities.id, ownerId: companyOpportunities.ownerId, companyDomain: companyOpportunities.companyDomain,
          kind: companyOpportunities.kind, roleTitle: companyOpportunities.roleTitle, targetRoleUrl: companyOpportunities.targetRoleUrl,
          location: companyOpportunities.location, compensation: companyOpportunities.compensation, walkInAt: companyOpportunities.walkInAt,
          walkInEndsAt: companyOpportunities.walkInEndsAt, isActive: companyOpportunities.isActive,
          showPosterFirstName: companyOpportunities.showPosterFirstName, expiresAt: companyOpportunities.expiresAt,
          createdAt: companyOpportunities.createdAt, askRules: companyOpportunities.askRules, askRulesVersion: companyOpportunities.askRulesVersion,
        }).from(companyOpportunities).where(eq(companyOpportunities.ownerId, auth.userId));
        const matching = existingPosts.filter(post => post.targetRoleUrl === job.applyUrl).sort(newestPostFirst);
        const activeIds = matching.filter(post => post.isActive).map(post => post.id);
        if (activeIds.length > 0) {
          await tx.update(companyOpportunities).set({ isActive: false })
            .where(and(eq(companyOpportunities.ownerId, auth.userId), inArray(companyOpportunities.id, activeIds)));
        }
        const activeSet = new Set(activeIds);
        const openPostCount = existingPosts.filter(post => !activeSet.has(post.id) && isLivePost(post, nowMs)).length;
        return { kind: "done", closed: activeIds.length > 0, opportunityId: matching[0]?.id ?? null, openPostCount };
      });
      if (outcome.kind === "job_not_found") return fail(res, 404, CODE.jobNotFound, "This role is no longer available.");
      if (outcome.kind === "not_your_company_job") return fail(res, 403, CODE.notYourCompanyJob, "You can only change roles at your verified company.");
      record({ actorUserId: auth.userId, action: "wall_careers_picks.unticked", outcome: "success", resourceType: "opportunity", resourceId: jobId, metadata: { closed: outcome.closed, opportunityId: outcome.opportunityId } });
      res.json(wallCareersPicksUntickResponseSchema.parse({
        picked: false, closed: outcome.closed, opportunityId: outcome.opportunityId,
        openPostCount: outcome.openPostCount, maxOpenPosts: WALL_MAX_OPEN_POSTS,
      }));
    } catch (error) {
      captureServerError(error, { area: "wall_careers_picks", route: "POST /api/wall/careers-jobs/:jobId/untick" });
      return fail(res, 503, CODE.temporarilyUnavailable, "We could not update that role right now. Try again.");
    }
  });
}

function toWallJob(job: JobRow, posts: PostRow[], nowMs: number) {
  const livePost = posts.find(post => isLivePost(post, nowMs));
  return {
    id: job.id, title: job.title, rawLocation: job.rawLocation ?? null, locations: parseLocations(job.locations),
    workMode: job.workMode, department: job.department ?? null, jobFunction: job.jobFunction ?? null, level: job.level,
    applyUrl: job.applyUrl, snippet: job.snippet, publishedAt: toIso(job.publishedAt),
    picked: Boolean(livePost), opportunityId: livePost ? livePost.id : null,
    postExpiresAt: livePost ? expiresAtOf(livePost).toISOString() : null,
  };
}
