// AUDIT-talent-own-employer (D-490 B6, D-415 (2)): an employer never sees, unlocks or contacts a seeker who
// works there (any login of the same canonical person, any listed domain of the company, or a stated current
// employer), and a seeker's "hide me from" list keeps chosen companies out even when the employer's own domain
// cannot be established. Runs the real server/db.ts functions over the in-memory drizzle store, so joins,
// where clauses and unique keys behave as they will in production.
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  companies, companyDomains, employerAccounts, employerTalentIntroRequests, employerTalentRefs,
  profileUnlocks, profiles, seekerTalentHides, talentDiscoveryConsents, users,
} from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import {
  addSeekerTalentHide, getTalentConsentState, getUnlockedProfile, isEmployer, listAnonymizedSeekerProfiles,
  listSeekerTalentHides, removeSeekerTalentHide, requestEmployerTalentIntro, resolveEmployerTalentRef,
  spendEmployerUnlockCredit, TALENT_CONSENT_POLICY_VERSION,
} from "./db";
import { registerEmployerRoutes } from "./employerRoutes";
import {
  isHiddenFromEmployer, isOwnEmployerForTalent, normalizeCompanyText, talentEmployerIdentityOf,
} from "../shared/ownEmployer";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const VERIFIED = new Date("2026-09-01T00:00:00Z");

// Users: 10/11 are two logins of one canonical person (the seeker), 12 is an unrelated seeker,
// 13 is a seeker at the same company through a second listed domain, 14 is a seeker who hides the company,
// 20 is an approved employer at Acme (acme.com), 21 an approved employer whose account cannot be resolved.
const EMPLOYER = 20;
const OTHER_EMPLOYER = 21;
const SEEKER = 10;
const SEEKER_WORK_LOGIN = 11;
const OTHER_SEEKER = 12;
const SECOND_DOMAIN_SEEKER = 13;
const HIDING_SEEKER = 14;
const UNVERIFIED_SEEKER = 15;

const user = (id: number, over: Row = {}): Row => full(users, { id, openId: `openid_${id}`, name: `Person ${id}`, email: `p${id}@example.com`, role: "user", suspended: false, ...over });
const consentRow = (id: number, seekerUserId: number, fields = ["headline", "location", "skills"]): Row => full(talentDiscoveryConsents, {
  id, seekerUserId, policyVersion: TALENT_CONSENT_POLICY_VERSION, disclosedFields: JSON.stringify(fields),
  audience: "approved employers on skipwait.me", purpose: "anonymous talent discovery and employer introduction requests",
  retentionDays: 90, contactFlow: "Employer spends credits; seeker chooses whether to respond.", paidUnlockInvolved: true,
  source: "test", grantedAt: new Date("2026-09-01T00:00:00Z"), revokedAt: null,
});
const seekerProfile = (id: number, userId: number, over: Row = {}): Row => full(profiles, {
  id, userId, accountType: "job_seeker", headline: `Engineer ${userId}`, location: "Pune, India", skills: "TypeScript, React",
  experience: "6 years", isOnboarded: true, anonymityOptIn: true, notifyNewAsk: true, notifyDigest: false, paused: false, ...over,
});
const employerAccount = (id: number, userId: number, over: Row = {}): Row => full(employerAccounts, {
  id, userId, companyName: "Acme", billingEmail: "hiring@acme.com", credits: 20, budgetMonthlyUsdCents: 0, creditDebt: 0,
  approvalStatus: "approved", submittedAt: new Date("2026-09-01T00:00:00Z"), ...over,
});

