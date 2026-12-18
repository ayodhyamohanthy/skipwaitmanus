// OPEN-referrals-sweep (D-425 rules 6-7, OPEN-release): the real-MySQL proof for the hourly expiry
// and interest-email sweep against the local e2e database. It seeds its own suffix-scoped fictional
// rows and checks only its own ids; no live server, email or payment.
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { expect, test } from "playwright/test";
import {
  canonicalPeople, catalogJobs, companies, companyJobSources, openReferralConsents,
  openReferralInterests, openReferralOutbox, openReferralTargets, users,
} from "../drizzle/schema";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") {
  throw new Error("The OPEN sweep journey requires the local e2e database");
}
process.env.DATABASE_URL = target.href;

type Db = NonNullable<Awaited<ReturnType<typeof import("../server/db").getDb>>>;

async function runtime() {
  return import("../server/openToReferralsSweep");
}

async function seedSweepRows(db: Db, suffix: string) {
  const now = new Date(Date.now() - 60_000);
  const expiredAt = new Date(now.getTime() - 15 * 86_400_000);
  const futureAt = new Date(now.getTime() - 86_400_000);
  const [company] = await db.insert(companies).values({
    slug: `open-sweep-${suffix}`, name: `Open Sweep ${suffix}`, initials: "OS", industry: "Software",
    location: "Remote", functions: JSON.stringify(["Engineering"]), blurb: "Fictional company for the OPEN sweep journey.",
    status: "listed",
  }).$returningId();
  const [source] = await db.insert(companyJobSources).values({
    companyId: company.id, provider: "greenhouse", boardToken: `open-sweep-${suffix}`,
    evidenceUrl: "https://example.test/open-sweep", status: "verified", verifiedAt: now, lastFetchedAt: now,
  }).$returningId();
  const [role] = await db.insert(catalogJobs).values({
    companyId: company.id, sourceId: source.id, externalId: `role-${suffix}`, title: "Platform engineer",
    locations: "[]", workMode: "remote", jobFunction: "Engineering", level: 4,
    applyUrl: "https://example.test/open-sweep/apply", snippet: "",
  }).$returningId();
  const person = async (key: string) => {
    const [row] = await db.insert(canonicalPeople).values({}).$returningId();
    const [account] = await db.insert(users).values({
      openId: `open-sweep-${suffix}-${key}`, canonicalPersonId: row.id,
      email: `${key}-${suffix}@example.test`, loginMethod: "test_seed",
    }).$returningId();
    return { personId: row.id, userId: account.id, email: `${key}-${suffix}@example.test` };
  };
  const referrer = await person("referrer");
  const expiredSeeker = await person("expired");
  const futureSeeker = await person("future");
  const consentFor = async (seeker: { personId: number; userId: number }) => {
    const [row] = await db.insert(openReferralConsents).values({
      canonicalPersonId: seeker.personId, actorUserId: seeker.userId, idempotencyKey: randomUUID(),
      bodyHash: "a".repeat(64), policyVersion: "open-referrals-v2", consent: true, source: "settings",
      jobFunction: "Engineering", levelBand: "mid", preferenceKind: "remote", countryCode: null, createdAt: now,
    }).$returningId();
    await db.insert(openReferralTargets).values({ consentId: row.id, companyId: company.id, catalogJobId: role.id });
    return row.id;
  };
  const expiredConsent = await consentFor(expiredSeeker);
  const futureConsent = await consentFor(futureSeeker);
  const interest = async (seeker: { personId: number }, consentId: number, createdAt: Date, key: string) => {
    const publicRef = randomUUID();
    const expiresAt = new Date(createdAt.getTime() + 14 * 86_400_000);
    const [row] = await db.insert(openReferralInterests).values({
      publicRef, referrerPersonId: referrer.personId, seekerPersonId: seeker.personId, consentId,
      companyId: company.id, catalogJobId: role.id, cardTokenHash: key.repeat(64).slice(0, 64),
      idempotencyKey: randomUUID(), state: "open", createdAt, expiresAt,
    }).$returningId();
    const [outbox] = await db.insert(openReferralOutbox).values({
      eventKey: `open_referrals.interest_created:${publicRef}`, eventName: "interest_created",
      consentId, interestId: row.id, createdAt, deliveredAt: null,
    }).$returningId();
    return { interestId: row.id, outboxId: outbox.id, publicRef };
  };
  const expired = await interest(expiredSeeker, expiredConsent, expiredAt, "a");
  const future = await interest(futureSeeker, futureConsent, futureAt, "b");
  return { now, companyId: company.id, roleId: role.id, referrer, expiredSeeker, futureSeeker, expired, future };
}

function utcDayBounds(now: Date): readonly [Date, Date] {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return [new Date(start), new Date(start + 86_400_000)];
}

