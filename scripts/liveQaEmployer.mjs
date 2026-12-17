// QA-final-employer (D-481, packet §2.3): pure contracts, number checks and consent gates for the manual
// Live QA employer mode. The browser runner is scripts/live-qa-employer.mjs.
//
// The mode acts only as the fixed D-393 demo employer (employer@reviewer.skipwait.me) and demo referrer
// (referrer@reviewer.skipwait.me) on https://skipwait.me at 1280 and 390:
// - the employer demo opens /employer, /employer/talent, /employer/billing (view only: never a checkout or
//   payment, D-065) and /employer/opportunities, and every number shown is compared with the API response;
// - an intro request is attempted only up to seeker consent: a locked profile is refused (409), an
//   already-unlocked consented profile may receive the request, and the run stops before any response;
// - the referrer demo publishes a QA-marked walk-in opening on /post-opportunity, verifies it in My openings,
//   on the public wall and on the company page when one exists, then closes it.
// Nothing here logs, prints or persists a secret, email address, payment data or another person's talent
// fields: summaries keep allowlisted booleans, counts, closed codes and the QA fixture title only.
import { z } from "zod";

export const CANONICAL_ORIGIN = "https://skipwait.me";
export const REVIEWER_DOMAIN = "reviewer.skipwait.me";
export const EMPLOYER_EMAIL = `employer@${REVIEWER_DOMAIN}`;
export const REFERRER_EMAIL = `referrer@${REVIEWER_DOMAIN}`;
export const SUMMARY_PATH = "live-qa/employer/summary.json";
export const CAPTURE_DIR = "live-qa/employer";
export const QA_MARKER = "QA-employer";
export const RUN_ID_PATTERN = /^[A-Za-z0-9-]{4,40}$/;
// Mirrors EMPLOYER_UNLOCK_CREDIT_COST in server/db.ts and TALENT_UNLOCK_COST in GoalEmployerTalent.tsx.
export const EMPLOYER_UNLOCK_COST = 5;
// Mirrors the server's list limits for the employer reads (server/db.ts listEmployerOpportunities /
// listEmployerSpendHistory, client LIST_LIMIT).
export const LIST_LIMIT = 50;

export const VIEWPORTS = Object.freeze([
  Object.freeze({ label: "desktop", width: 1280, height: 900 }),
  Object.freeze({ label: "phone", width: 390, height: 844 }),
]);
export const VIEWPORT_LABELS = Object.freeze(VIEWPORTS.map(viewport => viewport.label));
export const PHASES = Object.freeze(["employer", "opening"]);

const timestamp = z.string().refine(value => Number.isFinite(Date.parse(value)), "invalid_timestamp");
const positiveId = z.number().int().positive();
const noStore = headers => String(headers?.["cache-control"] ?? "").split(",").some(value => value.trim().toLowerCase() === "no-store");

export const authMeSchema = z.object({
  id: positiveId,
  email: z.string(),
  role: z.string().nullable().optional(),
});

export const employerAccountSchema = z.object({
  id: positiveId,
  companyName: z.string().min(1),
  billingEmail: z.string(),
  credits: z.number().int().nonnegative(),
  budgetMonthlyUsdCents: z.number().int().nonnegative(),
  approvalStatus: z.enum(["pending", "approved", "rejected", "suspended", "revoked"]).optional(),
  decisionNote: z.string().nullable().optional(),
});
export const employerAccountResponseSchema = z.object({ account: employerAccountSchema.nullable() });

export const talentRowSchema = z.object({
  displayRef: z.string().regex(/^tal_[A-Za-z0-9_-]{20,60}$/),
  headline: z.string().nullable(),
  location: z.string().nullable(),
  skills: z.array(z.string()),
  isUnlocked: z.boolean(),
});
export const talentResponseSchema = z.object({ talent: z.array(talentRowSchema) });

export const spendRowSchema = z.object({
  kind: z.enum(["profile_unlock", "sponsorship", "credit_purchase"]),
  creditsSpent: z.number().int().optional(),
  creditsAdded: z.number().int().optional(),
  displayRef: z.string().optional(),
  tier: z.string().nullable().optional(),
  pack: z.string().nullable().optional(),
  opportunityId: z.number().int().nullable().optional(),
  createdAt: timestamp,
});
export const spendResponseSchema = z.object({ spend: z.array(spendRowSchema) });

