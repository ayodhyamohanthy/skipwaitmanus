import { randomUUID } from "node:crypto";
import mysql, { type Connection } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { eq } from "drizzle-orm";
import { test, expect } from "playwright/test";
import {
  bandedReferralBalances, canonicalPeople, companies, companyCoverageInvitations, companyCoverageRewards, companyDomains, jobs,
  notifications, profiles, referralRequests, referralTransitionEvents, tokenBalances, tokenTransactions, users,
} from "../drizzle/schema";
import { InsufficientCreditsError, type LedgerTx } from "../server/creditLedger";
import { readBandedAllocationTx, readBandedChargeTx, refundBandedDebitTx, spendBandedReferralTx } from "../server/bandedSpend";
import {
  createPendingSupplyRewardTx, expireSupplyRewardGrantsTx, readActiveSupplyRewardTx, readMonthlySupplyRewardShare,
  readSupplyRewardSummaryTx, supplyRewardGrants, unlockSupplyRewardForDecisionTx,
} from "../server/supplyReward";
import { SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { SUPPLY_REWARD_V2_ENABLED, supplyRewardExpiresAt, supplyRewardSummarySchema } from "../shared/supplyReward";

// FLYWHEEL-supply-reward composed real-MySQL proof (D-450/D-473/D-538).
// Every test builds its own throwaway database from the already-migrated local
// CI database (structures only) and calls the real server functions inside real
// MySQL transactions: pending grant at verification, first-decision unlock,
// monthly cap, 90-day expiry, banded spend order, replay, non-refund and the
// own-employer refusal. It never touches production rows or any other database.
const NOW = new Date("2026-12-15T12:00:00.000Z");
const EARLIER = new Date("2026-12-01T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const SEEKER = 7101;
const INVITER = 7102;
const JOINER = 7103;
const SEEKER_PERSON = 8101;
const INVITER_PERSON = 8102;
const JOINER_PERSON = 8103;
const REQUEST_ID = 501;
const INVITATION_ID = 5;

const TABLES = [
  "bandedReferralBalances", "canonicalPeople", "companies", "companyCoverageInvitations", "companyCoverageRewards",
  "companyDomains", "jobs", "notifications", "profiles", "referralDocumentAccessGrants", "referralRequestPasses",
  "referralRequests", "referralTransitionEvents", "referrerEmploymentEvents", "supplyRewardGrants", "tokenBalances",
  "tokenTransactions", "users", "verifiedLoginAliases", "workEmailOtpReceipts",
];

type Db = Pick<LedgerTx, "select" | "insert" | "update">;

async function isolatedSupplyDatabase(run: (connect: () => Promise<Connection>) => Promise<void>) {
  const url = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("The supply reward proof refuses a non-local database");
  const source = url.pathname.slice(1);
  if (!/^[a-zA-Z0-9_]+$/.test(source)) throw new Error("Invalid local fixture database name");
  const options = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) };
  const name = `sw_supply_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection(options);
  let created = false;
  try {
    await admin.query(`CREATE DATABASE \`${name}\``);
    created = true;
    for (const table of TABLES) await admin.query(`CREATE TABLE \`${name}\`.\`${table}\` LIKE \`${source}\`.\`${table}\``);
    await run(() => mysql.createConnection({ ...options, database: name }));
  } finally {
    try { if (created) await admin.query(`DROP DATABASE \`${name}\``); }
    finally { await admin.end(); }
  }
}

async function seedBase(db: Db) {
  await db.insert(canonicalPeople).values([
    { id: SEEKER_PERSON, sessionsValidAfter: EARLIER },
    { id: INVITER_PERSON, sessionsValidAfter: EARLIER },
    { id: JOINER_PERSON, sessionsValidAfter: EARLIER },
  ]);
  await db.insert(users).values([
    { id: SEEKER, openId: "supply-e2e-seeker", canonicalPersonId: SEEKER_PERSON, name: "Sam Seeker", email: "seeker@example.com", loginMethod: "test", sessionsValidAfter: EARLIER },
    { id: INVITER, openId: "supply-e2e-inviter", canonicalPersonId: INVITER_PERSON, name: "Ines Inviter", email: "inviter@example.com", loginMethod: "test", sessionsValidAfter: EARLIER },
    { id: JOINER, openId: "supply-e2e-joiner", canonicalPersonId: JOINER_PERSON, name: "Jay Joiner", email: "joiner@acme.com", loginMethod: "test", sessionsValidAfter: EARLIER },
  ]);
  await db.insert(companies).values({ id: 1, slug: "acme", name: "Acme", initials: "AC", industry: "Software", location: "Remote", functions: "[]", blurb: "Acme", status: "listed", sortOrder: 0 });
  await db.insert(companyDomains).values([
    { id: 1, companyId: 1, domain: "acme.com", isPrimary: true },
    { id: 2, companyId: 1, domain: "us.acme.com", isPrimary: false },
  ]);
  await db.insert(jobs).values({ id: 11, title: "Engineer", company: "acme.com", location: "Remote", seniority: "mid", employmentType: "full_time", workMode: "remote", description: "Build", targetRoleUrl: "https://careers.acme.com/jobs/1", jobFunction: null });
  await db.insert(referralRequests).values({ id: REQUEST_ID, jobId: 11, jobSeekerId: SEEKER, personalPitch: "Hi", status: "pending", revision: 1, waitingForCoverage: false, idempotencyKey: "req-1", requestFingerprint: "fp", createdAt: EARLIER });
  await db.insert(companyCoverageInvitations).values({ id: INVITATION_ID, inviteCode: "cov-1", inviterUserId: INVITER, companyDomain: "acme.com", status: "active", createdAt: EARLIER });
  await db.insert(profiles).values({ userId: JOINER, accountType: "referrer", company: "acme.com", workEmailDomain: "acme.com", workEmailVerifiedAt: EARLIER, isOnboarded: true });
}

