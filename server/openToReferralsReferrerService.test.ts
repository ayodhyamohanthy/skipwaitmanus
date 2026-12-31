import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { OPEN_REFERRAL_POLICY_VERSION, openReferralWeekStart } from "../shared/openToReferrals";
import { createOpenReferralCursorCodec } from "./openToReferralsCursor";
import {
  createOpenToReferralsReferrerService, OPEN_REFERRAL_CARD_GRANT_LIFETIME_MS, openReferralsViewerAvailable,
  type OpenReferralReferrerService, type OpenReferralReferrerServiceOptions,
} from "./openToReferralsReferrerService";
import type {
  NewOpenReferralCardGrant, NewOpenReferralInterest, OpenReferralAliasRecord, OpenReferralBlockRecord,
  OpenReferralCanonicalPersonRecord, OpenReferralCardGrantRecord, OpenReferralConsentRecord,
  OpenReferralDirectoryCompanyRecord, OpenReferralInterestRecord, OpenReferralOutboxEvent,
  OpenReferralPersonRecord, OpenReferralProfileRecord, OpenReferralReferrerStore,
  OpenReferralReferrerTransaction, OpenReferralRoleRecord, OpenReferralViewerAccount,
} from "./openToReferralsReferrerStore";

const NOW = new Date("2026-12-16T10:00:00.000Z");
const VERIFIED_AT = new Date("2026-12-01T12:00:00.000Z");
const SECRET = "open-referrals-service-test-secret";
const VIEWER = { userId: 101, sessionPassed: true } as const;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

type PersonState = {
  canonicalPersonId: number;
  personSuspended: boolean;
  aliases: OpenReferralAliasRecord[];
};
type CounterState = { referrerPersonId: number; weekStart: string; used: number };

type StoreState = {
  viewers: OpenReferralViewerAccount[];
  people: PersonState[];
  profiles: OpenReferralProfileRecord[];
  companies: OpenReferralDirectoryCompanyRecord[];
  consents: OpenReferralConsentRecord[];
  roles: OpenReferralRoleRecord[];
  blocks: OpenReferralBlockRecord[];
  cardGrants: OpenReferralCardGrantRecord[];
  interests: OpenReferralInterestRecord[];
  counters: CounterState[];
  outbox: OpenReferralOutboxEvent[];
  nextInterestId: number;
  unavailable: { people?: boolean; roles?: boolean; blocks?: boolean };
  forceDuplicateOnInsert: boolean;
};

function duplicateError(): Error {
  return Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY", errno: 1062 });
}

function baseConsent(personId: number, index: number): OpenReferralConsentRecord {
  return {
    id: 1001 + index, canonicalPersonId: personId, policyVersion: OPEN_REFERRAL_POLICY_VERSION, consent: true,
    jobFunction: "Engineering", levelBand: "mid", preferenceKind: "remote", countryCode: null,
    targets: [{ companyId: 7, catalogJobId: 11 }],
  };
}

function baseState(seekerCount = 3): StoreState {
  const seekerPeople: PersonState[] = Array.from({ length: seekerCount }, (_, index) => ({
    canonicalPersonId: 10 + index, personSuspended: false,
    aliases: [{ userId: 201 + index, suspended: false, email: `seeker-${index}@example.test` }],
  }));
  return {
    viewers: [{ userId: 101, email: "viewer@acme.test", suspended: false, canonicalPersonId: 1 }],
    people: [
      { canonicalPersonId: 1, personSuspended: false, aliases: [
        { userId: 101, suspended: false, email: "viewer@acme.test" },
        { userId: 102, suspended: false, email: "viewer.personal@example.test" },
      ] },
      ...seekerPeople,
    ],
    profiles: [{ userId: 101, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: VERIFIED_AT, workEmailBouncedAt: null }],
    companies: [
      { companyId: 7, slug: "acme", name: "Acme", listed: true, domains: ["acme.test", "acme-global.test"] },
      { companyId: 8, slug: "other", name: "Other", listed: true, domains: ["other.test"] },
    ],
    consents: seekerPeople.map((person, index) => baseConsent(person.canonicalPersonId, index)),
    roles: [
      { catalogJobId: 11, companyId: 7, title: "Platform engineer", open: true },
      { catalogJobId: 22, companyId: 7, title: "Software engineer", open: true },
      { catalogJobId: 33, companyId: 8, title: "Engineer elsewhere", open: true },
      { catalogJobId: 44, companyId: 7, title: "Closed role", open: false },
    ],
    blocks: [], cardGrants: [], interests: [], counters: [], outbox: [], nextInterestId: 500,
    unavailable: {}, forceDuplicateOnInsert: false,
  };
}

