// OPEN-referrer-cards (D-425, D-471, D-531): the real-MySQL acceptance for the referrer runtime.
// It drives the real Drizzle store adapter and service against the local e2e database with
// fictional accounts, and proves the packet's mandatory concurrency gate:
//  - SERIALIZABLE + FOR SHARE reads hold concurrent external block and work-email writers until
//    the transaction commits (lock wait observed from a second connection);
//  - exact replay, one-open-interest-per-pair, the five-per-ISO-week cap and rollback hold under
//    concurrent calls;
//  - two viewers at different companies see only their own company's candidates.
// It seeds its own suffix-scoped rows and cleans nothing global. No live server, email or payment.
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import mysql from "mysql2/promise";
import { expect, test } from "playwright/test";
import {
  canonicalPeople, catalogJobs, companies, companyDomains, companyJobSources, openReferralCardGrants,
  openReferralConsents, openReferralInterests, openReferralOutbox, openReferralTargets,
  openReferralWeekCounters, profiles, userBlocks, users,
} from "../drizzle/schema";
import { OPEN_REFERRAL_POLICY_VERSION, openReferralWeekStart, type OpenReferralCard, type OpenReferralInterestInput } from "../shared/openToReferrals";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") {
  throw new Error("The OPEN referrer journey requires the local e2e database");
}
process.env.DATABASE_URL = target.href;

type Db = NonNullable<Awaited<ReturnType<typeof import("../server/db").getDb>>>;
const NOW = new Date();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const VIEWER_CARD_LIFETIME_MS = 15 * 60_000;

async function seedCompany(db: Db, suffix: string, key: string) {
  const domain = `open-${suffix}-${key}.example`;
  const [company] = await db.insert(companies).values({
    slug: `open-${suffix}-${key}`, name: `Open ${suffix} ${key}`, initials: "OP", industry: "Software",
    location: "Remote", functions: JSON.stringify(["Engineering"]), blurb: "Fictional company for the OPEN referrer journey.",
    status: "listed",
  }).$returningId();
  await db.insert(companyDomains).values({ companyId: company.id, domain, isPrimary: true });
  const [source] = await db.insert(companyJobSources).values({
    companyId: company.id, provider: "greenhouse", boardToken: `open-${suffix}-${key}`,
    evidenceUrl: "https://example.test/open-referrer", status: "verified", verifiedAt: NOW, lastFetchedAt: NOW,
  }).$returningId();
  const [role] = await db.insert(catalogJobs).values({
    companyId: company.id, sourceId: source.id, externalId: `role-${suffix}-${key}`, title: "Platform engineer",
    locations: "[]", workMode: "remote", jobFunction: "Engineering", level: 4,
    applyUrl: "https://example.test/open-referrer/apply", snippet: "",
  }).$returningId();
  return { companyId: company.id, roleId: role.id, domain };
}

async function seedViewer(db: Db, suffix: string, domain: string, key: string) {
  const [person] = await db.insert(canonicalPeople).values({}).$returningId();
  const [viewer] = await db.insert(users).values({
    openId: `open-referrer-viewer-${suffix}-${key}`, canonicalPersonId: person.id,
    email: `viewer-${key}@${domain}`, loginMethod: "test_seed",
  }).$returningId();
  await db.insert(profiles).values({
    userId: viewer.id, accountType: "referrer", workEmailDomain: domain, workEmailVerifiedAt: NOW,
    paused: false, referralCapacity: 3,
  });
  return { personId: person.id, userId: viewer.id };
}

async function seedSeeker(db: Db, suffix: string, companyId: number, roleId: number, index: number, workDomain?: string) {
  const [person] = await db.insert(canonicalPeople).values({}).$returningId();
  const [user] = await db.insert(users).values({
    openId: `open-referrer-seeker-${suffix}-${index}`, canonicalPersonId: person.id,
    email: `seeker-${suffix}-${index}@example.test`, loginMethod: "test_seed",
  }).$returningId();
  await db.insert(profiles).values({
    userId: user.id, accountType: "job_seeker",
    ...(workDomain ? { workEmailDomain: workDomain, workEmailVerifiedAt: NOW } : {}),
  });
  const [consent] = await db.insert(openReferralConsents).values({
    canonicalPersonId: person.id, actorUserId: user.id, idempotencyKey: randomUUID(), bodyHash: "a".repeat(64),
    policyVersion: OPEN_REFERRAL_POLICY_VERSION, consent: true, source: "settings", jobFunction: "Engineering",
    levelBand: "mid", preferenceKind: "remote", countryCode: null, createdAt: NOW,
  }).$returningId();
  await db.insert(openReferralTargets).values({ consentId: consent.id, companyId, catalogJobId: roleId });
  return { personId: person.id, userId: user.id, consentId: consent.id };
}

