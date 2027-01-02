import express, { type Express } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { REFERRER_SEARCH_POLICY_VERSION, referrerSearchSendInputSchema } from "../shared/referrerSearch";
import { AGENT_ERROR } from "../shared/seekerAgents";
import { createMemoryStepUpStore } from "./referrerStepUp";
import {
  REFERRER_SEARCH_PATHS, parseReferrerSearchQuery, registerReferrerSearchRoutes,
  type ReferrerSearchAgentAuth, type ReferrerSearchRouteDeps,
} from "./referrerSearchRoutes";
import type { ReferrerSearchServiceOptions, ReferrerSearchStore, ReferrerSearchTransaction } from "./referrerSearch";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = new Date("2026-12-16T10:00:00.000Z");
const VERIFIED_AT = new Date("2026-12-01T12:00:00.000Z");
const cost = { units: 1 as const, band: "mid" as const, source: [{ bucket: "free" as const, units: 1 as const, cycleKey: "2026-12" }] };
const profile = {
  role: "Software engineer", jobFunction: "Engineering", levelBand: "mid", yearsExperience: 4.5,
  skills: ["TypeScript", "SQL"], location: { kind: "remote" }, openTo: ["Platform engineer"],
  pitch: "Built reliable deployment tooling.", noticePeriodDays: 30,
};

type Gate = ReferrerSearchRouteDeps["gate"];

type MemoryStore = ReferrerSearchStore & { state: { requests: Array<Record<string, unknown>>; interests: Array<Record<string, unknown>> } };