type GrantInput = Omit<typeof supplyRewardGrants.$inferInsert, "status" | "grantedMonthKey" | "unitsGranted" | "unitsRemaining" | "unlockedAt" | "expiresAt" | "unlockTransitionEventId" | "createdAt" | "updatedAt"> & Partial<typeof supplyRewardGrants.$inferInsert>;
async function insertGrant(db: Db, input: GrantInput) {
  await db.insert(supplyRewardGrants).values({
    status: "pending_first_decision", grantedMonthKey: null, unitsGranted: 3, unitsRemaining: 0,
    unlockedAt: null, expiresAt: null, unlockTransitionEventId: null, createdAt: EARLIER, updatedAt: EARLIER, ...input,
  });
}

async function seedWallet(db: Db, userId: number) {
  await db.insert(tokenBalances).values({
    userId, role: "job_seeker", plan: "early_to_mid", balance: 0, monthlyAllowance: 0, monthlyCreditsRemaining: 0,
    monthlyCycleKey: "2026-12", subscriptionId: `fixture-paid-term-${userId}`, subscriptionStatus: "active",
    subscriptionCurrentTermStart: EARLIER, subscriptionCurrentTermEnd: new Date(NOW.getTime() + 30 * DAY_MS),
  });
  await db.insert(bandedReferralBalances).values({ userId, level: "early", includedRemaining: 0, includedCycleKey: null, includedExpiresAt: null, purchasedRemaining: 2 });
}