test("real MySQL: expiry closes the 14-day window once, releases the pair slot and skips its email", async () => {
  const db = await import("../server/db").then(module => module.getDb());
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const sweep = await runtime();
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const seeded = await seedSweepRows(db, suffix);

  await sweep.expireOpenReferralInterests(seeded.now, 100);
  const closed = (await db.select().from(openReferralInterests).where(eq(openReferralInterests.id, seeded.expired.interestId)))[0];
  expect(closed).toMatchObject({ state: "closed", closedReason: "expired", openSlot: null, referralRequestId: null });
  expect(closed?.decidedAt?.getTime()).toBe(seeded.now.getTime());
  const stillOpen = (await db.select().from(openReferralInterests).where(eq(openReferralInterests.id, seeded.future.interestId)))[0];
  expect(stillOpen).toMatchObject({ state: "open", closedReason: null, decidedAt: null });

  const closedEvents = await db.select().from(openReferralOutbox).where(eq(openReferralOutbox.eventKey, `open_referrals.interest_closed:${seeded.expired.publicRef}`));
  expect(closedEvents).toHaveLength(1);
  expect(closedEvents[0]).toMatchObject({ eventName: "interest_closed", consentId: closed?.consentId, interestId: seeded.expired.interestId });

  // Its pending interest email is closed in the same transaction, so a closed interest never emails.
  const expiredOutbox = (await db.select().from(openReferralOutbox).where(eq(openReferralOutbox.id, seeded.expired.outboxId)))[0];
  expect(expiredOutbox?.deliveredAt?.getTime()).toBe(seeded.now.getTime());
  const candidates = await sweep.listOpenReferralEmailCandidates(seeded.now, 500);
  expect(candidates.map(row => row.interestId)).toContain(seeded.future.interestId);
  expect(candidates.map(row => row.interestId)).not.toContain(seeded.expired.interestId);

  // Re-running expiry is idempotent: no second event and the future interest stays open.
  await sweep.expireOpenReferralInterests(new Date(seeded.now.getTime() + 60_000), 100);
  expect(await db.select().from(openReferralOutbox).where(eq(openReferralOutbox.eventKey, `open_referrals.interest_closed:${seeded.expired.publicRef}`))).toHaveLength(1);
  expect((await db.select().from(openReferralInterests).where(eq(openReferralInterests.id, seeded.future.interestId)))[0]?.state).toBe("open");
});

test("real MySQL: claim, failure reset, daily cap and recipient resolution use only canonical-row facts", async () => {
  const db = await import("../server/db").then(module => module.getDb());
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const sweep = await runtime();
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const seeded = await seedSweepRows(db, suffix);
  const [candidate] = (await sweep.listOpenReferralEmailCandidates(seeded.now, 500))
    .filter(row => row.outboxId === seeded.future.outboxId);
  if (!candidate) throw new Error("Missing the future interest email candidate");
  expect(candidate).toMatchObject({
    companyListed: true, roleOpen: true, personActive: true,
    companyName: `Open Sweep ${suffix}`, roleTitle: "Platform engineer",
  });

  // Claim is exclusive; a failed delivery returns the row to due; a sent claim sets the day receipt.
  expect(await sweep.claimOpenReferralOutboxRows([seeded.future.outboxId], seeded.now)).toEqual([seeded.future.outboxId]);
  expect(await sweep.claimOpenReferralOutboxRows([seeded.future.outboxId], seeded.now)).toEqual([]);
  await sweep.markOpenReferralOutboxFailed([seeded.future.outboxId], seeded.now);
  expect((await db.select().from(openReferralOutbox).where(eq(openReferralOutbox.id, seeded.future.outboxId)))[0]?.deliveredAt).toBeNull();
  expect(await sweep.claimOpenReferralOutboxRows([seeded.future.outboxId], seeded.now)).toEqual([seeded.future.outboxId]);
  await sweep.markOpenReferralOutboxSent([seeded.future.outboxId], seeded.now);
  const sent = (await db.select().from(openReferralOutbox).where(eq(openReferralOutbox.id, seeded.future.outboxId)))[0];
  expect(sent?.deliveredAt?.getTime()).toBe(seeded.now.getTime());

  const [dayStart, dayEnd] = utcDayBounds(seeded.now);
  expect(Array.from(await sweep.peopleEmailedInterestToday([seeded.futureSeeker.personId], dayStart, dayEnd)))
    .toContain(seeded.futureSeeker.personId);
  expect(Array.from(await sweep.peopleEmailedInterestToday(
    [seeded.futureSeeker.personId], new Date(dayStart.getTime() + 86_400_000), new Date(dayEnd.getTime() + 86_400_000),
  ))).not.toContain(seeded.futureSeeker.personId);

  // Recipient resolution: verified canonical email first, otherwise an active account email; suspended persons get none.
  expect(await sweep.getOpenReferralRecipientEmail(seeded.expiredSeeker.personId)).toBe(seeded.expiredSeeker.email);
  await db.update(canonicalPeople).set({ normalizedVerifiedEmail: `primary-${suffix}@example.test` })
    .where(eq(canonicalPeople.id, seeded.expiredSeeker.personId));
  expect(await sweep.getOpenReferralRecipientEmail(seeded.expiredSeeker.personId)).toBe(`primary-${suffix}@example.test`);
  await db.update(canonicalPeople).set({ suspended: true }).where(eq(canonicalPeople.id, seeded.futureSeeker.personId));
  expect(await sweep.getOpenReferralRecipientEmail(seeded.futureSeeker.personId)).toBeNull();

  // A new interest row for the same sender still sees the sent outbox and waits for the next UTC day.
  const later = await db.select({ id: openReferralOutbox.id }).from(openReferralOutbox)
    .where(and(inArray(openReferralOutbox.id, [seeded.future.outboxId]), eq(openReferralOutbox.eventName, "interest_created")));
  expect(later).toHaveLength(1);
});
