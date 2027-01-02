// Ops REST contracts (D-048-p3-admin-ops): the same paths, methods, headers,
// bodies and error copy as the five kit pages they sit behind
// (D-048-admin.md §4.1 - the reskin changes presentation only), parsed at the
// edge. Rows that do not match their schema are dropped the way
// adminApi.ts `loadEnrollments` already drops them, so a malformed row never
// renders as undefined; a failed or absent list still reads as empty, exactly
// as the kit page reads it.
import { z } from "zod";
import { ADMIN_COMPANY_REFERRAL_DEMAND_PATH, adminCompanyReferralDemandResponseSchema } from "@shared/companyReferralDemand";
import { activationFunnelSchema } from "@shared/activationFunnel";
import { flowBaselineSchema } from "@shared/flowBaseline";
import { signupAttributionSplitSchema, type SignupAttributionSplit } from "@shared/signupAttribution";
import { ADMIN_ACCESS_MESSAGE, AdminAccessError, bandedRevenueSchema, employerRevenueSchema, type BandedRevenue, type EmployerRevenue } from "@/components/admin/adminApi";
import { readApiJson } from "@/lib/apiResponse";

export type TokenSource = () => Promise<string | null | undefined>;

export const ACTIVITY_FALLBACK = "We could not load operational activity";
export const FLOW_HEALTH_FALLBACK = "We could not load referral flow health";
export const REVENUE_FALLBACK = "We could not load revenue";
export const SCHEMA_STATUS_FALLBACK = "We could not load the schema reconcile status";
export const SCHEMA_RUN_FALLBACK = "We could not run the schema reconcile";
export const PARTNERS_FALLBACK = "We could not load partner modules";
export const SPONSORSHIPS_FALLBACK = "We could not load sponsorships";
export const CREATE_MODULE_FALLBACK = "We could not create the partner module";