test("composed supply reward lifecycle: pending grant, first-decision unlock, spend order, replay and non-refund on real MySQL", async () => {
  expect(SUPPLY_REWARD_V2_ENABLED).toBe(true);
  await isolatedSupplyDatabase(async connect => {
    const connection = await connect();
    try {
      const db = drizzle(connection);
      await seedBase(db);
      const linkedUser = 7108;
      const secondSeeker = 7107;
      const secondSeekerPerson = 8107;
      await db.insert(canonicalPeople).values({ id: secondSeekerPerson, sessionsValidAfter: EARLIER });
      await db.insert(users).values([
        { id: linkedUser, openId: "supply-e2e-linked", canonicalPersonId: INVITER_PERSON, name: "Ines Alt", email: "alt@example.com", loginMethod: "test", sessionsValidAfter: EARLIER },
        { id: secondSeeker, openId: "supply-e2e-seeker-2", canonicalPersonId: secondSeekerPerson, name: "Sia Seeker", email: "seeker2@example.com", loginMethod: "test", sessionsValidAfter: EARLIER },
      ]);
      await seedWallet(db, INVITER);

      const pending = await db.transaction(tx => createPendingSupplyRewardTx(tx, { invitationId: INVITATION_ID, joinerUserId: JOINER, workEmailDomain: "acme.com" }));
      expect(pending.outcome).toBe("pending");
      const grantId = pending.outcome === "pending" ? pending.grantId : 0;
      expect(grantId).toBeGreaterThan(0);
      const pendingGrant = (await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, grantId)))[0];
      expect(pendingGrant).toMatchObject({
        status: "pending_first_decision", inviterCanonicalPersonId: INVITER_PERSON, inviterUserId: INVITER,
        joinerCanonicalPersonId: JOINER_PERSON, joinerUserId: JOINER, companyKey: "company:1", companyDomain: "acme.com",
        invitationId: INVITATION_ID, grantedMonthKey: null, unitsGranted: 3, unitsRemaining: 0,
        unlockedAt: null, expiresAt: null, unlockTransitionEventId: null,
      });
      expect((await db.select().from(companyCoverageInvitations).where(eq(companyCoverageInvitations.id, INVITATION_ID)))[0]).toMatchObject({ status: "completed", joinerUserId: JOINER });
      expect(await db.select().from(tokenTransactions)).toEqual([]);
      expect(await db.select().from(companyCoverageRewards)).toEqual([]);
      expect((await db.select().from(notifications)).map(row => ({ userId: row.userId, title: row.title, body: row.body, eventKey: row.eventKey }))).toEqual([
        { userId: INVITER, title: "Supply reward pending", body: "A verified employee joined at acme.com. Your 3 extra referral requests unlock after their first decision on a request.", eventKey: `supply-reward-pending:${INVITATION_ID}` },
      ]);

      const before = await db.transaction(tx => readSupplyRewardSummaryTx(tx, INVITER, NOW));
      expect(before).toEqual({ verifiedReferrersBroughtIn: 1, pendingFirstDecisionCount: 1, peopleHelpedByThem: 0, activeRewardRequestsRemaining: 0, nextExpiresAt: null, monthlyCompaniesUnlocked: 0, monthlyCompaniesCap: 3 });
      expect(supplyRewardSummarySchema.parse(before)).toEqual(before);

      await db.insert(referralRequests).values({ id: 602, jobId: 11, jobSeekerId: secondSeeker, personalPitch: "Hi", status: "pending", revision: 1, waitingForCoverage: false, idempotencyKey: "req-2", requestFingerprint: "fp-2", createdAt: EARLIER });
      await db.insert(referralTransitionEvents).values({ referralRequestId: 602, operationKey: "fixture:approve", actorUserId: JOINER, action: "approve", fromStatus: "pending", resultingStatus: "approved", resultingRevision: 1, createdAt: EARLIER });

      const unlocked = await db.transaction(tx => unlockSupplyRewardForDecisionTx(tx, { actorUserId: JOINER, eventId: 901, requestId: REQUEST_ID, now: NOW }));
      expect(unlocked).toEqual({ status: "unlocked" });
      const expiresAt = supplyRewardExpiresAt(NOW);
      const unlockedGrant = (await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, grantId)))[0];
      expect(unlockedGrant).toMatchObject({ status: "unlocked", grantedMonthKey: "2026-12", unitsRemaining: 3, unlockedAt: NOW, expiresAt, unlockTransitionEventId: 901 });
      expect(await db.select().from(tokenTransactions)).toEqual([expect.objectContaining({
        userId: INVITER, role: "job_seeker", tokenCount: 3, kind: "invite_reward_granted", source: "banded:supply_reward",
        sourceCycleKey: `supply:${grantId}`, idempotencyKey: `supply-unlock:${grantId}`,
      })]);
      expect((await db.select().from(notifications)).filter(row => row.title === "Supply reward unlocked").map(row => ({ userId: row.userId, body: row.body, eventKey: row.eventKey }))).toEqual([
        { userId: INVITER, body: "3 extra referral requests unlocked (valid for 90 days).", eventKey: `supply-reward-unlocked:${grantId}` },
      ]);
      expect((await db.select().from(tokenTransactions)).some(row => row.userId === JOINER)).toBe(false);
      expect((await db.select().from(notifications)).some(row => row.userId === JOINER)).toBe(false);
      expect(await db.select().from(tokenBalances)).toEqual([expect.objectContaining({ userId: INVITER, balance: 0, monthlyCreditsRemaining: 0 })]);

      const after = await db.transaction(tx => readSupplyRewardSummaryTx(tx, INVITER, NOW));
      expect(after).toEqual({ verifiedReferrersBroughtIn: 1, pendingFirstDecisionCount: 0, peopleHelpedByThem: 1, activeRewardRequestsRemaining: 3, nextExpiresAt: expiresAt.toISOString(), monthlyCompaniesUnlocked: 1, monthlyCompaniesCap: 3 });
      expect(Object.keys(after).sort()).toEqual(["activeRewardRequestsRemaining", "monthlyCompaniesCap", "monthlyCompaniesUnlocked", "nextExpiresAt", "pendingFirstDecisionCount", "peopleHelpedByThem", "verifiedReferrersBroughtIn"]);
      expect(await db.transaction(tx => readSupplyRewardSummaryTx(tx, linkedUser, NOW))).toEqual(after);

      const replay = await db.transaction(tx => unlockSupplyRewardForDecisionTx(tx, { actorUserId: JOINER, eventId: 901, requestId: REQUEST_ID, now: NOW }));
      expect(replay).toBeNull();
      const replayedGrant = (await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, grantId)))[0];
      expect(replayedGrant).toMatchObject({ status: "unlocked", unitsRemaining: 3, unlockedAt: NOW, expiresAt, unlockTransitionEventId: 901 });
      expect((await db.select().from(tokenTransactions)).filter(row => row.kind === "invite_reward_granted")).toHaveLength(1);
      expect((await db.select().from(notifications)).filter(row => row.title === "Supply reward unlocked")).toHaveLength(1);

      const firstSpend = await db.transaction(async tx => {
        const wallet = (await tx.select().from(tokenBalances).where(eq(tokenBalances.userId, INVITER)).limit(1).for("update"))[0];
        if (!wallet) throw new Error("Fixture wallet missing");
        const seniorQuote = await readBandedAllocationTx(tx, wallet, 5, NOW);
        expect(seniorQuote.cost).toEqual({ units: 1, band: "senior", source: [{ bucket: "supply_reward", units: 1, cycleKey: `supply:${grantId}` }] });
        expect(seniorQuote.available).toBe(3);
        const spent = await spendBandedReferralTx(tx, { wallet, level: 5, now: NOW, meta: { idempotencyKey: "composed-spend-1", referenceType: "referral_request", referenceId: "7001" } });
        expect(spent.chargedCost).toEqual({ units: 1, band: "senior", source: [{ bucket: "supply_reward", units: 1, cycleKey: `supply:${grantId}` }] });
        return spent.chargedCost;
      });
      expect(firstSpend.units).toBe(1);
      expect((await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, grantId)))[0]).toMatchObject({ unitsRemaining: 2 });
      expect(await db.select().from(tokenBalances)).toEqual([expect.objectContaining({ userId: INVITER, balance: 0, monthlyCreditsRemaining: 0 })]);
      expect(await db.select().from(bandedReferralBalances)).toEqual([expect.objectContaining({ userId: INVITER, includedRemaining: 0, purchasedRemaining: 2 })]);
      expect((await db.select().from(tokenTransactions)).find(row => row.idempotencyKey === "composed-spend-1#1")).toMatchObject({
        userId: INVITER, role: "job_seeker", tokenCount: -1, kind: "credit_spend", source: "banded:supply_reward:senior",
        sourceCycleKey: `supply:${grantId}`, creditGrantId: grantId, referenceType: "referral_request", referenceId: "7001#1",
      });

      expect(await readBandedChargeTx(db, INVITER, 7001)).toEqual({ units: 1, band: "senior", source: [{ bucket: "supply_reward", units: 1, cycleKey: `supply:${grantId}` }] });
      expect(await readBandedChargeTx(db, INVITER, 7999)).toBeUndefined();
      expect((await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, grantId)))[0]).toMatchObject({ unitsRemaining: 2 });

      for (const reference of ["7002", "7003"]) {
        await db.transaction(async tx => {
          const wallet = (await tx.select().from(tokenBalances).where(eq(tokenBalances.userId, INVITER)).limit(1).for("update"))[0];
          if (!wallet) throw new Error("Fixture wallet missing");
          const spent = await spendBandedReferralTx(tx, { wallet, level: 2, now: NOW, meta: { idempotencyKey: `composed-spend-${reference}`, referenceType: "referral_request", referenceId: reference } });
          expect(spent.chargedCost.source[0]).toMatchObject({ bucket: "supply_reward", cycleKey: `supply:${grantId}` });
        });
      }
      expect((await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, grantId)))[0]).toMatchObject({ unitsRemaining: 0 });

      const purchased = await db.transaction(async tx => {
        const wallet = (await tx.select().from(tokenBalances).where(eq(tokenBalances.userId, INVITER)).limit(1).for("update"))[0];
        if (!wallet) throw new Error("Fixture wallet missing");
        const quote = await readBandedAllocationTx(tx, wallet, 2, NOW);
        expect(quote.cost).toEqual({ units: 1, band: "early", source: [{ bucket: "purchased", units: 1, cycleKey: null }] });
        const spent = await spendBandedReferralTx(tx, { wallet, level: 2, now: NOW, meta: { idempotencyKey: "composed-spend-purchased", referenceType: "referral_request", referenceId: "7004" } });
        return spent.chargedCost;
      });
      expect(purchased).toEqual({ units: 1, band: "early", source: [{ bucket: "purchased", units: 1, cycleKey: null }] });
      expect(await db.select().from(bandedReferralBalances)).toEqual([expect.objectContaining({ userId: INVITER, includedRemaining: 0, purchasedRemaining: 1 })]);

      const supplyDebit = (await db.select().from(tokenTransactions)).find(row => row.referenceId === "7001#1");
      if (!supplyDebit) throw new Error("Fixture supply debit missing");
      const refundWallet = (await db.select().from(tokenBalances).where(eq(tokenBalances.userId, INVITER)).limit(1))[0];
      if (!refundWallet) throw new Error("Fixture wallet missing");
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const refund = await db.transaction(tx => refundBandedDebitTx(tx, refundWallet, supplyDebit, NOW));
        expect(refund).toEqual({ handled: true, restored: 0, monthly: 0 });
      }
      expect((await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, grantId)))[0]).toMatchObject({ status: "unlocked", unitsRemaining: 0 });
      expect(await db.select().from(tokenBalances)).toEqual([expect.objectContaining({ userId: INVITER, balance: 0, monthlyCreditsRemaining: 0, monthlyAllowance: 0 })]);
      expect(await db.select().from(bandedReferralBalances)).toEqual([expect.objectContaining({ userId: INVITER, includedRemaining: 0, purchasedRemaining: 1 })]);

      const spentSummary = await db.transaction(tx => readSupplyRewardSummaryTx(tx, INVITER, NOW));
      expect(spentSummary).toEqual({ verifiedReferrersBroughtIn: 1, pendingFirstDecisionCount: 0, peopleHelpedByThem: 1, activeRewardRequestsRemaining: 0, nextExpiresAt: null, monthlyCompaniesUnlocked: 1, monthlyCompaniesCap: 3 });
    } finally {
      await connection.end();
    }
  });
});

