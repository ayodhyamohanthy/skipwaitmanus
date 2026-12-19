// D-057-referrer-continuity.qa (D-443/D-475, D-057): composed personal-login linking on real MySQL.
// Real route-service code (source resolver, personal-login service, continuity store, ownership store and
// canonical login resolver) with simulated WorkOS/password provider and mail capture at the dependency
// boundary. No real provider, inbox, payment, credential or production data is involved.
import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Request } from "express";
import { expect, test } from "playwright/test";
import {
  canonicalPeople, companyOpportunities, identityEmailOwners, identityLinkAudits, notifications, profiles,
  referralAvailabilitySlots, referralDocumentAccessGrants, referralRequests, referralReviewDeliveries,
  referralTransitionEvents, referrerContinuityIntents, referrerEmploymentEvents, referrerReviewEmailLinks,
  sessionRevocations, tokenBalances, tokenTransactions, users, verifiedLoginAliases,
} from "../drizzle/schema";
import {
  cleanupContinuitySource, cleanupEmploymentWork, googleLinkDoubles, parsePasswordLink, passwordLinkDoubles,
  seedContinuitySource, seedEmploymentWork, seedWorkEmailReceipt, useLocalContinuityDatabase, withAuditFailureTrigger,
} from "./fixtures/referrerContinuity";

useLocalContinuityDatabase();

const PASSWORD = "A long continuity passphrase 42";
const fakeRequest = { headers: {} } as unknown as Request;

test("personal password link keeps one canonical owner, wallet and result across replays", async () => {
  const dbModule = await import("../server/db");
  const { createContinuitySourceResolver } = await import("../server/referrerContinuitySource");
  const { createReferrerPersonalLoginService } = await import("../server/referrerPersonalLogin");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");

  const now = new Date();
  const seeded = await seedContinuitySource(db, now);
  try {
    const resolver = createContinuitySourceResolver({ resolveIdentity: async () => seeded.identity, now: () => now });
    const source = await resolver.resolveSource(fakeRequest);
    if (!source) throw new Error("Expected an active continuity source");
    expect(source.source).toMatchObject({ sourcePersonId: seeded.personId, sourceUserId: seeded.userId, expectedEmploymentVersion: 0 });

    const password = passwordLinkDoubles(seeded.workosSubject, seeded.personalEmail);
    const sent: { to: string; subject: string; text: string }[] = [];
    const service = createReferrerPersonalLoginService({
      enabled: () => true, now: () => now, emailStanding: async () => "unknown", password: password.client,
      google: googleLinkDoubles(seeded.workosSubject, seeded.personalEmail), origin: () => "https://skipwait.me",
      sendEmail: async input => { sent.push({ to: input.to, subject: input.subject, text: input.text }); return { sent: true, reason: "sent" }; },
    });
    const walletBefore = (await db.select().from(tokenBalances).where(eq(tokenBalances.userId, seeded.userId)))[0];
    const ledgerBefore = await db.select().from(tokenTransactions).where(eq(tokenTransactions.userId, seeded.userId));
    const userBefore = (await db.select().from(users).where(eq(users.id, seeded.userId)))[0];

    const operationId = randomUUID();
    const started = await service.startPersonalLoginLink(source, { operationId, method: "password", email: seeded.personalEmail });
    expect(started.response).toMatchObject({ operationId, state: "pending" });
    expect(started.authorizationUrl).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(seeded.personalEmail);
    const link = parsePasswordLink(sent[0].text);
    expect(link).toMatchObject({ intentId: started.response.intentId, resetToken: password.calls.lastResetToken });
    const pendingRow = (await db.select().from(referrerContinuityIntents).where(eq(referrerContinuityIntents.intentId, link.intentId)))[0];
    expect(pendingRow).toMatchObject({ state: "pending", purpose: "personal_login", targetKind: "password", sourceUserId: seeded.userId });

    const committed = await service.confirmPersonalPassword(source, { intentId: link.intentId, resetToken: link.resetToken, password: PASSWORD });
    expect(committed).toMatchObject({ state: "committed", result: { kind: "personal_linked", state: { personalLogin: "linked", employmentVersion: 0 } } });
    expect(password.calls.resetPassword).toBe(1);

    const userAfter = (await db.select().from(users).where(eq(users.id, seeded.userId)))[0];
    expect({ id: userAfter.id, openId: userAfter.openId, canonicalPersonId: userAfter.canonicalPersonId }).toEqual({
      id: userBefore.id, openId: userBefore.openId, canonicalPersonId: userBefore.canonicalPersonId,
    });
    const aliases = await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seeded.userId));
    expect(aliases.filter(alias => alias.canonicalPersonId === seeded.personId).length).toBeGreaterThanOrEqual(3);
    expect(aliases.some(alias => alias.provider === "workos" && alias.subject === seeded.workosSubject)).toBe(true);
    expect(aliases.some(alias => alias.provider === "workos_password" && alias.subject === seeded.workosSubject)).toBe(true);
    const owner = (await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.normalizedVerifiedEmail, seeded.personalEmail)))[0];
    expect(owner).toMatchObject({ canonicalPersonId: seeded.personId, canonicalUserId: seeded.userId });
    const audits = await db.select().from(identityLinkAudits).where(eq(identityLinkAudits.canonicalUserId, seeded.userId));
    expect(audits.some(audit => audit.action === "personal_login.linked")).toBe(true);
    expect((await db.select().from(tokenBalances).where(eq(tokenBalances.userId, seeded.userId)))[0]).toEqual(walletBefore);
    expect(await db.select().from(tokenTransactions).where(eq(tokenTransactions.userId, seeded.userId))).toEqual(ledgerBefore);
    expect((await db.select().from(profiles).where(eq(profiles.userId, seeded.userId)))[0]).toMatchObject({ workEmailDomain: "old-company.example" });

    const countsAfterCommit = {
      aliases: aliases.length,
      audits: audits.length,
      owners: await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.canonicalUserId, seeded.userId)).then(rows => rows.length),
    };
    const replay = await service.confirmPersonalPassword(source, { intentId: link.intentId, resetToken: link.resetToken, password: PASSWORD });
    expect(replay).toEqual(committed);
    expect(password.calls.resetPassword).toBe(1);
    expect((await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seeded.userId))).length).toBe(countsAfterCommit.aliases);
    expect((await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.canonicalUserId, seeded.userId))).length).toBe(countsAfterCommit.owners);

    const personalAlias = aliases.find(alias => alias.provider === "workos" && alias.subject === seeded.workosSubject);
    if (!personalAlias) throw new Error("Expected the linked personal alias");
    const login = await dbModule.resolveLoginIdentity({
      provider: "workos", subject: seeded.workosSubject, openId: personalAlias.openId, email: seeded.personalEmail,
      emailVerified: true, name: null, loginMethod: "workos",
    });
    expect(login.id).toBe(seeded.userId);
    expect(login.canonicalPersonId).toBe(seeded.personId);
    expect((await db.select().from(canonicalPeople).where(eq(canonicalPeople.id, seeded.personId)).limit(1))[0]?.normalizedVerifiedEmail).toBe("qa-continuity-" + seeded.suffix + "@old-company.example");
  } finally {
    await cleanupContinuitySource(db, seeded);
  }
});

