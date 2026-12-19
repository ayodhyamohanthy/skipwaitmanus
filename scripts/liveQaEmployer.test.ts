// @vitest-environment node
// QA-final-employer (D-481, packet §2.3): deterministic tests for the employer Live QA mode.
// All numbers, responses and timestamps below are fixtures. No secret, email address, payment detail or
// another person's talent fields may be printed or persisted: summaries carry allowlisted booleans,
// counts, closed codes and the QA fixture title only.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SANDBOX_REFERRER_EMAIL } from "../shared/sandboxRequests";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";
import { runEmployerQa } from "./live-qa-employer.mjs";
import {
  CANONICAL_ORIGIN, EMPLOYER_EMAIL, EMPLOYER_UNLOCK_COST, EmployerQaConfigError, REVIEWER_DOMAIN, REFERRER_EMAIL,
  SUMMARY_PATH, VIEWPORTS, VIEWPORT_LABELS, allowedEmployerBrowserRequest, billingDisplay, closeResponseSchema,
  companyDetailResponseSchema, companyForDomain, companySlugFromDomain, companyOpportunitiesResponseSchema, completenessProblems, dashboardDisplay, directoryResponseSchema,
  employerAccountResponseSchema, employerConfig, employerOpportunitiesResponseSchema, hasNoStoreCache, identityProblem,
  introPlan, introResponseSchema, isPaymentMutationPath, isQaOpeningTitle, myOpportunitiesResponseSchema,
  opportunityCreateResponseSchema, opportunityStats, publicOpportunitiesResponseSchema, qaOpeningLocation,
  qaOpeningTitle, redactText, spendResponseSchema, staleQaOpenings, talentNumbers, talentResponseSchema,
  unlockGatePlan, unlockPaymentRequiredSchema, walkInWindow, toDatetimeLocal,
} from "./liveQaEmployer.mjs";

const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const API = "a".repeat(40), WEB = "b".repeat(40);
const RUN_ID = "49830000001";
const EMPLOYER_SECRET = "employer-secret-canary-never-persist";
const REFERRER_SECRET = "referrer-secret-canary-never-persist";
const iso = value => new Date(value).toISOString();

const account = {
  id: 61, companyName: "Demo Employer (review account)", billingEmail: EMPLOYER_EMAIL, credits: 7,
  budgetMonthlyUsdCents: 5000, approvalStatus: "approved" as const, decisionNote: null,
};
const lockedTalent = { displayRef: "tal_aaaaaaaaaaaaaaaaaaaaaaaa", headline: "Product designer", location: "Remote", skills: ["Figma"], isUnlocked: false };
const unlockedTalent = { displayRef: "tal_bbbbbbbbbbbbbbbbbbbbbbbb", headline: "Backend engineer", location: "Pune", skills: ["Go"], isUnlocked: true };

describe("canonical demo identities and configuration fail closed", () => {
  it("binds the exact demo employer and referrer, origin and both required viewports", () => {
    expect(CANONICAL_ORIGIN).toBe(ORIGIN);
    expect(CANONICAL_ORIGIN).toBe("https://skipwait.me");
    expect(EMPLOYER_EMAIL).toBe("employer@reviewer.skipwait.me");
    expect(EMPLOYER_EMAIL).toBe(ACCOUNTS.employer.email);
    expect(REFERRER_EMAIL).toBe("referrer@reviewer.skipwait.me");
    expect(REFERRER_EMAIL).toBe(ACCOUNTS.referrer.email);
    expect(REFERRER_EMAIL).toBe(SANDBOX_REFERRER_EMAIL);
    expect(REVIEWER_DOMAIN).toBe("reviewer.skipwait.me");
    expect(VIEWPORTS.map(viewport => viewport.width)).toEqual([1280, 390]);
    expect(VIEWPORT_LABELS).toEqual(["desktop", "phone"]);
    expect(identityProblem("employer", EMPLOYER_EMAIL)).toBeNull();
    expect(identityProblem("referrer", REFERRER_EMAIL)).toBeNull();
    expect(identityProblem("employer", REFERRER_EMAIL)).not.toBeNull();
    expect(identityProblem("referrer", EMPLOYER_EMAIL)).not.toBeNull();
    expect(identityProblem("admin", EMPLOYER_EMAIL)).not.toBeNull();
  });

  it("reads only the two named secrets and reports missing or invalid names, never values", () => {
    expect(employerConfig({ REVIEWER_EMPLOYER_PASSWORD: EMPLOYER_SECRET, REVIEWER_REFERRER_PASSWORD: REFERRER_SECRET }))
      .toEqual({ employerPassword: EMPLOYER_SECRET, referrerPassword: REFERRER_SECRET });
    for (const env of [{}, { REVIEWER_EMPLOYER_PASSWORD: EMPLOYER_SECRET }, { REVIEWER_REFERRER_PASSWORD: REFERRER_SECRET }, { REVIEWER_EMPLOYER_PASSWORD: "  ", REVIEWER_REFERRER_PASSWORD: " " }]) {
      try {
        employerConfig(env);
        throw new Error("expected a config error");
      } catch (error) {
        const err = error as { name?: string; missing?: string[] };
        expect(err.name).toBe("EmployerQaConfigError");
        expect(err.missing?.length).toBeGreaterThan(0);
        expect(JSON.stringify(err)).not.toContain(EMPLOYER_SECRET);
        expect(JSON.stringify(err)).not.toContain(REFERRER_SECRET);
      }
    }
    for (const bad of [
      { REVIEWER_EMPLOYER_PASSWORD: "x".repeat(300), REVIEWER_REFERRER_PASSWORD: REFERRER_SECRET },
      { REVIEWER_EMPLOYER_PASSWORD: "line\nbreak", REVIEWER_REFERRER_PASSWORD: REFERRER_SECRET },
      { REVIEWER_EMPLOYER_PASSWORD: EMPLOYER_SECRET, REVIEWER_REFERRER_PASSWORD: "referrer\nbreak" },
    ]) {
      try {
        employerConfig(bad);
        throw new Error("expected an invalid config error");
      } catch (error) {
        const err = error as { name?: string; invalid?: string[] };
        expect(err.name).toBe("EmployerQaConfigError");
        expect((err.invalid ?? []).length).toBeGreaterThan(0);
      }
    }
    expect(new EmployerQaConfigError(["REVIEWER_EMPLOYER_PASSWORD"], [])).toBeInstanceOf(Error);
  });

  it("redacts every supplied secret and email-shaped string", () => {
    const text = redactText(`secret ${EMPLOYER_SECRET} ref ${REFERRER_SECRET} ${EMPLOYER_EMAIL} and someone@example.test`, [EMPLOYER_SECRET, REFERRER_SECRET]);
    expect(text).not.toContain(EMPLOYER_SECRET);
    expect(text).not.toContain(REFERRER_SECRET);
    expect(text).not.toContain(EMPLOYER_EMAIL);
    expect(text).not.toContain("someone@example.test");
    expect(text).toContain("[redacted-email]");
  });
});