test("eight concurrent first decisions unlock one pending grant exactly once on real MySQL", async () => {
  await isolatedSupplyDatabase(async connect => {
    const setup = await connect();
    let grantId = 0;
    try {
      const db = drizzle(setup);
      await seedBase(db);
      await insertGrant(db, {
        id: 31, inviterCanonicalPersonId: INVITER_PERSON, inviterUserId: INVITER,
        joinerCanonicalPersonId: JOINER_PERSON, joinerUserId: JOINER, companyKey: "company:1",
        companyDomain: "acme.com", invitationId: INVITATION_ID,
      });
      grantId = 31;
    } finally {
      await setup.end();
    }

    const results = await Promise.allSettled(Array.from({ length: 8 }, async (_, index) => {
      const connection = await connect();
      try {
        const db = drizzle(connection);
        return await db.transaction(tx => unlockSupplyRewardForDecisionTx(tx, { actorUserId: JOINER, eventId: 900 + index, requestId: REQUEST_ID, now: NOW }));
      } finally {
        await connection.end();
      }
    }));
    const outcomes = results.map(result => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    expect(outcomes.filter(value => value?.status === "unlocked")).toHaveLength(1);
    expect(outcomes.filter(value => value === null)).toHaveLength(7);

    const check = await connect();
    try {
      const db = drizzle(check);
      const grant = (await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, grantId)))[0];
      expect(grant).toMatchObject({ status: "unlocked", unitsRemaining: 3, grantedMonthKey: "2026-12" });
      expect((await db.select().from(tokenTransactions)).filter(row => row.kind === "invite_reward_granted")).toHaveLength(1);
      expect((await db.select().from(notifications)).filter(row => row.title === "Supply reward unlocked")).toHaveLength(1);
    } finally {
      await check.end();
    }
  });
});

