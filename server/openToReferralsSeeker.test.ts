// OPEN-seeker-optin tests (D-425, D-471): one shared validator for preview and grant,
// explicit append-only consent, immediate revocation, idempotent replay, own-employer
// exclusion across every canonical alias, pilot/listing/open-role gates and private routes.
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, catalogJobs, companies, companyDomains, openReferralCardGrants,
  openReferralConsents, openReferralInterests, openReferralOutbox, openReferralTargets,
  profiles, users,
} from "../drizzle/schema";
import {
  OPEN_REFERRAL_EVENTS, type OpenReferralConsentInput, type OpenReferralPreviewInput,
} from "../shared/openToReferrals";
import {
  createOpenReferralStore, OpenReferralsError, openReferralConsentBodyHash,
  type OpenReferralDatabase, type OpenReferralSeekerStore,
} from "./openToReferralsStore";
import {
  OPEN_REFERRALS_SEEKER_CONSENT_PATH, OPEN_REFERRALS_SEEKER_OPTIONS_PATH,
  OPEN_REFERRALS_SEEKER_PREVIEW_PATH, OPEN_REFERRALS_SEEKER_STATE_PATH,
  registerOpenToReferralsSeekerRoutes, type OpenReferralSeekerRouteDeps,
} from "./openToReferralsSeekerRoutes";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const NOW = new Date("2026-12-16T10:00:00.000Z");
const KEY = "7205fd41-1026-4e3e-818d-d006bc468a73";
const KEY_2 = "8205fd41-1026-4e3e-818d-d006bc468a73";
const KEY_3 = "9205fd41-1026-4e3e-818d-d006bc468a73";
const PROFILE = { jobFunction: "Engineering", levelBand: "mid", preference: { kind: "remote" as const } };

const user = (id: number, canonicalPersonId: number | null, extra: Row = {}): Row =>
  ({ id, canonicalPersonId, suspended: false, ...extra });
const company = (id: number, slug: string, name: string, extra: Row = {}): Row =>
  ({ id, slug, name, status: "listed", ...extra });
const job = (id: number, companyId: number, title: string, extra: Row = {}): Row =>
  ({ id, companyId, title, closedAt: null, ...extra });

function fixture(): Seed {
  return [
    [canonicalPeople, [{ id: 70, suspended: false, reviewReason: null }, { id: 90, suspended: false, reviewReason: null }]],
    [users, [
      user(7, 70), user(8, 70, { suspended: false }), user(9, 90),
    ]],
    [profiles, [
      { id: 1, userId: 7, workEmailDomain: "othercorp.example", workEmailVerifiedAt: NOW },
      // The second alias works at Own Co: own-employer must cover every account of the person.
      { id: 2, userId: 8, workEmailDomain: "own.example", workEmailVerifiedAt: NOW },
    ]],
    [companies, [
      company(1, "acme", "Acme"), company(2, "own", "Own Co"), company(3, "other", "Other"),
      company(4, "hidden", "Hidden Co", { status: "hidden" }), company(5, "outside", "Outside Co"),
    ]],
    [companyDomains, [
      { id: 1, companyId: 1, domain: "acme.example" },
      { id: 2, companyId: 2, domain: "own.example" },
      { id: 3, companyId: 3, domain: "other.example" },
      { id: 4, companyId: 4, domain: "hidden.example" },
      { id: 5, companyId: 5, domain: "outside.example" },
    ]],
    [catalogJobs, [
      job(11, 1, "Platform Engineer"), job(12, 1, "Data Engineer"), job(13, 1, "Closed Role", { closedAt: NOW }),
      job(21, 2, "Own Engineer"), job(31, 3, "Other Engineer"), job(41, 4, "Hidden Engineer"),
      job(51, 5, "Outside Engineer"),
      ...Array.from({ length: 27 }, (_, index) => job(100 + index, 3, `Other Role ${index + 1}`)),
    ]],
  ];
}

function setup(seed: Seed = fixture(), pilotCompanies: () => readonly string[] = () => ["acme", "own", "other"]) {
  const data = createInMemoryDrizzle(seed);
  const store = createOpenReferralStore(data.db as unknown as OpenReferralDatabase, { pilotCompanies, now: () => NOW });
  return { data, store };
}

