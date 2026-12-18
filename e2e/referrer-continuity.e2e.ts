// D-057-referrer-continuity.qa (D-443/D-475, D-057): composed personal-login linking on real MySQL.
// Real route-service code (source resolver, personal-login service, continuity store, ownership store and
// canonical login resolver) with simulated WorkOS/password provider and mail capture at the dependency
// boundary. No real provider, inbox, payment, credential or production data is involved.
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Request } from "express";
import { expect, test } from "playwright/test";
import {
  canonicalPeople, identityEmailOwners, identityLinkAudits, profiles, referrerContinuityIntents,
  sessionRevocations, tokenBalances, tokenTransactions, users, verifiedLoginAliases,
} from "../drizzle/schema";
import {
  cleanupContinuitySource, googleLinkDoubles, parsePasswordLink, passwordLinkDoubles, seedContinuitySource,
  useLocalContinuityDatabase,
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
