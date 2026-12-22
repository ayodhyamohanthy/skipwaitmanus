// D-057-referrer-continuity.release: seeds one fictional verified referrer with continuity state
// (canonical person, work-email alias, profile, wallet, ledger and two accepted / one referred
// history rows) in the local e2e MySQL, then mints a work-email-code session cookie through the
// real sdk. Fictional data only; no provider, account or production write.
import { randomUUID } from "node:crypto";
import {
  canonicalPeople, jobs, profiles, referralRequests, referralTransitionEvents, tokenBalances,
  tokenTransactions, users, verifiedLoginAliases,
} from "../../../../../drizzle/schema";
import { getDb } from "../../../../../server/db";
import { sdk } from "../../../../../server/_core/sdk";

async function main() {
  const db = await getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const now = new Date();
  const whole = (ms: number) => new Date(Math.floor(ms / 1000) * 1000);
  const verifiedAt = whole(now.getTime() - 3_600_000);
  const epoch = whole(now.getTime() - 60_000);
  const domain = "acme-fixture.example";
  const workEmail = `ada.fixture-${suffix}@${domain}`;
  const openId = `qa-d057-release-${suffix}`;

  const person = await db.insert(canonicalPeople).values({ normalizedVerifiedEmail: workEmail, suspended: false, sessionsValidAfter: epoch });
  const personId = Number(person[0].insertId);
  const user = await db.insert(users).values({
    openId, canonicalPersonId: personId, name: "Ada Fixture", email: workEmail, loginMethod: "work_email_otp",
    role: "user", suspended: false, sessionsValidAfter: epoch, lastSignedIn: now,
  });
  const userId = Number(user[0].insertId);
  await db.insert(verifiedLoginAliases).values({
    provider: "work_email_otp", subject: workEmail, openId: `workemail_${suffix}`, canonicalPersonId: personId,
    canonicalUserId: userId, normalizedVerifiedEmail: workEmail, verifiedAt,
  });
  await db.insert(profiles).values({
    userId, accountType: "referrer", workEmailDomain: domain, workEmailVerifiedAt: verifiedAt,
    paused: false, referralCapacity: 3, notifyNewAsk: true,
  });
  await db.insert(tokenBalances).values({ userId, role: "referrer", balance: 5, monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
  await db.insert(tokenTransactions).values({
    userId, role: "referrer", tokenCount: 1, kind: "purchase", idempotencyKey: `qa-d057-release-${suffix}-seed`,
  });

  const job = await db.insert(jobs).values({
    company: domain, title: "Senior Product Designer", location: "Remote", seniority: "Senior",
    employmentType: "Full-time", workMode: "Remote", description: "Fictional fixture job",
    targetRoleUrl: `https://careers.${domain}/jobs/1`,
  });
  const jobId = Number(job[0].insertId);
  const seeker = await db.insert(users).values({
    openId: `qa-d057-release-seeker-${suffix}`, name: "QA Seeker", email: `seeker-${suffix}@example.invalid`,
    loginMethod: "test_seed", role: "user", suspended: false, lastSignedIn: now,
  });
  const seekerId = Number(seeker[0].insertId);
  const base = {
    jobId, jobSeekerId: seekerId, referrerId: userId, personalPitch: "Fictional fixture request.",
    waitingForCoverage: false, coverageVisibleAt: new Date(now.getTime() - 3_600_000),
    createdAt: new Date(now.getTime() - 86_400_000), updatedAt: new Date(now.getTime() - 3_600_000),
  };
  const accepted = await db.insert(referralRequests).values({ ...base, status: "approved", revision: 2 });
  const acceptedId = Number(accepted[0].insertId);
  const referred = await db.insert(referralRequests).values({ ...base, status: "intro_made", revision: 3 });
  const referredId = Number(referred[0].insertId);
  await db.insert(referralTransitionEvents).values([
    { referralRequestId: acceptedId, operationKey: `review:${userId}:approved`, actorUserId: userId, action: "review", fromStatus: "pending", resultingStatus: "approved", resultingRevision: 2, createdAt: new Date(now.getTime() - 7_200_000) },
    { referralRequestId: referredId, operationKey: `review:${userId}:approved`, actorUserId: userId, action: "review", fromStatus: "pending", resultingStatus: "approved", resultingRevision: 2, createdAt: new Date(now.getTime() - 7_200_000) },
    { referralRequestId: referredId, operationKey: `progress:${userId}:intro_made`, actorUserId: userId, action: "progress", fromStatus: "approved", resultingStatus: "intro_made", resultingRevision: 3, createdAt: new Date(now.getTime() - 3_600_000) },
  ]);

  const cookie = await sdk.createSessionToken(openId, { name: "Ada Fixture", amr: "work_email_otp" });
  console.log(JSON.stringify({ cookie, userId, personId, workEmail, suffix, jobId, seekerId, requestIds: [acceptedId, referredId] }));
}

main().then(() => process.exit(0)).catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