const grant = (patch: Record<string, unknown> = {}): OpenReferralPreviewInput => ({
  consent: true, policyVersion: "open-referrals-v1", source: "after_request", idempotencyKey: KEY,
  profile: PROFILE, targets: [{ companySlug: "acme", roleIds: [11, 12] }], ...patch,
} as OpenReferralPreviewInput);
const revoke = (patch: Record<string, unknown> = {}): OpenReferralConsentInput => ({
  consent: false, policyVersion: "open-referrals-v1", source: "settings", idempotencyKey: KEY_2, ...patch,
} as OpenReferralConsentInput);

async function refusal(run: () => Promise<unknown>): Promise<OpenReferralsError> {
  try { await run(); } catch (error) {
    if (error instanceof OpenReferralsError) return error;
    throw error;
  }
  throw new Error("Expected an OpenReferralsError");
}

afterEach(() => vi.clearAllMocks());

describe("seeker opt-in store: preview and grant share one validator", () => {
  it("previews the exact ceiling card fields from the catalog, with no count or variant", async () => {
    const { store } = setup();
    const preview = await store.preview(7, grant());
    expect(preview.cards).toEqual([
      { companySlug: "acme", companyName: "Acme", profile: PROFILE, targetRole: { catalogJobId: 11, title: "Platform Engineer" } },
      { companySlug: "acme", companyName: "Acme", profile: PROFILE, targetRole: { catalogJobId: 12, title: "Data Engineer" } },
    ]);
    expect(Object.keys(preview).sort()).toEqual(["cards"]);
    expect(Object.keys(preview.cards[0]!).sort()).toEqual(["companyName", "companySlug", "profile", "targetRole"]);
    expect(JSON.stringify(preview)).not.toMatch(/count|variant|cohort|cardRef/);
  });

  it("refuses preview and grant identically for own employer, closed role, non-pilot, hidden and missing targets", async () => {
    const cases: Array<{ name: string; body: OpenReferralPreviewInput; code: string }> = [
      { name: "own employer through an alias", body: grant({ targets: [{ companySlug: "own", roleIds: [21] }] }), code: "own_employer" },
      { name: "closed role", body: grant({ targets: [{ companySlug: "acme", roleIds: [13] }] }), code: "selection_unavailable" },
      { name: "non-pilot company", body: grant({ targets: [{ companySlug: "outside", roleIds: [11] }] }), code: "selection_unavailable" },
      { name: "hidden company", body: grant({ targets: [{ companySlug: "hidden", roleIds: [41] }] }), code: "selection_unavailable" },
      { name: "role at another company", body: grant({ targets: [{ companySlug: "acme", roleIds: [31] }] }), code: "selection_unavailable" },
      { name: "missing role", body: grant({ targets: [{ companySlug: "acme", roleIds: [999] }] }), code: "selection_unavailable" },
    ];
    for (const item of cases) {
      const { data, store } = setup();
      const pre = await refusal(() => store.preview(7, item.body));
      const con = await refusal(() => store.consent(7, { ...item.body, idempotencyKey: KEY_3 }));
      expect(pre.code, item.name).toBe(item.code);
      expect(con.code, item.name).toBe(item.code);
      expect(con.message, item.name).toBe(pre.message);
      expect(data.rows(openReferralConsents)).toEqual([]);
      expect(data.rows(openReferralTargets)).toEqual([]);
    }
  });

  it("treats the retired empty allowlist as every listed company, still excluding own employer and hidden", async () => {
    const { data, store } = setup(fixture(), () => []);
    const preview = await store.preview(7, grant({ targets: [{ companySlug: "outside", roleIds: [51] }] }));
    expect(preview.cards).toEqual([{
      companySlug: "outside", companyName: "Outside Co", profile: PROFILE,
      targetRole: { catalogJobId: 51, title: "Outside Engineer" },
    }]);
    const state = await store.consent(7, grant({ targets: [{ companySlug: "outside", roleIds: [51] }] }));
    expect(state).toEqual({ consent: true, profile: PROFILE, targets: [{ companySlug: "outside", roleIds: [51] }] });
    expect(data.rows(openReferralConsents)).toHaveLength(1);
    expect(data.rows(openReferralTargets).map(row => row.catalogJobId)).toEqual([51]);

    for (const item of [
      { body: grant({ targets: [{ companySlug: "own", roleIds: [21] }] }), code: "own_employer" },
      { body: grant({ targets: [{ companySlug: "hidden", roleIds: [41] }] }), code: "selection_unavailable" },
    ]) {
      const pre = await refusal(() => store.preview(7, item.body));
      const con = await refusal(() => store.consent(7, { ...item.body, idempotencyKey: KEY_3 }));
      expect([pre.code, con.code]).toEqual([item.code, item.code]);
    }
    expect((await store.options({ userId: 7, query: {} })).companies).toEqual([
      { slug: "acme", name: "Acme" }, { slug: "other", name: "Other" }, { slug: "outside", name: "Outside Co" },
    ]);
    expect((await store.options({ userId: 7, query: { companySlug: "outside" } })).roles)
      .toEqual([{ id: 51, title: "Outside Engineer" }]);
  });

  it("refuses a role that closes between preview and grant with 409-shaped refusal and no partial write", async () => {
    const { data, store } = setup();
    await store.preview(7, grant());
    await data.db.update(catalogJobs).set({ closedAt: NOW }).where(eq(catalogJobs.id, 12));
    const error = await refusal(() => store.consent(7, grant()));
    expect(error.code).toBe("selection_unavailable");
    expect(data.rows(openReferralConsents)).toEqual([]);
    expect(data.rows(openReferralTargets)).toEqual([]);
    expect(data.rows(openReferralOutbox)).toEqual([]);
  });
});

