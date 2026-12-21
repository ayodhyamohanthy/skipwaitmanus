import { z } from "zod";
import { bandedAskQuoteSchema, sameAcceptedAskCost } from "../shared/acceptedAskCost.ts";
import { isVerifiedReferrer, referrerAccessResponseSchema } from "../shared/referrerAccess.ts";
import { SANDBOX_DOMAIN } from "../shared/sandboxRequests.ts";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";
import { SANDBOX_COMPANY, identityProblem, ledgerFor, moneyProblems, seekerRequests } from "./liveQaJourneyContracts.mjs";

export const VIEWPORTS = Object.freeze([{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 900 }]);
export const UI_STEPS = Object.freeze(["home", "company-search", "title-location-search", "covered-company", "uncovered-company", "shared-entry", "quote", "offline-draft", "sent", "my-requests", "accepted", "withdrawn"]);
const id = z.number().int().positive();
const widths = z.union([z.literal(320), z.literal(390), z.literal(1280)]);
export const stepSchema = z.strictObject({
  route: z.string().startsWith("/"), step: z.enum(UI_STEPS), width: widths,
  audience: z.literal("seeker"), action: z.string().min(1), assertion: z.string().min(1),
  status: z.number().int().nullable(), captures: z.array(z.string()), snapshots: z.array(z.string()), fails: z.array(z.string()),
});
const signInFailureCodeSchema = z.enum(["sign_in_request_failed", "sign_in_rejected", "identity_unverified"]);
export const signInAttemptSchema = z.strictObject({
  audience: z.enum(["seeker", "referrer"]), status: z.number().int().min(100).max(599).nullable(),
  identityVerified: z.boolean(), failureCode: signInFailureCodeSchema.nullable(),
});
export const journeyFailureCodeSchema = z.enum([
  "invalid_dispatch_context", "demo_credentials_missing", "release_unavailable", "sign_in_request_failed",
  "sign_in_rejected", "identity_unverified", "sandbox_company_unavailable", "sandbox_referrer_unverified",
  "free_only_wallet_unavailable", "owner_list_unavailable", "sandbox_share_link_unavailable", "journey_step_failed",
]);
/** D-393: the exact demo actor has a sandbox profile, not a profile at the request's company. */
export function hasSandboxReferrerAccess(email, value) {
  if (identityProblem("referrer", email)) return false;
  const parsed = referrerAccessResponseSchema.safeParse(value);
  return parsed.success && isVerifiedReferrer(parsed.data) && parsed.data.codeRequired !== true
    && parsed.data.workEmailDomain === SANDBOX_DOMAIN;
}
const sandboxSharedLinkSchema = z.object({
  companyDomain: z.literal(SANDBOX_DOMAIN), isActive: z.literal(true),
  vanityAlias: z.string().refine(value => value.trim().length > 0),
  linkCode: z.string().refine(value => value.trim().length > 0), vanityUrl: z.string(),
});
/** Match the server-generated demo link exactly; navigation grants no Wipro recipient binding. */
export function sandboxSharedEntry(link) {
  const parsed = sandboxSharedLinkSchema.safeParse(link);
  if (!parsed.success) return null;
  const { companyDomain, vanityAlias, vanityUrl } = parsed.data;
  const slug = companyDomain.split(".")[0] || companyDomain;
  try {
    const pathname = `/refer/${encodeURIComponent(slug)}/${encodeURIComponent(vanityAlias)}`;
    const url = canonicalTarget(vanityUrl);
    if (url.pathname !== pathname || url.search || url.hash || vanityUrl !== `${ORIGIN}${pathname}`) return null;
    return { companyDomain, vanityUrl: url.href };
  } catch { return null; }
}
const bodySchema = z.strictObject({
  companySlug: z.literal(SANDBOX_COMPANY.slug), targetRoleUrl: z.literal(SANDBOX_COMPANY.jobUrl),
  candidateMessage: z.string(), attachmentIds: z.array(id).length(1),
  expectedCost: bandedAskQuoteSchema.shape.acceptedCost,
  confirmedCompanyDomain: z.literal(SANDBOX_COMPANY.domain).optional(), workItemIds: z.array(id).max(0).optional(),
  fastTrackCode: z.string().min(1).optional(), fastTrackCompanySlug: z.literal(SANDBOX_COMPANY.slug).optional(), fastTrackAlias: z.string().min(1).optional(),
  // FIRSTVISIT-packet-contact (§2.8): the composer prefills the demo seeker's own sign-in email; only that email is admitted.
  contactEmail: z.literal(ACCOUNTS.seeker.email).optional(),
  contactPhone: z.string().trim().min(1).max(40).optional(), contactLinkedIn: z.string().trim().min(1).max(500).optional(),
});
const mutable = new Set(["pending", "approved"]);
export function freeQuote(value) {
  const parsed = bandedAskQuoteSchema.safeParse(value);
  if (!parsed.success) return null;
  const q = parsed.data;
  return q.cost === 1 && q.shortfall === 0 && q.totalAvailable >= 1 && q.coverageStatus === "covered" && q.acceptedCost.units === 1
    && q.acceptedCost.source[0]?.bucket === "free" ? q : null;
}
export function displayedQuoteProblems(text, quote) {
  if (!freeQuote(quote)) return ["A current covered, free-allowance-only quote is required"];
  return /^Uses 1 from your balance\b/.test(text?.trim() ?? "") ? [] : ["The displayed quote does not match the one-referral allocation"];
}
export function ownedRequests(rows, state) {
  const parsed = seekerRequests({ requests: rows });
  if (!parsed) throw Error("The owner's request list is missing or malformed");
  return parsed.filter(row => !state.beforeIds.has(row.id) && row.companyDomain === SANDBOX_COMPANY.domain && state.notes.has(row.pitch));
}
export function allowCreate(body, key, state) {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return false;
  const routing = parsed.data;
  if (routing.fastTrackCode !== undefined && (routing.fastTrackCode !== state.sharedCode || routing.fastTrackAlias !== undefined || routing.fastTrackCompanySlug !== undefined)) return false;
  if ((routing.fastTrackAlias !== undefined || routing.fastTrackCompanySlug !== undefined) && (typeof state.sharedAlias !== "string" || routing.fastTrackCompanySlug !== SANDBOX_COMPANY.slug || routing.fastTrackAlias !== state.sharedAlias)) return false;
  return state.armed === true && state.notes.has(parsed.data.candidateMessage)
    && parsed.data.candidateMessage === state.note && parsed.data.attachmentIds[0] === state.attachmentId
    && typeof key === "string" && /^[\x21-\x7e]{16,64}$/.test(key)
    && freeQuote(state.quote) !== null && sameAcceptedAskCost(parsed.data.expectedCost, state.quote.acceptedCost)
    && (state.key === null || state.key === key);
}
/** No method-only permission: actor, exact run-owned row and decision body all bind the write. */
export function allowMutation({ audience, email, method, pathname, body, key, rows = [] }, state) {
  if (identityProblem(audience, email) || method !== "POST") return false;
  if (audience === "seeker" && pathname === "/api/company-referrals") return allowCreate(body, key, state);
  const match = /^\/api\/company-referrals\/([1-9]\d*)\/(withdraw|one-click-review|step-back)$/.exec(pathname);
  if (!match) return false;
  const row = ownedRequests(rows, state).find(row => row.id === Number(match[1]));
  if (!row) return false;
  if (audience === "seeker") return match[2] === "withdraw" && row.status === "pending";
  if (audience !== "referrer") return false;
  return match[2] === "step-back" ? row.status === "approved"
    : match[2] === "one-click-review" && row.status === "pending"
      // D-511: the demo referrer has never worked with the demo seeker, so its only honest answer is a profile match.
      && body?.decision === "approved" && body?.ethicsConfirmed === true && body?.vouchBasis === "profile_match" && Object.keys(body).length === 3;
}
export function stepResult(step, width, route, action, assertion) {
  return stepSchema.parse({ route: `${route}#${step}`, step, width, audience: "seeker", action, assertion, status: null, captures: [], snapshots: [], fails: [] });
}
export function completenessProblems(summary) {
  const role = summary.roles?.[0];
  const fails = [];
  if (!role?.signIn?.ok) fails.push("The exact demo identities were not verified");
  for (const { width } of VIEWPORTS) for (const step of UI_STEPS) {
    const entries = role?.routes?.filter(entry => entry.step === step && entry.width === width) ?? [];
    if (entries.length !== 1 || !stepSchema.safeParse(entries[0]).success || !entries[0].captures.length || !entries[0].snapshots.length) fails.push(`Missing complete ${step} evidence at ${width}px`);
  }
  if (role?.routes?.some(entry => entry.fails?.length)) fails.push("A journey step failed");
  if (summary.cleanup?.ok !== true) fails.push("Run-owned cleanup and keyed ledger are unproven");
  if (summary.network?.length !== 2 || summary.network.some(entry => entry.fails.length)) fails.push("Slow-4G budgets were not proved");
  if (!summary.release?.api || !summary.release?.web || summary.stableRelease !== true) fails.push("Exact stable API/web releases were not proved");
  return fails;
}
export function quotedDebitProblems({ quote, displayed, requestId, entries, refunded = false }) {
  return [...displayedQuoteProblems(displayed, quote), ...moneyProblems({ requestId, entries, expect: { spend: true, refund: refunded } })];
}
/** BUG-2671: the directory list carries no availability badge (D-176), so an uncovered
 * company is proven only by its own detail read; a bounded scan never assumes one. */
