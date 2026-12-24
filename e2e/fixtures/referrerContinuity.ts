// D-057-referrer-continuity.qa (D-443/D-475): fictional, local-MySQL fixtures for the composed
// continuity journey. Nothing here touches production, a real provider, a real mailbox or a real
// person's rows. Every row is suffixed and deleted by its own ids in cleanup.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq, inArray, or } from "drizzle-orm";
import {
  canonicalPeople, companies, companyDomains, companyOpportunities, identityEmailOwners, identityLinkAudits, jobs,
  notifications, profiles, referralAvailabilitySlots, referralDocumentAccessGrants, referralRequestPasses,
  referralRequestSaves, referralRequests, referralReviewDeliveries, referralTransitionEvents, referrerContinuityIntents,
  referrerEmploymentEvents, referrerReviewEmailLinks, sessionRevocations, tokenBalances, tokenTransactions, users,
  verifiedLoginAliases, webPushEvents, webPushRecipients, webPushSubscriptions, workEmailOtpReceipts,
} from "../../drizzle/schema";
import type { DevIdentity } from "../../server/_core/devAuth";
import type { LinkGoogleClient, LinkPasswordClient } from "../../server/_core/workosLinkProof";
import type * as DbModule from "../../server/db";
import { workEmailStorageKeys } from "../../server/workEmailKey";

export type E2eDb = NonNullable<Awaited<ReturnType<typeof DbModule.getDb>>>;

/** The shared e2e database only; a second database would leak through the cached server connection. */
export function useLocalContinuityDatabase(): string {
  const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (target.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") {
    throw new Error("Continuity QA requires the local e2e database (127.0.0.1/skipwait)");
  }
  process.env.DATABASE_URL = target.href;
  return target.href;
}

export const continuitySuffix = () => randomUUID().replaceAll("-", "").slice(0, 12);

export type ContinuitySeed = {
  readonly suffix: string;
  readonly workEmail: string;
  readonly personalEmail: string;
  readonly workosSubject: string;
  readonly sessionChainId: string;
  readonly personId: number;
  readonly userId: number;
  readonly identity: DevIdentity;
};

function sessionEpoch(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000);
}

export type ContinuitySeedOptions = {
  /** Lets two seeded people race for the same personal address (matrix item 3). */
  readonly personalEmail?: string;
  readonly workEmailDomain?: string;
  readonly authTime?: number;
};