test("wrong proof, revoked session and the closed switch refuse without changing identity rows", async () => {
  const dbModule = await import("../server/db");
  const { createContinuitySourceResolver } = await import("../server/referrerContinuitySource");
  const { createReferrerPersonalLoginService } = await import("../server/referrerPersonalLogin");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");

  const now = new Date();
  const seeded = await seedContinuitySource(db, now);
  try {
    const resolver = createContinuitySourceResolver({ resolveIdentity: async () => seeded.identity, now: () => now });
    const source = await resolver.resolveSource(fakeRequest);
    if (!source) throw new Error("Expected an active continuity source");
    const password = passwordLinkDoubles(seeded.workosSubject, seeded.personalEmail);
    const sent: { to: string; subject: string; text: string }[] = [];
    const service = createReferrerPersonalLoginService({
      enabled: () => true, now: () => now, emailStanding: async () => "unknown", password: password.client,
      google: googleLinkDoubles(seeded.workosSubject, seeded.personalEmail), origin: () => "https://skipwait.me",
      sendEmail: async input => { sent.push({ to: input.to, subject: input.subject, text: input.text }); return { sent: true, reason: "sent" }; },
    });
    const before = {
      aliases: await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seeded.userId)),
      owners: await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.canonicalUserId, seeded.userId)),
      audits: await db.select().from(identityLinkAudits).where(eq(identityLinkAudits.canonicalUserId, seeded.userId)),
    };

    const started = await service.startPersonalLoginLink(source, { operationId: randomUUID(), method: "password", email: seeded.personalEmail });
    const link = parsePasswordLink(sent[0].text);
    await expect(service.confirmPersonalPassword(source, {
      intentId: link.intentId, resetToken: randomBytes(32).toString("base64url"), password: PASSWORD,
    })).rejects.toMatchObject({ code: "proof_invalid" });
    expect(password.calls.resetPassword).toBe(0);
    expect(await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seeded.userId))).toEqual(before.aliases);
    expect(await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.canonicalUserId, seeded.userId))).toEqual(before.owners);
    expect(await db.select().from(identityLinkAudits).where(eq(identityLinkAudits.canonicalUserId, seeded.userId))).toEqual(before.audits);

    // Revoking this session chain before submission loses the pending proof without attaching anything.
    const second = await service.startPersonalLoginLink(source, { operationId: randomUUID(), method: "password", email: seeded.personalEmail });
    const secondLink = parsePasswordLink(sent[1].text);
    await db.insert(sessionRevocations).values({ sessionChainId: seeded.sessionChainId, userId: seeded.userId, revokedAt: now, reason: "logout" });
    await expect(service.confirmPersonalPassword(source, {
      intentId: secondLink.intentId, resetToken: secondLink.resetToken, password: PASSWORD,
    })).rejects.toMatchObject({ code: "reauth_required" });
    expect(password.calls.resetPassword).toBe(0);
    expect(await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seeded.userId))).toEqual(before.aliases);
    expect((await db.select().from(referrerContinuityIntents).where(eq(referrerContinuityIntents.intentId, second.response.intentId)))[0]).toMatchObject({ state: "pending" });
    expect((await db.select().from(referrerContinuityIntents).where(eq(referrerContinuityIntents.intentId, started.response.intentId)))[0]?.state).toBe("pending");

    const off = createReferrerPersonalLoginService({
      enabled: () => false, now: () => now, emailStanding: async () => "unknown", password: password.client,
      google: googleLinkDoubles(seeded.workosSubject, seeded.personalEmail), origin: () => "https://skipwait.me",
      sendEmail: async () => { throw new Error("A closed switch must not send mail"); },
    });
    await expect(off.startPersonalLoginLink(source, { operationId: randomUUID(), method: "password", email: seeded.personalEmail }))
      .rejects.toMatchObject({ code: "not_available" });
  } finally {
    await cleanupContinuitySource(db, seeded);
  }
});

test("Google link proves the exact callback state and attaches a second method; missing source and wrong state refuse", async () => {
  const dbModule = await import("../server/db");
  const { createContinuitySourceResolver } = await import("../server/referrerContinuitySource");
  const { createReferrerPersonalLoginService } = await import("../server/referrerPersonalLogin");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");

  const now = new Date();
  const seeded = await seedContinuitySource(db, now);
  try {
    const resolver = createContinuitySourceResolver({ resolveIdentity: async () => seeded.identity, now: () => now });
    const source = await resolver.resolveSource(fakeRequest);
    if (!source) throw new Error("Expected an active continuity source");
    const password = passwordLinkDoubles(seeded.workosSubject, seeded.personalEmail);
    const google = googleLinkDoubles(seeded.workosSubject, seeded.personalEmail);
    const sent: { to: string; subject: string; text: string }[] = [];
    const service = createReferrerPersonalLoginService({
      enabled: () => true, now: () => now, emailStanding: async () => "unknown", password: password.client,
      google, origin: () => "https://skipwait.me",
      sendEmail: async input => { sent.push({ to: input.to, subject: input.subject, text: input.text }); return { sent: true, reason: "sent" }; },
    });

    const started = await service.startPersonalLoginLink(source, { operationId: randomUUID(), method: "google", email: seeded.personalEmail });
    expect(started.response).toMatchObject({ state: "pending" });
    const state = new URL(started.authorizationUrl ?? "https://invalid.test").searchParams.get("state") ?? "";
    expect(state.length).toBeGreaterThan(20);
    expect(sent).toHaveLength(0);

    await expect(service.completeGoogleLinkProof(null, { state, code: "qa-google-code" }))
      .rejects.toMatchObject({ code: "reauth_required" });
    await expect(service.completeGoogleLinkProof(source, { state: state.slice(0, -2) + "xx", code: "qa-google-code" }))
      .rejects.toMatchObject({ code: "proof_invalid" });
    expect(google.calls.authenticate).toBe(0);

    const proven = await service.completeGoogleLinkProof(source, { state, code: "qa-google-code" });
    expect(proven).toMatchObject({ state: "proven" });
    expect(google.calls.authenticate).toBe(1);
    const attached = await service.attachPersonalLogin(source, { intentId: proven.intentId });
    expect(attached).toMatchObject({ state: "committed", result: { kind: "personal_linked", state: { personalLogin: "linked" } } });
    const alias = (await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seeded.userId)))
      .find(row => row.provider === "workos" && row.subject === seeded.workosSubject);
    if (!alias) throw new Error("Expected the Google-linked alias");
    const login = await dbModule.resolveLoginIdentity({
      provider: "workos", subject: seeded.workosSubject, openId: alias.openId, email: seeded.personalEmail,
      emailVerified: true, name: null, loginMethod: "workos",
    });
    expect({ id: login.id, personId: login.canonicalPersonId }).toEqual({ id: seeded.userId, personId: seeded.personId });
    const replay = await service.attachPersonalLogin(source, { intentId: proven.intentId });
    expect(replay).toEqual(attached);
  } finally {
    await cleanupContinuitySource(db, seeded);
  }
});

// ---------------------------------------------------------------------------
// Remaining QA matrix (D-057-referrer-continuity.qa-matrix, D-746): items 3-12
// and the D-433 old-company hand-back on the composed real-MySQL services.
// ---------------------------------------------------------------------------

const sourceFor = async (seeded: Awaited<ReturnType<typeof seedContinuitySource>>, now: Date) => {
  const { createContinuitySourceResolver } = await import("../server/referrerContinuitySource");
  const resolver = createContinuitySourceResolver({ resolveIdentity: async () => seeded.identity, now: () => now });
  const source = await resolver.resolveSource(fakeRequest);
  if (!source) throw new Error("Expected an active continuity source");
  return source;
};

const personalServiceFor = async (
  seeded: Awaited<ReturnType<typeof seedContinuitySource>>,
  now: Date,
  options: { enabled?: () => boolean; password?: ReturnType<typeof passwordLinkDoubles>; google?: ReturnType<typeof googleLinkDoubles>; sent?: { to: string; subject: string; text: string }[] } = {},
) => {
  const { createReferrerPersonalLoginService } = await import("../server/referrerPersonalLogin");
  const password = options.password ?? passwordLinkDoubles(seeded.workosSubject, seeded.personalEmail);
  const google = options.google ?? googleLinkDoubles(seeded.workosSubject, seeded.personalEmail);
  const sent = options.sent ?? [];
  const service = createReferrerPersonalLoginService({
    enabled: options.enabled ?? (() => true), now: () => now, emailStanding: async () => "unknown", password: password.client,
    google, origin: () => "https://skipwait.me",
    sendEmail: async input => { sent.push({ to: input.to, subject: input.subject, text: input.text }); return { sent: true, reason: "sent" }; },
  });
  return { service, password, google, sent };
};