export const UNCOVERED_COMPANY_SCAN_LIMIT = 20;
export async function findUncoveredCompany(companies, readCompany) {
  const slugs = Array.from(new Set((Array.isArray(companies) ? companies : [])
    .map(company => company?.slug)
    .filter(slug => typeof slug === "string" && /^[-a-z0-9]+$/.test(slug))))
    .slice(0, UNCOVERED_COMPANY_SCAN_LIMIT);
  for (const slug of slugs) {
    let detail;
    try { detail = (await readCompany(slug))?.company; } catch { continue; }
    if (detail?.slug === slug && detail?.referrerPresence === "none") return detail;
  }
  return undefined;
}
/** Reconcile after an uncertain write, never send it twice; report response loss even if final state is correct. */
export async function cleanupOwned(io, state) {
  const result = { ok: false, ids: [], ledger: [], fails: [] };
  try {
    for (const row of ownedRequests(await io.mine(), state)) {
      result.ids.push(row.id);
      if (!mutable.has(row.status) && row.status !== "withdrawn") { result.fails.push("A run request reached a forbidden or unknown state"); continue; }
      if (row.status === "approved") {
        try { await io.mutate("referrer", row.id, "step-back"); } catch { result.fails.push("Step-back response was lost or refused"); }
      }
      const current = ownedRequests(await io.mine(), state).find(item => item.id === row.id);
      if (current?.status === "pending") {
        try { await io.mutate("seeker", row.id, "withdraw"); } catch { result.fails.push("Withdrawal response was lost or refused"); }
      }
    }
    const final = ownedRequests(await io.mine(), state);
    const entries = await io.ledger();
    for (const row of final) {
      if (row.status !== "withdrawn") result.fails.push("A run-owned request remains open");
      result.fails.push(...moneyProblems({ requestId: row.id, entries, expect: { spend: true, refund: true } }));
      const keyed = ledgerFor(entries, row.id);
      result.ledger.push({ requestId: row.id, spend: keyed.spend, refund: keyed.refund });
    }
    if (state.postSeen > 0 && !final.length) result.fails.push("A sent request could not be reconciled from its run marker");
    if (state.requestIds.some(requestId => !final.some(row => row.id === requestId))) result.fails.push("An observed request is missing from cleanup");
    result.ok = result.fails.length === 0;
  } catch { result.fails.push("Run-owned cleanup or keyed ledger read could not complete"); }
  return result;
}
export function canonicalTarget(target) {
  const url = new URL(target, ORIGIN);
  if (url.origin !== ORIGIN || url.username || url.password || /(?:^|\/)(?:admin|payments?|checkout|chargebee)(?:\/|$)/i.test(decodeURIComponent(url.pathname))) throw Error("Outside the canonical QA boundary");
  return url;
}