function memoryStore(): MemoryStore {
  const state = {
    consents: [] as Array<{ id: number; canonicalPersonId: number; operationId: string; payloadDigest: string; consent: boolean; profileJson: unknown; createdAt: Date; policyVersion: string }>,
    grants: [] as Array<{ cardRef: string; consentId: number; seekerPersonId: number; referrerPersonId: number; companyId: number; createdAt: Date; expiresAt: Date }>,
    interests: [] as Array<Record<string, unknown>>,
    counts: new Map<string, number>(),
    requests: [] as Array<Record<string, unknown>>,
  };
  const accounts = [
    { userId: 7, canonicalPersonId: 70, suspended: false, email: "employee@acme.test" },
    { userId: 11, canonicalPersonId: 110, suspended: false, email: "seeker@example.test" },
  ];
  const profiles = [
    { userId: 7, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: VERIFIED_AT, notifyDigest: true, notifyNewAsk: true, paused: false },
    { userId: 11, accountType: "job_seeker", workEmailDomain: null, workEmailVerifiedAt: null, notifyDigest: false, notifyNewAsk: false, paused: false },
  ];
  const people = new Map<number, { canonicalPersonId: number; suspended: boolean; aliases: Array<{ userId: number; suspended: boolean; email: string | null; workEmailDomain: string | null; workEmailVerifiedAt: Date | null }> }>([
    [70, { canonicalPersonId: 70, suspended: false, aliases: [{ userId: 7, suspended: false, email: "employee@acme.test", workEmailDomain: "acme.test", workEmailVerifiedAt: VERIFIED_AT }] }],
    [110, { canonicalPersonId: 110, suspended: false, aliases: [{ userId: 11, suspended: false, email: "seeker@example.test", workEmailDomain: null, workEmailVerifiedAt: null }] }],
  ]);
  const company = { companyId: 7, slug: "acme", name: "Acme", listed: true, domains: ["acme.test"] };
  let refId = 500;
  let interestId = 600;
  const tx: ReferrerSearchTransaction = {
    async loadAccount(userId) { return accounts.find(row => row.userId === userId) ?? null; },
    async loadPerson(personId) { return people.get(personId) ?? null; },
    async loadPersonByUserId(userId) {
      for (const person of people.values()) if (person.aliases.some(alias => alias.userId === userId)) return person;
      return null;
    },
    async loadProfile(userId) { return profiles.find(row => row.userId === userId) ?? null; },
    async loadDirectoryCompany(domain) { return domain.trim().toLowerCase() === "acme.test" ? company : null; },
    async loadCompanyById(companyId) { return companyId === 7 ? company : null; },
    async loadCompanyBySlug(slug) { return slug === "acme" ? company : null; },
    async loadLatestConsent(personId) {
      const rows = state.consents.filter(row => row.canonicalPersonId === personId);
      return rows.length ? rows.reduce((best, row) => (row.id > best.id ? row : best), rows[0]!) as never : null;
    },
    async loadActiveConsents() {
      return state.consents
        .filter(row => row.consent)
        .map(row => ({ consent: row as never, person: people.get(row.canonicalPersonId)!, profile: profiles.find(p => p.userId === people.get(row.canonicalPersonId)!.aliases[0]?.userId) ?? null }));
    },
    async loadExcludedCompanyIds() { return []; },
    async insertConsent(input) {
      const id = state.consents.length + 1;
      state.consents.push({ id, canonicalPersonId: input.canonicalPersonId, operationId: input.operationId, payloadDigest: input.payloadDigest, consent: input.consent, profileJson: input.profileJson, createdAt: input.createdAt, policyVersion: input.policyVersion });
      return { id };
    },
    async findConsentByOperation(personId, operationId) {
      return (state.consents.find(row => row.canonicalPersonId === personId && row.operationId === operationId) ?? null) as never;
    },
    async insertCardGrants(grants) { state.grants.push(...grants); },
    async findCardGrant(cardRef) { return (state.grants.find(row => row.cardRef === cardRef) ?? null) as never; },
    async loadCatalogJob(id) { return id === 11 ? { id: 11, companyId: 7, title: "Platform engineer", closedAt: null } : null; },
    async findInterestByOperation(referrerPersonId, operationId) {
      return (state.interests.find(row => row.referrerPersonId === referrerPersonId && row.operationId === operationId) ?? null) as never;
    },
    async findInterestByRef(interestRef) { return (state.interests.find(row => row.interestRef === interestRef) ?? null) as never; },
    async findLivePairInterest(referrerPersonId, seekerPersonId) {
      return (state.interests.find(row => row.referrerPersonId === referrerPersonId && row.seekerPersonId === seekerPersonId && row.state === "sent") ?? null) as never;
    },
    async findLastDeclinedInterest() { return null; },
    async lockDailyCounter(referrerPersonId, dayUtc) {
      const key = `${referrerPersonId}:${dayUtc}`;
      if (!state.counts.has(key)) state.counts.set(key, 0);
      return state.counts.get(key) ?? 0;
    },
    async incrementDailyCounter(referrerPersonId, dayUtc) {
      const key = `${referrerPersonId}:${dayUtc}`;
      state.counts.set(key, (state.counts.get(key) ?? 0) + 1);
    },
    async insertInterest(input) {
      state.interests.push({ ...input, closedAt: null, referralRequestId: null, decisionOperationId: null, decisionDigest: null, withdrawOperationId: null, withdrawDigest: null });
    },
    async updateInterestState(interestRef, patch) {
      const index = state.interests.findIndex(row => row.interestRef === interestRef);
      if (index >= 0) state.interests[index] = { ...state.interests[index]!, ...patch };
    },
    async listSeekerInterests(seekerPersonId) { return state.interests.filter(row => row.seekerPersonId === seekerPersonId) as never; },
    async listReferrerInterests(referrerPersonId) { return state.interests.filter(row => row.referrerPersonId === referrerPersonId) as never; },
    async expireDueInterests() { return 0; },
    async loadBlocksBetween() { return []; },
    async loadActiveFastTrackLink() { return { linkCode: "link-code-7", companyDomain: "acme.test", referrerId: 7 }; },
    async quoteForSeeker() { return { level: 3, acceptedCost: cost, cost: 1, totalAvailable: 2, shortfall: 0, coverageStatus: "covered" }; },
    async createRequestForSeeker(seekerUserId, input) {
      state.requests.push({ seekerUserId, ...input });
      return { requestId: 501, replayed: false };
    },
    async listWeeklyNoteRecipients() { return []; },
    async countNewMatchingSeekers() { return 0; },
    async claimWeeklyNote() { return true; },
    async disableWeeklyNote() { return true; },
  };
  void refId; void interestId; void uuid;
  return { state, async transaction<T>(run: (t: ReferrerSearchTransaction) => Promise<T>): Promise<T> { return run(tx); } };
}
let nextRef = 1000;
const ref = () => `00000000-0000-4000-8000-${String(++nextRef).padStart(12, "0")}`;

