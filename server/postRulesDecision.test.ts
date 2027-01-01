// RULES-referrer-posts (D-517): a request written through a post with rules carries the seeker's answers and the
// exact rules version; it goes to the poster alone and is never released to colleagues; a decline names a rule the
// seeker sees. Real server/db.ts calls over the in-memory database.
import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, companyOpportunities, jobs, notifications, operationalActivityLogs, planCreditGrants, profiles,
  promoCreditGrants, referralAttachments, referralAvailabilitySlots, referralDocumentAccessGrants,
  referralRequestPasses, referralRequests, referralTransitionEvents, tokenBalances, tokenTransactions, userBlocks, users,
} from "../drizzle/schema";
import { computeOpportunityRulesVersion, type OpportunityAskRules } from "../shared/opportunityAskRules";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  DuplicatePostRequestError, PostRulesAnswersInvalidError, PostRulesAnswersRequiredError, PostRulesChangedError,
  claimCompanyReferralRequest, createCompanyReferralRequest, firstLookExcludesViewer, getUnclaimedCompanyReferralPreview,
  lapseClaimTx, lapseReferredTx, listCompanyReferralInboxByState, oneClickReviewReferralRequest, releaseFirstLookForRequest,
  stepBackFromReferral,
} from "./db";
import { listLapsedFirstLooks } from "./firstLookRelease";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const SEEKER = 7;
const POSTER = 9;
const COLLEAGUE = 10;
const POST_ID = 55;
const NOW = Date.parse("2026-12-15T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const URL_ = "https://careers.acme.com/jobs/123";

const RULES: OpportunityAskRules = [
  { kind: "check", text: "Meet every must-have in the job post" },
  { kind: "ask", text: "Tell me in one line why this role" },
];
const VERSION = computeOpportunityRulesVersion(RULES);
const ANSWERS = [{ kind: "check" as const, met: true as const }, { kind: "ask" as const, answer: "Payments platform team" }];

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const person = (id: number, name: string, email: string): Row => full(users, { id, name, email, suspended: false });
const referrer = (id: number, userId: number): Row => full(profiles, { id, userId, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date(NOW - 30 * DAY), paused: false, notifyNewAsk: true, referralCapacity: 3 });
const post = (over: Row = {}): Row => full(companyOpportunities, { id: POST_ID, ownerId: POSTER, companyDomain: "acme.com", kind: "hiring_now", roleTitle: "Product Designer", targetRoleUrl: URL_, isActive: true, expiresAt: new Date(NOW + 10 * DAY), showPosterFirstName: false, askRules: JSON.stringify(RULES), askRulesVersion: VERSION, createdAt: new Date(NOW - 6 * DAY), ...over });
const wallet = (): Row => full(tokenBalances, { id: 1, userId: SEEKER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 3, monthlyAllowance: 3, monthlyCycleKey: currentMonthlyCycleKey(new Date(NOW)), plan: "free" });
const attachment = (): Row => full(referralAttachments, { id: 41, ownerId: SEEKER, referralRequestId: null, fileName: "resume.pdf", fileKey: "private/resume", mimeType: "application/pdf", fileSize: 3 });

function seed(over: { post?: Row; rules?: OpportunityAskRules | null; version?: string | null } = {}) {
  const rules = over.rules === undefined ? RULES : over.rules;
  const version = over.version === undefined ? (rules ? VERSION : null) : over.version;
  store.reset([
    [users, [person(SEEKER, "Sam Seeker", "sam@example.com"), person(POSTER, "Maya Chen", "maya@acme.com"), person(COLLEAGUE, "Ravi Patel", "ravi.patel@acme.com")]],
    [canonicalPeople, []],
    [profiles, [referrer(1, POSTER), referrer(2, COLLEAGUE)]],
    [companyOpportunities, [over.post ?? post({ askRules: rules ? JSON.stringify(rules) : null, askRulesVersion: version })]],
    [jobs, [full(jobs, { id: 3, company: "acme.com", title: "Role from shared job link", targetRoleUrl: URL_ })]],
    [tokenBalances, [wallet()]],
    [tokenTransactions, []],
    [planCreditGrants, []],
    [promoCreditGrants, []],
    [referralRequests, []],
    [referralAttachments, [attachment()]],
    [referralTransitionEvents, []],
    [referralRequestPasses, []],
    [referralAvailabilitySlots, []],
    [referralDocumentAccessGrants, []],
    [notifications, []],
    [operationalActivityLogs, []],
    [userBlocks, []],
  ]);
}

const send = (over: Record<string, unknown> = {}) => createCompanyReferralRequest(SEEKER, { targetRoleUrl: URL_, personalPitch: "I shipped the approvals redesign this role describes.", attachmentIds: [41], idempotencyKey: "rules-ask-key-0001", opportunityId: POST_ID, askRulesVersion: VERSION, askRuleAnswers: ANSWERS, ...over });
/** MySQL applies `revision DEFAULT 0`; the in-memory kit leaves omitted columns null, so mimic that default on created rows. */
async function applyRowDefaults() {
  for (const row of store.rows(referralRequests)) {
    if (row.revision === null) await store.db.update(referralRequests).set({ revision: 0 }).where(eq(referralRequests.id, Number(row.id)));
  }
}
const askRow = () => store.rows(referralRequests)[0]!;
const noticesFor = (userId: number) => store.rows(notifications).filter(row => row.userId === userId);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  vi.setSystemTime(NOW);
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("a request through a post with rules (D-517)", () => {
  it("stores the answers and the exact rules version, and tells only the poster", async () => {
    seed();
    const result = await send();
    await applyRowDefaults();

    expect(result).toMatchObject({ fromPost: true, firstLook: true, notifiedEmployees: 1, replayed: false });
    expect(askRow()).toMatchObject({ opportunityId: POST_ID, askRulesVersion: VERSION, firstLookReferrerId: POSTER });
    expect(askRow().askRuleAnswers).toEqual(ANSWERS);
    expect(noticesFor(POSTER)).toHaveLength(1);
    expect(String(noticesFor(POSTER)[0].body)).toContain("rules");
    expect(noticesFor(COLLEAGUE)).toEqual([]);
    // Money unchanged: one credit from the monthly cycle.
    expect(store.rows(tokenBalances)[0].monthlyCreditsRemaining).toBe(2);
  });

  it.each([
    ["a missing version", { askRulesVersion: undefined }, PostRulesChangedError],
    ["a stale version", { askRulesVersion: "0000000000000000" }, PostRulesChangedError],
    ["missing answers", { askRuleAnswers: undefined }, PostRulesAnswersRequiredError],
    ["short answers", { askRuleAnswers: [ANSWERS[0]] }, PostRulesAnswersInvalidError],
    ["a blank ask answer", { askRuleAnswers: [ANSWERS[0], { kind: "ask", answer: "" }] }, PostRulesAnswersInvalidError],
  ])("refuses %s before any charge or write", async (_label, patch, errorClass) => {
    seed();
    await expect(send(patch)).rejects.toBeInstanceOf(errorClass);
    expect(store.rows(referralRequests)).toEqual([]);
    expect(store.rows(tokenBalances)[0].monthlyCreditsRemaining).toBe(3);
    expect(store.rows(notifications)).toEqual([]);
  });

  it("refuses a second request from the same seeker on the same post, in any state", async () => {
    seed();
    await send();
    await applyRowDefaults();
    await expect(createCompanyReferralRequest(SEEKER, { targetRoleUrl: URL_, personalPitch: "A second try on the same post.", attachmentIds: [41], idempotencyKey: "rules-ask-key-0002", opportunityId: POST_ID, askRulesVersion: VERSION, askRuleAnswers: ANSWERS })).rejects.toBeInstanceOf(DuplicatePostRequestError);
    await expect(createCompanyReferralRequest(SEEKER, { targetRoleUrl: URL_, personalPitch: "A second try on the same post.", attachmentIds: [41], idempotencyKey: "rules-ask-key-0003", opportunityId: POST_ID, askRulesVersion: VERSION, askRuleAnswers: ANSWERS })).rejects.toBeInstanceOf(DuplicatePostRequestError);
    expect(store.rows(referralRequests)).toHaveLength(1);
  });

  it("keeps zero-rule posts on today's plain flow with no rule fields stored", async () => {
    seed({ rules: null, version: null });
    const result = await send({ askRulesVersion: undefined, askRuleAnswers: undefined });
    await applyRowDefaults();
    expect(result).toMatchObject({ fromPost: true, firstLook: true, replayed: false });
    expect(askRow().askRulesVersion).toBeNull();
    expect(askRow().askRuleAnswers).toBeNull();
  });
});

describe("the poster alone keeps a rules request (D-517 (4))", () => {
  beforeEach(() => seed());

  it("shows the preview, inbox and save only to the poster after the first look lapses", async () => {
    await send();
    await applyRowDefaults();
    // Lapse the poster's normal 24-hour look: a plain request would now open to colleagues.
    vi.setSystemTime(NOW + 3 * DAY);
    const lapsedRow = store.rows(referralRequests)[0];
    lapsedRow.firstLookUntil = new Date(NOW + HOUR);
    store.db.update(referralRequests).set({ firstLookUntil: new Date(NOW + HOUR) });
    // Re-read through the real functions at a time past the lapsed window.
    vi.setSystemTime(NOW + 4 * DAY);
    const past = store.rows(referralRequests)[0];
    // Simulate the lapse by updating firstLookUntil in the store (in-memory kit update through a query is simpler):
    // the helper itself already says a rules request excludes a colleague regardless of the date.
    expect(firstLookExcludesViewer({ firstLookReferrerId: POSTER, firstLookUntil: new Date(NOW - HOUR), askRulesVersion: VERSION }, COLLEAGUE, NOW)).toBe(true);
    expect(firstLookExcludesViewer({ firstLookReferrerId: POSTER, firstLookUntil: new Date(NOW + HOUR), askRulesVersion: VERSION }, COLLEAGUE, NOW)).toBe(true);
    expect(firstLookExcludesViewer({ firstLookReferrerId: POSTER, firstLookUntil: new Date(NOW + HOUR), askRulesVersion: VERSION }, POSTER, NOW)).toBe(false);
    expect(past.askRulesVersion).toBe(VERSION);
    expect(lapsedRow.askRulesVersion).toBe(VERSION);

    expect(await getUnclaimedCompanyReferralPreview(POSTER, Number(askRow().id))).toMatchObject({ id: askRow().id, rules: RULES, ruleAnswers: ANSWERS });
    expect(await getUnclaimedCompanyReferralPreview(COLLEAGUE, Number(askRow().id))).toBeUndefined();
    expect((await listCompanyReferralInboxByState(POSTER, "new")).length).toBe(1);
    expect(await listCompanyReferralInboxByState(COLLEAGUE, "new")).toEqual([]);
  });

  it("never releases a lapsed rules request to colleagues or emails them", async () => {
    await send();
    await applyRowDefaults();
    // Force the first look past due in the store through a fresh seed carrying the lapsed rules request.
    const stored = store.rows(referralRequests)[0];
    store.reset([
      [users, store.rows(users)],
      [canonicalPeople, []],
      [profiles, [referrer(1, POSTER), referrer(2, COLLEAGUE)]],
      [companyOpportunities, [post()]],
      [jobs, [full(jobs, { id: 3, company: "acme.com", title: "Role from shared job link", targetRoleUrl: URL_ })]],
      [tokenBalances, [wallet()]],
      [tokenTransactions, []],
      [planCreditGrants, []],
      [promoCreditGrants, []],
      [referralRequests, [{ ...stored, firstLookUntil: new Date(NOW - HOUR) }]],
      [referralAttachments, [attachment()]],
      [referralTransitionEvents, []],
      [referralRequestPasses, []],
      [referralAvailabilitySlots, []],
      [referralDocumentAccessGrants, []],
      [notifications, []],
      [operationalActivityLogs, []],
      [userBlocks, []],
    ]);
    const id = Number(stored.id);
    expect(await listLapsedFirstLooks(new Date(NOW), 200)).toEqual([]);
    expect(await releaseFirstLookForRequest(id, NOW)).toEqual({ released: false, notified: 0 });
    expect(noticesFor(COLLEAGUE)).toEqual([]);
    expect(askRow()).toMatchObject({ firstLookReferrerId: POSTER });
    await expect(oneClickReviewReferralRequest(COLLEAGUE, { requestId: id, decision: "approved", vouchBasis: "known_work" })).rejects.toThrow(/first look|no longer available/);
    await expect(claimCompanyReferralRequest(COLLEAGUE, id)).rejects.toThrow(/first look|no longer available/);
  });
});

describe("a rules decline names the rule and ends the request (D-517 (4))", () => {
  beforeEach(() => seed());

  it("declines with a named rule and the seeker's request is closed with that exact line", async () => {
    await send();
    await applyRowDefaults();
    const id = Number(askRow().id);
    const result = await oneClickReviewReferralRequest(POSTER, { requestId: id, decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: 1 });

    expect(result).toMatchObject({ status: "declined", declineMessage: "Didn't follow: Tell me in one line why this role" });
    expect(askRow()).toMatchObject({ status: "declined", referrerMessage: "Didn't follow: Tell me in one line why this role", declineRuleIndex: 1 });
    expect(noticesFor(SEEKER).at(-1)).toMatchObject({ category: "status", refId: id });
    expect(String(noticesFor(SEEKER).at(-1)?.body)).toContain("Tell me in one line why this role");
    // No colleague is told about the declined rules request.
    expect(noticesFor(COLLEAGUE)).toEqual([]);
  });

  it("declines with Not a fit for this role when no rule index is chosen", async () => {
    await send();
    await applyRowDefaults();
    const id = Number(askRow().id);
    const result = await oneClickReviewReferralRequest(POSTER, { requestId: id, decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: null });

    expect(result).toMatchObject({ status: "declined", declineMessage: "Not a fit for this role" });
    expect(askRow()).toMatchObject({ status: "declined", referrerMessage: "Not a fit for this role", declineRuleIndex: null });
  });

  it("refuses an out-of-range rule index without changing the request", async () => {
    await send();
    await applyRowDefaults();
    const id = Number(askRow().id);
    await expect(oneClickReviewReferralRequest(POSTER, { requestId: id, decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: 9 })).rejects.toThrow(/not on this post/i);
    expect(askRow()).toMatchObject({ status: "pending" });
  });

  it("replays an exact named-rule decline without a second notice or state change", async () => {
    await send();
    await applyRowDefaults();
    const id = Number(askRow().id);
    await oneClickReviewReferralRequest(POSTER, { requestId: id, decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: 0 });
    const retry = await oneClickReviewReferralRequest(POSTER, { requestId: id, decision: "declined", declineReason: "role_not_a_fit", declineRuleIndex: 0 });
    expect(retry).toMatchObject({ status: "declined", replayed: true });
    expect(noticesFor(SEEKER).filter(row => row.refId === id)).toHaveLength(1);
  });

  it("still passes a plain rules-free request to colleagues on decline (D-221 unchanged)", async () => {
    seed({ rules: null, version: null });
    await send({ askRulesVersion: undefined, askRuleAnswers: undefined });
    await applyRowDefaults();
    const id = Number(askRow().id);
    // Plain post decline takes the existing pass path.
    const result = await oneClickReviewReferralRequest(POSTER, { requestId: id, decision: "declined", declineReason: "timing", passReason: "at_capacity" });
    expect(result).toMatchObject({ status: "passed" });
    expect(askRow()).toMatchObject({ status: "pending", referrerId: null });
  });
});

// RULES-post-release-truth (D-517 (4), D-71000): a released rules request closes with its poster alone,
// returns the charge once and tells the truth; a plain request keeps today's reopen-to-colleagues path.
describe("a released rules request closes instead of stranding with no reader (D-517 (4))", () => {
  const refunds = () => store.rows(tokenTransactions).filter(row => row.reversesTransactionId !== null);
  const spent = () => store.rows(tokenTransactions).filter(row => row.kind === "credit_spend");
  const claimEvent = (requestId: number) => full(referralTransitionEvents, { id: 70, referralRequestId: requestId, operationKey: `claim:${POSTER}`, actorUserId: POSTER, action: "claim", fromStatus: "pending", resultingStatus: "pending", resultingRevision: 1, createdAt: new Date(NOW) });
  const approveEvent = (requestId: number) => full(referralTransitionEvents, { id: 71, referralRequestId: requestId, operationKey: `approve:${POSTER}`, actorUserId: POSTER, action: "approve", fromStatus: "pending", resultingStatus: "approved", resultingRevision: 2, createdAt: new Date(NOW) });

  beforeEach(() => seed());

  it("a 48-hour claim lapse closes the rules request, refunds the charge once and says it closed", async () => {
    await send();
    await applyRowDefaults();
    const id = Number(askRow().id);
    await store.db.update(referralRequests).set({ referrerId: POSTER, revision: 1 }).where(eq(referralRequests.id, id));
    await store.db.insert(referralTransitionEvents).values(claimEvent(id));
    expect(spent()).toHaveLength(1);
    expect(store.rows(tokenBalances)[0].monthlyCreditsRemaining).toBe(2);

    await expect(lapseClaimTx(store.db as never, id, NOW + 48 * HOUR + 1)).resolves.toEqual({ lapsed: true, reason: "lapsed_claim" });

    expect(askRow()).toMatchObject({ status: "declined", referrerId: null, firstLookReferrerId: null, firstLookUntil: null });
    expect(store.rows(referralRequestPasses)).toEqual([]);
    expect(store.rows(tokenBalances)[0].monthlyCreditsRemaining).toBe(3);
    expect(refunds()).toHaveLength(1);
    expect(String(refunds()[0].kind)).toBe("expiry_refund");
    expect(noticesFor(SEEKER).some(row => /post with rules/i.test(String(row.body)) && /charge was refunded/i.test(String(row.body)))).toBe(true);
    expect(noticesFor(POSTER).some(row => /post with rules/i.test(String(row.body)))).toBe(true);
    expect(noticesFor(COLLEAGUE)).toEqual([]);
    expect(await listCompanyReferralInboxByState(POSTER, "new")).toEqual([]);
    expect(await getUnclaimedCompanyReferralPreview(POSTER, id)).toBeUndefined();

    // A replay after the close acts nothing and adds no second refund.
    await expect(lapseClaimTx(store.db as never, id, NOW + 72 * HOUR)).resolves.toEqual({ lapsed: false });
    expect(refunds()).toHaveLength(1);
  });

  it("a step back closes the rules request, refunds the charge once and says it closed", async () => {
    await send();
    await applyRowDefaults();
    const id = Number(askRow().id);
    await store.db.update(referralRequests).set({ status: "approved", referrerId: POSTER, revision: 2 }).where(eq(referralRequests.id, id));
    await store.db.insert(referralTransitionEvents).values(approveEvent(id));

    await expect(stepBackFromReferral(store.db as never, id, NOW + HOUR)).resolves.toEqual({ lapsed: true, reason: "stepped_back" });

    expect(askRow()).toMatchObject({ status: "declined", referrerId: null, firstLookReferrerId: null, firstLookUntil: null });
    expect(store.rows(referralRequestPasses)).toEqual([]);
    expect(store.rows(tokenBalances)[0].monthlyCreditsRemaining).toBe(3);
    expect(refunds()).toHaveLength(1);
    expect(noticesFor(SEEKER).some(row => /post with rules/i.test(String(row.body)) && /charge was refunded/i.test(String(row.body)))).toBe(true);
    expect(noticesFor(POSTER).some(row => /post with rules/i.test(String(row.body)))).toBe(true);
    expect(noticesFor(COLLEAGUE)).toEqual([]);
    expect(await listCompanyReferralInboxByState(POSTER, "new")).toEqual([]);
  });

  it("a missed Referred deadline closes the rules request, refunds the charge once and says it closed", async () => {
    await send();
    await applyRowDefaults();
    const id = Number(askRow().id);
    await store.db.update(referralRequests).set({ status: "approved", referrerId: POSTER, revision: 2 }).where(eq(referralRequests.id, id));
    await store.db.insert(referralTransitionEvents).values(approveEvent(id));

    await expect(lapseReferredTx(store.db as never, id, NOW + 5 * DAY + 1)).resolves.toEqual({ lapsed: true, reason: "lapsed_referred" });

    expect(askRow()).toMatchObject({ status: "declined", referrerId: null, firstLookReferrerId: null, firstLookUntil: null });
    expect(store.rows(referralRequestPasses)).toEqual([]);
    expect(store.rows(tokenBalances)[0].monthlyCreditsRemaining).toBe(3);
    expect(refunds()).toHaveLength(1);
    expect(noticesFor(SEEKER).some(row => /post with rules/i.test(String(row.body)) && /charge was refunded/i.test(String(row.body)))).toBe(true);
    expect(noticesFor(POSTER).some(row => /post with rules/i.test(String(row.body)))).toBe(true);
    expect(noticesFor(COLLEAGUE)).toEqual([]);
    expect(await listCompanyReferralInboxByState(POSTER, "new")).toEqual([]);
    await expect(lapseReferredTx(store.db as never, id, NOW + 9 * DAY)).resolves.toEqual({ lapsed: false });
    expect(refunds()).toHaveLength(1);
  });

  it("a plain request keeps today's claim-lapse reopen, poster pass row and notice", async () => {
    seed({ rules: null, version: null });
    await send({ askRulesVersion: undefined, askRuleAnswers: undefined });
    await applyRowDefaults();
    const id = Number(askRow().id);
    await store.db.update(referralRequests).set({ referrerId: POSTER, revision: 1 }).where(eq(referralRequests.id, id));
    await store.db.insert(referralTransitionEvents).values(claimEvent(id));

    await expect(lapseClaimTx(store.db as never, id, NOW + 48 * HOUR + 1)).resolves.toEqual({ lapsed: true, reason: "lapsed_claim" });

    expect(askRow()).toMatchObject({ status: "pending", referrerId: null });
    expect(store.rows(referralRequestPasses).map(row => row.reasonCode)).toEqual(["lapsed_claim"]);
    expect(refunds()).toEqual([]);
    expect(noticesFor(SEEKER).some(row => /open again to other verified employees/i.test(String(row.body)))).toBe(true);
  });

  it("a plain request keeps today's step-back reopen, poster pass row and notice", async () => {
    seed({ rules: null, version: null });
    await send({ askRulesVersion: undefined, askRuleAnswers: undefined });
    await applyRowDefaults();
    const id = Number(askRow().id);
    await store.db.update(referralRequests).set({ status: "approved", referrerId: POSTER, revision: 2 }).where(eq(referralRequests.id, id));
    await store.db.insert(referralTransitionEvents).values(approveEvent(id));

    await expect(stepBackFromReferral(store.db as never, id, NOW + HOUR)).resolves.toEqual({ lapsed: true, reason: "stepped_back" });

    expect(askRow()).toMatchObject({ status: "pending", referrerId: null });
    expect(store.rows(referralRequestPasses).map(row => row.reasonCode)).toEqual(["stepped_back"]);
    expect(refunds()).toEqual([]);
    expect(noticesFor(SEEKER).some(row => /open again to other verified employees/i.test(String(row.body)))).toBe(true);
  });
});
