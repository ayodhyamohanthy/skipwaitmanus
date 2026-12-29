import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { profiles, users, workEmailOtpReceipts } from "../drizzle/schema";
import { REFERRER, resetStore, store } from "./documentAccess.testkit";
import { completeWorkEmailOtpEnrollment, provisionWorkEmailIdentity, renewVerifiedWorkEmail, saveVerifiedWorkEmail } from "./db";
import { isReferrerReverifyCurrent } from "../shared/reverify";
import { isVerifiedReferrerProfile } from "../shared/flowBaseline";
import { isOpenReferrer } from "./referrerAvailability";
import { workEmailStorageKeys } from "./workEmailKey";

/*
 * D-20000 / D-529 / D-494: a fresh work-email code makes a referrer fresh again. The /verify path
 * completes through completeWorkEmailOtpEnrollment, whose upsert renewed workEmailVerifiedAt but
 * left workEmailBouncedAt and workEmailConfirmSentAt set, so a re-verified bounced referrer stayed
 * stale, uncounted in D-018 coverage and closed to asks. Runs the real store (server/db.ts) over
 * the in-memory drizzle client.
 */

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const DAY_MS = 24 * 60 * 60 * 1000;
const EMAIL = "riya@acme.com";
const RECEIPT = "receipt-reverify-1";

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  vi.stubEnv("REVERIFY_ENFORCE", "true");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  resetStore();
});
afterEach(() => { vi.unstubAllEnvs(); });

function profileOf(userId: number) {
  const row = store.rows(profiles).find(candidate => candidate.userId === userId);
  if (!row) throw new Error(`Missing profile fixture for user ${userId}`);
  return row;
}

/** The stored profile as the freshness predicates read it. */
function candidateOf(userId: number) {
  const row = profileOf(userId);
  return {
    accountType: typeof row.accountType === "string" ? row.accountType : null,
    workEmailDomain: typeof row.workEmailDomain === "string" ? row.workEmailDomain : null,
    workEmailVerifiedAt: row.workEmailVerifiedAt instanceof Date ? row.workEmailVerifiedAt : null,
    workEmailBouncedAt: row.workEmailBouncedAt instanceof Date ? row.workEmailBouncedAt : typeof row.workEmailBouncedAt === "string" ? row.workEmailBouncedAt : null,
    paused: row.paused === true,
    referralCapacity: typeof row.referralCapacity === "number" ? row.referralCapacity : null,
  };
}

function isOpenNow(userId: number): boolean {
  const candidate = candidateOf(userId);
  return isOpenReferrer(candidate, "acme.com", 0, Date.now());
}

/** The referrer's work email: verified 40 days ago, hard-bounced yesterday, day-25 confirm sent 2 days ago. */
async function bounceReferrer(userId: number, profileId: number) {
  const verifiedAt = new Date(Date.now() - 40 * DAY_MS);
  await store.db.update(profiles).set({
    workEmailVerifiedAt: verifiedAt,
    workEmailBouncedAt: new Date(Date.now() - 1 * DAY_MS),
    workEmailConfirmSentAt: new Date(Date.now() - 2 * DAY_MS),
  }).where(eq(profiles.id, profileId));
  return verifiedAt;
}

describe("AUTH-reverify-clear-bounce: a fresh work-email code clears the bounce markers", () => {
  it("completeWorkEmailOtpEnrollment clears both markers so the re-verified referrer is fresh, open and counted", async () => {
    const verifiedAt = await bounceReferrer(REFERRER, 31);
    const before = candidateOf(REFERRER);
    expect(before.workEmailBouncedAt).toBeTruthy();
    expect(isReferrerReverifyCurrent(before.workEmailVerifiedAt, Date.now(), before.workEmailBouncedAt)).toBe(false);
    expect(isOpenNow(REFERRER)).toBe(false);

    await store.db.insert(workEmailOtpReceipts).values({
      id: 3, receiptHash: createHash("sha256").update(RECEIPT).digest("hex"), email: workEmailStorageKeys(EMAIL).write,
      userId: REFERRER, purpose: "work_email_enrollment", expiresAt: new Date(Date.now() + 10 * 60_000), usedAt: null,
    });
    const result = await completeWorkEmailOtpEnrollment({ receipt: RECEIPT, email: EMAIL, userId: REFERRER });
    expect(result).toMatchObject({ workEmailDomain: "acme.com", replayed: false });
    expect(result.reward.rewarded).toBe(false);

    const after = profileOf(REFERRER);
    expect(after.workEmailBouncedAt).toBeNull();
    expect(after.workEmailConfirmSentAt).toBeNull();
    const renewed = candidateOf(REFERRER);
    expect(renewed.workEmailVerifiedAt).toBeInstanceOf(Date);
    expect(renewed.workEmailVerifiedAt?.getTime() ?? 0).toBeGreaterThan(verifiedAt.getTime());
    expect(isReferrerReverifyCurrent(renewed.workEmailVerifiedAt, Date.now(), renewed.workEmailBouncedAt)).toBe(true);
    expect(isOpenNow(REFERRER)).toBe(true);
    expect(isVerifiedReferrerProfile({
      accountType: renewed.accountType, workEmailDomain: renewed.workEmailDomain,
      workEmailVerifiedAt: renewed.workEmailVerifiedAt, workEmailBouncedAt: renewed.workEmailBouncedAt, reverifyCurrent: true,
    })).toBe(true);

    const replay = await completeWorkEmailOtpEnrollment({ receipt: RECEIPT, email: EMAIL, userId: REFERRER });
    expect(replay.replayed).toBe(true);
    expect(profileOf(REFERRER).workEmailBouncedAt).toBeNull();
    expect(profileOf(REFERRER).workEmailConfirmSentAt).toBeNull();
  });

  it("provisionWorkEmailIdentity clears both markers on an existing bounced profile", async () => {
    await store.db.insert(users).values({ id: 50, openId: `workemail_${EMAIL}`, email: EMAIL });
    await store.db.insert(profiles).values({
      id: 60, userId: 50, accountType: "referrer", workEmailDomain: "acme.com",
      workEmailVerifiedAt: new Date(Date.now() - 40 * DAY_MS),
      workEmailBouncedAt: new Date(Date.now() - 1 * DAY_MS), workEmailConfirmSentAt: new Date(Date.now() - 2 * DAY_MS),
    });
    await provisionWorkEmailIdentity(EMAIL);
    const after = profileOf(50);
    expect(after.workEmailBouncedAt).toBeNull();
    expect(after.workEmailConfirmSentAt).toBeNull();
    expect(isOpenNow(50)).toBe(true);
  });

  it("saveVerifiedWorkEmail and renewVerifiedWorkEmail still clear both markers", async () => {
    await bounceReferrer(REFERRER, 31);
    const saved = await saveVerifiedWorkEmail(REFERRER, EMAIL);
    expect(saved?.workEmailBouncedAt).toBeNull();
    expect(saved?.workEmailConfirmSentAt).toBeNull();
    expect(isOpenNow(REFERRER)).toBe(true);

    await bounceReferrer(REFERRER, 31);
    expect(await renewVerifiedWorkEmail(REFERRER, "acme.com", Date.now())).toBe(true);
    const renewed = profileOf(REFERRER);
    expect(renewed.workEmailBouncedAt).toBeNull();
    expect(renewed.workEmailConfirmSentAt).toBeNull();
    expect(isOpenNow(REFERRER)).toBe(true);
  });
});