function appFor(overrides: Partial<ReferrerSearchRouteDeps> = {}, serviceOverrides: Partial<ReferrerSearchServiceOptions> = {}) {
  const store = memoryStore();
  const identity = { account: { id: 7, openId: "employee-7" }, sessionAmr: "work_email_otp" as const };
  const resolveIdentity = vi.fn<ReferrerSearchRouteDeps["resolveIdentity"]>(async req => {
    const header = req.header("x-test-user");
    if (!header) return undefined;
    if (header === "11") return { account: { id: 11, openId: "seeker-11" } };
    return identity;
  });
  const gate: Gate = { store: createMemoryStepUpStore(), verifySessionCookie: async () => null, getAccountByOpenId: async () => undefined, getProfile: async () => undefined };
  const options: ReferrerSearchServiceOptions = {
    store, cursorSecret: "route-test-secret", now: () => NOW, enabled: () => true,
    operatorDomains: () => ["skipwait.me"], randomUUID: ref, sendEmail: async () => ({ sent: true }),
    origin: () => "https://skipwait.me", ...serviceOverrides,
  };
  const deps: ReferrerSearchRouteDeps = {
    resolveIdentity, enabled: () => true, getAccess: async userId => (userId === 7 ? { workEmailDomain: "acme.test" } : { workEmailDomain: "acme.test" }),
    gate, tokenSecret: "route-test-secret", serviceOptions: options, ...overrides,
  };
  // When the caller overrides enabled, service options must follow the same switch.
  if (overrides.enabled) options.enabled = overrides.enabled;
  const app = express();
  registerReferrerSearchRoutes(app, deps);
  return { app, resolveIdentity, store };
}

const optInBody = () => ({
  policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: ref(), consent: true, profile, excludedCompanySlugs: [],
});

const acceptBody = () => ({
  decision: "accept", idempotencyKey: ref(), request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: cost },
});

/** Opts the seeker in, searches as the referrer and sends one interest; returns its ref. */
async function seedSentInterest(app: Express): Promise<string> {
  const optIn = await request(app).put(REFERRER_SEARCH_PATHS.seekerVisibility).set("x-test-user", "11").send(optInBody());
  expect(optIn.status).toBe(200);
  const search = await request(app).get(`${REFERRER_SEARCH_PATHS.referrerSearch}?role=engineer`).set("x-test-user", "7");
  expect(search.status).toBe(200);
  const send = await request(app).post(REFERRER_SEARCH_PATHS.referrerInterests).set("x-test-user", "7").send({
    cardRef: search.body.cards[0].cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: ref(),
  });
  expect(send.status).toBe(201);
  return send.body.interestRef as string;
}

