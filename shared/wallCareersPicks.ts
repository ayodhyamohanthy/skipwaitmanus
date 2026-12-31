// WALL-refer-from-careers (D-568): the strict contracts between the referrer's
// goal setup/home and the server. A referrer lists open catalog jobs from their
// own verified employer, ticks the ones they will refer for, and each tick is a
// D-022 wall post linked to that catalog job. No owner identity is part of any
// response; the cap and idempotency rules are server-enforced.
import { z } from "zod";
import { publicOpportunityPostSchema } from "./companyOpportunities";
import { opportunityAskRulesSchema } from "./opportunityAskRules";

export const WALL_CAREERS_PICKS_PATH = "/api/wall/careers-jobs";
export const wallCareersPicksTickPath = (jobId: number) => `${WALL_CAREERS_PICKS_PATH}/${jobId}/tick`;
export const wallCareersPicksUntickPath = (jobId: number) => `${WALL_CAREERS_PICKS_PATH}/${jobId}/untick`;

/** At most this many live posts (of any kind) may be open for one referrer at once. */
export const WALL_MAX_OPEN_POSTS = 25;

export const WALL_POLICY_ANSWERS = ["yes", "unsure", "no"] as const;
export const wallPolicyAnswerSchema = z.enum(WALL_POLICY_ANSWERS);
export type WallPolicyAnswer = z.infer<typeof wallPolicyAnswerSchema>;

export const WALL_CAREERS_PICKS_ERROR_CODES = {
  signInRequired: "sign_in_required",
  verifyRequired: "verify_required",
  workEmailCodeRequired: "work_email_code_required",
  forbiddenOrigin: "forbidden_origin",
  employerPolicyNo: "employer_policy_no",
  notYourCompanyJob: "not_your_company_job",
  jobNotFound: "job_not_found",
  jobClosed: "job_closed",
  jobUnavailable: "job_unavailable",
  openPostCap: "open_post_cap",
  invalidRequest: "invalid_request",
  invalidJob: "invalid_job",
  rateLimited: "rate_limited",
  temporarilyUnavailable: "temporarily_unavailable",
} as const;
export type WallCareersPicksErrorCode = (typeof WALL_CAREERS_PICKS_ERROR_CODES)[keyof typeof WALL_CAREERS_PICKS_ERROR_CODES];

/**
 * AGENT-ACT-wall-careers-picks (D-443 (2)): the exact sentences the person's
 * `/api/wall/careers-jobs*` routes answer, shared so the agent routes carry the
 * same words for the same outcomes.
 */
export const WALL_CAREERS_PICKS_ERROR_MESSAGES = {
  invalidRequest: "Use only a role search and a location.",
  invalidJob: "That role reference is not valid.",
  invalidTickBody: "Choose your employer-policy answer and try again.",
  employerPolicyNo: "Your employer's policy comes first. Nothing was posted.",
  notYourCompanyJob: "You can only choose roles at your verified company.",
  notYourCompanyJobUntick: "You can only change roles at your verified company.",
  jobNotFound: "This role is no longer available.",
  jobClosed: "This role has closed and can't be posted.",
  jobUnavailable: "This role is not available from your company's verified careers source.",
  openPostCap: `You can keep ${WALL_MAX_OPEN_POSTS} open posts at once. Untick one to add another.`,
  listUnavailable: "We could not load your company's roles right now. Try again.",
  tickUnavailable: "We could not save that role right now. Try again.",
  untickUnavailable: "We could not update that role right now. Try again.",
  rateLimited: "Too many changes. Wait a minute and try again.",
} as const;

const httpsUrl = z.string().url().max(2048).refine(value => value.startsWith("https://"), { message: "A posting link must use HTTPS" });
const workModeSchema = z.enum(["onsite", "hybrid", "remote", "unknown"]);

export const wallCareersJobSchema = z
  .object({
    id: z.number().int().positive(),
    title: z.string().trim().min(1).max(300),
    rawLocation: z.string().max(300).nullable(),
    locations: z.array(z.string().trim().min(1).max(120)),
    workMode: workModeSchema,
    department: z.string().max(200).nullable(),
    jobFunction: z.string().max(60).nullable(),
    level: z.number().int().min(1).max(10),
    applyUrl: httpsUrl,
    snippet: z.string().max(400),
    publishedAt: z.iso.datetime().nullable(),
    picked: z.boolean(),
    opportunityId: z.number().int().positive().nullable(),
    postExpiresAt: z.iso.datetime().nullable(),
  })
  .strict()
  .superRefine((job, ctx) => {
    if (job.picked) {
      if (job.opportunityId === null) ctx.addIssue({ code: "custom", path: ["opportunityId"], message: "A picked job carries its post id" });
      if (job.postExpiresAt === null) ctx.addIssue({ code: "custom", path: ["postExpiresAt"], message: "A picked job carries its post expiry" });
    } else {
      if (job.opportunityId !== null) ctx.addIssue({ code: "custom", path: ["opportunityId"], message: "An unpicked job has no post id" });
      if (job.postExpiresAt !== null) ctx.addIssue({ code: "custom", path: ["postExpiresAt"], message: "An unpicked job has no post expiry" });
    }
  });
export type WallCareersJob = z.infer<typeof wallCareersJobSchema>;

export const wallCareersPicksCompanySchema = z.object({
  slug: z.string().trim().min(1).max(48),
  name: z.string().trim().min(1).max(160),
  domain: z.string().trim().min(1).max(255),
}).strict();

export const wallCareersPicksFacetsSchema = z.object({
  locations: z.record(z.string(), z.number().int().nonnegative()),
}).strict();

export const wallCareersPicksQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default(""),
  location: z.string().trim().max(120).optional().default(""),
}).strict();
export type WallCareersPicksQuery = z.infer<typeof wallCareersPicksQuerySchema>;

export const wallCareersPicksResponseSchema = z.object({
  company: wallCareersPicksCompanySchema.nullable(),
  jobs: z.array(wallCareersJobSchema),
  totalOpenJobs: z.number().int().nonnegative(),
  openPostCount: z.number().int().nonnegative(),
  maxOpenPosts: z.literal(WALL_MAX_OPEN_POSTS),
  facets: wallCareersPicksFacetsSchema,
}).strict();
export type WallCareersPicksResponse = z.infer<typeof wallCareersPicksResponseSchema>;

export const wallCareersPicksTickRequestSchema = z.object({
  policyAnswer: wallPolicyAnswerSchema,
  rules: opportunityAskRulesSchema.optional(),
  showPosterFirstName: z.boolean().optional(),
}).strict();
export type WallCareersPicksTickRequest = z.infer<typeof wallCareersPicksTickRequestSchema>;

export const wallCareersPicksTickResponseSchema = z.object({
  picked: z.literal(true),
  created: z.boolean(),
  reopened: z.boolean(),
  opportunity: publicOpportunityPostSchema,
  openPostCount: z.number().int().nonnegative(),
  maxOpenPosts: z.literal(WALL_MAX_OPEN_POSTS),
}).strict();
export type WallCareersPicksTickResponse = z.infer<typeof wallCareersPicksTickResponseSchema>;

export const wallCareersPicksUntickResponseSchema = z.object({
  picked: z.literal(false),
  closed: z.boolean(),
  opportunityId: z.number().int().positive().nullable(),
  openPostCount: z.number().int().nonnegative(),
  maxOpenPosts: z.literal(WALL_MAX_OPEN_POSTS),
}).strict();
export type WallCareersPicksUntickResponse = z.infer<typeof wallCareersPicksUntickResponseSchema>;