async function runtime(suffix: string) {
  const [{ createDrizzleOpenReferralReferrerStore }, { createOpenToReferralsReferrerService }] = await Promise.all([
    import("../server/openToReferralsReferrerStore"), import("../server/openToReferralsReferrerService"),
  ]);
  const store = createDrizzleOpenReferralReferrerStore();
  const service = createOpenToReferralsReferrerService({
    store, cursorSecret: `open-referrer-e2e-${suffix}`, now: () => NOW, enabled: () => true,
    pilotCompanies: () => [], operatorDomains: () => ["skipwait.me"],
  });
  return { store, service };
}

async function rawConnection() {
  return mysql.createConnection({
    host: "127.0.0.1", port: Number(target.port || 3306), user: decodeURIComponent(target.username),
    password: decodeURIComponent(target.password), database: "skipwait", timezone: "Z",
  });
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test("real MySQL: k-anonymous cards, hash-bound grants and locked snapshots against external writers", async () => {
  const db = await import("../server/db").then(module => module.getDb());
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const { store, service } = await runtime("cards");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const company = await seedCompany(db, suffix, "a");
  const viewer = await seedViewer(db, suffix, company.domain, "a");
  const ownEmployer = await seedSeeker(db, suffix, company.companyId, company.roleId, 0, company.domain);
  const seekers = await Promise.all([1, 2, 3, 4].map(index => seedSeeker(db, suffix, company.companyId, company.roleId, index)));
  const viewerInput = { userId: viewer.userId, sessionPassed: true };

  const first = await service.cards(viewerInput, {});
  if (first.state !== "ok") throw new Error(`Expected cards, got ${first.state}`);
  expect(first.response.cards).toHaveLength(4);
  for (const card of first.response.cards) {
    expect(card).toMatchObject({
      jobFunction: "Engineering", levelBand: "mid", detail: "matched", preference: { kind: "remote" },
      targetRole: { catalogJobId: company.roleId, title: "Platform engineer" },
    });
  }
  const grants = await db.select().from(openReferralCardGrants).where(eq(openReferralCardGrants.referrerPersonId, viewer.personId));
  expect(grants).toHaveLength(4);
  expect(grants.map(grant => grant.seekerPersonId).sort((a, b) => a - b)).not.toContain(ownEmployer.personId);
  const refs = new Map(first.response.cards.map(card => [sha256(card.cardRef), card.cardRef]));
  for (const grant of grants) {
    expect(refs.has(grant.tokenHash)).toBe(true);
    expect(grant.createdAt.getTime()).toBe(NOW.getTime());
    expect(grant.expiresAt.getTime()).toBe(NOW.getTime() + VIEWER_CARD_LIFETIME_MS);
  }
  expect(JSON.stringify(grants)).not.toContain(first.response.cards[0]?.cardRef ?? "missing");

  // Hold one adapter transaction open after reading the block and person snapshots. A writer on a
  // second connection (a new block and a work-email change) must wait for the shared locks to release.
  const blockedSeeker = seekers[0];
  const verifiedSeeker = seekers[1];
  if (!blockedSeeker || !verifiedSeeker) throw new Error("Missing seeded seekers");
  const loaded = deferred();
  const release = deferred();
  const holder = store.transaction(async tx => {
    await tx.loadBlocksForUsers([viewer.userId]);
    await tx.loadPeople([blockedSeeker.personId, verifiedSeeker.personId]);
    loaded.resolve();
    await release.promise;
    return "done";
  });
  await loaded.promise;
  const writer = await rawConnection();
  try {
    await writer.query("SET SESSION innodb_lock_wait_timeout = 5");
    let blockInserted = false;
    let emailUpdated = false;
    const insertBlock = writer.execute(
      "INSERT INTO userBlocks (blockerUserId, blockedUserId, reason, createdAt) VALUES (?,?,?,?)",
      [viewer.userId, blockedSeeker.userId, "e2e-lock-proof", NOW],
    ).then(() => { blockInserted = true; });
    const updateEmail = writer.execute(
      "UPDATE profiles SET workEmailVerifiedAt = ? WHERE userId = ?",
      [NOW, verifiedSeeker.userId],
    ).then(() => { emailUpdated = true; });
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(blockInserted, "a new block must wait for the locked snapshot read").toBe(false);
    expect(emailUpdated, "a work-email write must wait for the locked snapshot read").toBe(false);
    release.resolve();
    await holder;
    await Promise.all([insertBlock, updateEmail]);
    expect(blockInserted).toBe(true);
    expect(emailUpdated).toBe(true);
  } finally {
    release.resolve();
    await writer.end();
  }

  // The new block is now visible: the blocked candidate disappears and the remaining three still meet k.
  const after = await service.cards(viewerInput, {});
  if (after.state !== "ok") throw new Error(`Expected cards, got ${after.state}`);
  expect(after.response.cards).toHaveLength(3);
  const blocker = await db.select({ id: userBlocks.id }).from(userBlocks)
    .where(and(eq(userBlocks.blockerUserId, viewer.userId), eq(userBlocks.blockedUserId, blockedSeeker.userId)));
  expect(blocker).toHaveLength(1);
  const afterGrants = await db.select().from(openReferralCardGrants).where(inArray(
    openReferralCardGrants.tokenHash, after.response.cards.map(card => sha256(card.cardRef)),
  ));
  expect(afterGrants).toHaveLength(3);
  expect(afterGrants.map(grant => grant.seekerPersonId)).not.toContain(blockedSeeker.personId);
});

test("real MySQL: replay, pair uniqueness, weekly quota, rollback and company isolation under concurrency", async () => {
  const db = await import("../server/db").then(module => module.getDb());
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const { service } = await runtime("interest");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const company = await seedCompany(db, suffix, "a");
  const otherCompany = await seedCompany(db, suffix, "b");
  const viewer = await seedViewer(db, suffix, company.domain, "a");
  const otherViewer = await seedViewer(db, suffix, otherCompany.domain, "b");
  const seekers = await Promise.all(Array.from({ length: 5 }, (_, index) => seedSeeker(db, suffix, company.companyId, company.roleId, index)));
  const otherSeekers = await Promise.all(Array.from({ length: 3 }, (_, index) => seedSeeker(db, suffix, otherCompany.companyId, otherCompany.roleId, index + 10)));
  const viewerInput = { userId: viewer.userId, sessionPassed: true };
  const otherViewerInput = { userId: otherViewer.userId, sessionPassed: true };

  const cardsFor = async (input: typeof viewerInput) => {
    const result = await service.cards(input, {});
    if (result.state !== "ok") throw new Error(`Expected cards, got ${result.state}`);
    return result.response.cards;
  };
  const firstCards = await cardsFor(viewerInput);
  const otherCards = await cardsFor(otherViewerInput);
  expect(firstCards).toHaveLength(5);
  expect(otherCards).toHaveLength(3);
  const myGrants = await db.select().from(openReferralCardGrants).where(eq(openReferralCardGrants.referrerPersonId, viewer.personId));
  const otherGrants = await db.select().from(openReferralCardGrants).where(eq(openReferralCardGrants.referrerPersonId, otherViewer.personId));
  expect(myGrants.map(grant => grant.seekerPersonId)).not.toEqual(expect.arrayContaining(otherSeekers.map(seeker => seeker.personId)));
  expect(otherGrants.map(grant => grant.seekerPersonId).sort((a, b) => a - b))
    .toEqual(otherSeekers.map(seeker => seeker.personId).sort((a, b) => a - b));

  // Another viewer's card reference is never authorization for this viewer's company or identity.
  const foreignRef = otherCards[0];
  const firstCard = firstCards[0];
  if (!foreignRef || !firstCard) throw new Error("Missing cards");
  const foreignAttempt: OpenReferralInterestInput = { cardRef: foreignRef.cardRef, catalogJobId: company.roleId, idempotencyKey: randomUUID() };
  expect((await service.createInterest(viewerInput, foreignAttempt)).state).toBe("denied");

  const interestsOf = (seekerPersonId: number) => db.select().from(openReferralInterests)
    .where(and(eq(openReferralInterests.referrerPersonId, viewer.personId), eq(openReferralInterests.seekerPersonId, seekerPersonId)));
  const consentIds = seekers.map(seeker => seeker.consentId);
  const outboxOf = () => db.select().from(openReferralOutbox).where(inArray(openReferralOutbox.consentId, consentIds));
  const weekStart = openReferralWeekStart(NOW);
  const counterOf = async () => (await db.select().from(openReferralWeekCounters).where(and(
    eq(openReferralWeekCounters.referrerPersonId, viewer.personId), eq(openReferralWeekCounters.weekStart, weekStart),
  )))[0];

  const firstKey = randomUUID();
  const firstGrant = (await db.select().from(openReferralCardGrants)
    .where(eq(openReferralCardGrants.tokenHash, sha256(firstCard.cardRef))))[0];
  if (!firstGrant) throw new Error("Missing grant for the first card");
  const createdBody: OpenReferralInterestInput = { cardRef: firstCard.cardRef, catalogJobId: company.roleId, idempotencyKey: firstKey };
  const created = await service.createInterest(viewerInput, createdBody);
  if (created.state !== "created") throw new Error(`Expected created, got ${created.state}`);
  expect((await counterOf())?.used).toBe(1);
  expect(await outboxOf()).toHaveLength(1);
  const [stored] = await db.select().from(openReferralInterests).where(eq(openReferralInterests.publicRef, created.receipt.interestRef));
  expect(stored).toMatchObject({
    referrerPersonId: viewer.personId, seekerPersonId: firstGrant.seekerPersonId, consentId: firstGrant.consentId,
    companyId: company.companyId, catalogJobId: company.roleId, cardTokenHash: sha256(firstCard.cardRef),
    idempotencyKey: firstKey, state: "open",
  });
  expect(stored?.expiresAt.getTime()).toBe(NOW.getTime() + 14 * 86_400_000);

  const replayed = await service.createInterest(viewerInput, createdBody);
  expect(replayed).toMatchObject({ state: "replayed", receipt: created.receipt });
  expect((await counterOf())?.used).toBe(1);
  expect(await outboxOf()).toHaveLength(1);

  // Pair race: two freshly read cards for the SAME seeker sent at once. One wins; the other resolves
  // to pair_exists (or channels a deadlock retry into the same answer). Exactly one row and one unit.
  const raceA = await cardsFor(viewerInput);
  const raceB = await cardsFor(viewerInput);
  const grantOfCard = async (cardRef: string) => (await db.select().from(openReferralCardGrants)
    .where(eq(openReferralCardGrants.tokenHash, sha256(cardRef))))[0];
  let raceIndex = -1;
  for (const [index, card] of raceA.entries()) {
    const grant = await grantOfCard(card.cardRef);
    if (grant && grant.seekerPersonId !== firstGrant.seekerPersonId) { raceIndex = index; break; }
  }
  const refA = raceA[raceIndex];
  const refB = raceB[raceIndex];
  if (!refA || !refB) throw new Error("Missing second-seeker race cards");
  const refAGrant = await grantOfCard(refA.cardRef);
  const refBGrant = await grantOfCard(refB.cardRef);
  if (!refAGrant || !refBGrant) throw new Error("Missing race card grants");
  expect(refBGrant.seekerPersonId).toBe(refAGrant.seekerPersonId);
  const pairRace = await Promise.all([
    service.createInterest(viewerInput, { cardRef: refA.cardRef, catalogJobId: company.roleId, idempotencyKey: randomUUID() }),
    service.createInterest(viewerInput, { cardRef: refB.cardRef, catalogJobId: company.roleId, idempotencyKey: randomUUID() }),
  ]);
  expect(pairRace.map(result => result.state).sort()).toEqual(["created", "pair_exists"]);
  expect(await interestsOf(refAGrant.seekerPersonId)).toHaveLength(1);
  expect((await counterOf())?.used).toBe(2);
  expect(await outboxOf()).toHaveLength(2);

  // Quota race: with four of five weekly interests already used, two different seekers sent at once
  // let exactly one through. The loser's counter increment, interest and outbox roll back together.
  const [counter] = await db.select().from(openReferralWeekCounters).where(and(
    eq(openReferralWeekCounters.referrerPersonId, viewer.personId), eq(openReferralWeekCounters.weekStart, weekStart),
  ));
  if (!counter) throw new Error("Missing week counter");
  await db.update(openReferralWeekCounters).set({ used: 4 }).where(and(
    eq(openReferralWeekCounters.referrerPersonId, viewer.personId), eq(openReferralWeekCounters.weekStart, weekStart),
  ));
  const quotaCards = await cardsFor(viewerInput);
  const occupiedSeekers = new Set([firstGrant.seekerPersonId, refAGrant.seekerPersonId]);
  const seenSeekers = new Set<number>();
  const quotaChoices: OpenReferralCard[] = [];
  for (const card of quotaCards) {
    const grant = await grantOfCard(card.cardRef);
    if (!grant || occupiedSeekers.has(grant.seekerPersonId) || seenSeekers.has(grant.seekerPersonId)) continue;
    seenSeekers.add(grant.seekerPersonId);
    quotaChoices.push(card);
    if (quotaChoices.length === 2) break;
  }
  const [quotaA, quotaB] = quotaChoices;
  if (!quotaA || !quotaB) throw new Error("Missing quota race cards");
  const quotaRace = await Promise.all([
    service.createInterest(viewerInput, { cardRef: quotaA.cardRef, catalogJobId: company.roleId, idempotencyKey: randomUUID() }),
    service.createInterest(viewerInput, { cardRef: quotaB.cardRef, catalogJobId: company.roleId, idempotencyKey: randomUUID() }),
  ]);
  expect(quotaRace.map(result => result.state).sort()).toEqual(["created", "quota_exhausted"]);
  expect((await counterOf())?.used).toBe(5);
  expect(await outboxOf()).toHaveLength(3);
  const totalInterests = await db.select().from(openReferralInterests).where(eq(openReferralInterests.referrerPersonId, viewer.personId));
  expect(totalInterests).toHaveLength(3);
});