describe("the QA marker is bound to one run and only its own stale posts are closed", () => {
  it("builds one exact walk-in title and location per run and refuses malformed run ids", () => {
    expect(qaOpeningTitle(RUN_ID)).toBe(`QA-employer ${RUN_ID} walk-in check`);
    expect(qaOpeningLocation(RUN_ID)).toBe(`QA-employer ${RUN_ID} · Remote`);
    expect(isQaOpeningTitle(qaOpeningTitle(RUN_ID))).toBe(true);
    for (const bad of ["", "abc", "bad id", "x".repeat(41), "../etc", null, undefined, 12345]) {
      expect(() => qaOpeningTitle(bad as never)).toThrow(/run_id_invalid/);
      expect(() => qaOpeningLocation(bad as never)).toThrow(/run_id_invalid/);
      expect(isQaOpeningTitle(bad as never)).toBe(false);
    }
  });

  it("recognizes only the exact QA marker shape, never a normal or lookalike title", () => {
    expect(isQaOpeningTitle(`QA-employer ${RUN_ID} walk-in check`)).toBe(true);
    for (const title of ["QA-employer abc walk-in check", `QA-employer ${RUN_ID} walk-in`, `QA-other ${RUN_ID} walk-in check`, "Senior designer", "", null, `QA-employer ${RUN_ID} walk-in check extra`]) {
      expect(isQaOpeningTitle(title as never)).toBe(false);
    }
  });

  it("closes only active, unexpired QA-marked walk-in posts", () => {
    const rows = [
      { id: 1, roleTitle: qaOpeningTitle(RUN_ID), isActive: true, expired: false },
      { id: 2, roleTitle: qaOpeningTitle(RUN_ID), isActive: false, expired: false },
      { id: 3, roleTitle: qaOpeningTitle(RUN_ID), isActive: true, expired: true },
      { id: 4, roleTitle: "Senior designer", isActive: true, expired: false },
      { id: 5, roleTitle: "QA-employer abc walk-in check", isActive: true, expired: false },
    ];
    expect(staleQaOpenings(rows).map(row => row.id)).toEqual([1]);
    expect(staleQaOpenings(null as never)).toEqual([]);
  });
});

describe("the walk-in window starts at least an hour ahead and runs two hours", () => {
  it("uses whole UTC minutes for the datetime-local inputs and ISO server values", () => {
    const window = walkInWindow(NOW);
    expect(window.startMs).toBe(NOW + 60 * 60_000);
    expect(window.endMs).toBe(window.startMs + 2 * 60 * 60_000);
    expect(window.startIso).toBe("2026-12-16T13:00:00.000Z");
    expect(window.endIso).toBe("2026-12-16T15:00:00.000Z");
    expect(window.startLocal).toBe("2026-12-16T13:00");
    expect(window.endLocal).toBe("2026-12-16T15:00");
    expect(toDatetimeLocal(Date.parse("2026-12-16T09:05:00.000Z"))).toBe("2026-12-16T09:05");
  });

  it("rounds up to the next whole minute and rejects an invalid clock", () => {
    const window = walkInWindow(NOW + 15_000);
    expect(window.startMs % 60_000).toBe(0);
    expect(window.startMs).toBeGreaterThanOrEqual(NOW + 15_000 + 60 * 60_000);
    expect(window.endMs - window.startMs).toBe(2 * 60 * 60_000);
    expect(() => walkInWindow(Number.NaN)).toThrow(/invalid_clock/);
  });
});

