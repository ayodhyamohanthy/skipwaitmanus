// D-724 (REVERIFY-enforce-release) composed journey: real server code and real MySQL, fictional accounts,
// no provider call and no real money. A referrer whose work email was verified 31 days ago gets one
// re-verification notice from the hourly sweep, is not routed a new request while stale, routes the
// next request after the one-click renewal, and still routes today's way while REVERIFY_ENFORCE is off.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { test, expect } from "playwright/test";
import { notifications, profiles, referralAttachments, referralRequests, tokenBalances, users } from "../drizzle/schema";
import { createWorkEmailReverifySweep, listDueReferrers } from "../server/workEmailReverifySweep";
import { currentMonthlyCycleKey } from "../shared/subscriptionPlans";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") throw new Error("The reverify-enforce QA journey requires the local e2e database");
process.env.DATABASE_URL = target.href;

const DAY = 86_400_000;

async function seed(suffix: string, verifiedAt: Date) {
  const db = await import("../server/db");
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const domain = `reverify-${suffix}.example`;
  const [seeker] = await fx.insert(users).values({ openId: `qa-reverify-seeker-${suffix}`, name: "QA Seeker", email: `qa-seeker-${suffix}@example.invalid`, loginMethod: "test_seed" }).$returningId();
  const [referrer] = await fx.insert(users).values({ openId: `qa-reverify-referrer-${suffix}`, name: "QA Referrer", email: `qa-referrer@${domain}`, loginMethod: "test_seed" }).$returningId();
  await fx.insert(profiles).values({ userId: referrer.id, accountType: "referrer", company: "Fictional QA Co", workEmail: `qa-referrer@${domain}`, workEmailDomain: domain, workEmailVerifiedAt: verifiedAt, paused: false, referralCapacity: 3, notifyNewAsk: true });
  // FIRST-REQUEST-FREE: the journey routes a second request, so its seeker carries a validated card.
  await fx.insert(tokenBalances).values({ userId: seeker.id, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3, monthlyCreditsRemaining: 3, monthlyCycleKey: currentMonthlyCycleKey(new Date()), cardValidatedAt: new Date() });
  const [a1] = await fx.insert(referralAttachments).values({ ownerId: seeker.id, fileName: "fictional-resume.pdf", fileKey: `fictional/reverify-${suffix}-1.pdf`, mimeType: "application/pdf", fileSize: 20 }).$returningId();
  const [a2] = await fx.insert(referralAttachments).values({ ownerId: seeker.id, fileName: "fictional-resume.pdf", fileKey: `fictional/reverify-${suffix}-2.pdf`, mimeType: "application/pdf", fileSize: 20 }).$returningId();
  const send = (key: string, attachmentId: number) => db.createCompanyReferralRequest(seeker.id, {
    selectedCompany: { name: "Fictional QA Co", domains: [domain] },
    targetRoleUrl: `https://careers.${domain}/jobs/platform-engineer`,
    personalPitch: "I build reliable systems and would like to join your engineering team.",
    attachmentIds: [attachmentId], idempotencyKey: key,
  });
  const askNotices = async (requestId: number) => fx.select().from(notifications).where(and(eq(notifications.userId, referrer.id), eq(notifications.kind, "ask_new"), eq(notifications.refId, requestId)));
  return { db, fx, domain, seeker, referrer, a1: a1.id, a2: a2.id, send, askNotices };
}

test("stale referrer is held, gets one notice, then routes the next request after renewal", async () => {
  process.env.BANDED_SALES_ENABLED = "false";
  process.env.REVERIFY_ENFORCE = "true";
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const now = new Date();
  const stale = new Date(now.getTime() - 31 * DAY);
  const { db, fx, domain, referrer, a1, a2, send, askNotices } = await seed(suffix, stale);

  // 1. Stale: not routed, no ask_new notice, request waits for coverage.
  const first = await send(`reverify-stale-${suffix}-1`, a1);
  expect(await askNotices(first.requestId)).toHaveLength(0);
  const [waiting] = await fx.select().from(referralRequests).where(eq(referralRequests.id, first.requestId));
  expect(waiting.waitingForCoverage).toBe(true);

  // 2. Hourly sweep sends exactly one notice and marks it; a second run sends nothing.
  const sent: string[] = [];
  const sweep = createWorkEmailReverifySweep({
    listDue: async (cutoff, limit) => (await listDueReferrers(cutoff, limit)).filter(c => c.userId === referrer.id),
    log: () => {},
    passwordEveryone: () => false,
    enforce: () => true,
    sendNotice: async candidate => { sent.push(candidate.email ?? ""); return { sent: true }; },
    markNotified: (candidate, atMs) => db.markWorkEmailConfirmSent(candidate.userId, atMs),
  });
  expect(await sweep({ nowMs: now.getTime(), windowKey: `w1-${suffix}` })).toEqual({ processed: 1, failed: 0 });
  expect(sent).toEqual([`qa-referrer@${domain}`]);
  expect(await sweep({ nowMs: now.getTime() + 60_000, windowKey: `w2-${suffix}` })).toEqual({ processed: 0, failed: 0 });
  expect(sent).toHaveLength(1);
  const [profile] = await fx.select().from(profiles).where(eq(profiles.userId, referrer.id));
  expect(profile.workEmailConfirmSentAt).not.toBeNull();

  // 3. Renewal makes the referrer fresh; the next ask routes and notifies them.
  expect(await db.renewVerifiedWorkEmail(referrer.id, domain, now.getTime())).toBe(true);
  const second = await send(`reverify-stale-${suffix}-2`, a2);
  expect(await askNotices(second.requestId)).toHaveLength(1);
  const [routed] = await fx.select().from(referralRequests).where(eq(referralRequests.id, second.requestId));
  expect(routed.waitingForCoverage).toBe(false);
});

test("with REVERIFY_ENFORCE off a stale referrer still routes as today (rollback)", async () => {
  process.env.BANDED_SALES_ENABLED = "false";
  process.env.REVERIFY_ENFORCE = "false";
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const now = new Date();
  const { a1, send, askNotices } = await seed(suffix, new Date(now.getTime() - 31 * DAY));
  const first = await send(`reverify-off-${suffix}-1`, a1);
  expect(await askNotices(first.requestId)).toHaveLength(1);
});