const bearer = async (getToken?: TokenSource): Promise<Record<string, string>> => {
  const token = await getToken?.();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

async function readPayload(response: Response, fallback: string): Promise<Record<string, unknown>> {
  return readApiJson<Record<string, unknown>>(response, fallback);
}

/** Throws the server's own message when the kit page would; empty when it would show none. */
function errorFrom(payload: Record<string, unknown>, fallback: string): string {
  return typeof payload.error === "string" && payload.error ? payload.error : fallback;
}

function rows<T>(source: unknown, schema: z.ZodType<T>): T[] {
  if (!Array.isArray(source)) return [];
  return source.flatMap(item => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

// ---------- /admin/activity ----------

export const activityEventSchema = z.object({
  id: z.number(),
  action: z.string(),
  outcome: z.enum(["success", "failure", "denied"]),
  resourceType: z.string().nullish(),
  resourceId: z.string().nullish(),
  companyDomain: z.string().nullish(),
  metadata: z.string().nullish(),
  createdAt: z.union([z.string(), z.date()]),
  actorUserId: z.number().nullish(),
  actorName: z.string().nullish(),
  actorEmail: z.string().nullish(),
});
export type ActivityEvent = z.infer<typeof activityEventSchema>;

/** ADMIN-activity-log (D-393): the filters the page sends; blank values are left out. */
export type ActivityQuery = { query?: string; outcome?: string; person?: string; family?: string; from?: string; to?: string };
export type ActivityPage = { events: ActivityEvent[]; nextBefore: number | null };
export const ACTIVITY_EXPORT_FALLBACK = "We could not export operational activity";
export const PERSON_REQUESTS_FALLBACK = "We could not load this person's referral requests";

export function activityParams(filter: ActivityQuery, extra: Record<string, string> = {}): URLSearchParams {
  const params = new URLSearchParams(extra);
  for (const key of ["query", "outcome", "person", "family", "from", "to"] as const) {
    const value = filter[key]?.trim();
    if (value) params.set(key, value);
  }
  return params;
}

export async function loadActivity(getToken: TokenSource, filter: ActivityQuery, before?: number): Promise<ActivityPage> {
  const params = activityParams(filter, { limit: "250" });
  if (before) params.set("before", String(before));
  const response = await fetch(`/api/admin/activity?${params.toString()}`, { headers: await bearer(getToken), credentials: "include" });
  const payload = await readPayload(response, ACTIVITY_FALLBACK);
  if (!response.ok) throw new Error(errorFrom(payload, ACTIVITY_FALLBACK));
  return { events: rows(payload.events, activityEventSchema), nextBefore: typeof payload.nextBefore === "number" ? payload.nextBefore : null };
}

/** The filtered range as a CSV file (the server caps it at 5,000 rows). */
export async function exportActivity(getToken: TokenSource, filter: ActivityQuery): Promise<Blob> {
  const response = await fetch(`/api/admin/activity/export?${activityParams(filter).toString()}`, { headers: await bearer(getToken), credentials: "include" });
  if (!response.ok) throw new Error(errorFrom(await readPayload(response, ACTIVITY_EXPORT_FALLBACK), ACTIVITY_EXPORT_FALLBACK));
  return response.blob();
}

export const requestTransitionSchema = z.object({
  id: z.number(),
  referralRequestId: z.number(),
  action: z.string(),
  fromStatus: z.string(),
  resultingStatus: z.string(),
  actorUserId: z.number().nullish(),
  role: z.enum(["seeker", "referrer", "actor"]),
  createdAt: z.union([z.string(), z.date()]),
});
export type RequestTransition = z.infer<typeof requestTransitionSchema>;

export async function loadPersonRequests(getToken: TokenSource, person: string): Promise<RequestTransition[]> {
  const response = await fetch(`/api/admin/activity/requests?${new URLSearchParams({ person: person.trim() }).toString()}`, { headers: await bearer(getToken), credentials: "include" });
  const payload = await readPayload(response, PERSON_REQUESTS_FALLBACK);
  if (!response.ok) throw new Error(errorFrom(payload, PERSON_REQUESTS_FALLBACK));
  return rows(payload.transitions, requestTransitionSchema);
}

// ---------- /admin/flow-health ----------

/** D-490 A3: how far people get through the sign-in code step, counted from existing auth events. */
export const signInCodeFunnelSchema = z.object({
  windowDays: z.number().int().positive(),
  sent: z.number().int().nonnegative(),
  resent: z.number().int().nonnegative(),
  verified: z.number().int().nonnegative(),
  peopleSent: z.number().int().nonnegative(),
  peopleFinished: z.number().int().nonnegative(),
  completionPct: z.number().int().min(0).max(100).nullable(),
});
export type SignInCodeFunnel = z.infer<typeof signInCodeFunnelSchema>;

export {
  activationFunnelSchema, activationFunnelStepSchema, activationFunnelVisitCountsSchema,
  type ActivationFunnel, type ActivationFunnelStep, type ActivationFunnelVisitCounts,
} from "@shared/activationFunnel";

export const flowHealthSchema = z.object({
  funnel: z.object({ requestsCreated: z.number(), requestsClaimed: z.number(), decisionsRecorded: z.number(), waitingForCoverage: z.number() }),
  coverageGaps: z.array(z.object({ companyDomain: z.string(), waitingRequests: z.number(), verifiedCoverage: z.number() })).default([]),
  // ADMIN-coverage-gaps-full-list (D-11000000001): the full uncovered list; optional so older answers still parse.
  coverageGapsAll: z.array(z.object({ companyDomain: z.string(), waitingRequests: z.number(), verifiedCoverage: z.number() })).optional(),
  /** D-820: counts over the full uncovered-gap list before the top-12 slice; optional so older API answers still parse. */
  coverageGapsSummary: z.object({ totalCompanies: z.number().int().nonnegative(), shownCompanies: z.number().int().nonnegative() }).optional(),
  instrumentation: z.object({ uploadedDocuments: z.number(), recordedFailures: z.number(), moneyRequestsDetected: z.number().optional(), windowDays: z.number().int().positive().optional() }),
  /** Optional so an older API answer still parses; absent means the funnel was not measured. */
  signInCodes: signInCodeFunnelSchema.nullable().optional(),
  /** Optional so an older API answer still parses; absent or null means the funnel was not measured. */
  activationFunnel: activationFunnelSchema.nullable().optional(),
  /** ADMIN-supply-reward-share (D-457 (3)(c), D-473 (e)): current UTC month's supply-reward sends against paid extra-referral sends. Optional so older answers still parse; absent or null means not measured, never zero. */
  supplyRewardShare: z.object({
    monthKey: z.string(),
    supplyRewardSends: z.number().int().nonnegative(),
    paidExtraSends: z.number().int().nonnegative(),
    ratio: z.number().nonnegative().nullable(),
    exceedsTenPercent: z.boolean(),
  }).nullable().optional(),
});
export type FlowHealth = z.infer<typeof flowHealthSchema>;

export const EMPTY_BANDED_REVENUE: BandedRevenue = { totalsByCurrency: [], byKind: [], byPlan: [] };
export const EMPTY_EMPLOYER_REVENUE: EmployerRevenue = { totalsByCurrency: [], byPack: [], refundedTotalByCurrency: [] };
export const revenueSummarySchema = z.object({
  byProvider: z.array(z.object({ provider: z.string(), currency: z.string(), totalAmount: z.number(), count: z.number() })).default([]),
  totalsByCurrency: z.array(z.object({ currency: z.string(), totalAmount: z.number(), count: z.number() })).default([]),
  refundedTotalByCurrency: z.array(z.object({ currency: z.string(), totalAmount: z.number(), count: z.number() })).default([]),
  /** ADMIN-revenue-banded (D-604): optional in an older API answer; absent reads as no banded revenue. */
  banded: bandedRevenueSchema.default(EMPTY_BANDED_REVENUE),
  /** ADMIN-revenue-employer: optional in an older API answer; absent reads as no employer unlock-credit payments. */
  employer: employerRevenueSchema.default(EMPTY_EMPLOYER_REVENUE),
  recordedAt: z.string().default(""),
});
export type RevenueSummary = z.infer<typeof revenueSummarySchema>;

export type FlowHealthReport = { health: FlowHealth; baseline: z.infer<typeof flowBaselineSchema> | null; revenue: RevenueSummary };

/** The kit page's two parallel GETs; an unparseable baseline reads as unavailable, an unparseable health or revenue answer fails the load. */
export async function loadFlowHealth(getToken: TokenSource): Promise<FlowHealthReport> {
  const headers = await bearer(getToken);
  const [healthResponse, revenueResponse] = await Promise.all([
    fetch("/api/admin/flow-health", { headers, credentials: "include" }),
    fetch("/api/admin/revenue", { headers, credentials: "include" }),
  ]);
  const healthPayload = await readPayload(healthResponse, FLOW_HEALTH_FALLBACK);
  const revenuePayload = await readPayload(revenueResponse, REVENUE_FALLBACK);
  if (!healthResponse.ok) throw new Error(errorFrom(healthPayload, FLOW_HEALTH_FALLBACK));
  if (!revenueResponse.ok) throw new Error(errorFrom(revenuePayload, REVENUE_FALLBACK));
  // ADMIN-flow-health-malformed-zero (D-2210): a 200 answer that fails validation is a failed read, never zeros.
  const health = flowHealthSchema.safeParse(healthPayload.health);
  if (!health.success) throw new Error(FLOW_HEALTH_FALLBACK);
  const baseline = flowBaselineSchema.safeParse(healthPayload.baseline);
  const revenue = revenueSummarySchema.safeParse(revenuePayload.revenue);
  if (!revenue.success) throw new Error(REVENUE_FALLBACK);
  return { health: health.data, baseline: baseline.success ? baseline.data : null, revenue: revenue.data };
}

// ---------- /admin/company-referral-demand (D-1700000) ----------

export const COMPANY_REFERRAL_DEMAND_FALLBACK = "We could not load company referral demand";
export type AdminCompanyReferralDemandResponse = z.infer<typeof adminCompanyReferralDemandResponseSchema>;

/** The D-064 wish-demand ranking: companies people asked about while no verified employee exists. Admin only; aggregate rows only. */
export async function loadCompanyReferralDemand(getToken: TokenSource): Promise<AdminCompanyReferralDemandResponse> {
  const response = await fetch(ADMIN_COMPANY_REFERRAL_DEMAND_PATH, { headers: await bearer(getToken), credentials: "include" });
  const payload = await readPayload(response, COMPANY_REFERRAL_DEMAND_FALLBACK);
  if (!response.ok) throw new Error(errorFrom(payload, COMPANY_REFERRAL_DEMAND_FALLBACK));
  const parsed = adminCompanyReferralDemandResponseSchema.safeParse(payload);
  if (!parsed.success) throw new Error(COMPANY_REFERRAL_DEMAND_FALLBACK);
  return parsed.data;
}

// ---------- /admin/signup-attribution (D-1245) ----------

export const SIGNUP_ATTRIBUTION_FALLBACK = "We could not load signup attribution";
export type SignupAttributionRange = { from: string; to: string };

/** The admin signup attribution split for a YYYY-MM-DD range (`to` exclusive). */
export async function loadSignupAttribution(getToken: TokenSource, range: SignupAttributionRange): Promise<SignupAttributionSplit> {
  const params = new URLSearchParams({ from: range.from, to: range.to });
  const response = await fetch(`/api/admin/signup-attribution?${params.toString()}`, { headers: await bearer(getToken), credentials: "include" });
  const payload = await readPayload(response, SIGNUP_ATTRIBUTION_FALLBACK);
  if (!response.ok) throw new Error(errorFrom(payload, SIGNUP_ATTRIBUTION_FALLBACK));
  const parsed = signupAttributionSplitSchema.safeParse(payload.split);
  if (!parsed.success) throw new Error(SIGNUP_ATTRIBUTION_FALLBACK);
  return parsed.data;
}

// ---------- /admin/schema ----------

export const schemaSnapshotSchema = z.object({
  reconciled: z.boolean(),
  results: z.array(z.object({ statement: z.string(), ok: z.boolean(), error: z.string().optional() })).default([]),
  firstError: z.string().nullable(),
});
export type SchemaSnapshot = z.infer<typeof schemaSnapshotSchema>;

export async function readSchemaReconcile(getToken: TokenSource): Promise<SchemaSnapshot> {
  const response = await fetch("/api/admin/schema/reconcile", { headers: await bearer(getToken), credentials: "include" });
  const payload = await readPayload(response, SCHEMA_STATUS_FALLBACK);
  if (!response.ok) throw new Error(errorFrom(payload, SCHEMA_STATUS_FALLBACK));
  const parsed = schemaSnapshotSchema.safeParse(payload);
  if (!parsed.success) throw new Error(SCHEMA_STATUS_FALLBACK);
  return parsed.data;
}

/** Runs the fixed allowlisted statements - the same POST, no free-form SQL. */
export async function runSchemaReconcile(getToken: TokenSource): Promise<SchemaSnapshot> {
  const response = await fetch("/api/admin/schema/reconcile", { method: "POST", headers: await bearer(getToken), credentials: "include" });
  const payload = await readPayload(response, SCHEMA_RUN_FALLBACK);
  if (!response.ok) throw new Error(errorFrom(payload, SCHEMA_RUN_FALLBACK));
  const parsed = schemaSnapshotSchema.safeParse(payload);
  if (!parsed.success) throw new Error(SCHEMA_RUN_FALLBACK);
  return parsed.data;
}

// ---------- /admin/smoke ----------

export const smokeStatusSchema = z.object({
  enabled: z.boolean().optional(),
  active: z.boolean().optional(),
  role: z.string().optional(),
  csrf: z.string().optional(),
});
export type SmokeStatus = z.infer<typeof smokeStatusSchema>;

/** The kit page sends no bearer here: the fixture is cookie + CSRF gated only. */
export async function readSmokeStatus(): Promise<SmokeStatus> {
  const response = await fetch("/api/admin/smoke/status", { credentials: "include" });
  if (response.status === 404) return {};
  return smokeStatusSchema.parse(await response.json().catch(() => ({})));
}

export async function readSmokeSnapshot(): Promise<Record<string, unknown> | undefined> {
  const response = await fetch("/api/admin/smoke/snapshot", { credentials: "include" });
  return response.ok ? (await response.json().catch(() => undefined)) as Record<string, unknown> : undefined;
}

/** One smoke mutation: CSRF header and body, the kit page's exact failure copy. */
export async function postSmokeAction(path: string, csrf: string, body: Record<string, string>): Promise<void> {
  const response = await fetch(`/api/admin/smoke/${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", "x-csrf-token": csrf || "" },
    body: JSON.stringify({ ...body, csrf }),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(payload.error || `Smoke action failed (${response.status})`);
  }
}

// ---------- /admin/partners ----------

export const partnerModuleSchema = z.object({
  id: z.number(),
  partnerName: z.string(),
  category: z.enum(["interview_prep", "resume_vetting", "skill_assessment", "other"]),
  headline: z.string(),
  description: z.string().nullish(),
  targetRoles: z.string().nullish(),
  ctaLabel: z.string(),
  ctaUrl: z.string(),
  isActive: z.boolean(),
  impressions: z.number(),
  clicks: z.number(),
});
export type PartnerModule = z.infer<typeof partnerModuleSchema>;

export const sponsorshipSchema = z.object({
  id: z.number(),
  companyDomain: z.string(),
  roleTitle: z.string(),
  sponsoredTier: z.string().nullish(),
  sponsoredUntil: z.union([z.string(), z.date()]).nullish(),
});
export type Sponsorship = z.infer<typeof sponsorshipSchema>;

export type PartnerInventory = { modules: PartnerModule[]; sponsorships: Sponsorship[] };

/** The kit page's gate: a 403 on either read denies the whole inventory. */
export async function loadPartnerInventory(getToken: TokenSource): Promise<PartnerInventory> {
  const headers = await bearer(getToken);
  const [partnersResponse, sponsorResponse] = await Promise.all([
    fetch("/api/admin/partners", { headers, credentials: "include" }),
    fetch("/api/admin/sponsorships", { headers, credentials: "include" }),
  ]);
  if (partnersResponse.status === 403 || sponsorResponse.status === 403) throw new AdminAccessError(ADMIN_ACCESS_MESSAGE);
  const partnersPayload = await readPayload(partnersResponse, PARTNERS_FALLBACK);
  const sponsorPayload = await readPayload(sponsorResponse, SPONSORSHIPS_FALLBACK);
  if (!partnersResponse.ok) throw new Error(errorFrom(partnersPayload, PARTNERS_FALLBACK));
  return { modules: rows(partnersPayload.modules, partnerModuleSchema), sponsorships: sponsorResponse.ok ? rows(sponsorPayload.sponsorships, sponsorshipSchema) : [] };
}

export const newPartnerModuleSchema = z.object({
  partnerName: z.string().min(1),
  category: z.enum(["interview_prep", "resume_vetting", "skill_assessment", "other"]),
  headline: z.string().min(1),
  description: z.string(),
  targetRoles: z.string(),
  ctaLabel: z.string().min(1),
  ctaUrl: z.string().min(1),
});
export type NewPartnerModule = z.infer<typeof newPartnerModuleSchema>;

/** The kit form's exact POST body. */
export async function createPartnerModule(getToken: TokenSource, module: NewPartnerModule): Promise<void> {
  const response = await fetch("/api/admin/partners", { method: "POST", headers: { "Content-Type": "application/json", ...(await bearer(getToken)) }, credentials: "include", body: JSON.stringify(module) });
  const payload = await readPayload(response, CREATE_MODULE_FALLBACK);
  if (!response.ok) throw new Error(errorFrom(payload, CREATE_MODULE_FALLBACK));
}

export async function setPartnerModuleActive(getToken: TokenSource, id: number, isActive: boolean): Promise<void> {
  const response = await fetch(`/api/admin/partners/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json", ...(await bearer(getToken)) }, credentials: "include", body: JSON.stringify({ isActive }) });
  if (!response.ok) throw new Error("module update failed");
}

export async function endSponsorship(getToken: TokenSource, id: number): Promise<void> {
  const response = await fetch(`/api/admin/opportunities/${id}/end-sponsorship`, { method: "POST", headers: await bearer(getToken), credentials: "include" });
  if (!response.ok) throw new Error("sponsorship end failed");
}