describe("API numbers, display strings and consent gates", () => {
  it("computes the exact dashboard and billing strings the screens must show", () => {
    const opportunities = [
      { id: 1, isActive: true, isSponsored: true },
      { id: 2, isActive: false, isSponsored: false },
    ];
    expect(dashboardDisplay(account, opportunities)).toEqual({ balance: "7", budget: "$50", liveRoles: "1", sponsored: "1" });
    expect(billingDisplay(account)).toEqual({ balance: "7", budget: "Monthly promotion budget: $50" });
    expect(opportunityStats([])).toEqual({ liveRoles: "0", sponsored: "0" });
    const capped = Array.from({ length: 50 }, (_, index) => ({ id: index + 1, isActive: true, isSponsored: true }));
    expect(opportunityStats(capped)).toEqual({ liveRoles: "50+", sponsored: "50+" });
    expect(talentNumbers([lockedTalent, unlockedTalent, { ...lockedTalent, displayRef: "tal_cccccccccccccccccccccccc" }])).toEqual({ total: 3, locked: 2, unlocked: 1 });
  });

  it("pins the mirrored unlock cost to the server and client constants", () => {
    expect(EMPLOYER_UNLOCK_COST).toBe(5);
    const server = readFileSync(new URL("../server/db.ts", import.meta.url), "utf8");
    const client = readFileSync(new URL("../client/src/pages/goal/employer-talent/GoalEmployerTalent.tsx", import.meta.url), "utf8");
    expect(server).toContain("export const EMPLOYER_UNLOCK_CREDIT_COST = 5;");
    expect(client).toContain("export const TALENT_UNLOCK_COST = 5;");
  });

  it("stops the intro request at the seeker-consent boundary", () => {
    expect(introPlan([])).toEqual({ action: "empty", code: "no_opted_in_talent" });
    expect(introPlan([lockedTalent])).toEqual({ action: "refuse_locked", displayRef: lockedTalent.displayRef });
    expect(introPlan([lockedTalent, unlockedTalent])).toEqual({ action: "send_intro", displayRef: unlockedTalent.displayRef });
  });

  it("probes unlock only when the demo balance cannot pay for one", () => {
    expect(unlockGatePlan([], 0)).toEqual({ action: "skip", reason: "no_rows" });
    expect(unlockGatePlan([unlockedTalent], 0)).toEqual({ action: "skip", reason: "no_locked_row" });
    expect(unlockGatePlan([lockedTalent], 4)).toEqual({ action: "expect_402", displayRef: lockedTalent.displayRef });
    expect(unlockGatePlan([lockedTalent], 0)).toEqual({ action: "expect_402", displayRef: lockedTalent.displayRef });
    expect(unlockGatePlan([lockedTalent], 5)).toEqual({ action: "skip", reason: "has_credits" });
    expect(unlockGatePlan([lockedTalent], -1)).toEqual({ action: "skip", reason: "balance_invalid" });
  });

  it("finds a listed company only by an exact domain and reads no-store headers", () => {
    const companies = [{ slug: "acme", domains: ["acme.com", "acme.in"] }, { slug: "wipro", domains: ["wipro.com"] }];
    expect(companyForDomain(companies, "ACME.com")?.slug).toBe("acme");
    expect(companyForDomain(companies, "sub.acme.com")).toBeNull();
    expect(companyForDomain(companies, "reviewer.skipwait.me")).toBeNull();
    expect(companyForDomain(null as never, "acme.com")).toBeNull();
    expect(hasNoStoreCache({ "cache-control": "private, no-store" })).toBe(true);
    expect(hasNoStoreCache({ "cache-control": "public, max-age=60" })).toBe(false);
    expect(hasNoStoreCache(undefined)).toBe(false);
  });
});