test("two connections race P and Q for one personal email: one owner wins and the loser stays unchanged", async () => {
  const dbModule = await import("../server/db");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const now = new Date();
  const sharedEmail = `qa-continuity-race-${randomUUID().replaceAll("-", "").slice(0, 12)}@gmail.com`;
  const p = await seedContinuitySource(db, now, { personalEmail: sharedEmail });
  const q = await seedContinuitySource(db, now, { personalEmail: sharedEmail });
  try {
    const [sourceP, sourceQ] = await Promise.all([sourceFor(p, now), sourceFor(q, now)]);
    const pDoubles = passwordLinkDoubles(p.workosSubject, sharedEmail);
    const qDoubles = passwordLinkDoubles(q.workosSubject, sharedEmail);
    const pSent: { to: string; subject: string; text: string }[] = [];
    const qSent: { to: string; subject: string; text: string }[] = [];
    const pService = await personalServiceFor(p, now, { password: pDoubles, sent: pSent });
    const qService = await personalServiceFor(q, now, { password: qDoubles, sent: qSent });
    // Start sequentially (the race under test is the two-connection owner claim on confirm), then confirm on
    // two independent pool connections at the same time.
    const startP = await pService.service.startPersonalLoginLink(sourceP, { operationId: randomUUID(), method: "password", email: sharedEmail });
    const startQ = await qService.service.startPersonalLoginLink(sourceQ, { operationId: randomUUID(), method: "password", email: sharedEmail });
    const pLink = parsePasswordLink(pSent[0].text), qLink = parsePasswordLink(qSent[0].text);
    expect(pLink.intentId).toBe(startP.response.intentId);
    expect(qLink.intentId).toBe(startQ.response.intentId);

    const outcomes = await Promise.allSettled([
      pService.service.confirmPersonalPassword(sourceP, { intentId: pLink.intentId, resetToken: pLink.resetToken, password: PASSWORD }),
      qService.service.confirmPersonalPassword(sourceQ, { intentId: qLink.intentId, resetToken: qLink.resetToken, password: PASSWORD }),
    ]);
    const fulfilled = outcomes.flatMap((outcome, index) => outcome.status === "fulfilled" ? [{ index, value: outcome.value }] : []);
    const rejected = outcomes.flatMap((outcome, index) => outcome.status === "rejected" ? [{ index, reason: outcome.reason }] : []);
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: "alias_conflict" });
    const winner = fulfilled[0].index === 0 ? p : q;
    const loser = fulfilled[0].index === 0 ? q : p;
    expect(fulfilled[0].value).toMatchObject({ state: "committed", result: { kind: "personal_linked" } });

    const owners = await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.normalizedVerifiedEmail, sharedEmail));
    expect(owners).toHaveLength(1);
    expect(owners[0]).toMatchObject({ canonicalPersonId: winner.personId, canonicalUserId: winner.userId });
    const aliases = await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.normalizedVerifiedEmail, sharedEmail));
    expect(aliases).toHaveLength(1);
    expect(aliases[0]).toMatchObject({ provider: "workos", subject: winner.workosSubject, canonicalPersonId: winner.personId, canonicalUserId: winner.userId });
    const audits = await db.select().from(identityLinkAudits).where(and(eq(identityLinkAudits.canonicalUserId, winner.userId), eq(identityLinkAudits.action, "personal_login.linked")));
    expect(audits).toHaveLength(1);
    expect(await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, loser.userId)).then(rows => rows.filter(row => row.normalizedVerifiedEmail === sharedEmail))).toHaveLength(0);
    expect(await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.canonicalUserId, loser.userId))).toHaveLength(0);
    expect(await db.select().from(identityLinkAudits).where(eq(identityLinkAudits.canonicalUserId, loser.userId))).toHaveLength(0);
    const committed = await db.select().from(referrerContinuityIntents).where(eq(referrerContinuityIntents.state, "committed"));
    expect(committed.filter(row => row.sourceUserId === winner.userId)).toHaveLength(1);
    expect(committed.filter(row => row.sourceUserId === loser.userId)).toHaveLength(0);
    const login = await dbModule.resolveLoginIdentity({
      provider: "workos", subject: winner.workosSubject, openId: aliases[0].openId, email: sharedEmail,
      emailVerified: true, name: null, loginMethod: "workos",
    });
    expect({ id: login.id, personId: login.canonicalPersonId }).toEqual({ id: winner.userId, personId: winner.personId });
  } finally {
    await cleanupContinuitySource(db, p);
    await cleanupContinuitySource(db, q);
  }
});

test("explicit linking races an ordinary first login for one address: one owner, no mixed canonical user", async () => {
  const dbModule = await import("../server/db");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const now = new Date();
  const sharedEmail = `qa-continuity-login-race-${randomUUID().replaceAll("-", "").slice(0, 12)}@gmail.com`;
  const p = await seedContinuitySource(db, now, { personalEmail: sharedEmail });
  const q = await seedContinuitySource(db, now, { personalEmail: sharedEmail });
  try {
    const sourceP = await sourceFor(p, now);
    const google = googleLinkDoubles(p.workosSubject, sharedEmail);
    const pService = await personalServiceFor(p, now, { google });
    const started = await pService.service.startPersonalLoginLink(sourceP, { operationId: randomUUID(), method: "google", email: sharedEmail });
    const state = new URL(started.authorizationUrl ?? "https://invalid.test").searchParams.get("state") ?? "";
    const proven = await pService.service.completeGoogleLinkProof(sourceP, { state, code: "qa-google-code" });
    const outcomes = await Promise.allSettled([
      pService.service.attachPersonalLogin(sourceP, { intentId: proven.intentId }),
      dbModule.resolveLoginIdentity({
        provider: "workos", subject: q.workosSubject, openId: q.identity.account.openId, email: sharedEmail,
        emailVerified: true, name: "QA Q", loginMethod: "workos",
      }),
    ]);
    const owners = await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.normalizedVerifiedEmail, sharedEmail));
    expect(owners).toHaveLength(1);
    const owner = owners[0];
    const winner = owner.canonicalUserId === p.userId ? p : q;
    expect(owner).toMatchObject({ canonicalPersonId: winner.personId, canonicalUserId: winner.userId });
    const aliases = await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.normalizedVerifiedEmail, sharedEmail));
    expect(aliases).toHaveLength(1);
    expect(aliases[0]).toMatchObject({ provider: "workos", subject: winner.workosSubject, canonicalPersonId: winner.personId, canonicalUserId: winner.userId });
    // The loser never gets an alias or an owner row for the address, and no person has two canonical users.
    const loser = winner === p ? q : p;
    expect(await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, loser.userId)).then(rows => rows.filter(row => row.normalizedVerifiedEmail === sharedEmail))).toHaveLength(0);
    const loserUsers = await db.select().from(users).where(eq(users.canonicalPersonId, loser.personId));
    expect(loserUsers).toHaveLength(1);
    if (winner === p) {
      expect(outcomes[0].status).toBe("fulfilled");
      expect(outcomes[1].status).toBe("rejected");
    } else {
      expect(outcomes[1].status).toBe("fulfilled");
      expect(outcomes[0].status).toBe("rejected");
      expect(outcomes[0].reason).toMatchObject({ code: "alias_conflict" });
    }
  } finally {
    await cleanupContinuitySource(db, p);
    await cleanupContinuitySource(db, q);
  }
});