export const employerOpportunitySchema = z.object({
  id: positiveId,
  companyDomain: z.string().min(1),
  kind: z.enum(["hiring_now", "walk_in"]),
  roleTitle: z.string().min(1),
  location: z.string().nullable(),
  compensation: z.string().nullable().optional(),
  isActive: z.boolean(),
  sponsoredTier: z.enum(["featured", "spotlight"]).nullable().optional(),
  sponsoredUntil: timestamp.nullable().optional(),
  createdAt: timestamp,
  isSponsored: z.boolean(),
});
export const employerOpportunitiesResponseSchema = z.object({ opportunities: z.array(employerOpportunitySchema) });

const posterSchema = z.object({ kind: z.enum(["anonymous", "firstName"]) }).passthrough();
export const ownerOpportunitySchema = z.object({
  id: positiveId,
  companyDomain: z.string().min(1),
  kind: z.enum(["hiring_now", "walk_in"]),
  roleTitle: z.string().min(1),
  targetRoleUrl: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  compensation: z.string().nullable().optional(),
  walkInAt: timestamp.nullable().optional(),
  walkInEndsAt: timestamp.nullable().optional(),
  postedAt: timestamp,
  expiresAt: timestamp,
  poster: posterSchema.optional(),
  isActive: z.boolean(),
  expired: z.boolean(),
  renewable: z.boolean(),
}).passthrough();
export const myOpportunitiesResponseSchema = z.object({ opportunities: z.array(ownerOpportunitySchema) });

export const publicOpportunitySchema = z.object({
  id: positiveId,
  companyDomain: z.string().min(1),
  kind: z.enum(["hiring_now", "walk_in"]),
  roleTitle: z.string().min(1),
  targetRoleUrl: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  compensation: z.string().nullable().optional(),
  walkInAt: timestamp.nullable().optional(),
  walkInEndsAt: timestamp.nullable().optional(),
  isSponsored: z.boolean().optional(),
  poster: posterSchema.optional(),
}).passthrough();
export const publicOpportunitiesResponseSchema = z.object({ opportunities: z.array(publicOpportunitySchema) });
export const companyOpportunitiesResponseSchema = z.object({ opportunities: z.array(publicOpportunitySchema) });

export const opportunityCreateResponseSchema = z.object({
  opportunity: z.object({
    id: positiveId,
    companyDomain: z.string().min(1),
    roleTitle: z.string().min(1),
  }).passthrough(),
});
export const closeResponseSchema = z.object({ closed: z.literal(true), id: positiveId });
export const introResponseSchema = z.object({ requested: z.literal(true) });
export const unlockPaymentRequiredSchema = z.object({ error: z.string(), credits: z.number().int().nonnegative() });
export const directoryResponseSchema = z.object({
  companies: z.array(z.object({
    slug: z.string().min(1),
    domains: z.array(z.string().min(1)),
  }).passthrough()),
});
// D-536: a factual opening-only company page served for an unlisted verified domain.
export const companyDetailResponseSchema = z.object({
  company: z.object({
    slug: z.string().regex(/^[a-z0-9-]{1,48}$/),
    name: z.string().min(1),
    domains: z.array(z.string().min(1)).min(1),
  }).passthrough(),
});

/** D-536: mirrors companySlugFromDomain in shared/companies.ts (Node ESM script cannot import TypeScript). */
export function companySlugFromDomain(companyDomain) {
  const normalized = typeof companyDomain === "string" ? companyDomain.trim().toLowerCase().replace(/^www\./, "") : "";
  const parts = normalized.split(".").filter(Boolean);
  return (parts.length > 1 ? parts[0] : normalized).replace(/[^a-z0-9-]/g, "").slice(0, 48);
}

export class EmployerQaError extends Error {
  constructor(code) {
    super(code);
    this.name = "EmployerQaError";
    this.code = code;
  }
}