describe("API contracts reject malformed employer payloads", () => {
  it("validates account and talent responses", () => {
    expect(employerAccountResponseSchema.parse({ account }).account?.credits).toBe(7);
    expect(employerAccountResponseSchema.safeParse({ account: null }).success).toBe(true);
    expect(employerAccountResponseSchema.safeParse({ account: { ...account, credits: -1 } }).success).toBe(false);
    expect(employerAccountResponseSchema.safeParse({}).success).toBe(false);
    expect(talentResponseSchema.parse({ talent: [lockedTalent, unlockedTalent] }).talent).toHaveLength(2);
    expect(talentResponseSchema.safeParse({ talent: [{ ...lockedTalent, displayRef: "not-a-ref" }] }).success).toBe(false);
    expect(talentResponseSchema.safeParse({ talent: [{ ...lockedTalent, skills: "Figma" }] }).success).toBe(false);
    expect(talentResponseSchema.safeParse({ talent: [{ ...lockedTalent, isUnlocked: "yes" }] }).success).toBe(false);
  });

  it("validates spend, employer opportunity and public opportunity responses", () => {
    expect(spendResponseSchema.parse({ spend: [{ kind: "profile_unlock", creditsSpent: 5, createdAt: iso(NOW) }] }).spend).toHaveLength(1);
    expect(spendResponseSchema.safeParse({ spend: [{ kind: "refund", createdAt: iso(NOW) }] }).success).toBe(false);
    const opportunity = { id: 3, companyDomain: "acme.com", kind: "walk_in", roleTitle: "QA role", location: "Remote", compensation: null, isActive: true, sponsoredTier: null, sponsoredUntil: null, createdAt: iso(NOW), isSponsored: false };
    expect(employerOpportunitiesResponseSchema.parse({ opportunities: [opportunity] }).opportunities[0]?.id).toBe(3);
    expect(employerOpportunitiesResponseSchema.safeParse({ opportunities: [{ ...opportunity, isSponsored: undefined }] }).success).toBe(false);
    expect(employerOpportunitiesResponseSchema.safeParse({ opportunities: [{ ...opportunity, kind: "sponsored" }] }).success).toBe(false);
  });

  it("validates the opening publish, My openings, public wall, company page and close contracts", () => {
    const publicPost = { id: 7, companyDomain: REVIEWER_DOMAIN, kind: "walk_in", roleTitle: qaOpeningTitle(RUN_ID), location: "Remote", walkInAt: iso(NOW + 3_600_000), walkInEndsAt: iso(NOW + 7_200_000), poster: { kind: "anonymous" }, isSponsored: false };
    expect(publicOpportunitiesResponseSchema.parse({ opportunities: [publicPost] }).opportunities[0]?.id).toBe(7);
    expect(publicOpportunitiesResponseSchema.safeParse({ opportunities: [{ ...publicPost, kind: "hiring_now_extra" }] }).success).toBe(false);
    expect(companyOpportunitiesResponseSchema.parse({ opportunities: [publicPost] }).opportunities).toHaveLength(1);
    const ownerPost = { ...publicPost, postedAt: iso(NOW), expiresAt: iso(NOW + 7_200_000), isActive: true, expired: false, renewable: false };
    expect(myOpportunitiesResponseSchema.parse({ opportunities: [ownerPost] }).opportunities[0]?.renewable).toBe(false);
    expect(myOpportunitiesResponseSchema.safeParse({ opportunities: [{ ...ownerPost, renewable: undefined }] }).success).toBe(false);
    expect(opportunityCreateResponseSchema.parse({ opportunity: { id: 7, companyDomain: REVIEWER_DOMAIN, roleTitle: qaOpeningTitle(RUN_ID) } }).opportunity.id).toBe(7);
    expect(opportunityCreateResponseSchema.safeParse({ opportunity: { id: 7, roleTitle: "x" } }).success).toBe(false);
    expect(closeResponseSchema.parse({ closed: true, id: 7 }).closed).toBe(true);
    expect(closeResponseSchema.safeParse({ closed: false, id: 7 }).success).toBe(false);
    expect(introResponseSchema.parse({ requested: true }).requested).toBe(true);
    expect(introResponseSchema.safeParse({ requested: false }).success).toBe(false);
    expect(unlockPaymentRequiredSchema.parse({ error: "Not enough unlock credits", credits: 0 }).credits).toBe(0);
    expect(unlockPaymentRequiredSchema.safeParse({ error: "x" }).success).toBe(false);
    expect(directoryResponseSchema.parse({ companies: [{ slug: "acme", domains: ["acme.com"], name: "Acme" }] }).companies[0]?.slug).toBe("acme");
    expect(directoryResponseSchema.safeParse({ companies: [{ slug: "acme" }] }).success).toBe(false);
  });
});