test("response loss, replay and a mid-transaction failure keep one committed result and one provider spend", async () => {
  const dbModule = await import("../server/db");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const now = new Date();
  const seeded = await seedContinuitySource(db, now);
  try {
    const source = await sourceFor(seeded, now);
    const password = passwordLinkDoubles(seeded.workosSubject, seeded.personalEmail);
    const sent: { to: string; subject: string; text: string }[] = [];
    const { service } = await personalServiceFor(seeded, now, { password, sent });
    const operationId = randomUUID();
    const started = await service.startPersonalLoginLink(source, { operationId, method: "password", email: seeded.personalEmail });
    const link = parsePasswordLink(sent[0].text);
    const committed = await service.confirmPersonalPassword(source, { intentId: link.intentId, resetToken: link.resetToken, password: PASSWORD });
    expect(committed).toMatchObject({ state: "committed", result: { kind: "personal_linked" } });
    expect(password.calls.resetPassword).toBe(1);

    // Lost response: the same owner-bound result comes back after the switch is off and after the intent TTL,
    // from a renewed session with the same binding and a fresh sign-in.
    const later = new Date(now.getTime() + 2 * 86_400_000);
    const renewedIdentity = { ...seeded.identity, authTime: Math.floor(later.getTime() / 1000) - 30 };
    const { createContinuitySourceResolver } = await import("../server/referrerContinuitySource");
    const renewedSource = await createContinuitySourceResolver({ resolveIdentity: async () => renewedIdentity, now: () => later }).resolveSource(fakeRequest);
    if (!renewedSource) throw new Error("Expected a renewed continuity source");
    const off = await personalServiceFor(seeded, later, { enabled: () => false, password, sent });
    expect(await off.service.recoverPersonalLoginLink(renewedSource, { operationId })).toEqual(committed);
    expect(await off.service.confirmPersonalPassword(renewedSource, { intentId: link.intentId, resetToken: link.resetToken, password: PASSWORD })).toEqual(committed);
    expect(password.calls.resetPassword).toBe(1);
    expect(await db.select().from(identityLinkAudits).where(and(eq(identityLinkAudits.canonicalUserId, seeded.userId), eq(identityLinkAudits.action, "personal_login.linked")))).toHaveLength(1);

    // A failure between the alias/ownership writes and the audit write rolls the whole attach back; the
    // proven intent resumes without spending the provider token again.
    const googleSeeded = await seedContinuitySource(db, now);
    try {
      const googleSource = await sourceFor(googleSeeded, now);
      const google = googleLinkDoubles(googleSeeded.workosSubject, googleSeeded.personalEmail);
      const googleService = await personalServiceFor(googleSeeded, now, { google });
      const googleStarted = await googleService.service.startPersonalLoginLink(googleSource, { operationId: randomUUID(), method: "google", email: googleSeeded.personalEmail });
      const state = new URL(googleStarted.authorizationUrl ?? "https://invalid.test").searchParams.get("state") ?? "";
      const proven = await googleService.service.completeGoogleLinkProof(googleSource, { state, code: "qa-google-code" });
      expect(proven).toMatchObject({ state: "proven" });
      const triggerName = `qa_fail_audit_${googleSeeded.suffix}`;
      await withAuditFailureTrigger(triggerName, googleSeeded.workosSubject, async () => {
        await expect(googleService.service.attachPersonalLogin(googleSource, { intentId: proven.intentId })).rejects.toThrow();
      });
      expect(await db.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.canonicalUserId, googleSeeded.userId), eq(verifiedLoginAliases.provider, "workos")))).toHaveLength(0);
      expect(await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.canonicalUserId, googleSeeded.userId))).toHaveLength(0);
      expect((await db.select().from(referrerContinuityIntents).where(eq(referrerContinuityIntents.intentId, proven.intentId)))[0]).toMatchObject({ state: "proven", result: null });
      const resumed = await googleService.service.attachPersonalLogin(googleSource, { intentId: proven.intentId });
      expect(resumed).toMatchObject({ state: "committed", result: { kind: "personal_linked" } });
      expect(google.calls.authenticate).toBe(1);
      expect(await db.select().from(identityLinkAudits).where(and(eq(identityLinkAudits.canonicalUserId, googleSeeded.userId), eq(identityLinkAudits.action, "personal_login.linked")))).toHaveLength(1);
    } finally {
      await cleanupContinuitySource(db, googleSeeded);
    }

    // An unknown provider outcome never produces a local success and never replays the consumed token.
    const second = await seedContinuitySource(db, now);
    try {
      const secondSource = await sourceFor(second, now);
      const secondPassword = passwordLinkDoubles(second.workosSubject, second.personalEmail);
      const secondSent: { to: string; subject: string; text: string }[] = [];
      const secondService = await personalServiceFor(second, now, { password: secondPassword, sent: secondSent });
      const secondStart = await secondService.service.startPersonalLoginLink(secondSource, { operationId: randomUUID(), method: "password", email: second.personalEmail });
      const secondLink = parsePasswordLink(secondSent[0].text);
      secondPassword.client.resetPassword = async () => { throw Object.assign(new Error("token used"), { name: "BadRequestException", status: 400, code: "password_reset_token_expired" }); };
      await expect(secondService.service.confirmPersonalPassword(secondSource, { intentId: secondLink.intentId, resetToken: secondLink.resetToken, password: PASSWORD })).rejects.toMatchObject({ code: "proof_expired" });
      expect((await db.select().from(referrerContinuityIntents).where(eq(referrerContinuityIntents.intentId, secondStart.response.intentId)))[0]).toMatchObject({ state: "pending", result: null });
      expect(await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, second.userId)).then(rows => rows.filter(row => row.provider === "workos"))).toHaveLength(0);
      expect(await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.canonicalUserId, second.userId))).toHaveLength(0);
    } finally {
      await cleanupContinuitySource(db, second);
    }
  } finally {
    await cleanupContinuitySource(db, seeded);
  }
});

test("revocation, suspension, another account and expiry refuse a pending proof; a fresh renewed session keeps the binding", async () => {
  const dbModule = await import("../server/db");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const now = new Date();
  const seeded = await seedContinuitySource(db, now);
  const other = await seedContinuitySource(db, now);
  try {
    const source = await sourceFor(seeded, now);
    const otherSource = await sourceFor(other, now);
    const google = googleLinkDoubles(seeded.workosSubject, seeded.personalEmail);
    const { service } = await personalServiceFor(seeded, now, { google });
    const started = await service.startPersonalLoginLink(source, { operationId: randomUUID(), method: "google", email: seeded.personalEmail });
    const state = new URL(started.authorizationUrl ?? "https://invalid.test").searchParams.get("state") ?? "";
    // Another account cannot adopt the pending intent.
    await expect(service.completeGoogleLinkProof(otherSource, { state, code: "qa-google-code" })).rejects.toMatchObject({ code: "proof_invalid" });
    // Revoking the selected session chain refuses the pending proof before any provider exchange.
    await db.insert(sessionRevocations).values({ sessionChainId: seeded.sessionChainId, userId: seeded.userId, revokedAt: now, reason: "logout" });
    await expect(service.completeGoogleLinkProof(source, { state, code: "qa-google-code" })).rejects.toMatchObject({ code: "reauth_required" });
    expect(google.calls.authenticate).toBe(0);
    expect(await db.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.canonicalUserId, seeded.userId), eq(verifiedLoginAliases.provider, "workos")))).toHaveLength(0);
    await db.delete(sessionRevocations).where(eq(sessionRevocations.sessionChainId, seeded.sessionChainId));

    // Suspension refuses the pending proof; unsuspending leaves the intent pending and usable.
    const password = passwordLinkDoubles(seeded.workosSubject, seeded.personalEmail);
    const sent: { to: string; subject: string; text: string }[] = [];
    const passwordService = await personalServiceFor(seeded, now, { password, sent });
    const passwordStart = await passwordService.service.startPersonalLoginLink(source, { operationId: randomUUID(), method: "password", email: seeded.personalEmail });
    const link = parsePasswordLink(sent[0].text);
    await db.update(users).set({ suspended: true }).where(eq(users.id, seeded.userId));
    await expect(passwordService.service.confirmPersonalPassword(source, { intentId: link.intentId, resetToken: link.resetToken, password: PASSWORD })).rejects.toMatchObject({ code: "reauth_required" });
    expect(password.calls.resetPassword).toBe(0);
    await db.update(users).set({ suspended: false }).where(eq(users.id, seeded.userId));
    expect(await passwordService.service.confirmPersonalPassword(source, { intentId: link.intentId, resetToken: link.resetToken, password: PASSWORD })).toMatchObject({ state: "committed" });
    expect(password.calls.resetPassword).toBe(1);
    expect(passwordStart.response.state).toBe("pending");

    // Expiry refuses the pending proof; a renewed session with the same binding and a fresh sign-in works.
    const second = await seedContinuitySource(db, now);
    try {
      const secondSource = await sourceFor(second, now);
      const secondPassword = passwordLinkDoubles(second.workosSubject, second.personalEmail);
      const secondSent: { to: string; subject: string; text: string }[] = [];
      const secondService = await personalServiceFor(second, now, { password: secondPassword, sent: secondSent });
      const secondStart = await secondService.service.startPersonalLoginLink(secondSource, { operationId: randomUUID(), method: "password", email: second.personalEmail });
      const secondLink = parsePasswordLink(secondSent[0].text);
      const later = new Date(now.getTime() + 86_400_000);
      const renewedIdentity = { ...second.identity, authTime: Math.floor(later.getTime() / 1000) - 30 };
      const { createContinuitySourceResolver: renewedResolverFactory } = await import("../server/referrerContinuitySource");
      const renewedSource = await renewedResolverFactory({ resolveIdentity: async () => renewedIdentity, now: () => later }).resolveSource(fakeRequest);
      if (!renewedSource) throw new Error("Expected a renewed continuity source");
      const expired = await personalServiceFor(second, later, { password: secondPassword, sent: secondSent });
      await expect(expired.service.confirmPersonalPassword(renewedSource, { intentId: secondLink.intentId, resetToken: secondLink.resetToken, password: PASSWORD })).rejects.toMatchObject({ code: "proof_expired" });
      expect(secondPassword.calls.resetPassword).toBe(0);
      // A stale interactive sign-in (older than 15 minutes) refuses before any provider work.
      const stale = await seedContinuitySource(db, now, { authTime: Math.floor(now.getTime() / 1000) - 20 * 60 });
      try {
        const { createContinuitySourceResolver } = await import("../server/referrerContinuitySource");
        const staleResolver = createContinuitySourceResolver({ resolveIdentity: async () => stale.identity, now: () => now });
        await expect(staleResolver.resolveSource(fakeRequest)).rejects.toMatchObject({ code: "reauth_required" });
      } finally {
        await cleanupContinuitySource(db, stale);
      }
      expect(secondStart.response.state).toBe("pending");
    } finally {
      await cleanupContinuitySource(db, second);
    }
  } finally {
    await cleanupContinuitySource(db, seeded);
    await cleanupContinuitySource(db, other);
  }
});