export class EmployerQaConfigError extends Error {
  constructor(missing = [], invalid = []) {
    super("Employer QA configuration is incomplete");
    this.name = "EmployerQaConfigError";
    this.missing = missing;
    this.invalid = invalid;
  }
}

/** Reads only the two named workflow secrets; reports names, never values. */
export function employerConfig(env = {}) {
  const missing = [];
  const invalid = [];
  const check = key => {
    const value = typeof env[key] === "string" ? env[key] : "";
    if (!value.trim()) missing.push(key);
    else if (value.length > 256 || /[\r\n]/.test(value)) invalid.push(key);
    return value;
  };
  const employerPassword = check("REVIEWER_EMPLOYER_PASSWORD");
  const referrerPassword = check("REVIEWER_REFERRER_PASSWORD");
  if (missing.length || invalid.length) throw new EmployerQaConfigError(missing, invalid);
  return { employerPassword, referrerPassword };
}

/** Replaces every supplied secret and every email-shaped string before text is printed or persisted. */
export function redactText(text, secrets = []) {
  let out = String(text ?? "");
  for (const secret of [...secrets].filter(value => typeof value === "string" && value.length > 0).sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join("[redacted]");
  }
  return out.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");
}

const normalizeEmail = value => (typeof value === "string" ? value.trim().toLowerCase() : "");

/** Fail closed without copying an unexpected received identity into output. */
export function identityProblem(role, email) {
  const expected = role === "employer" ? EMPLOYER_EMAIL : role === "referrer" ? REFERRER_EMAIL : null;
  if (!expected) return "unknown demo role";
  return normalizeEmail(email) === expected ? null : `the ${role} demo is not signed in as the expected account`;
}

const requireRunId = runId => {
  if (typeof runId !== "string" || !RUN_ID_PATTERN.test(runId)) throw new EmployerQaError("run_id_invalid");
  return runId;
};

/** The single QA title bound to one run; only a post with this exact shape is closed as stale QA work. */
export function qaOpeningTitle(runId) {
  return `${QA_MARKER} ${requireRunId(runId)} walk-in check`;
}

export function qaOpeningLocation(runId) {
  return `${QA_MARKER} ${requireRunId(runId)} · Remote`;
}

export function isQaOpeningTitle(title) {
  if (typeof title !== "string") return false;
  const match = /^QA-employer ([A-Za-z0-9-]{4,40}) walk-in check$/.exec(title);
  return Boolean(match && RUN_ID_PATTERN.test(match[1]));
}

/** A two-hour walk-in window that starts at least an hour ahead, on a whole minute. */
export function walkInWindow(nowMs = Date.now()) {
  if (!Number.isFinite(nowMs)) throw new EmployerQaError("invalid_clock");
  const start = Math.ceil((nowMs + 60 * 60_000) / 60_000) * 60_000;
  const end = start + 2 * 60 * 60_000;
  return {
    startMs: start,
    endMs: end,
    startIso: new Date(start).toISOString(),
    endIso: new Date(end).toISOString(),
    startLocal: toDatetimeLocal(start),
    endLocal: toDatetimeLocal(end),
  };
}