describe("the browser boundary blocks payment mutations and foreign navigation", () => {
  it("allows same-origin app traffic except the purchase and sponsor mutations", () => {
    expect(allowedEmployerBrowserRequest({ method: "GET", url: `${CANONICAL_ORIGIN}/employer`, navigation: true })).toBe(true);
    expect(allowedEmployerBrowserRequest({ method: "POST", url: `${CANONICAL_ORIGIN}/api/employer/account`, navigation: false })).toBe(true);
    expect(allowedEmployerBrowserRequest({ method: "POST", url: `${CANONICAL_ORIGIN}/api/employer/talent/${lockedTalent.displayRef}/intro`, navigation: false })).toBe(true);
    expect(allowedEmployerBrowserRequest({ method: "POST", url: `${CANONICAL_ORIGIN}/api/employer/unlock-credits/purchase`, navigation: false })).toBe(false);
    expect(allowedEmployerBrowserRequest({ method: "POST", url: `${CANONICAL_ORIGIN}/api/employer/opportunities/12/sponsor`, navigation: false })).toBe(false);
    expect(allowedEmployerBrowserRequest({ method: "GET", url: `${CANONICAL_ORIGIN}/api/employer/opportunities/12/sponsor`, navigation: false })).toBe(false);
    expect(isPaymentMutationPath("/api/employer/unlock-credits/purchase")).toBe(true);
    expect(isPaymentMutationPath("/api/employer/opportunities/12/sponsor")).toBe(true);
    expect(isPaymentMutationPath("/api/employer/opportunities")).toBe(false);
  });

  it("never allows foreign navigations, credential URLs or non-asset cross-origin posts", () => {
    expect(allowedEmployerBrowserRequest({ method: "GET", url: "https://fonts.googleapis.com/css2?family=Inter", navigation: false })).toBe(true);
    expect(allowedEmployerBrowserRequest({ method: "GET", url: "https://cdn.example.test/app.css", navigation: false })).toBe(true);
    expect(allowedEmployerBrowserRequest({ method: "GET", url: "https://outside.example.test/", navigation: true })).toBe(false);
    expect(allowedEmployerBrowserRequest({ method: "POST", url: "https://outside.example.test/collect", navigation: false })).toBe(false);
    expect(allowedEmployerBrowserRequest({ method: "GET", url: "https://user:pass@skipwait.me/employer", navigation: true })).toBe(false);
    expect(allowedEmployerBrowserRequest({ method: "GET", url: "javascript:alert(1)", navigation: false })).toBe(false);
    expect(allowedEmployerBrowserRequest({ method: "GET", url: "https://skipwait.me/\n", navigation: true })).toBe(false);
    expect(allowedEmployerBrowserRequest({ method: "TRACE", url: `${CANONICAL_ORIGIN}/employer`, navigation: true })).toBe(false);
    expect(allowedEmployerBrowserRequest({ method: "GET", url: `${CANONICAL_ORIGIN}/employer`, navigation: "yes" as never })).toBe(false);
  });
});

const stepEntry = (viewport: string, phase: string, step: string) => ({
  viewport, phase, step, status: 200,
  captures: [`${phase}-${step}-${viewport}.png`], snapshots: [`${phase}-${step}-${viewport}.yml`], fails: [],
});
const summaryFixture = (overrides: Record<string, unknown> = {}) => {
  const steps = VIEWPORT_LABELS.flatMap(viewport => [
    ...["employer-dashboard", "employer-talent", "employer-billing", "employer-sponsorship"].map(step => stepEntry(viewport, "employer", step)),
    ...["opening-my-openings-live", "opening-wall", "opening-company-page", "opening-closed"].map(step => stepEntry(viewport, "opening", step)),
    ...(viewport === "desktop" ? [stepEntry(viewport, "opening", "opening-published")] : []),
  ]);
  return {
    origin: CANONICAL_ORIGIN,
    mode: "employer",
    release: { api: API, web: WEB },
    stableRelease: true,
    signIn: {
      employer: { ok: true, identityVerified: true, status: 200 },
      referrer: { ok: true, identityVerified: true, status: 200 },
    },
    employer: {
      status: "verified",
      numbers: { matched: true },
      intro: { status: "boundary", boundary: "refused_until_consent", sent: false },
      unlockGate: { status: "verified", reason: "insufficient_refused" },
      paymentRequests: [],
    },
    opening: {
      status: "verified", id: 7, companyDomain: REVIEWER_DOMAIN, roleTitle: qaOpeningTitle(RUN_ID),
      myOpenings: true, wall: true, companyPage: { status: "verified", slug: "acme", blocker: null },
      closed: true, cleanupClosed: false, staleClosed: 0,
    },
    steps,
    failureCode: null,
    failures: [],
    ...overrides,
  };
};