const linkPersonalPassword = async (
  seeded: Awaited<ReturnType<typeof seedContinuitySource>>,
  now: Date,
) => {
  const source = await sourceFor(seeded, now);
  const password = passwordLinkDoubles(seeded.workosSubject, seeded.personalEmail);
  const sent: { to: string; subject: string; text: string }[] = [];
  const { service } = await personalServiceFor(seeded, now, { password, sent });
  const started = await service.startPersonalLoginLink(source, { operationId: randomUUID(), method: "password", email: seeded.personalEmail });
  const link = parsePasswordLink(sent[0].text);
  const committed = await service.confirmPersonalPassword(source, { intentId: link.intentId, resetToken: link.resetToken, password: PASSWORD });
  expect(committed).toMatchObject({ state: "committed" });
  return source;
};

const seedEmploymentFixture = async (db: Awaited<ReturnType<typeof import("../server/db").getDb>> & object, now: Date) => {
  const oldDomain = `old-company-${randomUUID().replaceAll("-", "").slice(0, 10)}.example`;
  const seeded = await seedContinuitySource(db as never, now, { workEmailDomain: oldDomain });
  try {
    const work = await seedEmploymentWork(db as never, seeded, now);
    return { seeded, work };
  } catch (error) {
    await cleanupContinuitySource(db as never, seeded);
    throw error;
  }
};

const employmentServiceFor = async (now: Date, receipt: { receipt: string; expiresAt: Date }, spies: {
  delivered?: unknown[]; handBackNotices?: unknown[]; failures?: unknown[];
} = {}) => {
  const { createReferrerEmploymentService } = await import("../server/referrerEmployment");
  const { handBackOldWorkTx } = await import("../server/referrerEmploymentHandBack");
  const delivered = spies.delivered ?? [], handBackNotices = spies.handBackNotices ?? [], failures = spies.failures ?? [];
  const service = createReferrerEmploymentService({
    enabled: () => true, now: () => now,
    otp: {
      sendCode: async () => ({ sent: true, reason: "sent" as const }),
      verifyCode: async () => true,
      issueEnrollmentReceipt: async () => ({ receipt: receipt.receipt, expiresAt: receipt.expiresAt }),
    },
    handBackOldWorkTx,
    deliverCurrentCompany: async input => { delivered.push(input); },
    deliverEmploymentHandBack: async input => { handBackNotices.push(input); },
    reportDeliveryFailure: async input => { failures.push(input); },
  });
  return { service, delivered, handBackNotices, failures };
};