/** datetime-local value in UTC (the browser contexts run with timezoneId "UTC"). */
export function toDatetimeLocal(ms) {
  const date = new Date(ms);
  const pad = value => String(value).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

const cappedLabel = (value, capped) => `${value}${capped ? "+" : ""}`;

/** Same counting the employer overview uses: active roles and live sponsorships, with the 50-row cap shown. */
export function opportunityStats(opportunities) {
  const rows = Array.isArray(opportunities) ? opportunities : [];
  const capped = rows.length >= LIST_LIMIT;
  return {
    liveRoles: cappedLabel(rows.filter(row => row.isActive).length, capped),
    sponsored: cappedLabel(rows.filter(row => row.isSponsored).length, capped),
  };
}

/** The exact strings /employer and /employer/billing must show for this API state. */
export function dashboardDisplay(account, opportunities) {
  return {
    balance: String(account.credits),
    budget: `$${(account.budgetMonthlyUsdCents / 100).toFixed(0)}`,
    ...opportunityStats(opportunities),
  };
}

export function billingDisplay(account) {
  return {
    balance: String(account.credits),
    budget: `Monthly promotion budget: $${(account.budgetMonthlyUsdCents / 100).toFixed(0)}`,
  };
}

export function talentNumbers(rows) {
  const list = Array.isArray(rows) ? rows : [];
  return { total: list.length, locked: list.filter(row => !row.isUnlocked).length, unlocked: list.filter(row => row.isUnlocked).length };
}

/**
 * How far the intro request can go with seeker consent: nobody listed → pass; a locked profile only →
 * the server must refuse with 409; an already-unlocked (consented) profile → send the intro request.
 */
export function introPlan(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return { action: "empty", code: "no_opted_in_talent" };
  const unlocked = rows.find(row => row.isUnlocked);
  if (unlocked) return { action: "send_intro", displayRef: unlocked.displayRef };
  return { action: "refuse_locked", displayRef: rows[0].displayRef };
}

/**
 * The unlock endpoint may only be probed when the demo balance cannot pay for an unlock, so the gate is
 * proven without spending a credit or notifying an opted-in person.
 */
export function unlockGatePlan(rows, credits) {
  if (!Array.isArray(rows) || rows.length === 0) return { action: "skip", reason: "no_rows" };
  const locked = rows.find(row => !row.isUnlocked);
  if (!locked) return { action: "skip", reason: "no_locked_row" };
  if (!Number.isInteger(credits) || credits < 0) return { action: "skip", reason: "balance_invalid" };
  if (credits >= EMPLOYER_UNLOCK_COST) return { action: "skip", reason: "has_credits" };
  return { action: "expect_402", displayRef: locked.displayRef };
}

/** Closes only earlier QA-marked walk-in posts left open by an interrupted run. */
export function staleQaOpenings(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(row => row.isActive === true && row.expired === false && isQaOpeningTitle(row.roleTitle));
}

/** The listed company whose domains include this exact domain, or null when the domain has no company page. */
export function companyForDomain(companies, domain) {
  const wanted = typeof domain === "string" ? domain.trim().toLowerCase() : "";
  if (!wanted || !Array.isArray(companies)) return null;
  return companies.find(company => Array.isArray(company.domains) && company.domains.some(value => String(value).trim().toLowerCase() === wanted)) ?? null;
}

/** True when a response carried the private, no-store header the employer reads require. */
export function hasNoStoreCache(headers) {
  return noStore(headers);
}

const crossOriginAsset = /\.(?:css|js|mjs|woff2?|ttf|otf|eot|png|jpe?g|gif|webp|avif|svg|ico)(?:$)/i;
const unsafeUrlCharacters = /[\\\u0000-\u001f\u007f-\u009f]/u;
const PAYMENT_MUTATION_PATTERNS = [
  /^\/api\/employer\/unlock-credits\/purchase$/,
  /^\/api\/employer\/opportunities\/[1-9]\d*\/sponsor$/,
];

export function isPaymentMutationPath(pathname) {
  return typeof pathname === "string" && PAYMENT_MUTATION_PATTERNS.some(pattern => pattern.test(pathname));
}

/** Same-origin app traffic is allowed except the two payment mutations; cross-origin assets are read-only. */
export function allowedEmployerBrowserRequest({ method, url, navigation } = {}) {
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method) || typeof url !== "string" || typeof navigation !== "boolean") return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password || unsafeUrlCharacters.test(url)) return false;
  if (parsed.origin === CANONICAL_ORIGIN) return !isPaymentMutationPath(parsed.pathname);
  if (navigation || !["GET", "HEAD"].includes(method) || parsed.protocol !== "https:") return false;
  return crossOriginAsset.test(parsed.pathname) || (parsed.hostname === "fonts.googleapis.com" && /^\/css2?$/.test(parsed.pathname));
}

const artifactName = z.string().min(1).refine(value => !/[\\/\u0000-\u001f\u007f]|\.\./.test(value), "invalid_artifact");
const stepSchema = z.object({
  viewport: z.enum(VIEWPORT_LABELS),
  phase: z.enum(PHASES),
  step: z.string().min(1),
  status: z.literal(200),
  captures: z.array(artifactName).min(1),
  snapshots: z.array(artifactName).min(1),
  fails: z.array(z.string()).length(0),
});