describe("seeker opt-in store: consent, replay, superseding and revocation", () => {
  it("stores the ceiling row and targets, writes one transition outbox event and returns the active state", async () => {
    const { data, store } = setup();
    const state = await store.consent(7, grant());
    expect(state).toEqual({
      consent: true, profile: PROFILE, targets: [{ companySlug: "acme", roleIds: [11, 12] }],
    });
    const consents = data.rows(openReferralConsents);
    expect(consents).toHaveLength(1);
    expect(consents[0]).toMatchObject({
      canonicalPersonId: 70, actorUserId: 7, idempotencyKey: KEY, policyVersion: "open-referrals-v1",
      consent: true, source: "after_request", jobFunction: "Engineering", levelBand: "mid",
      preferenceKind: "remote", countryCode: null, createdAt: NOW,
    });
    expect(consents[0]!.bodyHash).toBe(openReferralConsentBodyHash(grant() as OpenReferralConsentInput));
    expect(String(consents[0]!.bodyHash)).toMatch(/^[a-f0-9]{64}$/);
    expect(data.rows(openReferralTargets).map(row => ({ consentId: row.consentId, companyId: row.companyId, catalogJobId: row.catalogJobId }))).toEqual([
      { consentId: consents[0]!.id, companyId: 1, catalogJobId: 11 },
      { consentId: consents[0]!.id, companyId: 1, catalogJobId: 12 },
    ]);
    const outbox = data.rows(openReferralOutbox);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      eventKey: `open_referrals.consent_granted:${consents[0]!.id}`, eventName: "consent_granted",
      consentId: consents[0]!.id, interestId: null, deliveredAt: null, createdAt: NOW,
    });
    expect(OPEN_REFERRAL_EVENTS).toContain("open_referrals.consent_granted");
    expect(await store.state(7)).toEqual(state);
    expect(await store.state(9)).toEqual({ consent: false });
  });

  it("replays an exact body as a no-op and refuses the same key with a different body before writes", async () => {
    const { data, store } = setup();
    const first = await store.consent(7, grant());
    const replay = await store.consent(7, grant());
    expect(replay).toEqual(first);
    expect(data.rows(openReferralConsents)).toHaveLength(1);
    expect(data.rows(openReferralTargets)).toHaveLength(2);
    expect(data.rows(openReferralOutbox)).toHaveLength(1);

    const changed = grant({ profile: { ...PROFILE, levelBand: "senior" } });
    const conflict = await refusal(() => store.consent(7, changed));
    expect(conflict.code).toBe("consent_conflict");
    expect(data.rows(openReferralConsents)).toHaveLength(1);
    expect(data.rows(openReferralOutbox)).toHaveLength(1);
  });

  it("normalizes body order for bodyHash so equivalent targets replay and different ones conflict", () => {
    const one = openReferralConsentBodyHash(grant({ targets: [{ companySlug: "acme", roleIds: [12, 11] }, { companySlug: "other", roleIds: [31] }] }) as OpenReferralConsentInput);
    const two = openReferralConsentBodyHash(grant({ targets: [{ companySlug: "other", roleIds: [31] }, { companySlug: "acme", roleIds: [11, 12] }] }) as OpenReferralConsentInput);
    expect(one).toBe(two);
    expect(one).not.toBe(openReferralConsentBodyHash(grant() as OpenReferralConsentInput));
  });

  it("appends revocation, drops old card grants, closes open interests and never reactivates on old replay", async () => {
    const { data, store } = setup();
    await store.consent(7, grant());
    const consentId = Number(data.rows(openReferralConsents)[0]!.id);
    await data.db.insert(openReferralInterests).values([
      { id: 1, publicRef: KEY, referrerPersonId: 90, seekerPersonId: 70, consentId, companyId: 1, catalogJobId: 11,
        cardTokenHash: "a".repeat(64), idempotencyKey: KEY, state: "open", openSlot: 1, referralRequestId: null,
        closedReason: null, createdAt: NOW, expiresAt: new Date(NOW.getTime() + 14 * 86_400_000), decidedAt: null },
      { id: 2, publicRef: KEY_2, referrerPersonId: 90, seekerPersonId: 90, consentId, companyId: 1, catalogJobId: 11,
        cardTokenHash: "b".repeat(64), idempotencyKey: KEY_2, state: "open", openSlot: 1, referralRequestId: null,
        closedReason: null, createdAt: NOW, expiresAt: new Date(NOW.getTime() + 14 * 86_400_000), decidedAt: null },
    ]);
    await data.db.insert(openReferralCardGrants).values([
      { tokenHash: "c".repeat(64), referrerPersonId: 90, seekerPersonId: 70, consentId, companyId: 1, expiresAt: NOW, createdAt: NOW },
      { tokenHash: "d".repeat(64), referrerPersonId: 90, seekerPersonId: 90, consentId, companyId: 1, expiresAt: NOW, createdAt: NOW },
    ]);

    const state = await store.consent(7, revoke());
    expect(state).toEqual({ consent: false });
    const consents = data.rows(openReferralConsents);
    expect(consents).toHaveLength(2);
    expect(consents[1]).toMatchObject({ consent: false, jobFunction: null, levelBand: null, preferenceKind: null, countryCode: null });
    expect(data.rows(openReferralTargets)).toHaveLength(2);
    expect(data.rows(openReferralCardGrants).map(row => row.seekerPersonId)).toEqual([90]);
    const closed = data.rows(openReferralInterests).find(row => row.id === 1);
    expect(closed).toMatchObject({ state: "closed", closedReason: "revoked", decidedAt: NOW, referralRequestId: null });
    expect(data.rows(openReferralInterests).find(row => row.id === 2)).toMatchObject({ state: "open" });
    expect(data.rows(openReferralOutbox).map(row => row.eventName)).toEqual(["consent_granted", "consent_revoked"]);
    expect(data.rows(openReferralOutbox)[1]!.eventKey).toBe(`open_referrals.consent_revoked:${consents[1]!.id}`);
    expect(await store.state(7)).toEqual({ consent: false });

    // Replaying the old grant never reactivates it.
    expect(await store.consent(7, grant())).toEqual({ consent: false });
    expect(data.rows(openReferralConsents)).toHaveLength(2);
    expect(data.rows(openReferralOutbox)).toHaveLength(2);
    expect(await store.state(7)).toEqual({ consent: false });
  });

  it("supersedes earlier references and open interests when targets change, without disturbing another seeker", async () => {
    const { data, store } = setup();
    await store.consent(7, grant());
    const consentId = Number(data.rows(openReferralConsents)[0]!.id);
    await data.db.insert(openReferralInterests).values({ id: 1, publicRef: KEY, referrerPersonId: 90, seekerPersonId: 70,
      consentId, companyId: 1, catalogJobId: 11, cardTokenHash: "a".repeat(64), idempotencyKey: KEY, state: "open",
      openSlot: 1, referralRequestId: null, closedReason: null, createdAt: NOW,
      expiresAt: new Date(NOW.getTime() + 14 * 86_400_000), decidedAt: null });
    const next = grant({ idempotencyKey: KEY_3, targets: [{ companySlug: "other", roleIds: [31] }] });
    const state = await store.consent(7, next);
    expect(state).toEqual({ consent: true, profile: PROFILE, targets: [{ companySlug: "other", roleIds: [31] }] });
    expect(data.rows(openReferralInterests)[0]).toMatchObject({ state: "closed", closedReason: "revoked", decidedAt: NOW });
    expect(data.rows(openReferralTargets).filter(row => row.consentId !== consentId)
      .map(row => ({ consentId: row.consentId, companyId: row.companyId, catalogJobId: row.catalogJobId }))).toEqual([
      { consentId: data.rows(openReferralConsents)[1]!.id, companyId: 3, catalogJobId: 31 },
    ]);
  });

  it("replaying an old revoke key never turns off a later grant", async () => {
    const { data, store } = setup();
    await store.consent(7, grant());
    await store.consent(7, revoke());
    const next = grant({ idempotencyKey: KEY_3, targets: [{ companySlug: "other", roleIds: [31] }] });
    expect(await store.consent(7, next)).toEqual({ consent: true, profile: PROFILE, targets: [{ companySlug: "other", roleIds: [31] }] });
    const replayed = await store.consent(7, revoke());
    expect(replayed).toEqual(await store.state(7));
    expect(replayed).toMatchObject({ consent: true, targets: [{ companySlug: "other", roleIds: [31] }] });
    expect(data.rows(openReferralConsents)).toHaveLength(3);
    expect(data.rows(openReferralOutbox)).toHaveLength(3);
  });

  it("ignores a grant under an older policy version", async () => {
    const seed = [...fixture(), [openReferralConsents, [{
      id: 1, canonicalPersonId: 70, actorUserId: 7, idempotencyKey: KEY, bodyHash: "f".repeat(64),
      policyVersion: "open-referrals-v0", consent: true, source: "settings", jobFunction: "Engineering",
      levelBand: "mid", preferenceKind: "remote", countryCode: null, createdAt: NOW,
    }]]] as Seed;
    const { store } = setup(seed);
    expect(await store.state(7)).toEqual({ consent: false });
  });
});