test("employment move hands back old-company work, keeps history and refuses old-company access", async () => {
  const dbModule = await import("../server/db");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const { seeded, work } = await seedEmploymentFixture(db, now);
  try {
    const source = await linkPersonalPassword(seeded, now);
    const newEmail = `qa-continuity-${seeded.suffix}@${work.newDomain}`;
    const receipt = await seedWorkEmailReceipt(db, { email: newEmail, userId: seeded.userId, now });
    const { service: employment, delivered, handBackNotices, failures } = await employmentServiceFor(now, { receipt: receipt.receipt, expiresAt: new Date(now.getTime() + 600_000) });
    const employmentSource = { source: source.source, assertSessionTx: source.assertSessionTx };
    const operationId = randomUUID();
    const started = await employment.startEmploymentChange(employmentSource, { operationId, email: newEmail, expectedEmploymentVersion: 0 });
    expect(started).toMatchObject({ state: "pending" });
    const committed = await employment.verifyEmploymentChange(employmentSource, { intentId: started.intentId, email: newEmail, code: "123456" });
    expect(committed).toMatchObject({
      state: "committed",
      result: { kind: "employment_verified", disposition: { releasedUnaccepted: 3, reopenedAccepted: 1, retainedReferred: 1, revokedGrants: 2, closedPosts: 1, releasedAllocations: 3, cancelledDispatches: 2 } },
    });
    expect(failures).toEqual([]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({ userId: seeded.userId, employmentVersion: 1, companyDomain: work.newDomain, operationId });
    expect(handBackNotices).toHaveLength(1);
    expect(handBackNotices[0]).toMatchObject({ leaverUserId: seeded.userId, operationId, companyDomain: work.oldDomain, employmentVersion: 1 });

    const profile = (await db.select().from(profiles).where(eq(profiles.userId, seeded.userId)))[0];
    expect(profile).toMatchObject({ workEmailDomain: work.newDomain });
    const aliases = await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seeded.userId));
    expect(aliases.find(alias => alias.provider === "work_email_otp" && alias.subject === seeded.workEmail)).toMatchObject({ retiredEmploymentVersion: 1, retirementReason: "moved" });
    expect(aliases.find(alias => alias.provider === "work_email_otp" && alias.subject === newEmail)).toMatchObject({ canonicalPersonId: seeded.personId, canonicalUserId: seeded.userId, retiredAt: null });
    expect(aliases.filter(alias => alias.provider === "workos" || alias.provider === "workos_password").every(alias => alias.retiredAt === null)).toBe(true);
    expect(await db.select().from(referrerEmploymentEvents).where(eq(referrerEmploymentEvents.canonicalPersonId, seeded.personId))).toEqual([
      expect.objectContaining({ kind: "moved", employmentVersion: 1, previousCompanyDomain: work.oldDomain, nextCompanyDomain: work.newDomain }),
    ]);
    expect(await db.select().from(identityLinkAudits).where(and(eq(identityLinkAudits.canonicalUserId, seeded.userId), eq(identityLinkAudits.action, "employment.changed")))).toHaveLength(1);

    const request = async (id: number) => (await db.select().from(referralRequests).where(eq(referralRequests.id, id)))[0];
    expect(await request(work.claimedRequestId)).toMatchObject({ status: "pending", referrerId: null, revision: 2 });
    expect(await request(work.acceptedRequestId)).toMatchObject({ status: "pending", referrerId: null });
    expect(await request(work.referredRequestId)).toMatchObject({ status: "intro_made", referrerId: null });
    expect(await request(work.firstLookRequestId)).toMatchObject({ status: "pending", referrerId: null, firstLookReferrerId: null, firstLookUntil: null });
    expect(await request(work.siblingRequestId)).toMatchObject({ status: "pending", referrerId: null });
    expect(await request(work.colleagueRequestId)).toMatchObject({ status: "pending", referrerId: work.colleagueId });
    const grants = await db.select().from(referralDocumentAccessGrants).where(inArray(referralDocumentAccessGrants.id, [...work.grantIds]));
    expect(grants.filter(grant => grant.referrerId === seeded.userId).every(grant => grant.revokedAt !== null && grant.revokeReason === "employment_change")).toBe(true);
    expect(grants.find(grant => grant.referrerId === work.colleagueId)?.revokedAt).toBeNull();
    expect((await db.select().from(companyOpportunities).where(eq(companyOpportunities.id, work.postId)))[0]?.isActive).toBe(false);
    const deliveries = await db.select().from(referralReviewDeliveries).where(inArray(referralReviewDeliveries.id, [...work.deliveryIds]));
    expect(deliveries.find(row => row.referralRequestId === work.claimedRequestId)).toMatchObject({ status: "revoked", leaseOwner: null });
    expect(deliveries.find(row => row.referralRequestId === work.acceptedRequestId)).toMatchObject({ status: "revoked", leaseOwner: null });
    expect(deliveries.find(row => row.referralRequestId === work.referredRequestId)).toMatchObject({ status: "sent" });
    expect(deliveries.find(row => row.referralRequestId === work.colleagueRequestId)).toMatchObject({ status: "pending" });
    const links = await db.select().from(referrerReviewEmailLinks).where(inArray(referrerReviewEmailLinks.id, [...work.linkIds]));
    expect(links.filter(link => link.referrerId === seeded.userId).every(link => link.consumedAt !== null)).toBe(true);
    expect(links.find(link => link.referrerId === work.colleagueId)?.consumedAt).toBeNull();
    const reopened = [work.claimedRequestId, work.acceptedRequestId, work.firstLookRequestId, work.siblingRequestId];
    const events = await db.select().from(referralTransitionEvents).where(and(inArray(referralTransitionEvents.referralRequestId, reopened), eq(referralTransitionEvents.action, "employment_change")));
    expect(events).toHaveLength(4);
    const seekerNotices = await db.select().from(notifications).where(and(eq(notifications.userId, work.seekerId), eq(notifications.kind, "ask_update")));
    expect(seekerNotices).toHaveLength(2);
    const seeker2Notices = await db.select().from(notifications).where(and(eq(notifications.userId, work.seeker2Id), eq(notifications.kind, "ask_update")));
    expect(seeker2Notices).toHaveLength(2);
    const leaverSummary = await db.select().from(notifications).where(and(eq(notifications.userId, seeded.userId), eq(notifications.kind, "employment_handback_summary")));
    expect(leaverSummary).toHaveLength(1);
    expect(String(leaverSummary[0]?.body)).toContain("3 open requests went back to other verified employees");
    expect(String(leaverSummary[0]?.body)).toContain("1 accepted request was reopened");
    expect(String(leaverSummary[0]?.body)).toContain("1 finished referral stayed in your private record");
    expect(String(leaverSummary[0]?.body)).not.toMatch(/qa-seeker|I led two launches/);
    const wallet = (await db.select().from(tokenBalances).where(eq(tokenBalances.id, work.walletId)))[0];
    expect(wallet).toMatchObject({ balance: 0, monthlyCreditsRemaining: 2 });
    expect(await db.select().from(tokenTransactions).where(eq(tokenTransactions.userId, work.seekerId))).toHaveLength(1);

    // Old-company access is refused; the new company is current; the ended work credential stays retired.
    const { assertReferrerEmploymentAccessTx } = await import("../server/referrerEmploymentAccess");
    const { readEndedContinuityCredentialTx } = await import("../server/referrerContinuityStore");
    await expect(db.transaction(tx => assertReferrerEmploymentAccessTx(tx as never, { userId: seeded.userId, companyDomain: work.oldDomain, employmentVersion: 0, now }))).rejects.toMatchObject({ code: "stale_employment" });
    expect(await db.transaction(tx => assertReferrerEmploymentAccessTx(tx as never, { userId: seeded.userId, companyDomain: work.newDomain, employmentVersion: 1, now }))).toMatchObject({ companyDomain: work.newDomain, employmentVersion: 1 });
    expect(await db.transaction(tx => readEndedContinuityCredentialTx(tx as never, { userId: seeded.userId, personId: seeded.personId, provider: "work_email_otp", subject: seeded.workEmail }))).toMatchObject({ retired: true, reason: "moved", employmentVersion: 1 });
    await expect(dbModule.resolveLoginIdentity({
      provider: "work_email_otp", subject: seeded.workEmail, openId: `workemail_${seeded.suffix}`, email: seeded.workEmail,
      emailVerified: true, name: null, loginMethod: "work_email_otp",
    })).rejects.toThrow("ACCOUNT_NOT_ACTIVE");
    const { readContinuityState } = await import("../server/referrerContinuityState");
    expect(await readContinuityState(seeded.userId, now)).toMatchObject({
      personalLogin: "linked", employment: "verified", companyDomain: work.newDomain, employmentVersion: 1,
      history: { acceptedCount: 2, referredCount: 1 },
    });

    // Replay of the same operation changes nothing more.
    const replay = await employment.verifyEmploymentChange(employmentSource, { intentId: started.intentId, email: newEmail, code: "123456" });
    expect(replay).toEqual(committed);
    expect(delivered).toHaveLength(1);
    expect(handBackNotices).toHaveLength(1);
    expect(await db.select().from(referralTransitionEvents).where(and(inArray(referralTransitionEvents.referralRequestId, reopened), eq(referralTransitionEvents.action, "employment_change")))).toHaveLength(4);
  } finally {
    await cleanupEmploymentWork(db, seeded, work);
    await cleanupContinuitySource(db, seeded);
  }
});

test("gap with a personal login keeps history and removes referrer powers; without one it refuses before mutation", async () => {
  const dbModule = await import("../server/db");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const { seeded, work } = await seedEmploymentFixture(db, now);
  const { seeded: noLogin, work: noLoginWork } = await seedEmploymentFixture(db, now);
  try {
    const source = await linkPersonalPassword(seeded, now);
    const { service: employment, delivered, handBackNotices } = await employmentServiceFor(now, { receipt: "unused", expiresAt: new Date(now.getTime() + 600_000) });
    const employmentSource = { source: source.source, assertSessionTx: source.assertSessionTx };
    const committed = await employment.enterEmploymentGap(employmentSource, { operationId: randomUUID(), expectedEmploymentVersion: 0 });
    expect(committed).toMatchObject({ state: "committed", result: { kind: "employment_gap", state: { employment: "gap", companyDomain: null, employmentVersion: 1, personalLogin: "linked" } } });
    expect(delivered).toEqual([]);
    expect(handBackNotices).toHaveLength(1);
    expect((await db.select().from(profiles).where(eq(profiles.userId, seeded.userId)))[0]).toMatchObject({ workEmailDomain: null, workEmailVerifiedAt: null });
    const aliases = await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seeded.userId));
    expect(aliases.find(alias => alias.provider === "work_email_otp" && alias.subject === seeded.workEmail)).toMatchObject({ retirementReason: "gap", retiredEmploymentVersion: 1 });
    expect(aliases.filter(alias => alias.provider === "workos" || alias.provider === "workos_password").every(alias => alias.retiredAt === null)).toBe(true);
    const { assertReferrerEmploymentAccessTx } = await import("../server/referrerEmploymentAccess");
    await expect(db.transaction(tx => assertReferrerEmploymentAccessTx(tx as never, { userId: seeded.userId, companyDomain: work.oldDomain, employmentVersion: 0, now }))).rejects.toMatchObject({ code: "stale_employment" });
    const { readContinuityState } = await import("../server/referrerContinuityState");
    expect(await readContinuityState(seeded.userId, now)).toMatchObject({ personalLogin: "linked", employment: "gap", companyDomain: null, employmentVersion: 1, history: { acceptedCount: 2, referredCount: 1 } });

    // Without a usable personal login the gap refuses before any mutation.
    const noLoginSource = await sourceFor(noLogin, now);
    const before = {
      profile: (await db.select().from(profiles).where(eq(profiles.userId, noLogin.userId)))[0],
      aliases: await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, noLogin.userId)),
      requests: await db.select().from(referralRequests).where(inArray(referralRequests.id, [noLoginWork.claimedRequestId, noLoginWork.acceptedRequestId, noLoginWork.referredRequestId])),
      grants: await db.select().from(referralDocumentAccessGrants).where(inArray(referralDocumentAccessGrants.id, [...noLoginWork.grantIds])),
    };
    const noLoginService = await employmentServiceFor(now, { receipt: "unused", expiresAt: new Date(now.getTime() +600_000) });
    await expect(noLoginService.service.enterEmploymentGap({ source: noLoginSource.source, assertSessionTx: noLoginSource.assertSessionTx }, { operationId: randomUUID(), expectedEmploymentVersion: 0 })).rejects.toMatchObject({ code: "personal_login_required" });
    expect((await db.select().from(profiles).where(eq(profiles.userId, noLogin.userId)))[0]).toEqual(before.profile);
    expect(await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, noLogin.userId))).toEqual(before.aliases);
    expect(await db.select().from(referralRequests).where(inArray(referralRequests.id, [noLoginWork.claimedRequestId, noLoginWork.acceptedRequestId, noLoginWork.referredRequestId]))).toEqual(before.requests);
    expect(await db.select().from(referralDocumentAccessGrants).where(inArray(referralDocumentAccessGrants.id, [...noLoginWork.grantIds]))).toEqual(before.grants);
  } finally {
    await cleanupEmploymentWork(db, seeded, work);
    await cleanupContinuitySource(db, seeded);
    await cleanupEmploymentWork(db, noLogin, noLoginWork);
    await cleanupContinuitySource(db, noLogin);
  }
});