test("eight concurrent spends take exactly three reward units and refuse the rest on real MySQL", async () => {
  await isolatedSupplyDatabase(async connect => {
    const setup = await connect();
    try {
      const db = drizzle(setup);
      await seedBase(db);
      await insertGrant(db, {
        id: 32, inviterCanonicalPersonId: INVITER_PERSON, inviterUserId: INVITER,
        joinerCanonicalPersonId: JOINER_PERSON, joinerUserId: JOINER, companyKey: "company:1",
        companyDomain: "acme.com", invitationId: INVITATION_ID, status: "unlocked", grantedMonthKey: "2026-12",
        unitsRemaining: 3, unlockedAt: EARLIER, expiresAt: supplyRewardExpiresAt(NOW), unlockTransitionEventId: 77,
      });
      await seedWallet(db, INVITER);
      await db.update(bandedReferralBalances).set({ purchasedRemaining: 0 }).where(eq(bandedReferralBalances.userId, INVITER));
    } finally {
      await setup.end();
    }

    const results = await Promise.allSettled(Array.from({ length: 8 }, async (_, index) => {
      const connection = await connect();
      try {
        const db = drizzle(connection);
        return await db.transaction(async tx => {
          const wallet = (await tx.select().from(tokenBalances).where(eq(tokenBalances.userId, INVITER)).limit(1).for("update"))[0];
          if (!wallet) throw new Error("Fixture wallet missing");
          return spendBandedReferralTx(tx, { wallet, level: 2, now: NOW, meta: { idempotencyKey: `supply-race-${index}`, referenceType: "referral_request", referenceId: String(600 + index) } });
        });
      } finally {
        await connection.end();
      }
    }));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(3);
    for (const result of results) if (result.status === "rejected") expect(result.reason).toBeInstanceOf(InsufficientCreditsError);

    const check = await connect();
    try {
      const db = drizzle(check);
      expect((await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, 32)))[0]).toMatchObject({ status: "unlocked", unitsRemaining: 0 });
      const debits = (await db.select().from(tokenTransactions)).filter(row => row.kind === "credit_spend");
      expect(debits).toHaveLength(3);
      for (const debit of debits) expect(debit).toMatchObject({ source: "banded:supply_reward:early", creditGrantId: 32, tokenCount: -1 });
      expect(await db.select().from(tokenBalances)).toEqual([expect.objectContaining({ userId: INVITER, balance: 0, monthlyCreditsRemaining: 0 })]);
      expect(await db.select().from(bandedReferralBalances)).toEqual([expect.objectContaining({ userId: INVITER, purchasedRemaining: 0 })]);
    } finally {
      await check.end();
    }
  });
});