describe("seeker opt-in store: options", () => {
  it("still restricts by an explicit allowlist to listed allowed companies that are not the person's own employer", async () => {
    const { store } = setup();
    const options = await store.options({ userId: 7, query: {} });
    expect(options.companies).toEqual([
      { slug: "acme", name: "Acme" }, { slug: "other", name: "Other" },
    ]);
    expect(options.roles).toEqual([]);
    expect(options).toMatchObject({ page: 0, hasMore: false });
  });

  it("pages open roles for a chosen company and hides closed roles", async () => {
    const { store } = setup();
    const first = await store.options({ userId: 9, query: { companySlug: "other" } });
    expect(first.roles).toHaveLength(25);
    expect(first.hasMore).toBe(true);
    expect(first.roles[0]).toEqual({ id: 31, title: "Other Engineer" });
    const second = await store.options({ userId: 9, query: { companySlug: "other", page: 1 } });
    expect(second.roles).toHaveLength(3);
    expect(second.hasMore).toBe(false);
    const acme = await store.options({ userId: 9, query: { companySlug: "acme" } });
    expect(acme.roles.map(role => role.id)).toEqual([11, 12]);
    const beyond = await store.options({ userId: 9, query: { companySlug: "other", page: 9 } });
    expect(beyond).toMatchObject({ roles: [], hasMore: false, page: 9 });
  });

  it("refuses an own-employer, hidden, non-pilot or unknown company before reading its roles", async () => {
    const { store } = setup();
    for (const companySlug of ["own", "hidden", "outside", "nope"]) {
      const error = await refusal(() => store.options({ userId: 7, query: { companySlug } }));
      expect(error.code, companySlug).toBe("company_unavailable");
    }
  });
});