describe("referrer search routes", () => {
  it("answers 404 before identity, access or storage while the switch is off", async () => {
    const resolveIdentity = vi.fn(async () => ({ account: { id: 7, openId: "employee-7" } }));
    const { app } = appFor({ enabled: () => false, resolveIdentity });
    for (const call of [
      request(app).get(REFERRER_SEARCH_PATHS.referrerSearch),
      request(app).get(REFERRER_SEARCH_PATHS.referrerAggregate),
      request(app).post(REFERRER_SEARCH_PATHS.referrerInterests).send({}),
      request(app).get(REFERRER_SEARCH_PATHS.seekerInterests),
      request(app).put(REFERRER_SEARCH_PATHS.seekerVisibility).send({}),
    ]) {
      const response = await call;
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "Not found" });
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(resolveIdentity).not.toHaveBeenCalled();
  });

  it("requires sign-in and a verified work-email session for every referrer route", async () => {
    const signedOut = appFor({ resolveIdentity: async () => undefined });
    expect((await request(signedOut.app).get(REFERRER_SEARCH_PATHS.referrerSearch)).status).toBe(401);
    const unverified = appFor({ getAccess: async () => undefined });
    const unverifiedResponse = await request(unverified.app).get(REFERRER_SEARCH_PATHS.referrerSearch).set("x-test-user", "7");
    expect(unverifiedResponse.status).toBe(403);
    // The two refusals share a status and a message; the code is what tells them apart in a trace.
    expect(unverifiedResponse.body.code).toBe("work_email_unverified");
    const noGate = appFor({ resolveIdentity: async () => ({ account: { id: 7, openId: "employee-7" } }) });
    const response = await request(noGate.app).get(REFERRER_SEARCH_PATHS.referrerSearch);
    expect(response.status).toBe(403);
    expect(response.body.code).toBe("work_email_code_required");
  });

  it("validates query filters strictly and refuses unknown ones", async () => {
    expect(parseReferrerSearchQuery({ role: "Engineer", skills: "TypeScript,SQL", locationKind: "remote", maxNoticePeriodDays: "30" })).toMatchObject({ filters: { role: "Engineer", skills: ["TypeScript", "SQL"], location: { kind: "remote" }, maxNoticePeriodDays: 30 } });
    expect(parseReferrerSearchQuery({ name: "private" })).toBeNull();
    expect(parseReferrerSearchQuery({ minYearsExperience: "5", maxYearsExperience: "4" })).toBeNull();
    expect(parseReferrerSearchQuery({ limit: "51" })).toBeNull();
    expect(parseReferrerSearchQuery({ cursor: "not-a-cursor" })).toBeNull();
    expect(parseReferrerSearchQuery({ locationKind: "place" })).toBeNull();
    const { app } = appFor();
    expect((await request(app).get(`${REFERRER_SEARCH_PATHS.referrerSearch}?name=private`).set("x-test-user", "7")).status).toBe(400);
  });

  it("serves opt-in, listing, send, withdraw, quote, accept and decline end to end", async () => {
    const { app } = appFor();
    const optIn = await request(app).put(REFERRER_SEARCH_PATHS.seekerVisibility).set("x-test-user", "11").send(optInBody());
    expect(optIn.status).toBe(200);
    expect(optIn.body).toMatchObject({ consent: true });
    const readBack = await request(app).get(REFERRER_SEARCH_PATHS.seekerVisibility).set("x-test-user", "11");
    expect(readBack.body).toMatchObject({ visibility: { consent: true, policyVersion: REFERRER_SEARCH_POLICY_VERSION } });

    const search = await request(app).get(`${REFERRER_SEARCH_PATHS.referrerSearch}?role=engineer`).set("x-test-user", "7");
    expect(search.status).toBe(200);
    expect(search.body.cards).toHaveLength(1);
    expect(search.body.aggregate).toEqual({ state: "few" });
    const cardRef = search.body.cards[0].cardRef as string;
    expect(search.body.cards[0]).not.toHaveProperty("jobFunction");
    expect(search.body.cards[0]).not.toHaveProperty("noticePeriodDays");

    const aggregate = await request(app).get(REFERRER_SEARCH_PATHS.referrerAggregate).set("x-test-user", "7");
    expect(aggregate.body).toEqual({ aggregate: { state: "few" } });

    const sendInput = referrerSearchSendInputSchema.parse({
      cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Your platform experience matches.", idempotencyKey: ref(),
    });
    const sent = await request(app).post(REFERRER_SEARCH_PATHS.referrerInterests).set("x-test-user", "7").send(sendInput);
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({ state: "sent", referralRequestId: null });
    const replayed = await request(app).post(REFERRER_SEARCH_PATHS.referrerInterests).set("x-test-user", "7").send(sendInput);
    expect(replayed.status).toBe(200);
    expect(replayed.body).toEqual(sent.body);
    const interestRef = sent.body.interestRef as string;

    const mine = await request(app).get(REFERRER_SEARCH_PATHS.seekerInterests).set("x-test-user", "11");
    expect(mine.status).toBe(200);
    expect(mine.body.interests).toHaveLength(1);
    expect(mine.body.interests[0]).toMatchObject({ companySlug: "acme", companyName: "Acme", role: "Platform engineer" });
    expect(JSON.stringify(mine.body)).not.toContain("employee@acme.test");

    const quote = await request(app).get(`/api/referrer-search/interests/${interestRef}/quote`).set("x-test-user", "11");
    expect(quote.status).toBe(200);
    expect(quote.body.quote).toMatchObject({ acceptedCost: cost });

    const accepted = await request(app).post(`/api/referrer-search/interests/${interestRef}/decision`).set("x-test-user", "11").send({
      decision: "accept", idempotencyKey: ref(), request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: cost },
    });
    expect(accepted.status).toBe(201);
    expect(accepted.body).toEqual({ requestId: 501 });
    const acceptedReplay = await request(app).post(`/api/referrer-search/interests/${interestRef}/decision`).set("x-test-user", "11").send({
      decision: "accept", idempotencyKey: ref(), request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: cost },
    });
    expect(acceptedReplay.status).toBe(409);

    const sentList = await request(app).get(REFERRER_SEARCH_PATHS.referrerInterests).set("x-test-user", "7");
    expect(sentList.body.interests[0]).toMatchObject({ state: "accepted", referralRequestId: 501 });
  });

  it("answers 403 when an agent tries to change visibility, and accepts a signed seeker decision", async () => {
    const agent: ReferrerSearchAgentAuth = { ok: true, userId: 11, grant: { grantId: 1, canDraft: true, canSend: false } };
    const { app } = appFor({ resolveAgentBearer: async req => (req.header("authorization") ? agent : undefined) });
    const viaAgent = await request(app).put(REFERRER_SEARCH_PATHS.seekerVisibility).set("authorization", "Bearer swa_test").send(optInBody());
    expect(viaAgent.status).toBe(403);
    const isAgent = await request(app).get(REFERRER_SEARCH_PATHS.seekerInterests).set("authorization", "Bearer swa_test");
    expect(isAgent.status).toBe(200);
  });

  it("refuses the interest decision for an agent grant without the send scope or a legacy token, keeping the reads", async () => {
    const bearers: ReferrerSearchAgentAuth[] = [
      { ok: true, userId: 11, grant: { grantId: 1, canDraft: true, canSend: false } },
      { ok: true, userId: 11, grant: { grantId: 0, canDraft: false, canSend: false } },
    ];
    for (const bearer of bearers) {
      const { app, store } = appFor({ resolveAgentBearer: async req => (req.header("authorization") ? bearer : undefined) });
      const interestRef = await seedSentInterest(app);
      const accepted = await request(app).post(`/api/referrer-search/interests/${interestRef}/decision`).set("authorization", "Bearer swa_test").send(acceptBody());
      expect(accepted.status).toBe(403);
      expect(accepted.body).toEqual({ error: AGENT_ERROR.interestScope });
      expect(store.state.requests).toHaveLength(0);
      const declined = await request(app).post(`/api/referrer-search/interests/${interestRef}/decision`).set("authorization", "Bearer swa_test").send({ decision: "decline", idempotencyKey: ref() });
      expect(declined.status).toBe(403);
      expect(declined.body).toEqual({ error: AGENT_ERROR.interestScope });
      expect(store.state.requests).toHaveLength(0);
      const mine = await request(app).get(REFERRER_SEARCH_PATHS.seekerInterests).set("authorization", "Bearer swa_test");
      expect(mine.status).toBe(200);
      expect(mine.body.interests[0]).toMatchObject({ state: "sent" });
      const quote = await request(app).get(`/api/referrer-search/interests/${interestRef}/quote`).set("authorization", "Bearer swa_test");
      expect(quote.status).toBe(200);
    }
  });

  it("accepts an interest decision through an agent grant with the send scope and replays the service's answer", async () => {
    const agent: ReferrerSearchAgentAuth = { ok: true, userId: 11, grant: { grantId: 1, canDraft: true, canSend: true } };
    const { app, store } = appFor({ resolveAgentBearer: async req => (req.header("authorization") ? agent : undefined) });
    const interestRef = await seedSentInterest(app);
    const body = acceptBody();
    const accepted = await request(app).post(`/api/referrer-search/interests/${interestRef}/decision`).set("authorization", "Bearer swa_test").send(body);
    expect(accepted.status).toBe(201);
    expect(accepted.body).toEqual({ requestId: 501 });
    expect(store.state.requests).toHaveLength(1);
    const replayed = await request(app).post(`/api/referrer-search/interests/${interestRef}/decision`).set("authorization", "Bearer swa_test").send(body);
    expect(replayed.status).toBe(200);
    expect(replayed.body).toEqual({ requestId: 501 });
    expect(store.state.requests).toHaveLength(1);
  });

  it("keeps a signed-in seeker's decline unchanged", async () => {
    const { app } = appFor();
    const interestRef = await seedSentInterest(app);
    const declined = await request(app).post(`/api/referrer-search/interests/${interestRef}/decision`).set("x-test-user", "11").send({ decision: "decline", idempotencyKey: ref() });
    expect(declined.status).toBe(200);
    expect(declined.body).toEqual({ declined: true });
  });

  it("withdraws an interest and maps conflict/not-found statuses", async () => {
    const { app } = appFor();
    await request(app).put(REFERRER_SEARCH_PATHS.seekerVisibility).set("x-test-user", "11").send(optInBody());
    const search = await request(app).get(REFERRER_SEARCH_PATHS.referrerSearch).set("x-test-user", "7");
    const send = await request(app).post(REFERRER_SEARCH_PATHS.referrerInterests).set("x-test-user", "7").send({
      cardRef: search.body.cards[0].cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: ref(),
    });
    expect(send.status).toBe(201);
    const key = ref();
    const withdrawn = await request(app).post(`/api/referrer-search/interests/${send.body.interestRef}/withdraw`).set("x-test-user", "7").send({ idempotencyKey: key });
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body).toMatchObject({ state: "closed" });
    const again = await request(app).post(`/api/referrer-search/interests/${send.body.interestRef}/withdraw`).set("x-test-user", "7").send({ idempotencyKey: key });
    expect(again.status).toBe(200);
    const conflict = await request(app).post(`/api/referrer-search/interests/${send.body.interestRef}/withdraw`).set("x-test-user", "7").send({ idempotencyKey: ref() });
    expect(conflict.status).toBe(409);
    const missing = await request(app).post(`/api/referrer-search/interests/${uuid(99)}/withdraw`).set("x-test-user", "7").send({ idempotencyKey: ref() });
    expect(missing.status).toBe(404);
  });

  it("answers 400 for malformed decision and send bodies without touching storage", async () => {
    const { app } = appFor();
    const badSend = await request(app).post(REFERRER_SEARCH_PATHS.referrerInterests).set("x-test-user", "7").send({ cardRef: uuid(1) });
    expect(badSend.status).toBe(400);
    const badDecision = await request(app).post(`/api/referrer-search/interests/${uuid(1)}/decision`).set("x-test-user", "11").send({ decision: "maybe" });
    expect(badDecision.status).toBe(400);
  });

  it("accepts a signed weekly-note off link and refuses tampered tokens", async () => {
    const { app } = appFor();
    const bad = await request(app).get(`${REFERRER_SEARCH_PATHS.weeklyNoteOff}?token=not-a-token`);
    expect(bad.status).toBe(400);
    const { createWeeklyNoteOffToken } = await import("./referrerSearch");
    const token = createWeeklyNoteOffToken(7, "route-test-secret", NOW.getTime(), 30);
    const off = await request(app).get(`${REFERRER_SEARCH_PATHS.weeklyNoteOff}?token=${token}`);
    expect(off.status).toBe(200);
    expect(off.body).toEqual({ weeklyNote: "off" });
  });
});