describe("complete evidence requires every screen, number proof and a closed opening", () => {
  it("accepts a complete verified employer + opening journey for both viewports", () => {
    expect(completenessProblems(summaryFixture())).toEqual([]);
  });

  it("never passes a missing screen, capture, identity, release or duplicate artifact", () => {
    const summary = summaryFixture();
    const withoutStep = { ...summary, steps: summary.steps.filter(step => step.step !== "employer-billing") };
    expect(completenessProblems(withoutStep)).not.toEqual([]);
    const withoutCapture = { ...summary, steps: summary.steps.map((step, index) => index === 0 ? { ...step, captures: [] } : step) };
    expect(completenessProblems(withoutCapture)).not.toEqual([]);
    const duplicate = { ...summary, steps: summary.steps.map((step, index) => index === 1 ? { ...step, captures: summary.steps[0].captures, snapshots: summary.steps[0].snapshots } : step) };
    expect(completenessProblems(duplicate)).toContain("Duplicate employer QA evidence artifact");
    expect(completenessProblems({ ...summary, stableRelease: false })).not.toEqual([]);
    expect(completenessProblems({ ...summary, signIn: { ...summary.signIn, referrer: { ok: true, identityVerified: false, status: 200 } } })).not.toEqual([]);
    expect(completenessProblems({ ...summary, failureCode: "employer_account_missing" })).not.toEqual([]);
    expect(completenessProblems({ ...summary, employer: { ...summary.employer, numbers: { matched: false } } })).not.toEqual([]);
    expect(completenessProblems({ ...summary, employer: { ...summary.employer, paymentRequests: ["POST /api/employer/unlock-credits/purchase"] } })).not.toEqual([]);
  });

  it("accounts for the company page and never passes while it is blocked or the opening stays open", () => {
    const blocked = summaryFixture({
      opening: {
        status: "blocked", id: 7, companyDomain: REVIEWER_DOMAIN, roleTitle: qaOpeningTitle(RUN_ID),
        myOpenings: true, wall: true, companyPage: { status: "blocked", slug: null, blocker: "company_page_unlisted" },
        closed: true, cleanupClosed: false, staleClosed: 0,
      },
      steps: summaryFixture().steps.filter(step => step.step !== "opening-company-page"),
    });
    expect(completenessProblems(blocked).some(message => message.includes("company page is unavailable"))).toBe(true);
    const leftOpen = summaryFixture({ opening: { ...summaryFixture().opening, closed: false, cleanupClosed: false } });
    expect(completenessProblems(leftOpen).some(message => message.includes("was left open"))).toBe(true);
    const cleaned = summaryFixture({ opening: { ...summaryFixture().opening, closed: false, cleanupClosed: true } });
    expect(completenessProblems(cleaned)).toEqual([]);
    const sent = summaryFixture({
      employer: { ...summaryFixture().employer, intro: { status: "sent", boundary: "consented_seeker", sent: true } },
    });
    expect(completenessProblems(sent).some(message => message.includes("employer-intro-sent"))).toBe(true);
    expect(completenessProblems({ ...sent, steps: [...sent.steps, stepEntry("desktop", "employer", "employer-intro-sent")] })).toEqual([]);
  });
});