function routeFixture() {
  const { data, store } = setup();
  const current = { userId: 7 as number | null };
  const resolveIdentity = vi.fn<OpenReferralSeekerRouteDeps["resolveIdentity"]>(async () => {
    if (current.userId === null) return undefined;
    return { account: { id: current.userId } };
  });
  const app = express();
  app.use(express.json());
  registerOpenToReferralsSeekerRoutes(app, {
    resolveIdentity, store, enabled: () => true, pilotCompanies: () => ["acme", "own", "other"], now: () => NOW,
  });
  return { app, data, store, current, resolveIdentity };
}

const trusted = (requestBuilder: request.Test) => requestBuilder.set("Sec-Fetch-Site", "same-origin");

describe("seeker opt-in routes: switch, auth, origin, validation, rate limit and privacy", () => {
  it("answers 404 with no-store and no identity read while the rollback switch is off", async () => {
    const resolveIdentity = vi.fn<OpenReferralSeekerRouteDeps["resolveIdentity"]>(async () => undefined);
    const store = { state: vi.fn(), options: vi.fn(), preview: vi.fn(), consent: vi.fn() } as unknown as OpenReferralSeekerStore;
    const app = express();
    app.use(express.json());
    registerOpenToReferralsSeekerRoutes(app, { resolveIdentity, store, enabled: () => false });
    for (const response of [
      await request(app).get(OPEN_REFERRALS_SEEKER_STATE_PATH).expect(404),
      await request(app).get(OPEN_REFERRALS_SEEKER_OPTIONS_PATH).expect(404),
      await request(app).post(OPEN_REFERRALS_SEEKER_PREVIEW_PATH).send(grant()).expect(404),
      await request(app).post(OPEN_REFERRALS_SEEKER_CONSENT_PATH).send(grant()).expect(404),
    ]) {
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual({ error: "Not found" });
    }
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(store.state).not.toHaveBeenCalled();
  });

  it("requires a signed-in account and same-origin JSON for writes", async () => {
    const { app, current, resolveIdentity } = routeFixture();
    current.userId = null;
    await request(app).get(OPEN_REFERRALS_SEEKER_STATE_PATH).expect(401);
    expect(resolveIdentity).toHaveBeenCalled();
    current.userId = 7;
    await request(app).post(OPEN_REFERRALS_SEEKER_PREVIEW_PATH).send(grant()).expect(403);
    await request(app).post(OPEN_REFERRALS_SEEKER_CONSENT_PATH).send(grant()).expect(403);
    const response = await trusted(request(app).post(OPEN_REFERRALS_SEEKER_PREVIEW_PATH)).send(grant()).expect(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("refuses malformed or unknown fields before touching the store", async () => {
    const { app } = routeFixture();
    for (const body of [
      { ...grant(), canonicalPersonId: 70 },
      { ...grant(), targets: [] },
      { ...grant(), targets: [{ companySlug: "acme", roleIds: Array.from({ length: 11 }, (_, index) => index + 1) }] },
      { ...grant(), profile: { ...PROFILE, name: "not allowed" } },
    ]) {
      await trusted(request(app).post(OPEN_REFERRALS_SEEKER_PREVIEW_PATH)).send(body).expect(400);
      await trusted(request(app).post(OPEN_REFERRALS_SEEKER_CONSENT_PATH)).send(body).expect(400);
    }
    await request(app).get(`${OPEN_REFERRALS_SEEKER_OPTIONS_PATH}?page=-1`).expect(400);
    await request(app).get(`${OPEN_REFERRALS_SEEKER_OPTIONS_PATH}?companyId=1`).expect(400);
  });

  it("serves state, options, preview and consent through the switched-on routes", async () => {
    const { app } = routeFixture();
    expect((await request(app).get(OPEN_REFERRALS_SEEKER_STATE_PATH).expect(200)).body).toEqual({ consent: false });
    expect((await request(app).get(OPEN_REFERRALS_SEEKER_OPTIONS_PATH).expect(200)).body.companies).toEqual([
      { slug: "acme", name: "Acme" }, { slug: "other", name: "Other" },
    ]);
    const preview = await trusted(request(app).post(OPEN_REFERRALS_SEEKER_PREVIEW_PATH)).send(grant()).expect(200);
    expect(preview.body.cards).toHaveLength(2);
    const consent = await trusted(request(app).post(OPEN_REFERRALS_SEEKER_CONSENT_PATH)).send(grant()).expect(200);
    expect(consent.body).toEqual({ consent: true, profile: PROFILE, targets: [{ companySlug: "acme", roleIds: [11, 12] }] });
    expect((await request(app).get(OPEN_REFERRALS_SEEKER_STATE_PATH).expect(200)).body).toEqual(consent.body);
  });

  it("maps preview and grant refusals to the same 409 and writes nothing; a lost race gives 409 too", async () => {
    const { app, data } = routeFixture();
    for (const body of [
      grant({ targets: [{ companySlug: "own", roleIds: [21] }] }),
      grant({ targets: [{ companySlug: "acme", roleIds: [13] }] }),
      grant({ targets: [{ companySlug: "outside", roleIds: [11] }] }),
    ]) {
      const preview = await trusted(request(app).post(OPEN_REFERRALS_SEEKER_PREVIEW_PATH)).send(body).expect(409);
      const consent = await trusted(request(app).post(OPEN_REFERRALS_SEEKER_CONSENT_PATH)).send(body).expect(409);
      expect(consent.body.code).toBe(preview.body.code);
      expect(consent.body.error).toBe(preview.body.error);
    }
    expect(data.rows(openReferralConsents)).toEqual([]);

    const changed = routeFixture();
    await trusted(request(changed.app).post(OPEN_REFERRALS_SEEKER_PREVIEW_PATH)).send(grant()).expect(200);
    await changed.data.db.update(catalogJobs).set({ closedAt: NOW }).where(eq(catalogJobs.id, 12));
    const conflict = await trusted(request(changed.app).post(OPEN_REFERRALS_SEEKER_CONSENT_PATH)).send(grant()).expect(409);
    expect(conflict.body.code).toBe("selection_unavailable");
    expect(changed.data.rows(openReferralConsents)).toEqual([]);
    expect(changed.data.rows(openReferralTargets)).toEqual([]);
  });

  it("scopes consent and revocation to the signed-in person", async () => {
    const { app, current } = routeFixture();
    await trusted(request(app).post(OPEN_REFERRALS_SEEKER_CONSENT_PATH)).send(grant()).expect(200);
    current.userId = 9;
    expect((await request(app).get(OPEN_REFERRALS_SEEKER_STATE_PATH).expect(200)).body).toEqual({ consent: false });
    await trusted(request(app).post(OPEN_REFERRALS_SEEKER_CONSENT_PATH)).send(revoke()).expect(200);
    current.userId = 7;
    expect((await request(app).get(OPEN_REFERRALS_SEEKER_STATE_PATH).expect(200)).body).toMatchObject({ consent: true });
  });

  it("rate limits one client per route with Retry-After", async () => {
    const { data } = setup();
    const store = createOpenReferralStore(data.db as unknown as OpenReferralDatabase, { pilotCompanies: () => ["acme"], now: () => NOW });
    const app = express();
    app.use(express.json());
    registerOpenToReferralsSeekerRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7 } }), store, enabled: () => true, now: () => NOW,
      rateLimit: { limit: 2, windowMs: 60_000 },
    });
    await request(app).get(OPEN_REFERRALS_SEEKER_STATE_PATH).expect(200);
    await request(app).get(OPEN_REFERRALS_SEEKER_STATE_PATH).expect(200);
    const limited = await request(app).get(OPEN_REFERRALS_SEEKER_STATE_PATH).expect(429);
    expect(limited.headers["retry-after"]).toBe("60");
    expect(limited.body.code).toBe("rate_limited");
  });

  it("answers a failure loudly with fixed metadata and no driver details", async () => {
    const app = express();
    app.use(express.json());
    registerOpenToReferralsSeekerRoutes(app, {
      resolveIdentity: async () => ({ account: { id: 7 } }), enabled: () => true,
      getStore: async () => null,
    });
    const response = await request(app).get(OPEN_REFERRALS_SEEKER_STATE_PATH).expect(503);
    expect(response.body).toEqual({ code: "storage_unavailable", error: "Open to referrals is unavailable right now. Try again." });
    const { captureServerError } = await import("./sentry");
    expect(captureServerError).toHaveBeenCalledWith(expect.any(Error), { area: "open_referrals_seeker", reason: "storage_unavailable" });
  });
});