/** Seeds one verified work-email referrer with its own canonical person/user, wallet and ledger row. */
export async function seedContinuitySource(db: E2eDb, now = new Date(), options: ContinuitySeedOptions = {}): Promise<ContinuitySeed> {
  const suffix = continuitySuffix();
  const workEmailDomain = options.workEmailDomain ?? "old-company.example";
  const workEmail = `qa-continuity-${suffix}@${workEmailDomain}`;
  const personalEmail = options.personalEmail ?? `qa-continuity-${suffix}@gmail.com`;
  const workosSubject = `user_01QA${suffix.toUpperCase()}`;
  const openId = `qa-continuity-${suffix}`;
  const sessionChainId = randomUUID();
  const epoch = sessionEpoch(new Date(now.getTime() - 60_000));
  const verifiedAt = new Date(now.getTime() - 3_600_000);

  await db.insert(canonicalPeople).values({ normalizedVerifiedEmail: workEmail, suspended: false, sessionsValidAfter: epoch });
  const person = (await db.select({ id: canonicalPeople.id }).from(canonicalPeople).where(eq(canonicalPeople.normalizedVerifiedEmail, workEmail)).limit(1))[0];
  if (!person) throw new Error("Continuity QA person was not created");

  await db.insert(users).values({
    openId, canonicalPersonId: person.id, name: "QA Continuity", email: workEmail, loginMethod: "work_email_otp",
    role: "user", suspended: false, sessionsValidAfter: epoch, lastSignedIn: now,
  });
  const user = (await db.select({ id: users.id }).from(users).where(eq(users.openId, openId)).limit(1))[0];
  if (!user) throw new Error("Continuity QA user was not created");

  await db.insert(verifiedLoginAliases).values({
    provider: "work_email_otp", subject: workEmail, openId: `workemail_${suffix}`, canonicalPersonId: person.id,
    canonicalUserId: user.id, normalizedVerifiedEmail: workEmail, verifiedAt,
  });
  await db.insert(profiles).values({
    userId: user.id, accountType: "referrer", workEmail: workEmail, workEmailDomain,
    workEmailVerifiedAt: verifiedAt, paused: false, referralCapacity: 3,
  });
  await db.insert(tokenBalances).values({ userId: user.id, role: "referrer", balance: 5, monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
  await db.insert(tokenTransactions).values({
    userId: user.id, role: "referrer", tokenCount: 1, kind: "purchase", idempotencyKey: `qa-continuity-${suffix}-seed`,
  });

  const authTime = options.authTime ?? Math.floor(now.getTime() / 1000) - 30;
  const identity: DevIdentity = {
    account: { id: user.id, openId, role: "user", name: "QA Continuity", email: workEmail, loginMethod: "work_email_otp" },
    primaryEmail: { id: `dev-email-${workEmail}`, emailAddress: workEmail, verification: { status: "verified" } },
    emailAddresses: [{ id: `dev-email-${workEmail}`, emailAddress: workEmail, verification: { status: "verified" } }],
    sessionAmr: ["otp"], sessionKey: `app:${sessionChainId}`, authTime,
  };
  return { suffix, workEmail, personalEmail, workosSubject, sessionChainId, personId: person.id, userId: user.id, identity };
}

/** Deletes only the rows this fixture's ids own, child first, so other journeys keep their data. */
export async function cleanupContinuitySource(db: E2eDb, seed: ContinuitySeed): Promise<void> {
  // Retired aliases reference their employment event, which references its committed intent (ON DELETE
  // RESTRICT), so the child rows go first: aliases, events, intents.
  await db.delete(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seed.userId));
  await db.delete(referrerEmploymentEvents).where(or(
    eq(referrerEmploymentEvents.canonicalPersonId, seed.personId),
    eq(referrerEmploymentEvents.canonicalUserId, seed.userId),
  ));
  await db.delete(referrerContinuityIntents).where(or(
    eq(referrerContinuityIntents.sourcePersonId, seed.personId),
    eq(referrerContinuityIntents.sourceUserId, seed.userId),
  ));
  await db.delete(identityLinkAudits).where(eq(identityLinkAudits.canonicalUserId, seed.userId));
  await db.delete(identityEmailOwners).where(eq(identityEmailOwners.canonicalUserId, seed.userId));
  await db.delete(sessionRevocations).where(eq(sessionRevocations.userId, seed.userId));
  await db.delete(tokenTransactions).where(eq(tokenTransactions.userId, seed.userId));
  await db.delete(tokenBalances).where(eq(tokenBalances.userId, seed.userId));
  await db.delete(profiles).where(eq(profiles.userId, seed.userId));
  await db.delete(users).where(eq(users.id, seed.userId));
  // The employment transaction's push recipient gate creates a recipient row for the canonical person.
  await db.delete(webPushEvents).where(eq(webPushEvents.canonicalPersonId, seed.personId));
  await db.delete(webPushSubscriptions).where(eq(webPushSubscriptions.canonicalPersonId, seed.personId));
  await db.delete(webPushRecipients).where(eq(webPushRecipients.canonicalPersonId, seed.personId));
  await db.delete(canonicalPeople).where(eq(canonicalPeople.id, seed.personId));
}

export type PasswordLinkDoubles = {
  readonly client: LinkPasswordClient;
  readonly calls: { listUsers: number; createUser: number; createPasswordReset: number; resetPassword: number; resetPasswordEmail: string | null; lastResetToken: string | null };
};

/** Simulated WorkOS password client: no network, a fresh one-use reset token per request, explicit call counters. */
export function passwordLinkDoubles(subject: string, email: string): PasswordLinkDoubles {
  const calls = { listUsers: 0, createUser: 0, createPasswordReset: 0, resetPassword: 0, resetPasswordEmail: null as string | null, lastResetToken: null as string | null };
  const user = { id: subject, email, emailVerified: true };
  return {
    calls,
    client: {
      async listUsers() { calls.listUsers += 1; return { data: [] }; },
      async createUser(input) { calls.createUser += 1; return { id: subject, email: input.email, emailVerified: false }; },
      async createPasswordReset(input) {
        calls.createPasswordReset += 1;
        calls.lastResetToken = randomBytes(32).toString("base64url");
        return { userId: subject, email: input.email, passwordResetToken: calls.lastResetToken };
      },
      async resetPassword() {
        calls.resetPassword += 1;
        calls.resetPasswordEmail = email;
        return { user };
      },
    },
  };
}

export type GoogleLinkDoubles = {
  readonly client: LinkGoogleClient;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly calls: { authorize: number; authenticate: number; lastCode: string | null };
};

/** Simulated WorkOS Google client: no network; the authorization URL carries the service's state. */
export function googleLinkDoubles(subject: string, email: string): GoogleLinkDoubles {
  const calls = { authorize: 0, authenticate: 0, lastCode: null as string | null };
  return {
    clientId: "continuity-qa-client",
    redirectUri: "https://skipwait.me/api/auth/workos/callback",
    calls,
    client: {
      getAuthorizationUrl: options => {
        calls.authorize += 1;
        return `https://api.workos.test/user_management/authorize?state=${encodeURIComponent(options.state)}`;
      },
      authenticateWithCode: async options => {
        calls.authenticate += 1;
        calls.lastCode = options.code;
        return { user: { id: subject, email, emailVerified: true }, authenticationMethod: "GoogleOAuth", accessToken: "qa-simulated-access", refreshToken: "qa-simulated-refresh" };
      },
    },
  };
}

/** Reads the one-use reset link the service mailed; the fragment carries the intent and reset token. */
export function parsePasswordLink(mailText: string): { intentId: string; resetToken: string; purpose: string | null } {
  const link = /https:\/\/\S+/.exec(mailText)?.[0];
  if (!link) throw new Error("No reset link in the mailable");
  const fragment = new URLSearchParams(new URL(link).hash.slice(1));
  return { intentId: fragment.get("intent") ?? "", resetToken: fragment.get("token") ?? "", purpose: fragment.get("purpose") };
}

/**
 * Real-MySQL mid-transaction failure: a temporary BEFORE INSERT trigger on identityLinkAudits signals for one
 * subject, so the attach transaction fails after the alias/witness writes and must roll them back. The trigger
 * is dropped in finally; it never touches another subject.
 */
export async function withAuditFailureTrigger<T>(triggerName: string, subject: string, work: () => Promise<T>): Promise<T> {
  const mysql = await import("mysql2/promise");
  const connection = await mysql.createConnection(process.env.DATABASE_URL ?? "mysql://root:e2e@127.0.0.1:3306/skipwait");
  const escaped = subject.replaceAll("'", "''");
  try {
    await connection.query(`DROP TRIGGER IF EXISTS \`${triggerName}\``);
    await connection.query(`CREATE TRIGGER \`${triggerName}\` BEFORE INSERT ON identityLinkAudits FOR EACH ROW BEGIN IF NEW.subject = '${escaped}' AND NEW.action = 'personal_login.linked' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'qa simulated crash'; END IF; END`);
    return await work();
  } finally {
    await connection.query(`DROP TRIGGER IF EXISTS \`${triggerName}\``);
    await connection.end();
  }
}

/** One synthetic work-email OTP enrollment receipt row for the new employer (matrix item 6). */
export async function seedWorkEmailReceipt(db: E2eDb, input: { email: string; userId: number; now: Date }): Promise<{ receipt: string; receiptId: number }> {
  const receipt = randomBytes(32).toString("base64url");
  const inserted = await db.insert(workEmailOtpReceipts).values({
    receiptHash: createHash("sha256").update(receipt).digest("hex"),
    email: workEmailStorageKeys(input.email).write, userId: input.userId, purpose: "work_email_enrollment",
    // TIMESTAMP(0) rounds milliseconds up; keep createdAt safely before the service's application clock.
    expiresAt: new Date(input.now.getTime() + 600_000), createdAt: new Date(input.now.getTime() - 1000),
  });
  return { receipt, receiptId: Number(inserted[0].insertId) };
}

export type EmploymentWorkSeed = {
  readonly oldDomain: string;
  readonly siblingDomain: string;
  readonly newDomain: string;
  readonly companyId: number;
  readonly oldJobId: number;
  readonly siblingJobId: number;
  readonly newJobId: number;
  readonly colleagueId: number;
  readonly seekerId: number;
  readonly seeker2Id: number;
  readonly claimedRequestId: number;
  readonly acceptedRequestId: number;
  readonly referredRequestId: number;
  readonly firstLookRequestId: number;
  readonly colleagueRequestId: number;
  readonly siblingRequestId: number;
  readonly grantIds: readonly number[];
  readonly postId: number;
  readonly deliveryIds: readonly number[];
  readonly linkIds: readonly number[];
  readonly slotIds: readonly number[];
  readonly passIds: readonly number[];
  readonly saveIds: readonly number[];
  readonly walletId: number;
  readonly ledgerId: number;
};

/**
 * D-433 old-company work fixture on real MySQL: one claimed, one accepted-not-Referred, one Referred
 * (intro_made), one first-look and one sibling-domain request for the leaver, plus a colleague's own
 * request, an active grant, a live post, pending/leased/sent dispatch, review links, slots, saves and a
 * seeker wallet/ledger row. Every row is fictional and deleted by its own ids.
 */
export async function seedEmploymentWork(db: E2eDb, seed: ContinuitySeed, now = new Date()): Promise<EmploymentWorkSeed> {
  const suffix = seed.suffix;
  const oldDomain = seed.workEmail.split("@")[1] ?? `old-company-${suffix}.example`;
  const siblingDomain = `old-sibling-${suffix}.example`;
  const newDomain = `new-company-${suffix}.example`;
  const slug = `qa-continuity-${suffix}`;
  const company = await db.insert(companies).values({
    slug, name: `QA Old Company ${suffix}`, initials: "QO", industry: "Technology", location: "Remote",
    functions: "[]", blurb: "Fictional QA company", status: "listed", sortOrder: 0,
  });
  const companyId = Number(company[0].insertId);
  await db.insert(companyDomains).values([
    { companyId, domain: oldDomain, isPrimary: true },
    { companyId, domain: siblingDomain, isPrimary: false },
  ]);
  const oldJob = await db.insert(jobs).values({
    company: oldDomain, title: "Platform Engineer", location: "Remote", seniority: "Mid",
    employmentType: "Full-time", workMode: "Remote", description: "Fictional QA job", targetRoleUrl: `https://${oldDomain}/jobs/1`,
  });
  const siblingJob = await db.insert(jobs).values({
    company: siblingDomain, title: "Platform Engineer", location: "Remote", seniority: "Mid",
    employmentType: "Full-time", workMode: "Remote", description: "Fictional QA sibling job", targetRoleUrl: `https://${siblingDomain}/jobs/1`,
  });
  const newJob = await db.insert(jobs).values({
    company: newDomain, title: "Platform Engineer", location: "Remote", seniority: "Mid",
    employmentType: "Full-time", workMode: "Remote", description: "Fictional QA new job", targetRoleUrl: `https://${newDomain}/jobs/1`,
  });
  const oldJobId = Number(oldJob[0].insertId), siblingJobId = Number(siblingJob[0].insertId), newJobId = Number(newJob[0].insertId);

  const colleague = await db.insert(users).values({
    openId: `qa-colleague-${suffix}`, name: "QA Colleague", email: `qa-colleague-${suffix}@${oldDomain}`,
    loginMethod: "work_email_otp", role: "user", suspended: false, lastSignedIn: now,
  });
  const colleagueId = Number(colleague[0].insertId);
  await db.insert(profiles).values({
    userId: colleagueId, accountType: "referrer", workEmail: `qa-colleague-${suffix}@${oldDomain}`,
    workEmailDomain: oldDomain, workEmailVerifiedAt: new Date(now.getTime() - 3_600_000), paused: false,
    referralCapacity: 3, notifyNewAsk: true,
  });
  const seeker = await db.insert(users).values({
    openId: `qa-seeker-${suffix}`, name: "QA Seeker", email: `qa-seeker-${suffix}@example.invalid`,
    loginMethod: "test_seed", role: "user", suspended: false, lastSignedIn: now,
  });
  const seekerId = Number(seeker[0].insertId);
  const seeker2 = await db.insert(users).values({
    openId: `qa-seeker2-${suffix}`, name: "QA Seeker Two", email: `qa-seeker2-${suffix}@example.invalid`,
    loginMethod: "test_seed", role: "user", suspended: false, lastSignedIn: now,
  });
  const seeker2Id = Number(seeker2[0].insertId);

  const wallet = await db.insert(tokenBalances).values({
    userId: seekerId, role: "job_seeker", plan: "free", balance: 0, monthlyAllowance: 3,
    monthlyCreditsRemaining: 2, monthlyCycleKey: "2026-12",
  });
  const walletId = Number(wallet[0].insertId);
  const ledger = await db.insert(tokenTransactions).values({
    userId: seekerId, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source: "monthly_allowance",
    sourceCycleKey: "2026-12", idempotencyKey: `qa-continuity-${suffix}-debit`, referenceType: "referral_request",
    referenceId: "pending",
  });
  const ledgerId = Number(ledger[0].insertId);

  const base = { personalPitch: "I led two launches.", waitingForCoverage: false, coverageVisibleAt: new Date(now.getTime() - 3_600_000), coverageHeldAt: null, createdAt: new Date(now.getTime() - 86_400_000), updatedAt: new Date(now.getTime() - 3_600_000) };
  const insertRequest = async (values: Record<string, unknown>) => {
    const row = await db.insert(referralRequests).values({ ...base, ...values } as never);
    return Number(row[0].insertId);
  };
  const claimedRequestId = await insertRequest({ jobId: oldJobId, jobSeekerId: seekerId, referrerId: seed.userId, status: "pending", revision: 1, debitTransactionId: ledgerId });
  const acceptedRequestId = await insertRequest({ jobId: oldJobId, jobSeekerId: seekerId, referrerId: seed.userId, status: "approved", revision: 2, debitTransactionId: ledgerId });
  const referredRequestId = await insertRequest({ jobId: oldJobId, jobSeekerId: seekerId, referrerId: seed.userId, status: "intro_made", revision: 3, debitTransactionId: ledgerId });
  const firstLookRequestId = await insertRequest({ jobId: oldJobId, jobSeekerId: seeker2Id, referrerId: null, firstLookReferrerId: seed.userId, firstLookUntil: new Date(now.getTime() + 7_200_000), status: "pending", revision: 0 });
  const colleagueRequestId = await insertRequest({ jobId: oldJobId, jobSeekerId: seekerId, referrerId: colleagueId, status: "pending", revision: 0 });
  const siblingRequestId = await insertRequest({ jobId: siblingJobId, jobSeekerId: seeker2Id, referrerId: seed.userId, status: "pending", revision: 0 });
  await db.update(tokenTransactions).set({ referenceId: String(claimedRequestId) }).where(eq(tokenTransactions.id, ledgerId));

  const transition = (requestId: number, values: Record<string, unknown>) => db.insert(referralTransitionEvents).values({
    referralRequestId: requestId, actorUserId: seed.userId, fromStatus: "pending", resultingStatus: "pending",
    resultingRevision: 1, createdAt: new Date(now.getTime() - 7_200_000), ...values,
  } as never);
  await transition(claimedRequestId, { operationKey: `claim:${seed.userId}`, action: "claim" });
  await transition(acceptedRequestId, { operationKey: `review:${seed.userId}:approved`, action: "review", resultingStatus: "approved", resultingRevision: 2 });
  await transition(referredRequestId, { operationKey: `review:${seed.userId}:approved`, action: "review", resultingStatus: "approved", resultingRevision: 2 });
  await db.insert(referralTransitionEvents).values({
    referralRequestId: referredRequestId, operationKey: `progress:${seed.userId}:intro_made`, actorUserId: seed.userId,
    action: "progress", fromStatus: "approved", resultingStatus: "intro_made", resultingRevision: 3,
    createdAt: new Date(now.getTime() - 3_600_000),
  });

  const slot = (requestId: number, referrerId: number, companyDomain: string) => db.insert(referralAvailabilitySlots).values({
    referrerId, companyDomain, referralRequestId: requestId, status: "allocated", activeRequestKey: `request:${requestId}`,
    openedAt: new Date(now.getTime() - 7_200_000),
  });
  const slots = await Promise.all([
    slot(claimedRequestId, seed.userId, oldDomain), slot(acceptedRequestId, seed.userId, oldDomain),
    slot(siblingRequestId, seed.userId, siblingDomain), slot(colleagueRequestId, colleagueId, oldDomain),
  ]);
  const slotIds = slots.map(row => Number(row[0].insertId));

  const grant = (requestId: number, referrerId: number, requestRevision: number) => db.insert(referralDocumentAccessGrants).values({
    referralRequestId: requestId, referrerId, requestRevision, grantVersion: 1,
    grantedAt: new Date(now.getTime() - 7_200_000), expiresAt: new Date(now.getTime() + 30 * 86_400_000),
  });
  const grants = await Promise.all([
    grant(acceptedRequestId, seed.userId, 2), grant(referredRequestId, seed.userId, 3), grant(colleagueRequestId, colleagueId, 0),
  ]);
  const grantIds = grants.map(row => Number(row[0].insertId));

  const post = await db.insert(companyOpportunities).values({
    ownerId: seed.userId, companyDomain: oldDomain, kind: "hiring_now", roleTitle: "Platform Engineer",
    isActive: true, expiresAt: new Date(now.getTime() + 86_400_000), showPosterFirstName: false,
  });
  const postId = Number(post[0].insertId);

  const delivery = (requestId: number, referrerId: number, values: Record<string, unknown> = {}) => db.insert(referralReviewDeliveries).values({
    referralRequestId: requestId, referrerId, channel: "email", grantVersion: 1, status: "pending", attemptCount: 0, ...values,
  } as never);
  const deliveries = await Promise.all([
    delivery(claimedRequestId, seed.userId),
    delivery(acceptedRequestId, seed.userId, { status: "leased", leaseOwner: "qa-worker", leaseExpiresAt: new Date(now.getTime() + 60_000) }),
    delivery(referredRequestId, seed.userId, { status: "sent", sentAt: new Date(now.getTime() - 3_600_000) }),
    delivery(colleagueRequestId, colleagueId),
  ]);
  const deliveryIds = deliveries.map(row => Number(row[0].insertId));

  const link = (requestId: number, referrerId: number, token: string) => db.insert(referrerReviewEmailLinks).values({
    referralRequestId: requestId, referrerId, linkToken: token.padEnd(48, "a"), expiresAt: new Date(now.getTime() + 7 * 86_400_000), grantVersion: 1,
  });
  const links = await Promise.all([
    link(claimedRequestId, seed.userId, `qa-${suffix}-claimed`), link(acceptedRequestId, seed.userId, `qa-${suffix}-accepted`),
    link(colleagueRequestId, colleagueId, `qa-${suffix}-colleague`),
  ]);
  const linkIds = links.map(row => Number(row[0].insertId));

  const pass = await db.insert(referralRequestPasses).values({
    referralRequestId: colleagueRequestId, referrerId: colleagueId, reason: "cannot_support", reasonCode: null,
  });
  const passIds = [Number(pass[0].insertId)];
  const saves = await Promise.all([
    db.insert(referralRequestSaves).values({ referralRequestId: claimedRequestId, referrerId: seed.userId }),
    db.insert(referralRequestSaves).values({ referralRequestId: colleagueRequestId, referrerId: colleagueId }),
  ]);
  const saveIds = saves.map(row => Number(row[0].insertId));

  return {
    oldDomain, siblingDomain, newDomain, companyId, oldJobId, siblingJobId, newJobId, colleagueId, seekerId, seeker2Id,
    claimedRequestId, acceptedRequestId, referredRequestId, firstLookRequestId, colleagueRequestId, siblingRequestId,
    grantIds, postId, deliveryIds, linkIds, slotIds, passIds, saveIds, walletId, ledgerId,
  };
}

/** Deletes only the rows this employment fixture owns, child first. */
export async function cleanupEmploymentWork(db: E2eDb, seed: ContinuitySeed, work: EmploymentWorkSeed): Promise<void> {
  const requestIds = [work.claimedRequestId, work.acceptedRequestId, work.referredRequestId, work.firstLookRequestId, work.colleagueRequestId, work.siblingRequestId];
  const userIds = [work.colleagueId, work.seekerId, work.seeker2Id];
  await db.delete(notifications).where(inArray(notifications.userId, [seed.userId, ...userIds]));
  await db.delete(referralTransitionEvents).where(inArray(referralTransitionEvents.referralRequestId, requestIds));
  await db.delete(referralRequestPasses).where(inArray(referralRequestPasses.referralRequestId, requestIds));
  await db.delete(referralRequestSaves).where(inArray(referralRequestSaves.referralRequestId, requestIds));
  await db.delete(referralAvailabilitySlots).where(inArray(referralAvailabilitySlots.id, [...work.slotIds]));
  await db.delete(referralDocumentAccessGrants).where(inArray(referralDocumentAccessGrants.id, [...work.grantIds]));
  await db.delete(companyOpportunities).where(eq(companyOpportunities.id, work.postId));
  await db.delete(referralReviewDeliveries).where(inArray(referralReviewDeliveries.id, [...work.deliveryIds]));
  await db.delete(referrerReviewEmailLinks).where(inArray(referrerReviewEmailLinks.id, [...work.linkIds]));
  await db.delete(referralRequests).where(inArray(referralRequests.id, requestIds));
  await db.delete(jobs).where(inArray(jobs.id, [work.oldJobId, work.siblingJobId, work.newJobId]));
  await db.delete(tokenTransactions).where(eq(tokenTransactions.id, work.ledgerId));
  await db.delete(tokenBalances).where(eq(tokenBalances.id, work.walletId));
  await db.delete(profiles).where(inArray(profiles.userId, userIds));
  await db.delete(users).where(inArray(users.id, userIds));
  await db.delete(companyDomains).where(eq(companyDomains.companyId, work.companyId));
  await db.delete(companies).where(eq(companies.id, work.companyId));
}