test("refuses an inviter who already verifies a work email at a company alias (D-414 own-employer guard)", async () => {
  await isolatedSupplyDatabase(async connect => {
    const connection = await connect();
    try {
      const db = drizzle(connection);
      await seedBase(db);
      await db.insert(profiles).values({ userId: INVITER, accountType: "referrer", company: "Acme US", workEmailDomain: "us.acme.com", workEmailVerifiedAt: EARLIER, isOnboarded: true });

      const outcome = await db.transaction(tx => createPendingSupplyRewardTx(tx, { invitationId: INVITATION_ID, joinerUserId: JOINER, workEmailDomain: "acme.com" }));
      expect(outcome).toEqual({ outcome: "ineligible", reason: "ineligible" });
      expect(await db.select().from(supplyRewardGrants)).toEqual([]);
      expect((await db.select().from(companyCoverageInvitations).where(eq(companyCoverageInvitations.id, INVITATION_ID)))[0]).toMatchObject({ status: "ineligible" });
      expect((await db.select().from(notifications)).filter(row => row.title === "Supply reward pending")).toEqual([]);
    } finally {
      await connection.end();
    }
  });
});

test("refuses the same canonical person, a sandbox party and duplicate company or joiner grants on real MySQL", async () => {
  await isolatedSupplyDatabase(async connect => {
    const connection = await connect();
    try {
      const db = drizzle(connection);
      await seedBase(db);
      const selfUser = 7104;
      const sandboxUser = 7105;
      const inviterTwo = 7106;
      const inviterTwoPerson = 8106;
      const sandboxPerson = 8105;
      await db.insert(canonicalPeople).values([
        { id: sandboxPerson, sessionsValidAfter: EARLIER },
        { id: inviterTwoPerson, sessionsValidAfter: EARLIER },
      ]);
      await db.insert(users).values([
        { id: selfUser, openId: "supply-e2e-self", canonicalPersonId: INVITER_PERSON, name: "Same Person", email: "same@example.com", loginMethod: "test", sessionsValidAfter: EARLIER },
        { id: sandboxUser, openId: "supply-e2e-sandbox", canonicalPersonId: sandboxPerson, name: "Demo Joiner", email: SANDBOX_SEEKER_EMAIL, loginMethod: "test", sessionsValidAfter: EARLIER },
        { id: inviterTwo, openId: "supply-e2e-inviter-2", canonicalPersonId: inviterTwoPerson, name: "Ira Inviter", email: "inviter2@example.com", loginMethod: "test", sessionsValidAfter: EARLIER },
      ]);
      await db.insert(companyCoverageInvitations).values([
        { id: 6, inviteCode: "cov-self", inviterUserId: INVITER, companyDomain: "acme.com", status: "active", createdAt: EARLIER },
        { id: 7, inviteCode: "cov-sandbox", inviterUserId: INVITER, companyDomain: "acme.com", status: "active", createdAt: EARLIER },
        { id: 8, inviteCode: "cov-duplicate", inviterUserId: INVITER, companyDomain: "acme.com", status: "active", createdAt: EARLIER },
        { id: 9, inviteCode: "cov-joiner", inviterUserId: inviterTwo, companyDomain: "acme.com", status: "active", createdAt: EARLIER },
      ]);
      await insertGrant(db, {
        id: 1, inviterCanonicalPersonId: INVITER_PERSON, inviterUserId: INVITER,
        joinerCanonicalPersonId: 8199, joinerUserId: 7199, companyKey: "company:1", companyDomain: "acme.com",
        invitationId: 99, status: "unlocked", grantedMonthKey: "2026-12", unitsRemaining: 2,
        unlockedAt: EARLIER, expiresAt: supplyRewardExpiresAt(NOW),
      });
      await insertGrant(db, {
        id: 2, inviterCanonicalPersonId: inviterTwoPerson, inviterUserId: inviterTwo,
        joinerCanonicalPersonId: JOINER_PERSON, joinerUserId: JOINER, companyKey: "company:2", companyDomain: "other.com",
        invitationId: 98, status: "unlocked", grantedMonthKey: "2026-12", unitsRemaining: 3,
        unlockedAt: EARLIER, expiresAt: supplyRewardExpiresAt(NOW),
      });

      expect(await db.transaction(tx => createPendingSupplyRewardTx(tx, { invitationId: 6, joinerUserId: selfUser, workEmailDomain: "acme.com" }))).toEqual({ outcome: "ineligible", reason: "ineligible" });
      expect((await db.select().from(companyCoverageInvitations).where(eq(companyCoverageInvitations.id, 6)))[0]).toMatchObject({ status: "ineligible" });

      expect(await db.transaction(tx => createPendingSupplyRewardTx(tx, { invitationId: 7, joinerUserId: sandboxUser, workEmailDomain: "acme.com" }))).toEqual({ outcome: "ineligible", reason: "ineligible" });
      expect((await db.select().from(companyCoverageInvitations).where(eq(companyCoverageInvitations.id, 7)))[0]).toMatchObject({ status: "ineligible" });

      expect(await db.transaction(tx => createPendingSupplyRewardTx(tx, { invitationId: 8, joinerUserId: JOINER, workEmailDomain: "acme.com" }))).toEqual({ outcome: "ineligible", reason: "reward_limit" });
      expect((await db.select().from(companyCoverageInvitations).where(eq(companyCoverageInvitations.id, 8)))[0]).toMatchObject({ status: "ineligible" });

      expect(await db.transaction(tx => createPendingSupplyRewardTx(tx, { invitationId: 9, joinerUserId: JOINER, workEmailDomain: "acme.com" }))).toEqual({ outcome: "ineligible", reason: "reward_limit" });
      expect((await db.select().from(companyCoverageInvitations).where(eq(companyCoverageInvitations.id, 9)))[0]).toMatchObject({ status: "ineligible" });

      expect(await db.select().from(supplyRewardGrants)).toHaveLength(2);
      expect((await db.select().from(notifications)).filter(row => row.title === "Supply reward pending")).toEqual([]);
    } finally {
      await connection.end();
    }
  });
});