function fakeStore(harness: { state: StoreState; transactions: number; contentionFailures: number }): OpenReferralReferrerStore {
  const transactionFor = (state: StoreState): OpenReferralReferrerTransaction => ({
    async loadViewerAccount(userId) {
      return state.viewers.find(viewer => viewer.userId === userId) ?? null;
    },
    async loadCanonicalPerson(personId) {
      const person = state.people.find(row => row.canonicalPersonId === personId);
      return person ? { id: person.canonicalPersonId, suspended: person.personSuspended } satisfies OpenReferralCanonicalPersonRecord : null;
    },
    async loadPersonAliases(personId) {
      return state.people.find(row => row.canonicalPersonId === personId)?.aliases ?? [];
    },
    async loadProfile(userId) {
      return state.profiles.find(row => row.userId === userId) ?? null;
    },
    async loadDirectoryCompany(domain) {
      const normalized = domain.trim().toLowerCase();
      return state.companies.find(company => company.domains.includes(normalized)) ?? null;
    },
    async loadConsentHistory() {
      return state.consents;
    },
    async loadPeople(personIds) {
      if (state.unavailable.people) return null;
      const ids = new Set(personIds);
      return state.people.filter(person => ids.has(person.canonicalPersonId)).map((person): OpenReferralPersonRecord => ({
        canonicalPersonId: person.canonicalPersonId, personSuspended: person.personSuspended, aliases: person.aliases,
        workEmails: person.aliases.map(alias => {
          const profile = state.profiles.find(row => row.userId === alias.userId);
          return { workEmailDomain: profile?.workEmailDomain ?? null, workEmailVerifiedAt: profile?.workEmailVerifiedAt ?? null };
        }),
      }));
    },
    async loadRoles(catalogJobIds) {
      if (state.unavailable.roles) return null;
      const ids = new Set(catalogJobIds);
      return state.roles.filter(role => ids.has(role.catalogJobId));
    },
    async loadBlocksForUsers(userIds) {
      if (state.unavailable.blocks) return null;
      const ids = new Set(userIds);
      return state.blocks.filter(block => ids.has(block.blockerUserId) || ids.has(block.blockedUserId));
    },
    async listOpenCompanyRoles(companyId, input) {
      const query = input.q?.toLowerCase();
      const matching = state.roles.filter(role => role.companyId === companyId && role.open
        && (query === undefined || role.title.toLowerCase().includes(query)));
      const start = input.page * input.limit;
      return { roles: matching.slice(start, start + input.limit), hasMore: matching.length > start + input.limit };
    },
    async insertCardGrants(grants: readonly NewOpenReferralCardGrant[]) {
      state.cardGrants.push(...grants.map(grant => ({ ...grant })));
    },
    async findCardGrant(tokenHash) {
      return state.cardGrants.find(grant => grant.tokenHash === tokenHash) ?? null;
    },
    async findInterestByIdempotency(referrerPersonId, idempotencyKey) {
      return state.interests.find(row => row.referrerPersonId === referrerPersonId && row.idempotencyKey === idempotencyKey) ?? null;
    },
    async findOpenInterest(referrerPersonId, seekerPersonId) {
      return state.interests.find(row => row.referrerPersonId === referrerPersonId
        && row.seekerPersonId === seekerPersonId && row.state === "open") ?? null;
    },
    async lockWeekCounter(referrerPersonId, weekStart) {
      let counter = state.counters.find(row => row.referrerPersonId === referrerPersonId && row.weekStart === weekStart);
      if (!counter) { counter = { referrerPersonId, weekStart, used: 0 }; state.counters.push(counter); }
      return counter.used;
    },
    async incrementWeekCounter(referrerPersonId, weekStart) {
      const counter = state.counters.find(row => row.referrerPersonId === referrerPersonId && row.weekStart === weekStart);
      if (!counter) throw new Error("Counter missing");
      counter.used += 1;
    },
    async insertInterest(input: NewOpenReferralInterest) {
      if (state.forceDuplicateOnInsert) throw duplicateError();
      if (state.interests.some(row => row.referrerPersonId === input.referrerPersonId && row.idempotencyKey === input.idempotencyKey)) throw duplicateError();
      if (state.interests.some(row => row.referrerPersonId === input.referrerPersonId && row.seekerPersonId === input.seekerPersonId && row.state === "open")) throw duplicateError();
      const id = state.nextInterestId++;
      state.interests.push({ ...input, id, state: "open" });
      return { id };
    },
    async insertOutboxEvent(input: OpenReferralOutboxEvent) {
      if (state.outbox.some(row => row.eventKey === input.eventKey)) throw duplicateError();
      state.outbox.push({ ...input });
    },
  });

  return {
    async transaction(operation) {
      harness.transactions += 1;
      if (harness.contentionFailures > 0) {
        harness.contentionFailures -= 1;
        throw Object.assign(new Error("Deadlock found when trying to get lock"), { code: "ER_LOCK_DEADLOCK", errno: 1213 });
      }
      const working = structuredClone(harness.state);
      const result = await operation(transactionFor(working));
      harness.state = working;
      return result;
    },
  };
}