test("unclassifiable old-company work refuses with active_referrals_require_policy and changes nothing", async () => {
  const dbModule = await import("../server/db");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const { seeded, work } = await seedEmploymentFixture(db, now);
  let unclassifiedId: number | undefined;
  try {
    const source = await linkPersonalPassword(seeded, now);
    const unclassified = await db.insert(referralRequests).values({
      jobId: work.oldJobId, jobSeekerId: work.seeker2Id, referrerId: seeded.userId, personalPitch: "Unclassifiable pending assignment",
      status: "pending", revision: 0, waitingForCoverage: false, coverageVisibleAt: new Date(now.getTime() - 3_600_000),
      createdAt: new Date(now.getTime() - 86_400_000), updatedAt: new Date(now.getTime() - 3_600_000),
    });
    unclassifiedId = Number(unclassified[0].insertId);
    const before = {
      profile: (await db.select().from(profiles).where(eq(profiles.userId, seeded.userId)))[0],
      aliases: await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seeded.userId)),
      requests: await db.select().from(referralRequests).where(inArray(referralRequests.id, [work.claimedRequestId, work.acceptedRequestId, work.referredRequestId, work.firstLookRequestId, work.siblingRequestId, unclassifiedId])),
      grants: await db.select().from(referralDocumentAccessGrants).where(inArray(referralDocumentAccessGrants.id, [...work.grantIds])),
      deliveries: await db.select().from(referralReviewDeliveries).where(inArray(referralReviewDeliveries.id, [...work.deliveryIds])),
      slots: await db.select().from(referralAvailabilitySlots).where(inArray(referralAvailabilitySlots.id, [...work.slotIds])),
      ledger: await db.select().from(tokenTransactions).where(eq(tokenTransactions.userId, work.seekerId)),
    };
    const { service: employment } = await employmentServiceFor(now, { receipt: "unused", expiresAt: new Date(now.getTime() + 600_000) });
    await expect(employment.enterEmploymentGap({ source: source.source, assertSessionTx: source.assertSessionTx }, { operationId: randomUUID(), expectedEmploymentVersion: 0 })).rejects.toMatchObject({ code: "active_referrals_require_policy" });
    expect((await db.select().from(profiles).where(eq(profiles.userId, seeded.userId)))[0]).toEqual(before.profile);
    expect(await db.select().from(verifiedLoginAliases).where(eq(verifiedLoginAliases.canonicalUserId, seeded.userId))).toEqual(before.aliases);
    expect(await db.select().from(referralRequests).where(inArray(referralRequests.id, [work.claimedRequestId, work.acceptedRequestId, work.referredRequestId, work.firstLookRequestId, work.siblingRequestId, unclassifiedId]))).toEqual(before.requests);
    expect(await db.select().from(referralDocumentAccessGrants).where(inArray(referralDocumentAccessGrants.id, [...work.grantIds]))).toEqual(before.grants);
    expect(await db.select().from(referralReviewDeliveries).where(inArray(referralReviewDeliveries.id, [...work.deliveryIds]))).toEqual(before.deliveries);
    expect(await db.select().from(referralAvailabilitySlots).where(inArray(referralAvailabilitySlots.id, [...work.slotIds]))).toEqual(before.slots);
    expect(await db.select().from(tokenTransactions).where(eq(tokenTransactions.userId, work.seekerId))).toEqual(before.ledger);
    expect(await db.select().from(referrerEmploymentEvents).where(eq(referrerEmploymentEvents.canonicalPersonId, seeded.personId))).toHaveLength(0);
  } finally {
    if (unclassifiedId) await db.delete(referralRequests).where(eq(referralRequests.id, unclassifiedId));
    await cleanupEmploymentWork(db, seeded, work);
    await cleanupContinuitySource(db, seeded);
  }
});

test("own-employer guard blocks the current employer across directory domains and subdomains, keeps replays and ignores unverified work emails", async () => {
  const dbModule = await import("../server/db");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const { seeded, work } = await seedEmploymentFixture(db, now);
  const idempotencyKey = `qa-own-employer-${seeded.suffix}`;
  let replayId: number | undefined;
  try {
    const { assertNotOwnEmployer, drizzleOwnEmployerStore, OwnEmployerError } = await import("../server/ownEmployerGuard");
    const store = drizzleOwnEmployerStore(db as never);
    // The seeded work email is old-company.example, which the listed company owns with a sibling domain.
    await expect(assertNotOwnEmployer(store, { userId: seeded.userId, companyDomain: work.oldDomain, idempotencyKey })).rejects.toBeInstanceOf(OwnEmployerError);
    await expect(assertNotOwnEmployer(store, { userId: seeded.userId, companyDomain: work.siblingDomain, idempotencyKey })).rejects.toBeInstanceOf(OwnEmployerError);
    await expect(assertNotOwnEmployer(store, { userId: seeded.userId, companyDomain: `sub.${work.oldDomain}`, idempotencyKey })).rejects.toBeInstanceOf(OwnEmployerError);
    await expect(assertNotOwnEmployer(store, { userId: seeded.userId, companyDomain: work.newDomain, idempotencyKey })).resolves.toBeUndefined();
    // A replay of a request created before the guard still returns that request.
    const replay = await db.insert(referralRequests).values({
      jobId: work.oldJobId, jobSeekerId: seeded.userId, personalPitch: "Replay", status: "pending", revision: 0,
      idempotencyKey, waitingForCoverage: false, coverageVisibleAt: new Date(now.getTime() - 3_600_000),
      createdAt: new Date(now.getTime() - 86_400_000), updatedAt: new Date(now.getTime() - 3_600_000),
    });
    replayId = Number(replay[0].insertId);
    await expect(assertNotOwnEmployer(store, { userId: seeded.userId, companyDomain: work.oldDomain, idempotencyKey })).resolves.toBeUndefined();
    // An unverified work email never blocks.
    const unverified = await seedContinuitySource(db, now);
    try {
      await db.update(profiles).set({ workEmailVerifiedAt: null }).where(eq(profiles.userId, unverified.userId));
      await expect(assertNotOwnEmployer(store, { userId: unverified.userId, companyDomain: "old-company.example", idempotencyKey: `qa-unverified-${unverified.suffix}` })).resolves.toBeUndefined();
    } finally {
      await cleanupContinuitySource(db, unverified);
    }
  } finally {
    if (replayId) await db.delete(referralRequests).where(eq(referralRequests.id, replayId));
    await cleanupEmploymentWork(db, seeded, work);
    await cleanupContinuitySource(db, seeded);
  }
});