describe("live QA workflow wiring", () => {
  const workflow = readFileSync(new URL("../.github/workflows/live-qa.yml", import.meta.url), "utf8");
  const start = workflow.indexOf("\n  employer:\n");
  const job = start < 0 ? "" : workflow.slice(start);

  it("adds employer as a manual-only dispatch mode isolated from scheduled navigation", () => {
    const options = workflow.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim()) ?? [];
    expect(options).toContain("privacy");
    expect(options).toContain("employer");
    expect(workflow).toContain("inputs.mode != 'employer'");
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'employer'");
    expect(job).toContain("ref: ${{ github.ref }}");
    expect(job).toContain("runs-on: ubuntu-24.04");
    expect(job).toMatch(/permissions:\n      contents: read\n    timeout-minutes:/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs|GH_TOKEN/);
  });

  it("masks the demo secrets before running, passes them only through env and retains redacted evidence", () => {
    const command = "node scripts/live-qa-employer.mjs";
    expect(job.indexOf("::add-mask::$EMPLOYER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$REFERRER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$EMPLOYER")).toBeLessThan(job.indexOf(command));
    expect(job.indexOf("::add-mask::$REFERRER")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("REVIEWER_EMPLOYER_PASSWORD: ${{ secrets.REVIEWER_EMPLOYER_PASSWORD }}");
    expect(job).toContain("REVIEWER_REFERRER_PASSWORD: ${{ secrets.REVIEWER_REFERRER_PASSWORD }}");
    expect(job).toContain(command);
    expect(job).toContain("pnpm install --frozen-lockfile");
    expect(job).toContain("pnpm exec playwright install --with-deps chromium");
    expect(job).toContain("always() && hashFiles('live-qa/employer/summary.json') != ''");
    expect(job).toContain("path: live-qa/employer/");
    expect(job).not.toMatch(/\/api\/employer\/unlock-credits\/purchase|razorpay|chargebee|stripe|paypal/i);
  });

  it("runs only on manual dispatch and has enough time for both journeys", () => {
    const timeout = Number(job.match(/timeout-minutes: (\d+)/)?.[1]);
    expect(timeout).toBeGreaterThanOrEqual(15);
    expect(job).not.toMatch(/schedule|workflow_run/);
    expect(SUMMARY_PATH).toBe("live-qa/employer/summary.json");
  });

  it("waits for one visible match where a page repeats the selected opening title", () => {
    const runner = readFileSync(new URL("./live-qa-employer.mjs", import.meta.url), "utf8");
    expect(runner).toContain("page.getByText(summary.opening.roleTitle, { exact: true }).first()");
    expect(runner.match(/getByText\(roleTitle, \{ exact: true \}\)\.first\(\)/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe("employer runner failure boundaries", () => {
  const artifacts = new Map<string, string>();

  const fixture = (options: {
    authStatus?: number; employerAuthStatus?: number; referrerAuthStatus?: number; authThrows?: boolean;
    employerEmail?: string; referrerEmail?: string; healthStatus?: number;
    accountStatus?: number; accountBody?: unknown; accountCache?: string;
  } = {}) => {
    artifacts.clear();
    let contextsCreated = 0;
    const makeContext = () => {
      const index = contextsCreated++;
      const role = index === 0 ? "employer" : "referrer";
      const userEmail = role === "employer" ? (options.employerEmail ?? EMPLOYER_EMAIL) : (options.referrerEmail ?? REFERRER_EMAIL);
      const userId = role === "employer" ? 61 : 62;
      const post = vi.fn(async (url: string, init?: { data?: { email?: string } }) => {
        if (url.endsWith("/api/auth/reviewer/sign-in")) {
          if (options.authThrows) throw Error(`${EMPLOYER_SECRET} private@example.test`);
          const email = init?.data?.email ?? "";
          const status = email === EMPLOYER_EMAIL ? (options.employerAuthStatus ?? options.authStatus ?? 200)
            : email === REFERRER_EMAIL ? (options.referrerAuthStatus ?? options.authStatus ?? 200) : 401;
          return { status: () => status, json: async () => ({ signedIn: status === 200 }) };
        }
        return { status: () => 404, json: async () => ({ error: "unexpected" }) };
      });
      const get = vi.fn(async (url: string) => {
        if (url.endsWith("/api/trpc/auth.me")) {
          return { status: () => 200, headers: () => ({}), json: async () => ({ result: { data: { id: userId, email: userEmail, role: "user" } } }) };
        }
        if (url.endsWith("/api/employer/account")) {
          if (options.accountStatus !== undefined) return { status: () => options.accountStatus, headers: () => ({ "cache-control": options.accountCache ?? "private, no-store" }), json: async () => options.accountBody ?? { error: "failed" } };
          return { status: () => 200, headers: () => ({ "cache-control": options.accountCache ?? "private, no-store" }), json: async () => ({ account }) };
        }
        return { status: () => 404, headers: () => ({}), json: async () => ({ error: "unexpected" }) };
      });
      return {
        route: vi.fn(async () => {}),
        request: { post, get, fetch: vi.fn(async () => ({ status: () => 404, json: async () => ({}) })) },
        storageState: vi.fn(async () => ({ cookies: [], origins: [] })),
        newPage: vi.fn(async () => { throw Error(`${EMPLOYER_SECRET} page failure private@example.test`); }),
        setOffline: vi.fn(async () => {}),
        close: vi.fn(async () => {}),
      };
    };
    const contexts: Array<ReturnType<typeof makeContext>> = [];
    const browser = {
      newContext: vi.fn(async () => { const context = makeContext(); contexts.push(context); return context; }),
      close: vi.fn(async () => {}),
    };
    const launch = vi.fn(async () => browser);
    const read = vi.fn(async (route: string) => {
      if (route === "/api/health/ready") return { status: options.healthStatus ?? 200, body: options.healthStatus ? null : { ok: true, state: "ready", commitSha: API }, cacheControl: "no-store" };
      if (route === "/") return { status: 200, body: `<meta name="git-commit" content="${WEB}">`, cacheControl: "no-cache" };
      throw Error("unexpected fixture read");
    });
    const run = (overrides: { employerPassword?: string; referrerPassword?: string; runId?: string } = {}) => runEmployerQa({
      employerPassword: overrides.employerPassword ?? EMPLOYER_SECRET,
      referrerPassword: overrides.referrerPassword ?? REFERRER_SECRET,
      runId: overrides.runId ?? RUN_ID,
      launch, read, outDir: "fixture-evidence",
      makeDir: vi.fn(async () => {}), persist: vi.fn(async (file: string, text: string) => { artifacts.set(file, text); }),
    });
    return { run, read, launch, browser, contexts };
  };

  const assertSanitized = () => {
    const summary = artifacts.get("fixture-evidence/summary.json") ?? "";
    expect(summary).not.toBe("");
    for (const text of artifacts.values()) {
      expect(text).not.toContain(EMPLOYER_SECRET);
      expect(text).not.toContain(REFERRER_SECRET);
      expect(text).not.toContain(EMPLOYER_EMAIL);
      expect(text).not.toContain(REFERRER_EMAIL);
      expect(text).not.toMatch(/private@example\.test/);
    }
    const parsed = JSON.parse(summary) as { failures: string[]; failureCode: string | null };
    expect(parsed.failureCode).toBeTruthy();
    expect(parsed.failures.length).toBeGreaterThan(0);
  };

  beforeEach(() => {
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("GITHUB_EVENT_NAME", "workflow_dispatch");
    vi.stubEnv("GITHUB_RUN_ID", RUN_ID);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); artifacts.clear(); });

  it.each(["schedule", "workflow_run", "push"])("refuses %s before reads, browser or authentication", async event => {
    vi.stubEnv("GITHUB_EVENT_NAME", event);
    const h = fixture();
    const result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("invalid_dispatch_context");
    expect(h.read).not.toHaveBeenCalled();
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.browser.newContext).not.toHaveBeenCalled();
    assertSanitized();
  });

  it("requires both demo secrets before any canonical read or browser launch", async () => {
    const h = fixture();
    const result = await h.run({ employerPassword: "" });
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("demo_credentials_missing");
    expect(h.read).not.toHaveBeenCalled();
    expect(h.launch).not.toHaveBeenCalled();
    assertSanitized();
    const h2 = fixture();
    const result2 = await h2.run({ referrerPassword: "  " });
    expect(result2.summary.failureCode).toBe("demo_credentials_missing");
    expect(h2.launch).not.toHaveBeenCalled();
  });

  it("rejects an invalid secret or missing run id before reads or browser launch", async () => {
    const badSecret = fixture();
    const result = await badSecret.run({ employerPassword: "line\nbreak" });
    expect(result.summary.failureCode).toBe("demo_credentials_invalid");
    expect(badSecret.read).not.toHaveBeenCalled();
    expect(badSecret.launch).not.toHaveBeenCalled();
    const badRun = fixture();
    const result2 = await badRun.run({ runId: "bad id" });
    expect(result2.summary.failureCode).toBe("run_id_invalid");
    expect(badRun.read).not.toHaveBeenCalled();
    expect(badRun.launch).not.toHaveBeenCalled();
    assertSanitized();
  });

  it("fails closed before browser or sign-in when either release identity is unreadable", async () => {
    const h = fixture({ healthStatus: 503 });
    const result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("release_unavailable");
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.browser.newContext).not.toHaveBeenCalled();
    assertSanitized();
  });

  it.each([
    [{ employerAuthStatus: 401 }, "employer_sign_in_rejected"],
    [{ authThrows: true }, "employer_sign_in_request_failed"],
    [{ employerEmail: "other-private@example.test" }, "identity_unverified"],
    [{ referrerAuthStatus: 401 }, "referrer_sign_in_rejected"],
    [{ referrerEmail: "other-private@example.test" }, "identity_unverified"],
  ] as const)("never opens a page or retries after a failed demo sign-in (%j -> %s)", async (options, code) => {
    const h = fixture(options);
    const result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe(code);
    const twoRoles = "referrerAuthStatus" in options || "referrerEmail" in options;
    expect(h.contexts[0]?.request.post).toHaveBeenCalledTimes(1);
    if (twoRoles) expect(h.contexts[1]?.request.post).toHaveBeenCalledTimes(1);
    for (const context of h.contexts) expect(context.newPage).not.toHaveBeenCalled();
    expect(h.browser.close).toHaveBeenCalledTimes(1);
    assertSanitized();
  });

  it.each([
    [{ accountStatus: 403, accountBody: { error: "Employer access is required" } }, "employer_account_read_failed"],
    [{ accountStatus: 200, accountBody: { account: null } }, "employer_account_missing"],
    [{ accountStatus: 200, accountBody: { account: { ...account, approvalStatus: "pending" } } }, "employer_account_not_approved"],
    [{ accountStatus: 200, accountBody: { account: { ...account, credits: -1 } } }, "employer_account_malformed"],
    [{ accountStatus: 200, accountBody: { account }, accountCache: "public, max-age=60" }, "employer_account_cache_invalid"],
  ] as const)("stops on an unusable employer account without persisting private data (%j -> %s)", async (options, code) => {
    const h = fixture(options);
    const result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe(code);
    expect(result.summary.employer.status).toBe("failed");
    expect(h.contexts[0]?.request.post).toHaveBeenCalledWith(`${ORIGIN}/api/auth/reviewer/sign-in`, expect.objectContaining({ data: { email: EMPLOYER_EMAIL, password: EMPLOYER_SECRET }, maxRedirects: 0 }));
    expect(h.browser.close).toHaveBeenCalledTimes(1);
    assertSanitized();
  });
});


describe("D-536 opening-company slug for the demo referrer domain", () => {
  it("derives reviewer from reviewer.skipwait.me with the shared slug rule", () => {
    expect(companySlugFromDomain("reviewer.skipwait.me")).toBe("reviewer");
    expect(companySlugFromDomain("www.Acme-Corp.com")).toBe("acme-corp");
    expect(companySlugFromDomain("single")).toBe("single");
  });

  it("accepts the factual minimal company detail payload for an unlisted domain", () => {
    const parsed = companyDetailResponseSchema.safeParse({
      company: {
        slug: "reviewer", name: "reviewer.skipwait.me", initials: "RS", industry: "", location: "",
        functions: [], blurb: "", domains: ["reviewer.skipwait.me"], referrerPresence: "none",
      },
    });
    expect(parsed.success).toBe(true);
    expect(companyDetailResponseSchema.safeParse({ company: { slug: "reviewer", name: "" } }).success).toBe(false);
  });
});