/** Committed evidence required for a complete canonical run; any gap, failure code or blocker fails the run. */
export function completenessProblems(summary) {
  if (!summary || typeof summary !== "object") return ["Incomplete canonical employer QA evidence"];
  const fails = [];
  const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/i.test(value);
  if (summary.mode !== "employer" || summary.origin !== CANONICAL_ORIGIN) fails.push("Not a canonical employer QA run");
  if (!sha(summary.release?.api) || !sha(summary.release?.web) || summary.stableRelease !== true) fails.push("Exact stable API and web releases were not proved");
  for (const role of ["employer", "referrer"]) {
    if (summary.signIn?.[role]?.ok !== true || summary.signIn?.[role]?.identityVerified !== true || summary.signIn?.[role]?.status !== 200) fails.push(`The demo ${role} identity was not verified`);
  }
  const employer = summary.employer ?? {};
  if (employer.status !== "verified") fails.push("The employer tool screens were not verified");
  if (!employer.numbers?.matched) fails.push("The employer tool numbers were not proved against the API");
  if (Array.isArray(employer.paymentRequests) && employer.paymentRequests.length) fails.push("A payment or sponsorship purchase request was attempted");
  if (employer.paymentRequests !== undefined && !Array.isArray(employer.paymentRequests)) fails.push("Payment request evidence is malformed");
  const opening = summary.opening ?? {};
  if (opening.status !== "verified") {
    if (opening.status === "blocked" && opening.companyPage?.status === "blocked") fails.push("The QA opening's company page is unavailable for the demo company domain");
    else fails.push("The QA opening journey was not verified");
  }
  if (opening.companyPage?.status === "blocked") fails.push("The QA opening's company page is unavailable for the demo company domain");
  if (opening.id && opening.closed !== true && opening.cleanupClosed !== true) fails.push("The QA opening was left open");

  const parsedSteps = [];
  for (const entry of Array.isArray(summary.steps) ? summary.steps : []) {
    const checked = stepSchema.safeParse(entry);
    if (!checked.success) return [...fails, "An employer QA step is incomplete"];
    parsedSteps.push(checked.data);
  }
  const artifacts = new Set();
  for (const entry of parsedSteps) for (const name of [...entry.captures, ...entry.snapshots]) {
    if (artifacts.has(name)) fails.push("Duplicate employer QA evidence artifact");
    artifacts.add(name);
  }
  const find = (viewport, phase, step) => parsedSteps.filter(entry => entry.viewport === viewport && entry.phase === phase && entry.step === step);
  for (const viewport of VIEWPORT_LABELS) {
    for (const step of ["employer-dashboard", "employer-talent", "employer-billing", "employer-sponsorship"]) {
      if (find(viewport, "employer", step).length !== 1) fails.push(`Missing complete ${step} evidence at ${viewport}`);
    }
    for (const step of ["opening-my-openings-live", "opening-wall", "opening-closed"]) {
      if (find(viewport, "opening", step).length !== 1) fails.push(`Missing complete ${step} evidence at ${viewport}`);
    }
  }
  if (find("desktop", "opening", "opening-published").length !== 1) fails.push("Missing complete opening-published evidence at desktop");
  if (opening.companyPage?.status === "verified") {
    for (const viewport of VIEWPORT_LABELS) if (find(viewport, "opening", "opening-company-page").length !== 1) fails.push(`Missing complete opening-company-page evidence at ${viewport}`);
  } else if (opening.companyPage?.status !== "blocked") {
    fails.push("The opening company page check was not accounted for");
  }
  if (employer.intro?.status === "sent" && find("desktop", "employer", "employer-intro-sent").length !== 1) fails.push("Missing complete employer-intro-sent evidence at desktop");
  if (typeof summary.failureCode === "string" && summary.failureCode) fails.push(`Employer QA failed closed: ${summary.failureCode}`);
  return [...new Set(fails)];
}
