import { and, eq } from "drizzle-orm";
import type { APIResponse, BrowserContext, Page } from "playwright/test";
import { z } from "zod";
import { jobs, moderationAppeals, referralRequests, referrerFastTrackLinks, users } from "../../../../drizzle/schema";
import { devSignIn, expect, REFERRER_COMPANY, SEEDED_REFERRER_EMAIL } from "../../../../e2e/fixtures";
import { issueModerationDecision } from "../../../../server/appeals";
import { claimCompanyReferralRequest, getDb } from "../../../../server/db";
import { APPEAL_WINDOW_MS } from "../../../../shared/appeals";
import { ASK_INVITE_TOKEN_PATTERN } from "../../../../shared/askInvites";
import { localTarget } from "./localTarget";

const { origin, databaseUrl } = localTarget();
export { origin };
export const role = "Product Designer";
export const pitch = "I designed an accessible navigation pattern for a fictional project.";
export const reason = "A duplicate listing was reported in the fictional project.";
export const statement = "The listings describe two separate positions. Please review the difference.";
const company = z.literal(REFERRER_COMPANY);
const generated = z.string().regex(/^[a-f0-9]{32}$/);
const localUrl = z.url().refine(value => new URL(value).origin === origin);

async function database() {
  if (process.env.DATABASE_URL !== databaseUrl) throw new Error("Not the selected QA database");
  const db = await getDb();
  if (!db) throw new Error("The disposable SQL database is unavailable");
  return db;
}

async function actor(email: string, method: "test_seed" | "dev") {
  const db = await database();
  const matches = await db.select({ id: users.id }).from(users).where(and(eq(users.loginMethod, method), eq(users.email, email)));
  if (matches.length !== 1 || !matches[0]) throw new Error("Missing or ambiguous fictional actor");
  return matches[0].id;
}

export async function payload<T>(response: APIResponse, status: number, schema: z.ZodType<T>): Promise<T> {
  expect(response.status()).toBe(status);
  return schema.parse(await response.json());
}

// Each run gets a newly generated code AND alias. Remove only this fixture's row,
// never an existing link. All other fixture data dies with the disposable DB.
export async function personalLink(owner: Page) {
  const db = await database();
  const id = await actor(SEEDED_REFERRER_EMAIL, "test_seed");
  const own = eq(referrerFastTrackLinks.referrerId, id);
  const existing = await db.select({ id: referrerFastTrackLinks.id }).from(referrerFastTrackLinks).where(own);
  expect(existing.length, "the dedicated referrer must have no pre-existing link").toBe(0);
  const api = "/api/referrer-fast-track/me";
  const { link } = await payload(await owner.request.get(api), 200, z.object({ link: z.object({
    companyDomain: company, isActive: z.literal(true), url: localUrl, vanityUrl: localUrl,
    linkCode: generated, vanityAlias: z.string().regex(/^ref-[a-f0-9]{10}$/),
  }) }));
  return {
    link,
    pause: () => owner.request.post(`${api}/deactivate`).then(response => payload(response, 200, z.object({ deactivated: z.literal(true) }))),
    cleanup: () => db.delete(referrerFastTrackLinks).where(and(own, eq(referrerFastTrackLinks.linkCode, link.linkCode))),
  };
}

async function pending(seeker: BrowserContext, waiting: boolean) {
  const db = await database();
  const jobSeekerId = await actor((await devSignIn(seeker)).email, "dev");
  const [job] = await db.insert(jobs).values({
    company: REFERRER_COMPANY, title: role, location: "Remote", seniority: "Mid", workMode: "Remote",
    employmentType: "Full-time", description: "Fictional private role.", isPrivateReferral: true,
    targetRoleUrl: `https://${REFERRER_COMPANY}/jobs/designer`,
  }).$returningId();
  if (!job) throw new Error("Missing private job fixture");
  const [request] = await db.insert(referralRequests).values({
    jobId: job.id, jobSeekerId, status: "pending", personalPitch: pitch, waitingForCoverage: waiting,
    coverageQueuedAt: waiting ? new Date() : null, coverageVisibleAt: waiting ? null : new Date(),
  }).$returningId();
  if (!request) throw new Error("Missing private request fixture");
  return request.id;
}

const revoked = z.strictObject({ revoked: z.literal(true) });
export async function requestInvite(seeker: BrowserContext) {
  const api = `/api/company-referrals/${await pending(seeker, true)}/invite-link`;
  const invite = await payload(await seeker.request.post(api), 201, z.strictObject({
    url: localUrl, token: z.string().regex(ASK_INVITE_TOKEN_PATTERN), expiresAt: z.iso.datetime(),
  }));
  return { ...invite, revoke: async () => payload(await seeker.request.post(`${api}/revoke`), 200, revoked) };
}

export async function shareCard(seeker: BrowserContext, employee: Page) {
  const requestId = await pending(seeker, false);
  // Use the real claim transaction without the claim route's outbound mail leg.
  const claim = await claimCompanyReferralRequest(await actor(SEEDED_REFERRER_EMAIL, "test_seed"), requestId);
  expect(claim.claimed && !claim.replayed).toBe(true);
  const review = await employee.request.post(`/api/company-referrals/${requestId}/review`, {
    data: { decision: "approved", vouchBasis: "profile_match" },
  });
  await payload(review, 200, z.object({ status: z.literal("approved"), vouchBasis: z.literal("profile_match"), replayed: z.literal(false) }));
  const { invite } = await payload(await seeker.request.get("/api/personal-invites/me"), 200,
    z.object({ invite: z.object({ inviteCode: z.string().min(1) }), locked: z.literal(false) }));
  const api = `/api/referral-share-cards/${requestId}`;
  const card = await payload(await seeker.request.post(api), 201, z.strictObject({
    shareUrl: localUrl, shareToken: generated, companyDomain: company, status: z.literal("accepted"),
  }));
  return { ...card, ...invite, revoke: async () => payload(await seeker.request.delete(api), 200, revoked) };
}

export async function decisions(seeker: BrowserContext) {
  const db = await database();
  const userId = await actor((await devSignIn(seeker)).email, "dev");
  // Issue only, not issueModerationDecisionAndNotify. The old decision gets its own real token.
  const issue = (now: Date) => issueModerationDecision({ userId, kind: "warning", reason }, { now, origin });
  const open = await issue(new Date());
  const expired = await issue(new Date(Date.now() - APPEAL_WINDOW_MS - 60_000));
  const submissions = async () => (await db.select({ id: moderationAppeals.id }).from(moderationAppeals)
    .where(and(eq(moderationAppeals.decisionId, open.decisionId), eq(moderationAppeals.userId, userId)))).length;
  return { open, expired, submissions };
}
