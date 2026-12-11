import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifications } from "../drizzle/schema";
import { COLLEAGUE, OUTSIDER, REFERRER, REQUEST_ID, RESUME_ID, SEEKER, documentAccessApp, resetStore, store } from "./documentAccess.testkit";
import { getClaimedCompanyReferralDetail, oneClickReviewReferralRequest, updateReferralProgress } from "./db";

/*
 * FIRSTVISIT-hired-ending (docs/plans/FIRSTVISIT-fixes.md §2.22), on the real
 * store over the in-memory database. Live, Dec 9 2026: once the seeker marked
 * Hired the referrer who had accepted the request got "This thread isn't
 * available" (GET /api/company-referrals/:id answered 404) and an alert titled
 * "Referral progress: Closed".
 *
 * The thread stays readable for the referrer whose own acceptance is recorded;
 * the résumé stays closed (D-019(e): closing revokes the grant and that rule is
 * untouched here); nobody else gains anything; and the alert names the outcome.
 */

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn(), capture: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
vi.mock("./sentry", async importOriginal => ({ ...(await importOriginal<typeof import("./sentry")>()), captureServerError: mocks.capture }));

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  mocks.capture.mockReset();
  resetStore();
});
afterEach(() => { vi.unstubAllEnvs(); });

const ACCEPTED_AT = new Date("2026-12-01T10:00:00Z");
const detailOf = (user: number) => request(documentAccessApp()).get(`/api/company-referrals/${REQUEST_ID}`).set("x-test-user", String(user));
const fileStatus = async (user: number) => (await request(documentAccessApp()).get(`/api/documents/${RESUME_ID}`).set("x-test-user", String(user))).status;
const alertTitlesFor = (user: number) => store.rows(notifications).filter(notice => notice.userId === user).map(notice => String(notice.title));

/** The live sequence: the referrer accepts and marks Referred; the seeker records the interview, then Hired. */
async function hiredBySeeker() {
  await oneClickReviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" });
  await updateReferralProgress(REFERRER, { requestId: REQUEST_ID, status: "intro_made" });
  await updateReferralProgress(SEEKER, { requestId: REQUEST_ID, status: "interview" });
  await updateReferralProgress(SEEKER, { requestId: REQUEST_ID, status: "closed" });
}

describe("after Hired the referrer who accepted keeps the thread, and only the thread", () => {
  it("loads the request for the accepting referrer: name shown, files listed but never linked", async () => {
    await hiredBySeeker();

    expect(await getClaimedCompanyReferralDetail(REFERRER, REQUEST_ID)).toMatchObject({ status: "closed", candidateName: "Avery Example", documentAccessActive: false });

    const response = await detailOf(REFERRER);
    expect(response.status).toBe(200);
    expect(response.body.request).toMatchObject({ id: REQUEST_ID, status: "closed", candidateName: "Avery Example" });
    const files = response.body.request.attachments as Array<{ url?: string | null }>;
    expect(files).toHaveLength(1);
    expect(files.every(file => !file.url)).toBe(true);
  });

  it("keeps the résumé closed to the referrer and open to the seeker (D-019(e) unchanged)", async () => {
    await hiredBySeeker();

    expect(await fileStatus(REFERRER)).toBe(404);
    expect(await fileStatus(SEEKER)).toBe(307);
  });

  it("opens nothing for a colleague, another company's employee or the seeker on this employee-only route", async () => {
    await hiredBySeeker();

    for (const person of [COLLEAGUE, OUTSIDER, SEEKER]) {
      expect((await detailOf(person)).status, `person ${person}`).toBe(404);
      expect(await getClaimedCompanyReferralDetail(person, REQUEST_ID), `person ${person}`).toBeUndefined();
    }
  });

  it("stays hidden when the assigned referrer never accepted it themselves (a grant or an assignment is not an acceptance)", async () => {
    resetStore({ ask: { status: "closed", referrerId: REFERRER } });

    expect((await detailOf(REFERRER)).status).toBe(404);
  });

  it("stays hidden from a referrer who passed on it, even with an old acceptance on record", async () => {
    resetStore({ ask: { status: "closed", referrerId: REFERRER }, acceptance: { by: REFERRER, at: ACCEPTED_AT }, passedBy: [REFERRER] });

    expect((await detailOf(REFERRER)).status).toBe(404);
  });

  it("opens for no employee when a request closed with nobody assigned (it expired unclaimed)", async () => {
    resetStore({ ask: { status: "closed", referrerId: null } });

    for (const person of [REFERRER, COLLEAGUE]) expect((await detailOf(person)).status, `person ${person}`).toBe(404);
  });
});

describe("the alert names the outcome", () => {
  it("tells the referrer 'Hired' when the seeker records it, never 'Closed'", async () => {
    await hiredBySeeker();

    const titles = alertTitlesFor(REFERRER);
    expect(titles).toContain("Referral progress: Hired");
    expect(titles).not.toContain("Referral progress: Closed");
  });

  it("leaves the earlier milestones' wording as it was", async () => {
    await hiredBySeeker();

    expect(alertTitlesFor(REFERRER)).toContain("Referral progress: Interview");
    expect(alertTitlesFor(SEEKER)).toContain("Referral progress: Introduction made");
  });

  it("tells the seeker 'Hired' when the referrer records it", async () => {
    await oneClickReviewReferralRequest(REFERRER, { requestId: REQUEST_ID, decision: "approved", vouchBasis: "known_work" });
    await updateReferralProgress(REFERRER, { requestId: REQUEST_ID, status: "closed" });

    const titles = alertTitlesFor(SEEKER);
    expect(titles).toContain("Referral progress: Hired");
    expect(titles).not.toContain("Referral progress: Closed");
  });
});