test("caps a fourth company in one UTC month and unlocks again in the next month on real MySQL", async () => {
  await isolatedSupplyDatabase(async connect => {
    const connection = await connect();
    try {
      const db = drizzle(connection);
      await seedBase(db);
      const inviter = 7201;
      const inviterPerson = 8201;
      await db.insert(canonicalPeople).values({ id: inviterPerson, sessionsValidAfter: EARLIER });
      await db.insert(users).values({ id: inviter, openId: "supply-e2e-capped-inviter", canonicalPersonId: inviterPerson, name: "Cap Inviter", email: "inviter3@example.com", loginMethod: "test", sessionsValidAfter: EARLIER });
      const joiners = [7202, 7203, 7204, 7205, 7206];
      const joinerPeople = [8202, 8203, 8204, 8205, 8206];
      for (let index = 0; index < joiners.length; index += 1) {
        await db.insert(canonicalPeople).values({ id: joinerPeople[index], sessionsValidAfter: EARLIER });
        await db.insert(users).values({ id: joiners[index], openId: `supply-e2e-capped-joiner-${index}`, canonicalPersonId: joinerPeople[index], name: `Joiner ${index}`, email: `joiner${index}@example.com`, loginMethod: "test", sessionsValidAfter: EARLIER });
      }
      for (let index = 0; index < 3; index += 1) {
        await insertGrant(db, {
          id: 40 + index, inviterCanonicalPersonId: inviterPerson, inviterUserId: inviter,
          joinerCanonicalPersonId: joinerPeople[index], joinerUserId: joiners[index], companyKey: `company:${index + 1}`,
          companyDomain: `company${index + 1}.example`, invitationId: 40 + index, status: "unlocked", grantedMonthKey: "2026-12",
          unitsRemaining: 3, unlockedAt: EARLIER, expiresAt: supplyRewardExpiresAt(NOW), unlockTransitionEventId: 80 + index,
        });
      }
      await insertGrant(db, { id: 44, inviterCanonicalPersonId: inviterPerson, inviterUserId: inviter, joinerCanonicalPersonId: joinerPeople[3], joinerUserId: joiners[3], companyKey: "company:4", companyDomain: "company4.example", invitationId: 44 });
      await insertGrant(db, { id: 45, inviterCanonicalPersonId: inviterPerson, inviterUserId: inviter, joinerCanonicalPersonId: joinerPeople[4], joinerUserId: joiners[4], companyKey: "company:5", companyDomain: "company5.example", invitationId: 45 });

      expect(await db.transaction(tx => unlockSupplyRewardForDecisionTx(tx, { actorUserId: joiners[3], eventId: 1001, requestId: REQUEST_ID, now: NOW }))).toEqual({ status: "capped" });
      expect((await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, 44)))[0]).toMatchObject({ status: "capped", unitsRemaining: 0, grantedMonthKey: null, unlockedAt: null, expiresAt: null, unlockTransitionEventId: null });
      expect((await db.select().from(tokenTransactions)).filter(row => row.kind === "invite_reward_granted")).toHaveLength(0);

      const nextMonth = new Date("2027-01-05T00:00:00.000Z");
      expect(await db.transaction(tx => unlockSupplyRewardForDecisionTx(tx, { actorUserId: joiners[4], eventId: 1002, requestId: REQUEST_ID, now: nextMonth }))).toEqual({ status: "unlocked" });
      expect((await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, 45)))[0]).toMatchObject({
        status: "unlocked", unitsRemaining: 3, grantedMonthKey: "2027-01", unlockedAt: nextMonth,
        expiresAt: supplyRewardExpiresAt(nextMonth), unlockTransitionEventId: 1002,
      });
      expect((await db.select().from(tokenTransactions)).filter(row => row.kind === "invite_reward_granted")).toHaveLength(1);
      expect((await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, 44)))[0]).toMatchObject({ status: "capped" });
    } finally {
      await connection.end();
    }
  });
});

