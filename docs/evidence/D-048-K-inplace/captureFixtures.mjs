import { z } from "zod";

/**
 * Local synthetic capture boundary, not application data or authentication.
 * @typedef {{ name: string, path: string, ready: string[], empty?: boolean,
 * error?: boolean, state?: "approved" | "closed", readyLabel?: string,
 * readySelector?: string }} CaptureCase
 * @typedef {{ status: number, body: unknown }} FixtureResponse
 * fixtureResponse(method, URL, CaptureCase) -> FixtureResponse | null.
 * null means an unmatched method/path: the runner records it and fails.
 */

// A deliberately narrower subset of shared/jobCatalog.ts's strict response:
// no verified synthetic board or jobs are invented. Consumer-schema tests pin
// compatibility; parse before a response can be emitted by the generator.
const unavailableJobsSchema = z.strictObject({
  jobs: z.tuple([]), nextCursor: z.null(),
  facets: z.strictObject({ locations: z.strictObject({}), levels: z.strictObject({}), functions: z.strictObject({}) }),
  source: z.null(), syncedAt: z.null(), completeness: z.literal("unavailable"),
});

/** @type {CaptureCase[]} */
export const captureCases = [
  { name: "requests-populated", path: "/requests", ready: ["Synthetic Engineer"] },
  { name: "requests-empty", path: "/requests", empty: true, ready: ["No asks yet."] },
  { name: "requests-error", path: "/requests", error: true, ready: ["We couldn’t load your requests"] },
  { name: "explore", path: "/explore", ready: ["Synthetic Company"] },
  { name: "company", path: "/explore/synthetic", ready: ["Get referred at Synthetic Company.", "We can’t list careers-site jobs right now. You can still request a referral with a job link."] },
  { name: "ask", path: "/ask", ready: [], readyLabel: "Job link" },
  { name: "queue-gate", path: "/queue", ready: [], readySelector: "h1:visible" },
  { name: "landed-error", path: "/landed", error: true, ready: ["We could not load your referral requests"] },
  { name: "conversation-seeker-pending", path: "/conversation/79", ready: ["Get referred at Synthetic Company.", "Synthetic referral note."] },
  { name: "conversation-seeker-accepted", path: "/conversation/79", state: "approved", ready: ["Get referred at Synthetic Company.", "Synthetic acceptance message."] },
  { name: "landed-success", path: "/landed?request=79", state: "closed", ready: ["You did it.", "Synthetic Engineer · Synthetic Company"] },
  { name: "landed-empty", path: "/landed", empty: true, ready: ["No hires to thank yet."] },
];

const person = { id: 79, name: "Synthetic Seeker", email: "seeker@synthetic.example", role: "user", openId: "synthetic", loginMethod: "fixture" };
const company = { slug: "synthetic", name: "Synthetic Company", initials: "SC", industry: "Technology", location: "Remote", functions: ["Engineering"], blurb: "Synthetic browser fixture", domains: ["synthetic.example"], openToReferrals: false };
const slots = { plan: "free", planLabel: "Free", open: 1, cap: 3, full: false, nextPlan: null };
const request = { id: 79, title: "Synthetic Engineer", pitch: "Synthetic referral note.", targetRoleUrl: "https://synthetic.example/jobs/79", companyDomain: "synthetic.example", companyName: "Synthetic Company", companyInitials: "SC", status: "pending", referrerId: null, queueStatus: "waiting_for_coverage", waitingForCoverage: true, createdAt: "2026-11-19T12:00:00.000Z", updatedAt: "2026-11-19T12:00:00.000Z", attachmentCount: 1, unreadMessageCount: 0 };

/** @param {string} method @param {URL} url @param {CaptureCase} sample
 * @returns {FixtureResponse | null} */
export function fixtureResponse(method, url, sample) {
  const path = url.pathname;
  // These two existing telemetry/preferences acknowledgements are POST-only.
  if (method === "POST" && ["/api/account/signup-language", "/api/csp-report"].includes(path)) return { status: 204, body: null };
  if (method !== "GET") return null;
  const ok = body => ({ status: 200, body });
  if (path.startsWith("/api/trpc/")) {
    const names = path.slice("/api/trpc/".length).split(",");
    if (names.some(name => !["auth.me", "profile.mine"].includes(name))) return null;
    const data = names.map(name => ({ result: { data: { json: name === "auth.me" ? person : null } } }));
    return ok(url.searchParams.has("batch") ? data : data[0]);
  }
  if (path === "/api/company-referrals/mine") {
    if (sample.error) return { status: 503, body: { error: "Synthetic requests unavailable" } };
    const row = sample.state ? { ...request, status: sample.state, referrerId: 80, referrerName: "Synthetic Referrer", queueStatus: null, waitingForCoverage: false } : request;
    // Seeker owns this row: never substitute candidateName/files from the
    // verified referrer's /:id detail or /preview boundary (threadApi.ts).
    return ok({ requests: sample.empty ? [] : [row], slots, hasEverAsked: true });
  }
  if (path === "/api/company-referrals/79/conversation" && sample.state === "approved") {
    return ok({ messages: [{ id: 79, body: "Synthetic acceptance message.", isMine: false, createdAt: "2026-11-19T12:00:00.000Z" }], referenceId: null });
  }
  if (path === "/api/dev-auth/session") return ok({ signedIn: true, account: person });
  if (path === "/api/credits/summary") return ok({ summary: { totalAvailable: 3 } });
  if (path === "/api/company-referrals/access") return ok({ verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
  if (path === "/api/account/preferences") return ok({ preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
  if (path === "/api/notifications") return ok({ notifications: [] });
  if (path === "/api/profile/setup") return ok({ goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: null });
  if (path === "/api/ask-drafts") return ok({ draft: null });
  if (path === "/api/work-items") return ok({ items: [] });
  if (path === "/api/companies") return ok({ companies: [company], openCount: 0 });
  if (path === "/api/companies/synthetic") return ok({ company });
  if (path === "/api/companies/synthetic/opportunities") return ok({ opportunities: [] });
  if (path === "/api/companies/synthetic/jobs") return ok(unavailableJobsSchema.parse({ jobs: [], nextCursor: null, facets: { locations: {}, levels: {}, functions: {} }, source: null, syncedAt: null, completeness: "unavailable" }));
  // Current demand reads are strict aggregate-only contracts. Zero demand
  // reveals no person, request text, employer availability or invented count.
  if (path === "/api/company-demand") return ok({ companies: [] });
  if (path === "/api/company-demand/synthetic") return ok({ demand: { state: "none" } });
  if (path === "/api/companies/synthetic/response-signal") return ok({ signal: { state: "insufficient" } });
  return null;
}