test("founder protection refuses suspension on the founder, a sibling and a verified alias without changing the founder", async () => {
  const dbModule = await import("../server/db");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const { FOUNDER_SUPER_ADMIN_EMAIL } = await import("../server/_core/adminIdentity");
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const founderPerson = await db.insert(canonicalPeople).values({ normalizedVerifiedEmail: FOUNDER_SUPER_ADMIN_EMAIL, suspended: false, sessionsValidAfter: now });
  const personId = Number(founderPerson[0].insertId);
  const founderUser = await db.insert(users).values({
    openId: `qa-founder-${suffix}`, canonicalPersonId: personId, name: "QA Founder Fixture", email: FOUNDER_SUPER_ADMIN_EMAIL,
    loginMethod: "work_email_otp", role: "admin", suspended: false, sessionsValidAfter: now, lastSignedIn: now,
  });
  const founderUserId = Number(founderUser[0].insertId);
  const siblingUser = await db.insert(users).values({
    openId: `qa-founder-sibling-${suffix}`, canonicalPersonId: personId, name: "QA Founder Sibling", email: `qa-founder-sibling-${suffix}@example.invalid`,
    loginMethod: "test_seed", role: "user", suspended: false, sessionsValidAfter: now, lastSignedIn: now,
  });
  const siblingUserId = Number(siblingUser[0].insertId);
  // A separate person whose only link to the founder is a verified alias with the founder address.
  const aliasPerson = await db.insert(canonicalPeople).values({ normalizedVerifiedEmail: `qa-founder-alias-${suffix}@example.invalid`, suspended: false, sessionsValidAfter: now });
  const aliasPersonId = Number(aliasPerson[0].insertId);
  const aliasUser = await db.insert(users).values({
    openId: `qa-founder-alias-${suffix}`, canonicalPersonId: aliasPersonId, name: "QA Founder Alias", email: `qa-founder-alias-${suffix}@example.invalid`,
    loginMethod: "test_seed", role: "user", suspended: false, sessionsValidAfter: now, lastSignedIn: now,
  });
  const aliasUserId = Number(aliasUser[0].insertId);
  await db.insert(verifiedLoginAliases).values([
    { provider: "work_email_otp", subject: FOUNDER_SUPER_ADMIN_EMAIL, openId: `workemail_founder_${suffix}`, canonicalPersonId: personId,
      canonicalUserId: founderUserId, normalizedVerifiedEmail: FOUNDER_SUPER_ADMIN_EMAIL, verifiedAt: now },
    { provider: "workos", subject: `user_founder_alias_${suffix}`, openId: `user_founder_alias_${suffix}`, canonicalPersonId: aliasPersonId,
      canonicalUserId: aliasUserId, normalizedVerifiedEmail: FOUNDER_SUPER_ADMIN_EMAIL, verifiedAt: now },
  ]);
  try {
    for (const userId of [founderUserId, siblingUserId, aliasUserId]) {
      await expect(dbModule.setUserSuspended(userId, true)).rejects.toBeInstanceOf(dbModule.FounderProtectedError);
    }
    expect((await db.select().from(canonicalPeople).where(eq(canonicalPeople.id, personId)))[0]?.suspended).toBe(false);
    expect((await db.select().from(users).where(eq(users.id, founderUserId)))[0]).toMatchObject({ suspended: false, role: "admin" });
    expect((await db.select().from(users).where(eq(users.id, siblingUserId)))[0]?.suspended).toBe(false);
    expect((await db.select().from(users).where(eq(users.id, aliasUserId)))[0]?.suspended).toBe(false);
    // Self-service personal linking refuses the founder before any provider call.
    const { createReferrerPersonalLoginService } = await import("../server/referrerPersonalLogin");
    const password = passwordLinkDoubles(`user_founder_${suffix}`, `qa-founder-personal-${suffix}@gmail.com`);
    const sent: unknown[] = [];
    const service = createReferrerPersonalLoginService({
      enabled: () => true, now: () => now, emailStanding: async () => "unknown", password: password.client,
      google: googleLinkDoubles(`user_founder_${suffix}`, `qa-founder-personal-${suffix}@gmail.com`), origin: () => "https://skipwait.me",
      sendEmail: async input => { sent.push(input); return { sent: true, reason: "sent" }; },
    });
    const founderIdentity = {
      account: { id: founderUserId, openId: `qa-founder-${suffix}`, role: "admin" as const, name: "QA Founder Fixture", email: FOUNDER_SUPER_ADMIN_EMAIL, loginMethod: "work_email_otp" },
      primaryEmail: { id: `dev-email-${FOUNDER_SUPER_ADMIN_EMAIL}`, emailAddress: FOUNDER_SUPER_ADMIN_EMAIL, verification: { status: "verified" as const } },
      emailAddresses: [{ id: `dev-email-${FOUNDER_SUPER_ADMIN_EMAIL}`, emailAddress: FOUNDER_SUPER_ADMIN_EMAIL, verification: { status: "verified" as const } }],
      sessionAmr: ["otp"], sessionKey: `app:${randomUUID()}`, authTime: Math.floor(now.getTime() / 1000) - 30,
    };
    const { createContinuitySourceResolver } = await import("../server/referrerContinuitySource");
    const resolver = createContinuitySourceResolver({ resolveIdentity: async () => founderIdentity, now: () => now });
    // The founder's canonical person is never changed by self-service linking: the source resolution refuses
    // before any provider call (the person has a sibling row, so the continuity lock refuses identity review).
    await expect(resolver.resolveSource(fakeRequest)).rejects.toMatchObject({ code: "identity_review_required" });
    expect(password.calls.createPasswordReset).toBe(0);
    expect(sent).toHaveLength(0);
  } finally {
    await db.delete(verifiedLoginAliases).where(inArray(verifiedLoginAliases.canonicalUserId, [founderUserId, aliasUserId]));
    await db.delete(users).where(inArray(users.id, [aliasUserId, siblingUserId, founderUserId]));
    await db.delete(canonicalPeople).where(inArray(canonicalPeople.id, [personId, aliasPersonId]));
  }
});

test("with both creation flags off, creation refuses and committed results and retired credentials stay durable", async () => {
  const dbModule = await import("../server/db");
  const db = await dbModule.getDb();
  if (!db) throw new Error("Local e2e MySQL is unavailable");
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const { seeded, work } = await seedEmploymentFixture(db, now);
  try {
    const source = await sourceFor(seeded, now);
    const password = passwordLinkDoubles(seeded.workosSubject, seeded.personalEmail);
    const sent: { to: string; subject: string; text: string }[] = [];
    const off = await personalServiceFor(seeded, now, { enabled: () => false, password, sent });
    await expect(off.service.startPersonalLoginLink(source, { operationId: randomUUID(), method: "password", email: seeded.personalEmail })).rejects.toMatchObject({ code: "not_available" });
    expect(password.calls.createPasswordReset).toBe(0);
    expect(sent).toHaveLength(0);
    expect(await db.select().from(referrerContinuityIntents).where(eq(referrerContinuityIntents.sourceUserId, seeded.userId))).toHaveLength(0);

    // Link a personal login, then move employer with the creation switches off: recovery and retirement stay durable.
    const on = await personalServiceFor(seeded, now, { password, sent });
    const started = await on.service.startPersonalLoginLink(source, { operationId: randomUUID(), method: "password", email: seeded.personalEmail });
    const link = parsePasswordLink(sent[0].text);
    const committed = await on.service.confirmPersonalPassword(source, { intentId: link.intentId, resetToken: link.resetToken, password: PASSWORD });
    expect(committed).toMatchObject({ state: "committed" });
    expect(await off.service.recoverPersonalLoginLink(source, { operationId: started.response.operationId })).toEqual(committed);
    const newEmail = `qa-continuity-${seeded.suffix}@${work.newDomain}`;
    const receipt = await seedWorkEmailReceipt(db, { email: newEmail, userId: seeded.userId, now });
    const { service: employment } = await employmentServiceFor(now, { receipt: receipt.receipt, expiresAt: new Date(now.getTime() + 600_000) });
    const employmentSource = { source: source.source, assertSessionTx: source.assertSessionTx };
    const change = await employment.startEmploymentChange(employmentSource, { operationId: randomUUID(), email: newEmail, expectedEmploymentVersion: 0 });
    await employment.verifyEmploymentChange(employmentSource, { intentId: change.intentId, email: newEmail, code: "123456" });
    const { readEndedContinuityCredentialTx } = await import("../server/referrerContinuityStore");
    expect(await db.transaction(tx => readEndedContinuityCredentialTx(tx as never, { userId: seeded.userId, personId: seeded.personId, provider: "work_email_otp", subject: seeded.workEmail }))).toMatchObject({ retired: true, reason: "moved", employmentVersion: 1 });
    expect(await db.select().from(identityEmailOwners).where(eq(identityEmailOwners.canonicalUserId, seeded.userId))).toHaveLength(2);
    expect(await db.select().from(verifiedLoginAliases).where(and(eq(verifiedLoginAliases.canonicalUserId, seeded.userId), eq(verifiedLoginAliases.provider, "workos")))).toHaveLength(1);
  } finally {
    await cleanupEmploymentWork(db, seeded, work);
    await cleanupContinuitySource(db, seeded);
  }
});