function seed(extra: Partial<Record<string, Row[]>> = {}) {
  store.reset([
    [users, [
      user(SEEKER, { canonicalPersonId: 1 }), user(SEEKER_WORK_LOGIN, { canonicalPersonId: 1 }), user(OTHER_SEEKER), user(SECOND_DOMAIN_SEEKER),
      user(HIDING_SEEKER), user(UNVERIFIED_SEEKER), user(EMPLOYER, { email: "hiring@acme.com" }), user(OTHER_EMPLOYER, { email: "recruiter@mystery.test" }),
    ]],
    [profiles, [
      seekerProfile(101, SEEKER),
      // The work-email login of the same person is a referrer profile: evidenced work at Acme.
      full(profiles, { id: 102, userId: SEEKER_WORK_LOGIN, accountType: "referrer", company: "Acme", workEmailDomain: "acme.com", workEmailVerifiedAt: VERIFIED, isOnboarded: true, anonymityOptIn: false }),
      seekerProfile(103, OTHER_SEEKER),
      seekerProfile(104, SECOND_DOMAIN_SEEKER, { company: "Acme Labs", workEmailDomain: "acme-labs.io", workEmailVerifiedAt: VERIFIED }),
      seekerProfile(105, HIDING_SEEKER),
      seekerProfile(106, UNVERIFIED_SEEKER, { company: null, workEmailDomain: "acme.com", workEmailVerifiedAt: null }),
      // Employer profiles (accountType "employer") so isEmployer/profile reads stay consistent.
      full(profiles, { id: 120, userId: EMPLOYER, accountType: "employer", isOnboarded: true, anonymityOptIn: false }),
      full(profiles, { id: 121, userId: OTHER_EMPLOYER, accountType: "employer", isOnboarded: true, anonymityOptIn: false }),
      ...(extra.profiles ?? []),
    ]],
    [companies, [
      full(companies, { id: 1, slug: "acme", name: "Acme Corp", initials: "AC", industry: "Software", location: "Pune", functions: "Engineering", blurb: "Acme", status: "listed", sortOrder: 0 }),
      full(companies, { id: 2, slug: "otherco", name: "OtherCo", initials: "OT", industry: "Software", location: "Pune", functions: "Engineering", blurb: "Other", status: "listed", sortOrder: 1 }),
      ...(extra.companies ?? []),
    ]],
    [companyDomains, [
      full(companyDomains, { id: 1, companyId: 1, domain: "acme.com", isPrimary: true }),
      full(companyDomains, { id: 2, companyId: 1, domain: "acme-labs.io", isPrimary: false }),
      full(companyDomains, { id: 3, companyId: 2, domain: "otherco.com", isPrimary: true }),
      ...(extra.companyDomains ?? []),
    ]],
    [employerAccounts, [employerAccount(1, EMPLOYER), employerAccount(2, OTHER_EMPLOYER, { companyName: "Mystery Inc", billingEmail: "recruiter@mystery.test" }) ]],
    [talentDiscoveryConsents, [
      consentRow(1, SEEKER), consentRow(2, OTHER_SEEKER), consentRow(3, SECOND_DOMAIN_SEEKER), consentRow(4, HIDING_SEEKER), consentRow(5, UNVERIFIED_SEEKER),
    ]],
    [employerTalentRefs, []],
    [profileUnlocks, []],
    [employerTalentIntroRequests, []],
    [seekerTalentHides, [...(extra.seekerTalentHides ?? [{ id: 900, seekerUserId: HIDING_SEEKER, companyId: 1, companyKey: "c:1", companyName: "Acme Corp", companyDomain: "acme.com", createdAt: new Date() }])]],
  ]);
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  seed();
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("shared own-employer predicates for talent", () => {
  it("normalises company text and strips trailing legal suffixes", () => {
    expect(normalizeCompanyText("  Acme, Pvt. Ltd. ")).toBe("acme");
    expect(normalizeCompanyText("Acme Labs")).toBe("acme labs");
    expect(normalizeCompanyText("Ltd")).toBe("ltd");
    expect(normalizeCompanyText(" 株式会社さくら ")).toBe("株式会社さくら");
  });

  it("builds an employer identity from the account and its directory company (all listed domains)", () => {
    const identity = talentEmployerIdentityOf({ companyName: "Acme", billingEmail: "hiring@acme.com" }, { companyId: 1, name: "Acme Corp", domains: ["acme.com", "acme-labs.io"] });
    expect(identity.companyId).toBe(1);
    expect(identity.domains.sort()).toEqual(["acme-labs.io", "acme.com"]);
    expect(identity.names).toEqual(expect.arrayContaining(["acme", "acme labs"]));
  });

  it("never counts a consumer mailbox as an employer domain", () => {
    const identity = talentEmployerIdentityOf({ companyName: "Someone", billingEmail: "someone@gmail.com" }, null);
    expect(identity.domains).toEqual([]);
  });

  it("matches any verified work email at any listed domain and refuses unverified work emails", () => {
    const identity = talentEmployerIdentityOf({ companyName: "Acme", billingEmail: "hiring@acme.com" }, { companyId: 1, name: "Acme Corp", domains: ["acme.com", "acme-labs.io"] });
    expect(isOwnEmployerForTalent([{ workEmailDomain: "acme-labs.io", workEmailVerifiedAt: VERIFIED, company: null }], identity)).toBe(true);
    expect(isOwnEmployerForTalent([{ workEmailDomain: "acme.com", workEmailVerifiedAt: null, company: null }], identity)).toBe(false);
    expect(isOwnEmployerForTalent([{ workEmailDomain: "otherco.com", workEmailVerifiedAt: VERIFIED, company: null }], identity)).toBe(false);
  });

  it("matches a stated current company by normalised name or domain", () => {
    const identity = talentEmployerIdentityOf({ companyName: "Acme", billingEmail: "hiring@acme.com" }, { companyId: 1, name: "Acme Corp", domains: ["acme.com"] });
    expect(isOwnEmployerForTalent([{ workEmailDomain: null, workEmailVerifiedAt: null, company: "Acme Corp." }], identity)).toBe(true);
    expect(isOwnEmployerForTalent([{ workEmailDomain: null, workEmailVerifiedAt: null, company: "acme.com" }], identity)).toBe(true);
    expect(isOwnEmployerForTalent([{ workEmailDomain: null, workEmailVerifiedAt: null, company: "Acme Health" }], identity)).toBe(false);
  });

  it("matches a hide by directory id, domain family or normalised name", () => {
    const identity = talentEmployerIdentityOf({ companyName: "Acme", billingEmail: "hiring@acme.com" }, { companyId: 1, name: "Acme Corp", domains: ["acme.com", "acme-labs.io"] });
    expect(isHiddenFromEmployer([{ companyId: 1, companyName: "Anything", companyDomain: null }], identity)).toBe(true);
    expect(isHiddenFromEmployer([{ companyId: null, companyName: "Acme", companyDomain: "acme-labs.io" }], identity)).toBe(true);
    expect(isHiddenFromEmployer([{ companyId: null, companyName: "ACME CORP", companyDomain: null }], identity)).toBe(true);
    expect(isHiddenFromEmployer([{ companyId: 2, companyName: "OtherCo", companyDomain: "otherco.com" }], identity)).toBe(false);
  });
});

describe("employer talent list, unlock, profile and intro guard", () => {
  it("lists an unrelated seeker but never a seeker who works at the employer through another login or listed domain", async () => {
    const list = await listAnonymizedSeekerProfiles(EMPLOYER);
    const headlines = list.map(row => row.headline);
    expect(headlines).toContain("Engineer 12"); // unrelated seeker
    expect(headlines).not.toContain("Engineer 10"); // canonical person whose work-email login verified acme.com
    expect(headlines).not.toContain("Engineer 13"); // verified at acme-labs.io, a listed second domain
    expect(headlines).toContain("Engineer 15"); // unverified acme.com work email does not exclude
    expect(headlines).not.toContain("Engineer 14"); // hid the company
  });

  it("excludes a seeker whose stated current employer names the employer company", async () => {
    seed({ profiles: [seekerProfile(107, 16, { headline: "Engineer 16", company: "Acme Corp" })] });
    const list = await listAnonymizedSeekerProfiles(EMPLOYER);
    expect(list.map(row => row.headline)).not.toContain("Engineer 16");
  });

  it("refuses to unlock own employees, hidden seekers and the second-domain employee, spending nothing", async () => {
    for (const seeker of [SEEKER, SECOND_DOMAIN_SEEKER, HIDING_SEEKER]) {
      const result = await spendEmployerUnlockCredit(EMPLOYER, seeker);
      expect(result.ok, `seeker ${seeker}`).toBe(false);
      expect(result).toMatchObject({ reason: "unavailable_talent" });
    }
    expect(store.rows(profileUnlocks)).toEqual([]);
    expect(store.rows(employerAccounts).find(row => row.userId === EMPLOYER)?.credits).toBe(20);
  });

  it("still unlocks the unrelated seeker and charges the unlock cost once", async () => {
    const result = await spendEmployerUnlockCredit(EMPLOYER, OTHER_SEEKER);
    expect(result).toMatchObject({ ok: true, remaining: 15 });
    const again = await spendEmployerUnlockCredit(EMPLOYER, OTHER_SEEKER);
    expect(again).toMatchObject({ ok: true, alreadyUnlocked: true, remaining: 15 });
    expect(store.rows(profileUnlocks)).toHaveLength(1);
  });

  it("does not serve an unlocked profile, reference or intro for a blocked pair even if a grant exists", async () => {
    // A pre-existing unlock at a different company's request: simulate a grant recorded before the seeker hid.
    seed({ seekerTalentHides: [{ id: 1, seekerUserId: HIDING_SEEKER, companyId: 1, companyKey: "c:1", companyName: "Acme Corp", companyDomain: "acme.com", createdAt: new Date() }] });
    await store.db.insert(profileUnlocks).values({ employerUserId: EMPLOYER, seekerProfileUserId: HIDING_SEEKER, consentId: 4, consentPolicyVersion: TALENT_CONSENT_POLICY_VERSION, employerCompanyName: "Acme", disclosedFields: "[]", profileVersion: new Date(), profileSnapshot: JSON.stringify({ headline: "Engineer 14" }), expiresAt: new Date(Date.now() + 86_400_000), creditsSpent: 5 });
    await store.db.insert(employerTalentRefs).values({ employerUserId: EMPLOYER, seekerProfileUserId: HIDING_SEEKER, publicRef: "tal_hidden_candidate_reference_0001", consentId: 4 });

    expect(await getUnlockedProfile(EMPLOYER, HIDING_SEEKER)).toBeUndefined();
    expect(await resolveEmployerTalentRef(EMPLOYER, "tal_hidden_candidate_reference_0001")).toBeUndefined();
    const intro = await requestEmployerTalentIntro(EMPLOYER, HIDING_SEEKER);
    expect(intro).toMatchObject({ ok: false });
    expect(store.rows(employerTalentIntroRequests)).toEqual([]);
  });

  it("lets a different company unlock and request an intro for the same seeker", async () => {
    const result = await spendEmployerUnlockCredit(OTHER_EMPLOYER, SEEKER);
    expect(result).toMatchObject({ ok: true });
    const profile = await getUnlockedProfile(OTHER_EMPLOYER, SEEKER);
    expect(profile).toMatchObject({ headline: "Engineer 10" });
    const intro = await requestEmployerTalentIntro(OTHER_EMPLOYER, SEEKER);
    expect(intro).toMatchObject({ ok: true, created: true });
  });

  it("applies the hide list even when the employer's own domain cannot be established", async () => {
    // OTHER_EMPLOYER is "Mystery Inc" with a billing domain that owns no directory company.
    const hidden = await addSeekerTalentHide(SEEKER, { companyName: "Mystery Inc" });
    expect(hidden).toMatchObject({ companyId: null, created: true });
    const list = await listAnonymizedSeekerProfiles(OTHER_EMPLOYER);
    expect(list.map(row => row.headline)).not.toContain("Engineer 10");
    expect((await spendEmployerUnlockCredit(OTHER_EMPLOYER, SEEKER)).ok).toBe(false);
  });
});

describe("seeker hide list", () => {
  it("hides a directory company by id, its second domain, and revokes that employer's open unlock", async () => {
    const before = await spendEmployerUnlockCredit(EMPLOYER, OTHER_SEEKER);
    expect(before.ok).toBe(true); // unrelated seeker: stays listed until hidden
    // Give the seeker a grant with the Acme employer before hiding Acme (a pre-existing row).
    await store.db.insert(profileUnlocks).values({ employerUserId: EMPLOYER, seekerProfileUserId: OTHER_SEEKER, consentId: 2, consentPolicyVersion: TALENT_CONSENT_POLICY_VERSION, employerCompanyName: "Acme", disclosedFields: "[]", profileVersion: new Date(), profileSnapshot: "{}", expiresAt: new Date(Date.now() + 86_400_000), creditsSpent: 5 });
    await store.db.insert(employerTalentRefs).values({ employerUserId: EMPLOYER, seekerProfileUserId: OTHER_SEEKER, publicRef: "tal_acme_candidate_reference_01", consentId: 2 });

    const added = await addSeekerTalentHide(OTHER_SEEKER, { companyId: 1 });
    expect(added).toMatchObject({ companyId: 1, companyName: "Acme Corp", created: true });
    expect(added.revokedEmployers).toBe(1);

    const unlocks = store.rows(profileUnlocks).filter(row => row.seekerProfileUserId === OTHER_SEEKER && row.employerUserId === EMPLOYER);
    expect(unlocks[0]?.revokedAt).toBeInstanceOf(Date);
    expect(unlocks[0]?.revocationReason).toBe("seeker_hid_company");

    // Adding the same company through its second listed domain is idempotent.
    const repeat = await addSeekerTalentHide(OTHER_SEEKER, { companyDomain: "acme-labs.io" });
    expect(repeat).toMatchObject({ companyId: 1, created: false });
    expect(store.rows(seekerTalentHides).filter(row => row.seekerUserId === OTHER_SEEKER)).toHaveLength(1);

    // The employer no longer lists the seeker.
    const list = await listAnonymizedSeekerProfiles(EMPLOYER);
    expect(list.map(row => row.headline)).not.toContain("Engineer 12");
  });

  it("lists, removes, and enforces ownership on remove", async () => {
    const added = await addSeekerTalentHide(SEEKER, { companyName: "OtherCo" });
    expect(added).toMatchObject({ companyId: 2, companyName: "OtherCo" });
    const hides = await listSeekerTalentHides(SEEKER);
    expect(hides).toHaveLength(1);
    expect((await getTalentConsentState(SEEKER)).hides).toHaveLength(1);

    expect(await removeSeekerTalentHide(OTHER_SEEKER, Number(hides[0]?.id))).toEqual({ removed: false });
    expect(await removeSeekerTalentHide(SEEKER, Number(hides[0]?.id))).toEqual({ removed: true });
    expect(await listSeekerTalentHides(SEEKER)).toEqual([]);
  });

  it("validates a directory company id and refuses one that does not exist", async () => {
    await expect(addSeekerTalentHide(SEEKER, { companyId: 999 })).rejects.toThrow("This company could not be found");
    await expect(addSeekerTalentHide(SEEKER, {})).rejects.toThrow("Choose a company to hide from");
  });

  it("stores a non-directory company by domain for later domain matching", async () => {
    const added = await addSeekerTalentHide(SEEKER, { companyDomain: "mystery.test", companyName: "Mystery Inc" });
    expect(added).toMatchObject({ companyId: null, companyDomain: "mystery.test", created: true });
    // OTHER_EMPLOYER is Mystery Inc at mystery.test and cannot resolve to a directory company: the hide still applies.
    expect((await listAnonymizedSeekerProfiles(OTHER_EMPLOYER)).map(row => row.headline)).not.toContain("Engineer 10");
  });
});


describe("hide-list routes", () => {
  function appFor(userId: number) {
    const app = express();
    app.use(express.json());
    registerEmployerRoutes(app, {
      resolveIdentity: async () => ({ account: { id: userId, openId: `openid_${userId}`, role: "user" } }),
      isEmployer: async id => (await isEmployer(id)) === true,
      ensureEmployerAccount: async () => undefined,
      getEmployerAccount: async () => undefined,
      listAnonymizedSeekerProfiles, resolveEmployerTalentRef, spendEmployerUnlockCredit, getUnlockedProfile,
      requestEmployerTalentIntro, sponsorCompanyOpportunity: async () => undefined,
      endCompanyOpportunitySponsorship: async () => undefined, listSponsoredCompanyOpportunities: async () => [],
      listEmployerOpportunities: async () => [], listPartnerModules: async () => [], recordPartnerImpression: async () => undefined,
      recordPartnerClick: async () => ({ recorded: true }), listEmployerSpendHistory: async () => [],
    });
    return app;
  }

  it("lists, adds and removes hides for the signed-in seeker only", async () => {
    const seekerApp = appFor(SEEKER);
    expect((await request(seekerApp).get("/api/talent/hides")).body.hides).toEqual([]);
    const added = await request(seekerApp).post("/api/talent/hides").send({ companyId: 2 });
    expect(added.status).toBe(201);
    expect(added.body.hide).toMatchObject({ companyId: 2, companyName: "OtherCo" });
    // Another person cannot remove this hide.
    const otherApp = appFor(OTHER_SEEKER);
    expect((await request(otherApp).delete(`/api/talent/hides/${added.body.hide.id}`)).status).toBe(404);
    expect((await request(seekerApp).delete(`/api/talent/hides/${added.body.hide.id}`)).status).toBe(200);
    expect((await request(seekerApp).get("/api/talent/hides")).body.hides).toEqual([]);
  });

  it("requires sign-in and validates the body", async () => {
    const app = express(); app.use(express.json());
    registerEmployerRoutes(app, {
      resolveIdentity: async () => undefined, isEmployer: async () => false, ensureEmployerAccount: async () => undefined,
      getEmployerAccount: async () => undefined, listAnonymizedSeekerProfiles: async () => [], resolveEmployerTalentRef: async () => undefined,
      spendEmployerUnlockCredit: async () => ({ ok: false }), getUnlockedProfile: async () => undefined,
      requestEmployerTalentIntro: async () => ({ ok: false }), sponsorCompanyOpportunity: async () => undefined,
      endCompanyOpportunitySponsorship: async () => undefined, listSponsoredCompanyOpportunities: async () => [],
      listEmployerOpportunities: async () => [], listPartnerModules: async () => [], recordPartnerImpression: async () => undefined,
      recordPartnerClick: async () => ({ recorded: true }), listEmployerSpendHistory: async () => [],
    });
    expect((await request(app).get("/api/talent/hides")).status).toBe(401);
    expect((await request(appFor(SEEKER)).post("/api/talent/hides").send({})).status).toBe(400);
    expect((await request(appFor(SEEKER)).post("/api/talent/hides").send({ companyId: 999 })).status).toBe(404);
  });

  it("never lists, unlocks or contacts a seeker who hid the employer through the HTTP routes", async () => {
    await addSeekerTalentHide(OTHER_SEEKER, { companyId: 1 });
    const employerApp = appFor(EMPLOYER);
    const list = await request(employerApp).get("/api/employer/talent");
    expect(list.status).toBe(200);
    expect(list.body.talent.map((row: { headline: string | null }) => row.headline)).not.toContain("Engineer 12");
    // A direct unlock reference to the hidden seeker is refused as not found.
    await store.db.insert(employerTalentRefs).values({ employerUserId: EMPLOYER, seekerProfileUserId: OTHER_SEEKER, publicRef: "tal_hidden_http_reference_00001", consentId: 2 });
    expect((await request(employerApp).post("/api/employer/talent/tal_hidden_http_reference_00001/unlock")).status).toBe(404);
  });
});


describe("0156 migration contract", () => {
  const migration = readFileSync(new URL("../drizzle/deploy/0156_seeker_talent_hides.sql", import.meta.url), "utf8");
  const sql = migration.replace(/--.*$/gm, "");

  it("creates the hide table additively and idempotently, with no destructive statement", () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS `seekerTalentHides`/);
    for (const column of ["id", "seekerUserId", "companyId", "companyKey", "companyName", "companyDomain", "createdAt"]) {
      expect(sql).toContain(`\`${column}\``);
    }
    for (const key of ["seeker_talent_hides_seeker_company_unique", "seeker_talent_hides_company_idx", "seeker_talent_hides_seeker_fk", "seeker_talent_hides_company_fk"]) {
      expect(sql).toContain(key);
    }
    expect(sql).not.toMatch(/\b(?:DROP|TRUNCATE|RENAME)\b|DELETE\s+FROM/i);
  });

  it("matches the schema declarations and the readiness contract", () => {
    expect(sql).toContain("UNIQUE KEY `seeker_talent_hides_seeker_company_unique` (`seekerUserId`, `companyKey`)");
    expect(sql).toContain("CONSTRAINT `seeker_talent_hides_seeker_fk` FOREIGN KEY (`seekerUserId`) REFERENCES `users` (`id`) ON DELETE CASCADE");
    expect(sql).toContain("CONSTRAINT `seeker_talent_hides_company_fk` FOREIGN KEY (`companyId`) REFERENCES `companies` (`id`) ON DELETE RESTRICT");
  });
});