test("a grant expires at the 90-day boundary inline and in the cleanup sweep on real MySQL", async () => {
  await isolatedSupplyDatabase(async connect => {
    const connection = await connect();
    try {
      const db = drizzle(connection);
      await seedBase(db);
      await insertGrant(db, {
        id: 31, inviterCanonicalPersonId: INVITER_PERSON, inviterUserId: INVITER,
        joinerCanonicalPersonId: JOINER_PERSON, joinerUserId: JOINER, companyKey: "company:1", companyDomain: "acme.com",
        invitationId: INVITATION_ID, status: "unlocked", grantedMonthKey: "2026-09", unitsRemaining: 2,
        unlockedAt: EARLIER, expiresAt: NOW, unlockTransitionEventId: 77,
      });

      const active = await db.transaction(tx => readActiveSupplyRewardTx(tx, INVITER, NOW));
      expect(active).toMatchObject({ personId: INVITER_PERSON, grant: null, activeUnits: 0 });
      expect(await db.transaction(tx => expireSupplyRewardGrantsTx(tx, NOW))).toBe(1);
      expect((await db.select().from(supplyRewardGrants).where(eq(supplyRewardGrants.id, 31)))[0]).toMatchObject({ status: "expired", unitsRemaining: 0 });
      expect(await db.transaction(tx => expireSupplyRewardGrantsTx(tx, NOW))).toBe(0);

      await insertGrant(db, {
        id: 32, inviterCanonicalPersonId: INVITER_PERSON, inviterUserId: INVITER,
        joinerCanonicalPersonId: 8132, joinerUserId: 7132, companyKey: "company:2", companyDomain: "acme.com",
        invitationId: 32, status: "unlocked", grantedMonthKey: "2026-12", unitsRemaining: 2,
        unlockedAt: EARLIER, expiresAt: new Date(NOW.getTime() + 1),
      });
      const stillActive = await db.transaction(tx => readActiveSupplyRewardTx(tx, INVITER, NOW));
      expect(stillActive.activeUnits).toBe(2);
      expect(stillActive.grant?.id).toBe(32);

      const summary = await db.transaction(tx => readSupplyRewardSummaryTx(tx, INVITER, NOW));
      expect(summary).toMatchObject({ verifiedReferrersBroughtIn: 2, activeRewardRequestsRemaining: 2, nextExpiresAt: new Date(NOW.getTime() + 1).toISOString(), monthlyCompaniesUnlocked: 1 });
    } finally {
      await connection.end();
    }
  });
});

test("the monthly guardrail counts supply-reward spends against paid extra sends on real MySQL", async () => {
  await isolatedSupplyDatabase(async connect => {
    const connection = await connect();
    try {
      const db = drizzle(connection);
      await seedBase(db);
      const metric = (id: number, source: string, day: number) => ({
        id, userId: SEEKER, role: "job_seeker" as const, tokenCount: -1, kind: "credit_spend" as const,
        source, sourceCycleKey: "supply:1", referenceType: "fixture", referenceId: `metric-${id}`, createdAt: new Date(`2026-12-${String(day).padStart(2, "0")}T00:00:00.000Z`),
      });
      await db.insert(tokenTransactions).values([
        metric(1, "banded:supply_reward:early", 2),
        metric(2, "banded:supply_reward:mid", 20),
        ...Array.from({ length: 20 }, (_, index) => metric(index + 3, "banded:purchased:mid", 3 + index)),
        { ...metric(30, "banded:purchased:mid", 30), kind: "purchase" },
        { ...metric(31, "banded:supply_reward:mid", 1), createdAt: new Date("2026-11-30T23:59:59.000Z") },
      ]);

      expect(await readMonthlySupplyRewardShare(db, "2026-12")).toEqual({ supplyRewardSends: 2, paidExtraSends: 20, ratio: 0.1, exceedsTenPercent: false });
      await db.update(tokenTransactions).set({ kind: "purchase" }).where(eq(tokenTransactions.id, 22));
      expect(await readMonthlySupplyRewardShare(db, "2026-12")).toEqual({ supplyRewardSends: 2, paidExtraSends: 19, ratio: 2 / 19, exceedsTenPercent: true });
      await expect(readMonthlySupplyRewardShare(db, "2026-13")).rejects.toThrow(/YYYY-MM/);
    } finally {
      await connection.end();
    }
  });
});