function harness(seekerCount = 3, change: (state: StoreState) => void = () => undefined) {
  const h = { state: baseState(seekerCount), now: new Date(NOW), transactions: 0, contentionFailures: 0 };
  change(h.state);
  const store = fakeStore(h);
  const serviceWith = (overrides: Partial<OpenReferralReferrerServiceOptions> = {}): OpenReferralReferrerService =>
    createOpenToReferralsReferrerService({
      store, cursorSecret: SECRET, now: () => h.now, enabled: () => true, pilotCompanies: () => [],
      operatorDomains: () => ["skipwait.me"], ...overrides,
    });
  return { h, store, serviceWith, service: serviceWith() };
}

async function cardsOk(service: OpenReferralReferrerService, query: Record<string, unknown> = {}) {
  const result = await service.cards(VIEWER, query);
  if (result.state !== "ok") throw new Error(`Expected cards, got ${result.state}`);
  return result.response;
}

async function firstCard(service: OpenReferralReferrerService) {
  const response = await cardsOk(service);
  const card = response.cards[0];
  if (!card) throw new Error("Expected a card");
  return card;
}

const interestBody = (cardRef: string, catalogJobId = 11, idempotencyKey = randomUUID()) => ({ cardRef, catalogJobId, idempotencyKey });

describe("OPEN referrer cards: privacy gates, k-anonymity and the D-471 ceiling", () => {
  it("projects matched anonymous cards and stores only hash-bound 15-minute grants", async () => {
    const { h, service } = harness();
    const response = await cardsOk(service);
    expect(response).toMatchObject({ companySlug: "acme", companyName: "Acme", nextCursor: null });
    expect(response.cards).toHaveLength(3);
    for (const card of response.cards) {
      expect(card).toMatchObject({
        jobFunction: "Engineering", levelBand: "mid", detail: "matched",
        preference: { kind: "remote" }, targetRole: { catalogJobId: 11, title: "Platform engineer" },
      });
      expect(Object.keys(card).sort()).toEqual(["cardRef", "detail", "jobFunction", "levelBand", "preference", "targetRole"]);
    }
    expect(new Set(response.cards.map(card => card.cardRef)).size).toBe(3);
    const grants = h.state.cardGrants;
    expect(grants).toHaveLength(3);
    for (const card of response.cards) {
      const grant = grants.find(row => row.tokenHash === sha256(card.cardRef));
      expect(grant).toMatchObject({
        referrerPersonId: 1, companyId: 7, createdAt: NOW,
        expiresAt: new Date(NOW.getTime() + OPEN_REFERRAL_CARD_GRANT_LIFETIME_MS),
      });
      expect(JSON.stringify(grants)).not.toContain(card.cardRef);
    }
    expect(grants.map(row => row.seekerPersonId).sort()).toEqual([10, 11, 12]);
  });

  it("shows the coarse card (function and level only) when only that cohort reaches three", async () => {
    const { service } = harness(3, state => {
      const countries = ["IN", "US", "GB"];
      state.consents = state.consents.map((consent, index) => ({ ...consent, preferenceKind: "region", countryCode: countries[index] ?? "IN" }));
    });
    const response = await cardsOk(service);
    expect(response.cards).toHaveLength(3);
    for (const card of response.cards) {
      expect(card).toMatchObject({ detail: "coarse", jobFunction: "Engineering", levelBand: "mid" });
      expect(card).not.toHaveProperty("preference");
      expect(card).not.toHaveProperty("targetRole");
    }
  });

  it("withholds every card below k and creates no grant rows", async () => {
    const { h, service } = harness(2);
    const response = await cardsOk(service);
    expect(response.cards).toEqual([]);
    expect(h.state.cardGrants).toEqual([]);
  });

  it("withholds an older-policy grant and lets a newer revocation supersede history", async () => {
    const { service } = harness(4, state => {
      state.consents[0]!.policyVersion = "open-referrals-v0";
      state.consents.push({
        id: 2000, canonicalPersonId: 11, policyVersion: OPEN_REFERRAL_POLICY_VERSION, consent: false,
        jobFunction: null, levelBand: null, preferenceKind: null, countryCode: null, targets: [],
      });
    });
    const response = await cardsOk(service);
    // 4 seekers, one old policy and one revoked leave 2 eligible: below k for the whole cohort.
    expect(response.cards).toEqual([]);
  });

  it("removes an own-employer candidate across every alias BEFORE counting the cohort", async () => {
    const { h, service } = harness(4, state => {
      state.people[1]!.aliases.push({ userId: 301, suspended: false, email: "private@acme-global.test" });
      state.profiles.push({ userId: 301, accountType: "job_seeker", workEmailDomain: "ACME-GLOBAL.test.", workEmailVerifiedAt: VERIFIED_AT });
    });
    const response = await cardsOk(service);
    expect(response.cards).toHaveLength(3);
    expect(h.state.cardGrants.map(row => row.seekerPersonId).sort()).toEqual([11, 12, 13]);
  });

  it.each([
    { name: "viewer blocks a candidate alias", block: { blockerUserId: 102, blockedUserId: 301 } },
    { name: "a candidate alias blocks the viewer alias", block: { blockerUserId: 301, blockedUserId: 102 } },
  ])("removes a blocked candidate before counting: $name", async ({ block }) => {
    const { service } = harness(4, state => {
      state.people[1]!.aliases.push({ userId: 301, suspended: false, email: "seeker@example.test" });
      state.blocks.push(block);
    });
    const response = await cardsOk(service);
    expect(response.cards).toHaveLength(3);
  });

  it("removes a suspended or ineligible candidate before counting", async () => {
    const { service } = harness(4, state => { state.people[1]!.personSuspended = true; });
    const response = await cardsOk(service);
    expect(response.cards).toHaveLength(3);
  });

  it("fails closed to no cards when a privacy input is unavailable", async () => {
    for (const unavailable of ["people", "roles", "blocks"] as const) {
      const { h, service } = harness(3, state => { state.unavailable[unavailable] = true; });
      const response = await cardsOk(service);
      expect(response.cards, unavailable).toEqual([]);
      expect(h.state.cardGrants, unavailable).toEqual([]);
    }
  });

  it("never exposes a card to a suspended, unverified, unlisted, non-pilot or step-up-required viewer", async () => {
    const suspended = harness(3, state => { state.viewers[0]!.suspended = true; });
    expect((await suspended.service.cards(VIEWER, {})).state).toBe("denied");
    const unverified = harness(3, state => { state.profiles[0]!.workEmailVerifiedAt = null; });
    expect((await unverified.service.cards(VIEWER, {})).state).toBe("denied");
    const unlisted = harness(3, state => { state.companies[0]!.listed = false; });
    expect((await unlisted.service.cards(VIEWER, {})).state).toBe("denied");
    const noCompany = harness(3, state => { state.profiles[0]!.workEmailDomain = "nowhere.test"; });
    expect((await noCompany.service.cards(VIEWER, {})).state).toBe("denied");
    const nonPilot = harness(3).serviceWith({ pilotCompanies: () => ["someone-else"] });
    expect((await nonPilot.cards(VIEWER, {})).state).toBe("denied");
    const codeRequired = (await harness(3).service.cards({ userId: 101, sessionPassed: false }, {})).state;
    expect(codeRequired).toBe("denied");
  });

  it("denies a stale or bounced work email on cards, roles and createInterest while a fresh one stays allowed", async () => {
    const DAY = 86_400_000;
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    try {
      for (const [name, change] of [
        ["stale", (state: StoreState) => { state.profiles[0]!.workEmailVerifiedAt = new Date(NOW.getTime() - 31 * DAY); }],
        ["bounced", (state: StoreState) => { state.profiles[0]!.workEmailBouncedAt = new Date(NOW.getTime() - DAY); }],
      ] as const) {
        const { h, service } = harness(3, change);
        expect((await service.cards(VIEWER, {})).state, name).toBe("denied");
        expect((await service.roles(VIEWER, {})).state, name).toBe("denied");
        expect((await service.createInterest(VIEWER, interestBody(randomUUID()))).state, name).toBe("denied");
        expect(h.state.cardGrants, name).toEqual([]);
        expect(h.state.interests, name).toEqual([]);
      }
      const fresh = harness(3, state => { state.profiles[0]!.workEmailVerifiedAt = new Date(NOW.getTime() - 29 * DAY); });
      expect((await cardsOk(fresh.service)).cards).toHaveLength(3);
      expect((await fresh.service.roles(VIEWER, {})).state).toBe("ok");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is released on by default and the rollback switch denies without opening a transaction", async () => {
    const released = harness(3);
    expect((await released.serviceWith({ enabled: undefined }).cards(VIEWER, {})).state).toBe("ok");
    const closed = harness(3);
    const off = closed.serviceWith({ enabled: () => false });
    expect((await off.cards(VIEWER, {})).state).toBe("denied");
    expect(closed.h.transactions).toBe(0);
  });

  it("excludes sandbox and operator viewers", async () => {
    const sandbox = harness(3, state => { state.viewers[0]!.email = "referrer@reviewer.skipwait.me"; });
    expect((await sandbox.service.cards(VIEWER, {})).state).toBe("denied");
    const operator = harness(3, state => { state.viewers[0]!.email = "someone@skipwait.me"; });
    expect((await operator.service.cards(VIEWER, {})).state).toBe("denied");
  });
});

describe("OPEN referrer cards: cursor scope, staleness and pagination", () => {
  it("pages deterministically and reissues grants only for the page", async () => {
    const { h, serviceWith } = harness(5);
    const service = serviceWith({ pageSize: 2 });
    const first = await cardsOk(service);
    expect(first.cards).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    expect(h.state.cardGrants).toHaveLength(2);
    const second = await cardsOk(service, { cursor: first.nextCursor ?? undefined });
    expect(second.cards).toHaveLength(2);
    expect(second.nextCursor).not.toBeNull();
    const third = await cardsOk(service, { cursor: second.nextCursor ?? undefined });
    expect(third.cards).toHaveLength(1);
    expect(third.nextCursor).toBeNull();
    const refs = [...first.cards, ...second.cards, ...third.cards].map(card => card.cardRef);
    expect(new Set(refs).size).toBe(5);
    expect(h.state.cardGrants).toHaveLength(5);
  });

  it("refuses malformed, expired, differently scoped, stale and out-of-range cursors", async () => {
    const { h, serviceWith } = harness(5);
    const service = serviceWith({ pageSize: 2 });
    const first = await cardsOk(service);
    const cursor = first.nextCursor ?? "";
    expect((await service.cards(VIEWER, { cursor: "not-a.cursor" })).state).toBe("invalid_cursor");

    // Expired: the codec's 15-minute lifetime is checked against the caller's clock.
    h.now = new Date(NOW.getTime() + 16 * 60_000);
    expect((await service.cards(VIEWER, { cursor })).state).toBe("invalid_cursor");
    h.now = new Date(NOW);

    // A token signed for another viewer/company/policy is rejected even with the same secret.
    const codec = createOpenReferralCursorCodec(SECRET);
    const foreign = codec.encode(
      { referrerPersonId: 2, companyId: 7, policyVersion: OPEN_REFERRAL_POLICY_VERSION },
      { offset: 2, snapshot: createHash("sha256").update("x").digest("hex") }, h.now,
    );
    expect((await service.cards(VIEWER, { cursor: foreign })).state).toBe("invalid_cursor");

    // Snapshot staleness: a changed cohort invalidates the digest.
    const freshHarness = harness(5);
    const freshService = freshHarness.serviceWith({ pageSize: 2 });
    const freshPage = await cardsOk(freshService);
    freshHarness.h.state.consents.push({ ...baseConsent(20, 20), targets: [{ companyId: 7, catalogJobId: 11 }] });
    freshHarness.h.state.people.push({ canonicalPersonId: 20, personSuspended: false, aliases: [{ userId: 220, suspended: false, email: "new@example.test" }] });
    expect((await freshService.cards(VIEWER, { cursor: freshPage.nextCursor ?? undefined })).state).toBe("invalid_cursor");

    // An offset beyond the current list is never trusted.
    const beyond = codec.encode(
      { referrerPersonId: 1, companyId: 7, policyVersion: OPEN_REFERRAL_POLICY_VERSION },
      { offset: 99, snapshot: createHash("sha256").update("x").digest("hex") }, h.now,
    );
    expect((await service.cards(VIEWER, { cursor: beyond })).state).toBe("invalid_cursor");
  });
});

describe("OPEN referrer roles: own company, open only, search and pages", () => {
  it("lists only open roles at the viewer's company and filters by title", async () => {
    const { service } = harness();
    const all = await service.roles(VIEWER, {});
    if (all.state !== "ok") throw new Error("Expected roles");
    expect(all.response).toEqual({
      companySlug: "acme", page: 0, hasMore: false,
      roles: [{ catalogJobId: 11, title: "Platform engineer" }, { catalogJobId: 22, title: "Software engineer" }],
    });
    const found = await service.roles(VIEWER, { q: "software" });
    if (found.state !== "ok") throw new Error("Expected roles");
    expect(found.response.roles).toEqual([{ catalogJobId: 22, title: "Software engineer" }]);
  });

  it("pages with hasMore and stays denied for an unverified viewer", async () => {
    const { serviceWith, service } = harness();
    const paged = serviceWith({ rolesPageSize: 1 });
    const first = await paged.roles(VIEWER, {});
    const second = await paged.roles(VIEWER, { page: "1" });
    if (first.state !== "ok" || second.state !== "ok") throw new Error("Expected role pages");
    expect(first.response).toMatchObject({ page: 0, hasMore: true });
    expect(first.response.roles).toHaveLength(1);
    expect(second.response).toMatchObject({ page: 1, hasMore: false });
    expect(second.response.roles).toHaveLength(1);
    const { service: unverified } = harness(3, state => { state.profiles[0]!.workEmailVerifiedAt = null; });
    expect((await unverified.roles(VIEWER, {})).state).toBe("denied");
    expect((await service.roles({ userId: 101, sessionPassed: false }, {})).state).toBe("denied");
  });
});

describe("OPEN referrer interest: role-tied, capped, replayable and rollback-safe", () => {
  it("creates one open interest, one weekly counter unit and one outbox event", async () => {
    const { h, service } = harness();
    const card = await firstCard(service);
    const key = randomUUID();
    const result = await service.createInterest(VIEWER, interestBody(card.cardRef, 11, key));
    if (result.state !== "created") throw new Error(`Expected created, got ${result.state}`);
    expect(result.receipt).toMatchObject({ createdAt: NOW.toISOString(), expiresAt: new Date(NOW.getTime() + 14 * 86_400_000).toISOString() });
    const interest = h.state.interests[0];
    expect(interest).toMatchObject({
      publicRef: result.receipt.interestRef, referrerPersonId: 1, seekerPersonId: 10, consentId: 1001, companyId: 7,
      catalogJobId: 11, cardTokenHash: sha256(card.cardRef), idempotencyKey: key, state: "open",
      createdAt: NOW, expiresAt: new Date(NOW.getTime() + 14 * 86_400_000),
    });
    expect(h.state.counters).toEqual([{ referrerPersonId: 1, weekStart: openReferralWeekStart(NOW), used: 1 }]);
    expect(h.state.outbox).toEqual([{
      eventKey: `open_referrals.interest_created:${result.receipt.interestRef}`, eventName: "interest_created",
      consentId: 1001, interestId: interest?.id, createdAt: NOW,
    }]);
  });

  it("replays the exact idempotency key without another write or counter unit and refuses a different binding", async () => {
    const { h, service } = harness();
    const card = await firstCard(service);
    const key = randomUUID();
    const body = interestBody(card.cardRef, 11, key);
    const first = await service.createInterest(VIEWER, body);
    if (first.state !== "created") throw new Error("Expected created");
    const before = { interests: h.state.interests.length, counters: structuredClone(h.state.counters), outbox: h.state.outbox.length };
    const replay = await service.createInterest(VIEWER, body);
    expect(replay).toEqual({ state: "replayed", receipt: first.receipt });
    expect({ interests: h.state.interests.length, counters: h.state.counters, outbox: h.state.outbox.length }).toEqual(before);
    const conflict = await service.createInterest(VIEWER, interestBody(card.cardRef, 22, key));
    expect(conflict.state).toBe("idempotency_conflict");
    expect(h.state.interests).toHaveLength(1);
  });

  it("keeps exact replay valid after grant and interest expiry while refusing a new write with an expired grant", async () => {
    const { h, service } = harness();
    const card = await firstCard(service);
    const key = randomUUID();
    const created = await service.createInterest(VIEWER, interestBody(card.cardRef, 11, key));
    if (created.state !== "created") throw new Error("Expected created");
    h.now = new Date(NOW.getTime() + 16 * 60_000);
    const freshCard = await firstCard(service);
    expect((await service.createInterest(VIEWER, interestBody(freshCard.cardRef, 11, randomUUID()))).state).toBe("pair_exists");
    expect(await service.createInterest(VIEWER, interestBody(card.cardRef, 11, key))).toEqual({ state: "replayed", receipt: created.receipt });
    const otherViewerCard = await firstCard(harness(3).service);
    expect((await service.createInterest(VIEWER, interestBody(otherViewerCard.cardRef, 11, randomUUID()))).state).toBe("denied");
    expect(h.state.interests).toHaveLength(1);
  });

  it("refuses a new write after a block, a revocation or changed verification, with no partial writes", async () => {
    const blocked = harness();
    const blockedCard = await firstCard(blocked.service);
    blocked.h.state.blocks.push({ blockerUserId: 102, blockedUserId: 201 });
    const before = structuredClone(blocked.h.state.counters);
    expect((await blocked.service.createInterest(VIEWER, interestBody(blockedCard.cardRef))).state).toBe("denied");
    expect(blocked.h.state.interests).toEqual([]);
    expect(blocked.h.state.counters).toEqual(before);

    const revoked = harness();
    const revokedCard = await firstCard(revoked.service);
    revoked.h.state.consents.push({
      id: 2000, canonicalPersonId: 10, policyVersion: OPEN_REFERRAL_POLICY_VERSION, consent: false,
      jobFunction: null, levelBand: null, preferenceKind: null, countryCode: null, targets: [],
    });
    expect((await revoked.service.createInterest(VIEWER, interestBody(revokedCard.cardRef))).state).toBe("denied");
    expect(revoked.h.state.interests).toEqual([]);

    const unverified = harness();
    const card = await firstCard(unverified.service);
    unverified.h.state.profiles[0]!.workEmailVerifiedAt = null;
    expect((await unverified.service.createInterest(VIEWER, interestBody(card.cardRef))).state).toBe("denied");
    expect(unverified.h.state.interests).toEqual([]);
  });

  it("requires the chosen role to be open at the viewer's company and one the seeker chose", async () => {
    const { h, service } = harness();
    const card = await firstCard(service);
    expect((await service.createInterest(VIEWER, interestBody(card.cardRef, 33))).state).toBe("role_unavailable");
    expect((await service.createInterest(VIEWER, interestBody(card.cardRef, 44))).state).toBe("role_unavailable");
    expect((await service.createInterest(VIEWER, interestBody(card.cardRef, 22))).state).toBe("denied");
    expect(h.state.interests).toEqual([]);
  });

  it("lets a coarse card choose any role the seeker picked without revealing the original role", async () => {
    const { service } = harness(3, state => {
      const countries = ["IN", "US", "GB"];
      state.consents = state.consents.map((consent, index) => ({
        ...consent, preferenceKind: "region", countryCode: countries[index] ?? "IN",
        targets: [{ companyId: 7, catalogJobId: 11 }, { companyId: 7, catalogJobId: 22 }],
      }));
    });
    const response = await cardsOk(service);
    const coarse = response.cards.find(card => card.detail === "coarse");
    if (!coarse) throw new Error("Expected a coarse card");
    expect((await service.createInterest(VIEWER, interestBody(coarse.cardRef, 22))).state).toBe("created");
    const next = (await cardsOk(service)).cards[0];
    if (!next) throw new Error("Expected another card");
    expect((await service.createInterest(VIEWER, interestBody(next.cardRef, 22))).state).toBe("pair_exists");
  });

  it("enforces one open interest per pair and frees the pair only after a terminal state", async () => {
    const { h, service } = harness();
    const card = await firstCard(service);
    expect((await service.createInterest(VIEWER, interestBody(card.cardRef))).state).toBe("created");
    const secondCard = await firstCard(service);
    expect((await service.createInterest(VIEWER, interestBody(secondCard.cardRef))).state).toBe("pair_exists");
    expect(h.state.interests).toHaveLength(1);
    const closed = h.state.interests[0];
    if (!closed) throw new Error("Expected an interest");
    h.state.interests[0] = { ...closed, state: "closed", closedReason: "expired" };
    // The store's open-pair lookup ignores historic closed rows.
    const freshCard = await firstCard(service);
    expect((await service.createInterest(VIEWER, interestBody(freshCard.cardRef))).state).toBe("created");
    expect(h.state.interests).toHaveLength(2);
  });

  it("caps successful creations at five per ISO week, replays without using quota, and starts fresh next week", async () => {
    const { h, serviceWith } = harness(6);
    const service = serviceWith({ pageSize: 6 });
    const cards = (await cardsOk(service)).cards;
    expect(cards).toHaveLength(6);
    const keys = cards.map(() => randomUUID());
    for (let index = 0; index < 5; index += 1) {
      const card = cards[index];
      if (!card) throw new Error("Missing card");
      const result = await service.createInterest(VIEWER, interestBody(card.cardRef, 11, keys[index]));
      expect(result.state, `interest ${index}`).toBe("created");
    }
    const sixth = cards[5];
    if (!sixth) throw new Error("Missing sixth card");
    const before = structuredClone(h.state.counters);
    expect((await service.createInterest(VIEWER, interestBody(sixth.cardRef, 11, randomUUID()))).state).toBe("quota_exhausted");
    expect(h.state.counters).toEqual(before);
    expect(h.state.interests).toHaveLength(5);
    // Replays never consume quota even when the cap is reached.
    const first = cards[0];
    if (!first) throw new Error("Missing first card");
    expect((await service.createInterest(VIEWER, interestBody(first.cardRef, 11, keys[0]))).state).toBe("replayed");
    // The next UTC Monday is a new counter keyed by the same canonical person.
    h.now = new Date("2026-12-21T00:00:00.000Z");
    const nextWeekCards = (await cardsOk(service)).cards;
    const nextCard = nextWeekCards.find((_, index) => index === 5) ?? nextWeekCards[0];
    if (!nextCard) throw new Error("Missing next-week card");
    const nextWeekInterest = await service.createInterest(VIEWER, interestBody(nextCard.cardRef, 11, randomUUID()));
    expect(nextWeekInterest.state).toBe("created");
    expect(h.state.counters.map(row => [row.weekStart, row.used])).toEqual([["2026-12-14", 5], ["2026-12-21", 1]]);
  });

  it("retries a deadlocked transaction once and never reports a duplicate-write failure", async () => {
    const { h, service } = harness();
    const card = await firstCard(service);
    h.contentionFailures = 1;
    const before = h.transactions;
    const result = await service.createInterest(VIEWER, interestBody(card.cardRef));
    expect(result.state).toBe("created");
    expect(h.transactions).toBe(before + 2);
    expect(h.state.interests).toHaveLength(1);
    expect(h.state.counters[0]?.used).toBe(1);
  });

  it("resolves a duplicate-key race to the replay or the open pair and rolls the loser back whole", async () => {
    const replayHarness = harness();
    const replayCard = await firstCard(replayHarness.service);
    const key = randomUUID();
    const tokenHash = sha256(replayCard.cardRef);
    replayHarness.h.state.interests.push({
      id: 900, publicRef: randomUUID(), referrerPersonId: 1, seekerPersonId: 10, consentId: 1001, companyId: 7,
      catalogJobId: 11, cardTokenHash: tokenHash, idempotencyKey: key, state: "open",
      createdAt: NOW, expiresAt: new Date(NOW.getTime() + 14 * 86_400_000),
    });
    replayHarness.h.state.forceDuplicateOnInsert = true;
    const replay = await replayHarness.service.createInterest(VIEWER, interestBody(replayCard.cardRef, 11, key));
    expect(replay.state).toBe("replayed");
    expect(replayHarness.h.state.counters).toEqual([]);
    expect(replayHarness.h.state.outbox).toEqual([]);

    const pairHarness = harness();
    const pairCard = await firstCard(pairHarness.service);
    pairHarness.h.state.interests.push({
      id: 901, publicRef: randomUUID(), referrerPersonId: 1, seekerPersonId: 10, consentId: 1001, companyId: 7,
      catalogJobId: 11, cardTokenHash: "b".repeat(64), idempotencyKey: randomUUID(), state: "open",
      createdAt: NOW, expiresAt: new Date(NOW.getTime() + 14 * 86_400_000),
    });
    pairHarness.h.state.forceDuplicateOnInsert = true;
    const pair = await pairHarness.service.createInterest(VIEWER, interestBody(pairCard.cardRef, 11, randomUUID()));
    expect(pair.state).toBe("pair_exists");
    expect(pairHarness.h.state.counters).toEqual([]);
    expect(pairHarness.h.state.interests).toHaveLength(1);
  });
});

// BUG-3154: the home asks this before it mounts (or requests) the card list for a verified referrer.
describe("openReferralsViewerAvailable (BUG-3154)", () => {
  const lookup = (slug: string | null) => async () => slug;
  const base = { enabled: () => true, operatorDomains: () => ["skipwait.me"], pilotCompanies: () => [] as readonly string[] };

  it("admits only a verified domain owned by a listed company", async () => {
    expect(await openReferralsViewerAvailable("acme.test", { ...base, listedCompanySlugForDomain: lookup("acme") })).toBe(true);
    expect(await openReferralsViewerAvailable("acme.test", { ...base, listedCompanySlugForDomain: lookup(null) })).toBe(false);
  });

  it("refuses the switch off, a blank domain, the sandbox domain, operator domains and companies outside the pilot", async () => {
    expect(await openReferralsViewerAvailable("acme.test", { ...base, enabled: () => false, listedCompanySlugForDomain: lookup("acme") })).toBe(false);
    expect(await openReferralsViewerAvailable("  ", { ...base, listedCompanySlugForDomain: lookup("acme") })).toBe(false);
    expect(await openReferralsViewerAvailable("reviewer.skipwait.me", { ...base, operatorDomains: () => [], listedCompanySlugForDomain: lookup("reviewer") })).toBe(false);
    expect(await openReferralsViewerAvailable("skipwait.me", { ...base, listedCompanySlugForDomain: lookup("skipwait") })).toBe(false);
    expect(await openReferralsViewerAvailable("acme.test", { ...base, pilotCompanies: () => ["other"], listedCompanySlugForDomain: lookup("acme") })).toBe(false);
    expect(await openReferralsViewerAvailable("acme.test", { ...base, pilotCompanies: () => ["acme"], listedCompanySlugForDomain: lookup("acme") })).toBe(true);
  });

  it("fails closed when the directory read throws", async () => {
    expect(await openReferralsViewerAvailable("acme.test", {
      ...base, listedCompanySlugForDomain: async () => { throw new Error("db down"); },
    })).toBe(false);
  });
});
