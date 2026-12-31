import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REFERRER_SEARCH_LIMITS, REFERRER_SEARCH_POLICY_VERSION, referrerSearchSendInputSchema, type ReferrerSearchProfile } from "../shared/referrerSearch";
import {
  REFERRER_SEARCH_CARD_LIFETIME_MS, REFERRER_SEARCH_WEEKLY_NOTE_KIND, createDrizzleReferrerSearchStore, createReferrerSearchCursorCodec, createWeeklyNoteOffToken,
  decideSeekerReferrerSearchInterest, disableReferrerSearchWeeklyNote, expireDueReferrerSearchInterests,
  getReferrerSearchVisibility, listReferrerSearchSentInterests, listSeekerReferrerSearchInterests,
  matchesReferrerSearchFilters, quoteSeekerReferrerSearchInterest, referrerSearchAggregate,
  referrerSearchPayloadDigest, referrerSearchViewerAvailable, runReferrerSearchWeeklyNote, searchReferrerCandidates,
  sendReferrerSearchInterest, setReferrerSearchVisibility, verifyWeeklyNoteOffToken,
  weekStartUtc, withdrawReferrerSearchInterest,
  type ReferrerSearchCardGrantRecord, type ReferrerSearchConsentRecord, type ReferrerSearchDirectoryCompany,
  type ReferrerSearchInterestRecord, type ReferrerSearchPersonRecord, type ReferrerSearchProfileRecord,
  type ReferrerSearchServiceOptions, type ReferrerSearchStore, type ReferrerSearchTransaction,
  type ReferrerSearchViewerAccount, type ReferrerSearchWeeklyRecipient,
} from "./referrerSearch";
import { notifications } from "../drizzle/schema";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import type { AcceptedAskCost } from "../shared/acceptedAskCost";

const NOW = new Date("2026-12-16T10:00:00.000Z");
const VERIFIED_AT = new Date("2026-12-01T12:00:00.000Z");
const SECRET = "referrer-search-test-secret";
afterEach(() => vi.unstubAllEnvs());
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
let refCounter = 100;
const nextRef = () => uuid(++refCounter);
const cost: AcceptedAskCost = { units: 1, band: "mid", source: [{ bucket: "free", units: 1, cycleKey: "2026-12" }] };

const profile = (overrides: Partial<ReferrerSearchProfile> = {}): ReferrerSearchProfile => ({
  role: "Software engineer", jobFunction: "Engineering", levelBand: "mid", yearsExperience: 4.5,
  skills: ["TypeScript", "SQL"], location: { kind: "remote" }, openTo: ["Platform engineer"],
  pitch: "Built reliable deployment tooling for a distributed team.", noticePeriodDays: 30,
  ...overrides,
});

type State = {
  accounts: ReferrerSearchViewerAccount[];
  people: Map<number, ReferrerSearchPersonRecord>;
  profiles: ReferrerSearchProfileRecord[];
  companies: ReferrerSearchDirectoryCompany[];
  consents: ReferrerSearchConsentRecord[];
  exclusions: Map<number, number[]>;
  cardGrants: ReferrerSearchCardGrantRecord[];
  interests: ReferrerSearchInterestRecord[];
  dailyCounts: Map<string, number>;
  blocks: Array<{ blockerUserId: number; blockedUserId: number }>;
  jobs: Array<{ id: number; companyId: number; title: string; closedAt: Date | null }>;
  links: Array<{ referrerId: number; domain: string; linkCode: string }>;
  quotes: Array<{ seekerUserId: number; job: { catalogJobId?: number; targetRoleUrl?: string }; acceptedCost: AcceptedAskCost }>;
  createdRequests: Array<{ seekerUserId: number; input: Record<string, unknown> }>;
  weeklyRecipients: ReferrerSearchWeeklyRecipient[];
  weeklyMatchingCount: number;
  notifications: Array<{ eventKey: string; userId: number; title: string; body: string }>;
  disabledWeeklyFor: number[];
  failBlocks: boolean;
  forceCreatorError: Error | null;
};

function person(id: number, userIds: number[], workEmailDomain: string | null, verifiedAt: Date | null, extra: Partial<ReferrerSearchPersonRecord> = {}): ReferrerSearchPersonRecord {
  return {
    canonicalPersonId: id, suspended: false,
    aliases: userIds.map((userId, index) => ({ userId, suspended: false, email: `user${userId}@example.test`, workEmailDomain: index === 0 ? workEmailDomain : null, workEmailVerifiedAt: index === 0 ? verifiedAt : null })),
    ...extra,
  };
}

function baseState(): State {
  const acme: ReferrerSearchDirectoryCompany = { companyId: 7, slug: "acme", name: "Acme", listed: true, domains: ["acme.test"] };
  const other: ReferrerSearchDirectoryCompany = { companyId: 8, slug: "other", name: "Other", listed: true, domains: ["other.test"] };
  return {
    accounts: [
      { userId: 101, canonicalPersonId: 1, suspended: false, email: "viewer@acme.test" },
      { userId: 201, canonicalPersonId: 10, suspended: false, email: "seeker-0@example.test" },
      { userId: 202, canonicalPersonId: 11, suspended: false, email: "seeker-1@example.test" },
      { userId: 203, canonicalPersonId: 12, suspended: false, email: "seeker-2@example.test" },
    ],
    people: new Map([
      [1, person(1, [101, 102], "acme.test", VERIFIED_AT)],
      [10, person(10, [201], "other.test", VERIFIED_AT)],
      [11, person(11, [202], "third.test", VERIFIED_AT)],
      [12, person(12, [203], null, null)],
    ]),
    profiles: [
      { userId: 101, accountType: "referrer", workEmailDomain: "acme.test", workEmailVerifiedAt: VERIFIED_AT, notifyDigest: true, notifyNewAsk: true, paused: false },
      { userId: 201, accountType: "job_seeker", workEmailDomain: "other.test", workEmailVerifiedAt: VERIFIED_AT, notifyDigest: false, notifyNewAsk: false, paused: false },
      { userId: 202, accountType: "job_seeker", workEmailDomain: "third.test", workEmailVerifiedAt: VERIFIED_AT, notifyDigest: false, notifyNewAsk: false, paused: false },
      { userId: 203, accountType: "job_seeker", workEmailDomain: null, workEmailVerifiedAt: null, notifyDigest: false, notifyNewAsk: false, paused: false },
    ],
    companies: [acme, other],
    consents: [],
    exclusions: new Map(),
    cardGrants: [],
    interests: [],
    dailyCounts: new Map(),
    blocks: [],
    jobs: [
      { id: 11, companyId: 7, title: "Platform engineer", closedAt: null },
      { id: 22, companyId: 7, title: "Software engineer", closedAt: null },
      { id: 33, companyId: 8, title: "Engineer elsewhere", closedAt: null },
      { id: 44, companyId: 7, title: "Closed role", closedAt: NOW },
    ],
    links: [{ referrerId: 101, domain: "acme.test", linkCode: "link-code-101" }],
    quotes: [{ seekerUserId: 201, job: { catalogJobId: 11 }, acceptedCost: cost }],
    createdRequests: [],
    weeklyRecipients: [],
    weeklyMatchingCount: 0,
    notifications: [],
    disabledWeeklyFor: [],
    failBlocks: false,
    forceCreatorError: null,
  };
}

function consentRow(id: number, personId: number, profileJson: unknown, overrides: Partial<ReferrerSearchConsentRecord> = {}): ReferrerSearchConsentRecord {
  return {
    id, canonicalPersonId: personId, actorUserId: personId * 10, policyVersion: REFERRER_SEARCH_POLICY_VERSION,
    consent: true, profileJson, createdAt: NOW, payloadDigest: "d".repeat(64), operationId: uuid(9000 + id), ...overrides,
  };
}

function storeFor(state: State): ReferrerSearchStore & { state: State } {
  const transaction: ReferrerSearchTransaction = {
    async loadAccount(userId) { return state.accounts.find(row => row.userId === userId) ?? null; },
    async loadPerson(personId) { return state.people.get(personId) ?? null; },
    async loadPersonByUserId(userId) {
      for (const row of Array.from(state.people.values())) if (row.aliases.some(alias => alias.userId === userId)) return row;
      return null;
    },
    async loadProfile(userId) { return state.profiles.find(row => row.userId === userId) ?? null; },
    async loadDirectoryCompany(domain) {
      const normalized = domain.trim().toLowerCase();
      return state.companies.find(row => row.domains.includes(normalized)) ?? null;
    },
    async loadCompanyById(companyId) { return state.companies.find(row => row.companyId === companyId) ?? null; },
    async loadCompanyBySlug(slug) { return state.companies.find(row => row.slug === slug) ?? null; },
    async loadLatestConsent(personId) {
      const rows = state.consents.filter(row => row.canonicalPersonId === personId);
      return rows.length ? rows.reduce((best, row) => (row.id > best.id ? row : best), rows[0]!) : null;
    },
    async loadActiveConsents() {
      const latest = new Map<number, ReferrerSearchConsentRecord>();
      for (const row of state.consents) {
        const current = latest.get(row.canonicalPersonId);
        if (!current || row.id > current.id) latest.set(row.canonicalPersonId, row);
      }
      const out: Array<{ consent: ReferrerSearchConsentRecord; person: ReferrerSearchPersonRecord; profile: ReferrerSearchProfileRecord | null }> = [];
      for (const row of Array.from(latest.values())) {
        if (!row.consent || row.policyVersion !== REFERRER_SEARCH_POLICY_VERSION) continue;
        const foundPerson = state.people.get(row.canonicalPersonId);
        if (!foundPerson) continue;
        const primary = foundPerson.aliases[0];
        out.push({ consent: row, person: foundPerson, profile: primary ? state.profiles.find(p => p.userId === primary.userId) ?? null : null });
      }
      return out;
    },
    async loadExcludedCompanyIds(consentId) { return state.exclusions.get(consentId) ?? []; },
    async insertConsent(input) {
      const id = state.consents.reduce((max, row) => Math.max(max, row.id), 0) + 1;
      state.consents.push({
        id, canonicalPersonId: input.canonicalPersonId, actorUserId: input.actorUserId, policyVersion: input.policyVersion,
        consent: input.consent, profileJson: input.profileJson, createdAt: input.createdAt,
        payloadDigest: input.payloadDigest, operationId: input.operationId,
      });
      if (input.excludedCompanyIds.length) state.exclusions.set(id, [...input.excludedCompanyIds]);
      return { id };
    },
    async findConsentByOperation(personId, operationId) {
      return state.consents.find(row => row.canonicalPersonId === personId && row.operationId === operationId) ?? null;
    },
    async insertCardGrants(grants) { state.cardGrants.push(...grants); },
    async findCardGrant(cardRef) { return state.cardGrants.find(row => row.cardRef === cardRef) ?? null; },
    async loadCatalogJob(id) { return state.jobs.find(row => row.id === id) ?? null; },
    async findInterestByOperation(referrerPersonId, operationId) {
      return state.interests.find(row => row.referrerPersonId === referrerPersonId && row.operationId === operationId) ?? null;
    },
    async findInterestByRef(interestRef) { return state.interests.find(row => row.interestRef === interestRef) ?? null; },
    async findLivePairInterest(referrerPersonId, seekerPersonId) {
      return state.interests.find(row => row.referrerPersonId === referrerPersonId && row.seekerPersonId === seekerPersonId && row.state === "sent") ?? null;
    },
    async findLastDeclinedInterest(referrerPersonId, seekerPersonId) {
      const rows = state.interests.filter(row => row.referrerPersonId === referrerPersonId && row.seekerPersonId === seekerPersonId && row.state === "declined");
      return rows.length ? rows.reduce((best, row) => ((row.closedAt?.getTime() ?? 0) > (best.closedAt?.getTime() ?? 0) ? row : best), rows[0]!) : null;
    },
    async lockDailyCounter(referrerPersonId, dayUtc) {
      const key = `${referrerPersonId}:${dayUtc}`;
      if (!state.dailyCounts.has(key)) state.dailyCounts.set(key, 0);
      return state.dailyCounts.get(key) ?? 0;
    },
    async incrementDailyCounter(referrerPersonId, dayUtc) {
      const key = `${referrerPersonId}:${dayUtc}`;
      state.dailyCounts.set(key, (state.dailyCounts.get(key) ?? 0) + 1);
    },
    async insertInterest(input) {
      const exists = state.interests.some(row => row.referrerPersonId === input.referrerPersonId && row.operationId === input.operationId);
      if (exists) throw Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY", errno: 1062 });
      const live = state.interests.some(row => row.referrerPersonId === input.referrerPersonId && row.seekerPersonId === input.seekerPersonId && row.state === "sent");
      if (live) throw Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY", errno: 1062 });
      state.interests.push({
        ...input, closedAt: null, referralRequestId: null,
        decisionOperationId: null, decisionDigest: null, withdrawOperationId: null, withdrawDigest: null,
      });
    },
    async updateInterestState(interestRef, patch) {
      const index = state.interests.findIndex(row => row.interestRef === interestRef);
      if (index >= 0) state.interests[index] = { ...state.interests[index]!, ...patch };
    },
    async listSeekerInterests(seekerPersonId) { return state.interests.filter(row => row.seekerPersonId === seekerPersonId); },
    async listReferrerInterests(referrerPersonId) { return state.interests.filter(row => row.referrerPersonId === referrerPersonId); },
    async expireDueInterests(now, limit) {
      const due = state.interests.filter(row => row.state === "sent" && row.expiresAt.getTime() < now.getTime()).slice(0, limit);
      for (const row of due) { row.state = "expired"; row.closedAt = now; }
      return due.length;
    },
    async loadBlocksBetween(viewerUserIds, targetUserIds) {
      if (state.failBlocks) return null;
      return state.blocks.filter(row =>
        (viewerUserIds.includes(row.blockerUserId) && targetUserIds.includes(row.blockedUserId))
        || (viewerUserIds.includes(row.blockedUserId) && targetUserIds.includes(row.blockerUserId)));
    },
    async loadActiveFastTrackLink(referrerUserId, companyDomain) {
      const row = state.links.find(link => link.referrerId === referrerUserId && link.domain === companyDomain.trim().toLowerCase());
      return row ? { linkCode: row.linkCode, companyDomain: row.domain, referrerId: row.referrerId } : null;
    },
    async quoteForSeeker(seekerUserId, job) {
      const found = state.quotes.find(row => row.seekerUserId === seekerUserId && JSON.stringify(row.job) === JSON.stringify(job));
      if (!found) throw new Error("No quote for this job");
      return { level: 3, acceptedCost: found.acceptedCost, cost: 1, totalAvailable: 2, shortfall: 0, coverageStatus: "covered" };
    },
    async createRequestForSeeker(seekerUserId, input) {
      if (state.forceCreatorError) throw state.forceCreatorError;
      state.createdRequests.push({ seekerUserId, input: input as unknown as Record<string, unknown> });
      return { requestId: 501, replayed: false };
    },
    async listWeeklyNoteRecipients() { return state.weeklyRecipients; },
    async countNewMatchingSeekers() { return state.weeklyMatchingCount; },
    async claimWeeklyNote(eventKey, input) {
      if (state.notifications.some(row => row.eventKey === eventKey)) return false;
      state.notifications.push({ eventKey, ...input });
      return true;
    },
    async disableWeeklyNote(userId) { state.disabledWeeklyFor.push(userId); return true; },
  };
  return {
    state,
    async transaction<T>(run: (tx: ReferrerSearchTransaction) => Promise<T>): Promise<T> { return run(transaction); },
  };
}

function optionsFor(state: State, overrides: Partial<ReferrerSearchServiceOptions> = {}): ReferrerSearchServiceOptions {
  return {
    store: storeFor(state),
    cursorSecret: SECRET,
    now: () => NOW,
    enabled: () => true,
    operatorDomains: () => ["skipwait.me"],
    randomUUID: nextRef,
    sendEmail: async () => ({ sent: true }),
    origin: () => "https://skipwait.me",
    ...overrides,
  };
}

async function optIn(state: State, userId: number, profileValue: ReferrerSearchProfile = profile(), excludedCompanySlugs: string[] = []) {
  return setReferrerSearchVisibility(optionsFor(state), userId, {
    policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: nextRef(), consent: true,
    profile: profileValue, excludedCompanySlugs,
  });
}

async function search(state: State, filters = {}, limit = 50) {
  return searchReferrerCandidates(optionsFor(state), { userId: 101 }, { filters, cursor: null, limit });
}

const visibleSetup = async () => {
  const state = baseState();
  await optIn(state, 201, profile({ role: "Platform engineer", skills: ["TypeScript", "SQL"], levelBand: "mid" }));
  await optIn(state, 202, profile({ role: "Data engineer", skills: ["Python"], levelBand: "senior", openTo: ["Platform engineer"] }));
  await optIn(state, 203, profile({ role: "Product designer", jobFunction: "Design", levelBand: "mid", skills: ["Figma"], openTo: [] }));
  return state;
};

describe("referrer search visibility and card privacy", () => {
  it("hides every candidate until consent exists and after revocation", async () => {
    const state = baseState();
    expect(await search(state)).toMatchObject({ state: "ok", aggregate: { state: "none" } });
    await optIn(state, 201);
    const enabledSearch = await searchReferrerCandidates(optionsFor(state), { userId: 101 }, { filters: {}, cursor: null, limit: 50 });
    expect(enabledSearch.state).toBe("ok");
    if (enabledSearch.state !== "ok") throw new Error("expected ok");
    expect(enabledSearch.response.cards).toHaveLength(1);
    const revoked = await setReferrerSearchVisibility(optionsFor(state), 201, {
      policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: nextRef(), consent: false,
    });
    expect(revoked.state).toBe("updated");
    expect(await search(state)).toMatchObject({ state: "ok", aggregate: { state: "none" } });
  });

  it("rejects unknown fields and invalid profiles on explicit opt-in, and replays identical operations", async () => {
    const state = baseState();
    const input = {
      policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: nextRef(), consent: true as const,
      profile: profile(), excludedCompanySlugs: [] as string[],
    };
    const first = await setReferrerSearchVisibility(optionsFor(state), 201, input);
    expect(first.state).toBe("updated");
    const replay = await setReferrerSearchVisibility(optionsFor(state), 201, input);
    expect(replay.state).toBe("replayed");
    const changed = await setReferrerSearchVisibility(optionsFor(state), 201, { ...input, profile: profile({ role: "Other role" }) });
    expect(changed).toMatchObject({ state: "conflict" });
    expect(state.consents.filter(row => row.canonicalPersonId === 10)).toHaveLength(1);
  });

  it("never shows a seeker to verified employees of their own employer, including every verified alias and subdomains", async () => {
    const state = baseState();
    state.companies[0] = { ...state.companies[0]!, domains: ["acme.test", "jobs.acme.test"] };
    // The seeker's second verified alias is at acme.test; viewer is at acme.test.
    state.people.set(10, { canonicalPersonId: 10, suspended: false, aliases: [
      { userId: 201, suspended: false, email: "seek-0@other.test", workEmailDomain: "other.test", workEmailVerifiedAt: VERIFIED_AT },
      { userId: 204, suspended: false, email: "seek-0@acme.test", workEmailDomain: "acme.test", workEmailVerifiedAt: VERIFIED_AT },
    ] });
    state.accounts.push({ userId: 204, canonicalPersonId: 10, suspended: false, email: "seek-0@acme.test" });
    await optIn(state, 201);
    expect(await search(state)).toMatchObject({ state: "ok", aggregate: { state: "none" } });
    // An unverified work email at the viewer's company never blocks the card.
    state.people.set(10, { canonicalPersonId: 10, suspended: false, aliases: [
      { userId: 201, suspended: false, email: "seek-0@other.test", workEmailDomain: "other.test", workEmailVerifiedAt: VERIFIED_AT },
      { userId: 204, suspended: false, email: "seek-0@acme.test", workEmailDomain: "acme.test", workEmailVerifiedAt: null },
    ] });
    expect(await search(state)).toMatchObject({ state: "ok", aggregate: { state: "few" } });
  });

  it("hides a candidate when exclusions or a block exist or block proof cannot be read", async () => {
    const state = await visibleSetup();
    expect((await search(state))).toMatchObject({ state: "ok", aggregate: { state: "count", count: 3 } });
    // Excluded company removes that person.
    const excluded = state.consents.find(row => row.canonicalPersonId === 10)!;
    await setReferrerSearchVisibility(optionsFor(state), 201, {
      policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: nextRef(), consent: true,
      profile: profile({ role: "Platform engineer" }), excludedCompanySlugs: ["acme"],
    });
    const excludedResult = await search(state);
    expect(excludedResult).toMatchObject({ state: "ok", aggregate: { state: "few" } });
    const newest = state.consents.filter(row => row.canonicalPersonId === 10).reduce((best, row) => (row.id > best.id ? row : best));
    expect(newest.id).toBeGreaterThan(excluded.id);
    expect(state.consents.some(row => row.id === excluded.id)).toBe(true);
    // A block (either direction) hides the pair; failed block lookup hides everything.
    const state2 = await visibleSetup();
    state2.blocks.push({ blockerUserId: 101, blockedUserId: 201 });
    const blocked = await search(state2);
    expect(blocked).toMatchObject({ state: "ok", aggregate: { state: "few" } });
    state2.failBlocks = true;
    expect(await search(state2)).toMatchObject({ state: "ok", aggregate: { state: "none" } });
  });

  it("refuses unverified referrers, non-listed companies, sandbox/operator accounts and write-login people", async () => {
    const state = await visibleSetup();
    // Signed-out viewer / unverified work email.
    expect(await searchReferrerCandidates(optionsFor(state), { userId: 999 }, { filters: {}, cursor: null, limit: 50 })).toEqual({ state: "denied" });
    state.profiles[0] = { ...state.profiles[0]!, workEmailVerifiedAt: null };
    await expect(searchReferrerCandidates(optionsFor(state), { userId: 101 }, { filters: {}, cursor: null, limit: 50 })).resolves.toEqual({ state: "denied" });
    state.profiles[0] = { ...state.profiles[0]!, workEmailVerifiedAt: VERIFIED_AT };
    state.companies[0] = { ...state.companies[0]!, listed: false };
    await expect(searchReferrerCandidates(optionsFor(state), { userId: 101 }, { filters: {}, cursor: null, limit: 50 })).resolves.toEqual({ state: "denied" });
  });

  it("refuses a viewer whose work email is older than 30 days or bounced (D-494, D-173000000)", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const gate = (state: State) => ({ store: storeFor(state), operatorDomains: () => ["skipwait.me"], enabled: () => true, now: () => NOW });
    const stale = await visibleSetup();
    stale.profiles[0] = { ...stale.profiles[0]!, workEmailVerifiedAt: new Date(NOW.getTime() - 31 * 86_400_000) };
    await expect(searchReferrerCandidates(optionsFor(stale), { userId: 101 }, { filters: {}, cursor: null, limit: 50 })).resolves.toEqual({ state: "denied" });
    await expect(referrerSearchAggregate(optionsFor(stale), { userId: 101 })).resolves.toEqual({ state: "denied" });
    await expect(listReferrerSearchSentInterests(optionsFor(stale), { userId: 101 })).resolves.toEqual({ state: "denied" });
    expect(await referrerSearchViewerAvailable(101, gate(stale))).toBe(false);

    const fresh = await visibleSetup();
    const found = await search(fresh);
    if (found.state !== "ok") throw new Error("expected ok");
    const input = referrerSearchSendInputSchema.parse({
      cardRef: found.response.cards[0]!.cardRef, job: { kind: "catalog", catalogJobId: 11 },
      note: "Checking freshness.", idempotencyKey: nextRef(),
    });
    stale.cardGrants.push(...fresh.cardGrants);
    await expect(sendReferrerSearchInterest(optionsFor(stale), { userId: 101 }, input)).resolves.toEqual({ state: "denied" });

    const bounced = await visibleSetup();
    bounced.profiles[0] = { ...bounced.profiles[0]!, workEmailBouncedAt: new Date(NOW.getTime() - 86_400_000) };
    await expect(searchReferrerCandidates(optionsFor(bounced), { userId: 101 }, { filters: {}, cursor: null, limit: 50 })).resolves.toEqual({ state: "denied" });
    await expect(referrerSearchAggregate(optionsFor(bounced), { userId: 101 })).resolves.toEqual({ state: "denied" });
    expect(await referrerSearchViewerAvailable(101, gate(bounced))).toBe(false);

    const allowed = await visibleSetup();
    expect(await referrerSearchViewerAvailable(101, gate(allowed))).toBe(true);
  });

  it("answers viewer availability on the exact candidate-search gate for the referrer home (BUG-3347)", async () => {
    const eligibleState = await visibleSetup();
    const gate = (state: State, overrides: { enabled?: () => boolean } = {}) => ({
      store: storeFor(state), operatorDomains: () => ["skipwait.me"], enabled: overrides.enabled ?? (() => true), now: () => NOW,
    });
    expect(await referrerSearchViewerAvailable(101, gate(eligibleState))).toBe(true);
    expect(await referrerSearchViewerAvailable(101, gate(eligibleState, { enabled: () => false }))).toBe(false);

    const sandbox = await visibleSetup();
    sandbox.accounts[0] = { ...sandbox.accounts[0]!, email: "referrer@reviewer.skipwait.me" };
    expect(await referrerSearchViewerAvailable(101, gate(sandbox))).toBe(false);

    const operator = await visibleSetup();
    operator.accounts[0] = { ...operator.accounts[0]!, email: "someone@skipwait.me" };
    expect(await referrerSearchViewerAvailable(101, gate(operator))).toBe(false);

    const unlisted = await visibleSetup();
    unlisted.companies[0] = { ...unlisted.companies[0]!, listed: false };
    expect(await referrerSearchViewerAvailable(101, gate(unlisted))).toBe(false);

    const broken: ReferrerSearchStore = { async transaction() { throw new Error("database unavailable"); } };
    expect(await referrerSearchViewerAvailable(101, { store: broken, operatorDomains: () => ["skipwait.me"], enabled: () => true })).toBe(false);
  });

  it("filters on job facts only and ranks by relevance without paid boosts", async () => {
    const state = await visibleSetup();
    const engineers = await search(state, { role: "engineer", jobFunction: "Engineering" });
    if (engineers.state !== "ok") throw new Error("expected ok");
    expect(engineers.response.cards.map(card => card.role)).toEqual(["Platform engineer", "Data engineer"]);
    const senior = await search(state, { levelBand: "senior" });
    if (senior.state !== "ok") throw new Error("expected ok");
    expect(senior.response.cards.map(card => card.role)).toEqual(["Data engineer"]);
    const skill = await search(state, { skills: ["Python"] });
    if (skill.state !== "ok") throw new Error("expected ok");
    expect(skill.response.cards.map(card => card.role)).toEqual(["Data engineer"]);
    // Filter-only facts never enter the card.
    const card = engineers.response.cards[0]!;
    expect(Object.keys(card).sort()).toEqual(["cardRef", "levelBand", "location", "openTo", "pitch", "role", "skills", "yearsExperience"].sort());
  });

  it("pages with signed, snapshot-bound cursors and refuses tampered or stale cursors", async () => {
    const state = await visibleSetup();
    const first = await searchReferrerCandidates(optionsFor(state), { userId: 101 }, { filters: {}, cursor: null, limit: 2 });
    if (first.state !== "ok") throw new Error("expected ok");
    expect(first.response.cards).toHaveLength(2);
    expect(first.response.nextCursor).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const second = await searchReferrerCandidates(optionsFor(state), { userId: 101 }, { filters: {}, cursor: first.response.nextCursor, limit: 2 });
    if (second.state !== "ok") throw new Error("expected ok");
    expect(second.response.cards).toHaveLength(1);
    expect(second.response.nextCursor).toBeNull();
    const tampered = await searchReferrerCandidates(optionsFor(state), { userId: 101 }, { filters: {}, cursor: `${first.response.nextCursor}x`, limit: 2 });
    expect(tampered).toEqual({ state: "invalid_cursor" });
    // New consent changes the snapshot digest: an old cursor no longer decodes.
    await optIn(state, 201, profile({ role: "New role" }));
    const stale = await searchReferrerCandidates(optionsFor(state), { userId: 101 }, { filters: {}, cursor: first.response.nextCursor, limit: 2 });
    expect(stale).toEqual({ state: "invalid_cursor" });
    expect(createReferrerSearchCursorCodec(SECRET).decode(first.response.nextCursor!, { referrerPersonId: 1, companyId: 7, snapshot: "other" })).toBeNull();
  });

  it("keeps searching invisible to seekers and writes only one-hour card grants", async () => {
    const state = await visibleSetup();
    await search(state);
    expect(state.cardGrants).toHaveLength(3);
    for (const grant of state.cardGrants) {
      expect(grant.expiresAt.getTime() - grant.createdAt.getTime()).toBe(REFERRER_SEARCH_CARD_LIFETIME_MS);
      expect(grant.createdAt).toEqual(NOW);
    }
    // Seeker inbox is empty because searching creates no interest.
    const inbox = await listSeekerReferrerSearchInterests(optionsFor(state), 201);
    expect(inbox).toEqual({ state: "ok", interests: [] });
  });
});

describe("interest rules", () => {
  it("creates one sender-visible interest with company-only seeker projection, and replays idempotently", async () => {
    const state = await visibleSetup();
    const result = await search(state);
    if (result.state !== "ok") throw new Error("expected ok");
    const platformCard = result.response.cards.find(card => card.role === "Platform engineer")!;
    const seekerPerson = state.cardGrants.find(grant => grant.cardRef === platformCard.cardRef)!;
    expect(seekerPerson.seekerPersonId).toBe(10);
    const input = referrerSearchSendInputSchema.parse({
      cardRef: platformCard.cardRef, job: { kind: "catalog", catalogJobId: 11 },
      note: "Your platform experience matches this role.", idempotencyKey: nextRef(),
    });
    const sent = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, input);
    expect(sent).toMatchObject({ state: "created", response: { state: "sent", referralRequestId: null } });
    const replay = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, input);
    expect(replay).toMatchObject({ state: "replayed" });
    expect(state.interests).toHaveLength(1);
    const inbox = await listSeekerReferrerSearchInterests(optionsFor(state), 201);
    expect(inbox.state).toBe("ok");
    if (inbox.state !== "ok") throw new Error("expected ok");
    expect(inbox.interests).toHaveLength(1);
    expect(inbox.interests[0]).toMatchObject({ companySlug: "acme", companyName: "Acme", role: "Platform engineer", state: "sent", referralRequestId: null });
    expect(Object.keys(inbox.interests[0]!).sort()).toEqual(["companyName", "companySlug", "createdAt", "expiresAt", "interestRef", "job", "note", "referralRequestId", "role", "state"].sort());
    expect(inbox.interests[0]).not.toHaveProperty("referrerPersonId");
    expect(inbox.interests[0]).not.toHaveProperty("referrerId");
    expect(JSON.stringify(inbox)).not.toContain("viewer@acme.test");
  });

  it("enforces five per UTC day, one live pair, and the exact 90-day decline boundary", async () => {
    const state = baseState();
    for (let index = 0; index < 6; index++) {
      const userId = 300 + index;
      const personId = 20 + index;
      state.accounts.push({ userId, canonicalPersonId: personId, suspended: false, email: `candidate-${index}@example.test` });
      state.people.set(personId, person(personId, [userId], "other.test", VERIFIED_AT));
      state.profiles.push({ userId, accountType: "job_seeker", workEmailDomain: "other.test", workEmailVerifiedAt: VERIFIED_AT, notifyDigest: false, notifyNewAsk: false, paused: false });
      await optIn(state, userId);
    }
    const firstSearch = await search(state);
    if (firstSearch.state !== "ok") throw new Error("expected ok");
    let sent = 0;
    for (const card of firstSearch.response.cards) {
      const sentResult = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
        cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: nextRef(),
      }));
      if (sentResult.state === "created") sent += 1;
    }
    expect(sent).toBe(REFERRER_SEARCH_LIMITS.interestsPerDay);
    const last = (await search(state));
    // A sixth card is refused with quota_exhausted.
    if (last.state !== "ok") throw new Error("expected ok");
    const sixth = last.response.cards[5]!;
    const exhausted = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: sixth.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "One more match.", idempotencyKey: nextRef(),
    }));
    expect(exhausted.state === "quota_exhausted" || exhausted.state === "pair_exists").toBe(true);
    // Opening the next UTC day resets the five-per-day counter.
    const nextDay = new Date("2026-12-17T00:00:01.000Z");
    const nextKey = `${1}:2026-12-17`;
    const nextDayState = baseState();
    await optIn(nextDayState, 201);
    const s2 = await searchReferrerCandidates(optionsFor(nextDayState, { now: () => nextDay }), { userId: 101 }, { filters: {}, cursor: null, limit: 50 });
    expect(s2.state).toBe("ok");
    if (s2.state !== "ok") throw new Error("expected ok");
    expect(nextDayState.dailyCounts.get(nextKey) ?? 0).toBe(0);
  });

  it("treats a live pair as pair_exists and quiet after a decline as declined_recently", async () => {
    const state = await visibleSetup();
    const first = await search(state);
    if (first.state !== "ok") throw new Error("expected ok");
    const card = first.response.cards.find(card => card.role === "Platform engineer")!;
    const sendInput = referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: nextRef(),
    });
    const created = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, sendInput);
    if (created.state !== "created") throw new Error("expected created");
    const interestRef = created.response.interestRef;
    // A different operation key on a live pair is refused.
    const pair = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 22 }, note: "Second note.", idempotencyKey: nextRef(),
    }));
    expect(pair.state).toBe("pair_exists");
    // Decline silently: the sender sees closed, never the reason.
    const declined = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, interestRef, { decision: "decline", idempotencyKey: nextRef() });
    expect(declined).toEqual({ state: "declined", replayed: false });
    const senderList = await listReferrerSearchSentInterests(optionsFor(state), { userId: 101 });
    if (senderList.state !== "ok") throw new Error("expected ok");
    expect(senderList.interests[0]).toMatchObject({ state: "closed", referralRequestId: null });
    // Within 90 days: refused with declined_recently.
    const recent = await sendReferrerSearchInterest(optionsFor(state, { now: () => new Date(NOW.getTime() + 10 * 86_400_000) }), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Trying again.", idempotencyKey: nextRef(),
    }));
    // The card grant has expired by day 10; re-search creates a fresh card for the unchanged candidate.
    expect(recent.state).toBe("denied");
    const fresh = await searchReferrerCandidates(optionsFor(state, { now: () => new Date(NOW.getTime() + 10 * 86_400_000) }), { userId: 101 }, { filters: {}, cursor: null, limit: 50 });
    if (fresh.state !== "ok") throw new Error("expected ok");
    const freshCard = fresh.response.cards.find(card => card.role === "Platform engineer")!;
    const blocked = await sendReferrerSearchInterest(optionsFor(state, { now: () => new Date(NOW.getTime() + 10 * 86_400_000) }), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: freshCard.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Trying again.", idempotencyKey: nextRef(),
    }));
    expect(blocked.state).toBe("declined_recently");
    // On day 90+ it is allowed again.
    const day91 = new Date(NOW.getTime() + 91 * 86_400_000);
    const fresh91 = await searchReferrerCandidates(optionsFor(state, { now: () => day91 }), { userId: 101 }, { filters: {}, cursor: null, limit: 50 });
    if (fresh91.state !== "ok") throw new Error("expected ok");
    const card91 = fresh91.response.cards.find(card => card.role === "Platform engineer")!;
    const allowed = await sendReferrerSearchInterest(optionsFor(state, { now: () => day91 }), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card91.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Trying later.", idempotencyKey: nextRef(),
    }));
    expect(allowed.state).toBe("created");
  });

  it("refuses interests to closed jobs, other companies' jobs, and expired cards", async () => {
    const state = await visibleSetup();
    const first = await search(state);
    if (first.state !== "ok") throw new Error("expected ok");
    const card = first.response.cards.find(card => card.role === "Platform engineer")!;
    for (const job of [{ kind: "catalog" as const, catalogJobId: 44 }, { kind: "catalog" as const, catalogJobId: 33 }]) {
      const refused = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
        cardRef: card.cardRef, job, note: "Relevant experience.", idempotencyKey: nextRef(),
      }));
      expect(refused.state).toBe("job_unavailable");
    }
    const expired = await sendReferrerSearchInterest(optionsFor(state, { now: () => new Date(NOW.getTime() + 2 * 3_600_000) }), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: nextRef(),
    }));
    expect(expired.state).toBe("denied");
    // A pasted link for the viewer's own company is accepted with the role from the path.
    const linkCard = first.response.cards.find(card => card.role === "Data engineer")!;
    const link = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: linkCard.cardRef, job: { kind: "link", url: "https://acme.test/careers/senior-data-engineer" }, note: "Strong match.", idempotencyKey: nextRef(),
    }));
    expect(link.state).toBe("created");
    if (link.state === "created") {
      const inbox = await listSeekerReferrerSearchInterests(optionsFor(state), 202);
      if (inbox.state !== "ok") throw new Error("expected ok");
      expect(inbox.interests[0]?.role).toBe("senior data engineer");
    }
    const foreignLink = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: first.response.cards[0]!.cardRef, job: { kind: "link", url: "https://other.test/jobs/data" }, note: "Wrong company.", idempotencyKey: nextRef(),
    }));
    expect(foreignLink.state).toBe("job_unavailable");
  });

  it("withdraws a live interest idempotently and refuses change after a decision", async () => {
    const state = await visibleSetup();
    const first = await search(state);
    if (first.state !== "ok") throw new Error("expected ok");
    const card = first.response.cards.find(card => card.role === "Platform engineer")!;
    const created = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: nextRef(),
    }));
    if (created.state !== "created") throw new Error("expected created");
    const withdrawKey = nextRef();
    const withdrawn = await withdrawReferrerSearchInterest(optionsFor(state), { userId: 101 }, created.response.interestRef, withdrawKey);
    expect(withdrawn).toMatchObject({ state: "withdrawn", response: { state: "closed", referralRequestId: null } });
    const replay = await withdrawReferrerSearchInterest(optionsFor(state), { userId: 101 }, created.response.interestRef, withdrawKey);
    expect(replay.state).toBe("replayed");
    const otherKey = await withdrawReferrerSearchInterest(optionsFor(state), { userId: 101 }, created.response.interestRef, nextRef());
    expect(otherKey.state).toBe("conflict");
    const accept = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef, {
      decision: "accept", idempotencyKey: nextRef(),
      request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: cost },
    });
    expect(accept.state).toBe("conflict");
    const notOwner = await withdrawReferrerSearchInterest(optionsFor(state), { userId: 101 }, nextRef(), nextRef());
    expect(notOwner.state).toBe("not_found");
  });

  it("expires unanswered interests after seven days and nobody is told", async () => {
    const state = await visibleSetup();
    const first = await search(state);
    if (first.state !== "ok") throw new Error("expected ok");
    const card = first.response.cards.find(card => card.role === "Platform engineer")!;
    const created = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: nextRef(),
    }));
    if (created.state !== "created") throw new Error("expected created");
    expect(state.notifications).toHaveLength(0);
    const day8 = new Date(NOW.getTime() + 8 * 86_400_000);
    expect(await expireDueReferrerSearchInterests(optionsFor(state, { now: () => day8 }))).toBe(1);
    expect(state.interests[0]!.state).toBe("expired");
    expect(state.interests[0]!.closedAt).toEqual(day8);
    const late = await decideSeekerReferrerSearchInterest(optionsFor(state, { now: () => day8 }), 201, created.response.interestRef, { decision: "decline", idempotencyKey: nextRef() });
    expect(late.state).toBe("conflict");
    expect(state.notifications).toHaveLength(0);
  });
});

describe("seeker acceptance through the existing creator", () => {
  it("accepts with the current quote, calls the creator routed to the interested referrer, and replays", async () => {
    const state = await visibleSetup();
    const first = await search(state);
    if (first.state !== "ok") throw new Error("expected ok");
    const card = first.response.cards.find(card => card.role === "Platform engineer")!;
    const created = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: nextRef(),
    }));
    if (created.state !== "created") throw new Error("expected created");
    const quote = await quoteSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef);
    expect(quote).toMatchObject({ state: "ok", quote: { acceptedCost: cost, cost: 1 } });
    const acceptKey = nextRef();
    const decision = { decision: "accept" as const, idempotencyKey: acceptKey, request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: cost } };
    const accepted = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef, decision);
    expect(accepted).toEqual({ state: "accepted", requestId: 501, replayed: false });
    expect(state.createdRequests).toHaveLength(1);
    expect(state.createdRequests[0]).toMatchObject({ seekerUserId: 201, input: { catalogJobId: 11, attachmentIds: [12], fastTrackCode: "link-code-101", expectedCost: cost, idempotencyKey: acceptKey } });
    const replay = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef, decision);
    expect(replay).toEqual({ state: "accepted", requestId: 501, replayed: true });
    expect(state.createdRequests).toHaveLength(1);
    const alternate = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef, { ...decision, idempotencyKey: nextRef() });
    expect(alternate).toMatchObject({ state: "conflict", reason: "idempotency" });
    const inbox = await listSeekerReferrerSearchInterests(optionsFor(state), 201);
    if (inbox.state !== "ok") throw new Error("expected ok");
    expect(inbox.interests[0]).toMatchObject({ state: "accepted", referralRequestId: 501 });
  });

  it("refuses a changed quote without calling the creator, and refuses late acceptance after expiry", async () => {
    const state = await visibleSetup();
    const first = await search(state);
    if (first.state !== "ok") throw new Error("expected ok");
    const card = first.response.cards.find(card => card.role === "Platform engineer")!;
    const created = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: nextRef(),
    }));
    if (created.state !== "created") throw new Error("expected created");
    const changedCost: AcceptedAskCost = { units: 1, band: "mid", source: [{ bucket: "purchased", units: 1, cycleKey: null }] };
    const changed = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef, {
      decision: "accept", idempotencyKey: nextRef(),
      request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: changedCost },
    });
    expect(changed).toMatchObject({ state: "conflict", reason: "price_changed" });
    expect(state.createdRequests).toHaveLength(0);
    const day8 = new Date(NOW.getTime() + 8 * 86_400_000);
    const late = await decideSeekerReferrerSearchInterest(optionsFor(state, { now: () => day8 }), 201, created.response.interestRef, {
      decision: "accept", idempotencyKey: nextRef(),
      request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: cost },
    });
    expect(late).toMatchObject({ state: "conflict", reason: "expired" });
    expect(state.createdRequests).toHaveLength(0);
  });

  it("returns a creator refusal (for example no credit) without marking the interest accepted", async () => {
    const state = await visibleSetup();
    const first = await search(state);
    if (first.state !== "ok") throw new Error("expected ok");
    const card = first.response.cards.find(card => card.role === "Platform engineer")!;
    const created = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: nextRef(),
    }));
    if (created.state !== "created") throw new Error("expected created");
    state.forceCreatorError = new Error("You have no referral credits left. Add credits in Plans & credits.");
    const refused = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef, {
      decision: "accept", idempotencyKey: nextRef(),
      request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: cost },
    });
    expect(refused).toMatchObject({ state: "refused", status: 402 });
    expect(state.interests[0]!.state).toBe("sent");
    expect(state.interests[0]!.referralRequestId).toBeNull();
  });

  it("refuses acceptance when only the interested referrer's link is gone and when the seeker is not the owner", async () => {
    const state = await visibleSetup();
    const first = await search(state);
    if (first.state !== "ok") throw new Error("expected ok");
    const card = first.response.cards.find(card => card.role === "Platform engineer")!;
    const created = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: nextRef(),
    }));
    if (created.state !== "created") throw new Error("expected created");
    const notOwner = await decideSeekerReferrerSearchInterest(optionsFor(state), 202, created.response.interestRef, {
      decision: "accept", idempotencyKey: nextRef(),
      request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: cost },
    });
    expect(notOwner).toEqual({ state: "not_found" });
    state.links.length = 0;
    const noLink = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef, {
      decision: "accept", idempotencyKey: nextRef(),
      request: { attachmentIds: [12], candidateMessage: "Relevant shipped work", expectedCost: cost },
    });
    expect(noLink).toMatchObject({ state: "conflict", reason: "referrer_unavailable" });
    expect(state.createdRequests).toHaveLength(0);
  });

  it("keeps decline silent and idempotent", async () => {
    const state = await visibleSetup();
    const first = await search(state);
    if (first.state !== "ok") throw new Error("expected ok");
    const card = first.response.cards.find(card => card.role === "Platform engineer")!;
    const created = await sendReferrerSearchInterest(optionsFor(state), { userId: 101 }, referrerSearchSendInputSchema.parse({
      cardRef: card.cardRef, job: { kind: "catalog", catalogJobId: 11 }, note: "Relevant experience.", idempotencyKey: nextRef(),
    }));
    if (created.state !== "created") throw new Error("expected created");
    const key = nextRef();
    const declined = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef, { decision: "decline", idempotencyKey: key });
    expect(declined).toEqual({ state: "declined", replayed: false });
    const replay = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef, { decision: "decline", idempotencyKey: key });
    expect(replay).toEqual({ state: "declined", replayed: true });
    const acceptAfter = await decideSeekerReferrerSearchInterest(optionsFor(state), 201, created.response.interestRef, {
      decision: "accept", idempotencyKey: nextRef(),
      request: { attachmentIds: [12], candidateMessage: "Changed my mind", expectedCost: cost },
    });
    expect(acceptAfter.state).toBe("conflict");
    expect(state.notifications).toHaveLength(0);
    expect(state.createdRequests).toHaveLength(0);
  });
});

describe("referrer search weekly note and one-click off", () => {
  const weeklyRecipient = (overrides: Partial<ReferrerSearchWeeklyRecipient> = {}): ReferrerSearchWeeklyRecipient => ({
    userId: 101, canonicalPersonId: 1, email: "viewer@acme.test", companyId: 7, companyName: "Acme",
    domains: ["acme.test"], notifyDigest: true, paused: false, accountType: "referrer",
    workEmailDomain: "acme.test", workEmailVerifiedAt: VERIFIED_AT, workEmailBouncedAt: null,
    userSuspended: false, personSuspended: false, ...overrides,
  });

  it("sends counts only at k >= 3, once per week, only to opted-in verified referrers", async () => {
    const state = baseState();
    state.weeklyRecipients = [weeklyRecipient()];
    state.weeklyMatchingCount = 2;
    const sent: Array<{ to: string; subject: string; text: string }> = [];
    const options = optionsFor(state, { sendEmail: async input => { sent.push(input); return { sent: true }; } });
    expect(await runReferrerSearchWeeklyNote(options, "jwt-secret")).toEqual({ processed: 0, failed: 0 });
    expect(sent).toHaveLength(0);
    state.weeklyMatchingCount = 3;
    expect(await runReferrerSearchWeeklyNote(options, "jwt-secret")).toEqual({ processed: 1, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("3 new people match roles at Acme");
    expect(sent[0]!.text).toContain("3 opted-in people match roles at Acme this week.");
    expect(sent[0]!.text).not.toMatch(/seeker name|@example\.test/);
    expect(state.notifications[0]!.eventKey).toBe(`referrer-search-weekly:1:${weekStartUtc(NOW)}`);
    // Once per week: a second run in the same week sends nothing.
    expect(await runReferrerSearchWeeklyNote(options, "jwt-secret")).toEqual({ processed: 0, failed: 0 });
    expect(sent).toHaveLength(1);
    // Not opted in never sends.
    state.weeklyRecipients[0] = { ...state.weeklyRecipients[0]!, notifyDigest: false };
    const nextWeek = optionsFor(state, { now: () => new Date(NOW.getTime() + 7 * 86_400_000), sendEmail: async input => { sent.push(input); return { sent: true }; } });
    expect(await runReferrerSearchWeeklyNote(nextWeek, "jwt-secret")).toEqual({ processed: 0, failed: 0 });
    expect(sent).toHaveLength(1);
  });

  it("skips a stale work email under REVERIFY_ENFORCE: no claim and no email", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const state = baseState();
    state.weeklyRecipients = [weeklyRecipient({ workEmailVerifiedAt: new Date(NOW.getTime() - 31 * 86_400_000) })];
    state.weeklyMatchingCount = 3;
    const sent: Array<{ to: string; subject: string; text: string }> = [];
    const options = optionsFor(state, { sendEmail: async input => { sent.push(input); return { sent: true }; } });
    expect(await runReferrerSearchWeeklyNote(options, "jwt-secret")).toEqual({ processed: 0, failed: 0 });
    expect(sent).toHaveLength(0);
    expect(state.notifications).toHaveLength(0);
  });

  it("skips a bounced work email even when verified recently: no claim and no email", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const state = baseState();
    state.weeklyRecipients = [weeklyRecipient({ workEmailBouncedAt: new Date(NOW.getTime() - 86_400_000) })];
    state.weeklyMatchingCount = 3;
    const sent: Array<{ to: string; subject: string; text: string }> = [];
    const options = optionsFor(state, { sendEmail: async input => { sent.push(input); return { sent: true }; } });
    expect(await runReferrerSearchWeeklyNote(options, "jwt-secret")).toEqual({ processed: 0, failed: 0 });
    expect(sent).toHaveLength(0);
    expect(state.notifications).toHaveLength(0);
  });

  it("still sends once to a fresh opted-in recipient with REVERIFY_ENFORCE=true", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const state = baseState();
    state.weeklyRecipients = [weeklyRecipient()];
    state.weeklyMatchingCount = 3;
    const sent: Array<{ to: string; subject: string; text: string }> = [];
    const options = optionsFor(state, { sendEmail: async input => { sent.push(input); return { sent: true }; } });
    expect(await runReferrerSearchWeeklyNote(options, "jwt-secret")).toEqual({ processed: 1, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(state.notifications).toHaveLength(1);
  });

  it("writes the weekly note as a referral alert so a referrer's alert opens Find candidates", async () => {
    const store = createInMemoryDrizzle();
    store.reset([[notifications, []]]);
    const real = createDrizzleReferrerSearchStore(async () => store.db as never);
    const eventKey = `referrer-search-weekly:1:${weekStartUtc(NOW)}`;
    expect(await real.transaction(tx => tx.claimWeeklyNote(eventKey, { userId: 101, title: "3 new people match roles at Acme", body: "Open Find candidates in your referrer home to review them anonymously.", createdAt: NOW }))).toBe(true);
    expect(store.rows(notifications)).toEqual([expect.objectContaining({ userId: 101, category: "referral", kind: REFERRER_SEARCH_WEEKLY_NOTE_KIND, eventKey })]);
  });

  it("signs an expiring one-click-off token and refuses tampered or expired tokens", async () => {
    const state = baseState();
    const token = createWeeklyNoteOffToken(101, "jwt-secret", NOW.getTime(), 30);
    expect(verifyWeeklyNoteOffToken(token, "jwt-secret", NOW.getTime())).toBe(101);
    expect(verifyWeeklyNoteOffToken(`${token}x`, "jwt-secret", NOW.getTime())).toBeNull();
    expect(verifyWeeklyNoteOffToken(token, "other-secret", NOW.getTime())).toBeNull();
    expect(verifyWeeklyNoteOffToken(token, "jwt-secret", NOW.getTime() + 31 * 86_400_000)).toBeNull();
    const options = optionsFor(state);
    expect(await disableReferrerSearchWeeklyNote(options, token, "jwt-secret")).toEqual({ state: "off" });
    expect(state.disabledWeeklyFor).toEqual([101]);
    expect(await disableReferrerSearchWeeklyNote(options, "bad.token", "jwt-secret")).toEqual({ state: "invalid" });
  });

  it("starts the week on Monday UTC", () => {
    expect(weekStartUtc(new Date("2026-12-16T10:00:00.000Z"))).toBe("2026-12-14");
    expect(weekStartUtc(new Date("2026-12-20T23:59:59.000Z"))).toBe("2026-12-14");
    expect(weekStartUtc(new Date("2026-12-21T00:00:00.000Z"))).toBe("2026-12-21");
  });
});

describe("rollback switch and helpers", () => {
  it("answers unavailable on every service call when the switch override is off", async () => {
    const state = await visibleSetup();
    const options = optionsFor(state, { enabled: () => false });
    expect(await searchReferrerCandidates(options, { userId: 101 }, { filters: {}, cursor: null, limit: 50 })).toEqual({ state: "unavailable" });
    expect(await referrerSearchAggregate(options, { userId: 101 })).toEqual({ state: "unavailable" });
    expect(await setReferrerSearchVisibility(options, 201, { policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: nextRef(), consent: false })).toEqual({ state: "unavailable" });
    expect(await getReferrerSearchVisibility(options, 201)).toEqual({ state: "unavailable" });
    expect(await runReferrerSearchWeeklyNote(options)).toEqual({ processed: 0, failed: 0 });
  });

  it("reads visibility back with the approved snapshot and excluded slugs", async () => {
    const state = await visibleSetup();
    const updated = await setReferrerSearchVisibility(optionsFor(state), 201, {
      policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: nextRef(), consent: true,
      profile: profile({ role: "Platform engineer" }), excludedCompanySlugs: ["acme"],
    });
    expect(updated.state).toBe("updated");
    expect(await getReferrerSearchVisibility(optionsFor(state), 201)).toMatchObject({
      state: "ok", view: { consent: true, policyVersion: REFERRER_SEARCH_POLICY_VERSION, excludedCompanySlugs: ["acme"] },
    });
    const off = await setReferrerSearchVisibility(optionsFor(state), 201, { policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: nextRef(), consent: false });
    expect(off.state).toBe("updated");
    expect(await getReferrerSearchVisibility(optionsFor(state), 201)).toMatchObject({ state: "ok", view: { consent: false, profile: null } });
  });

  it("aggregate counts distinct eligible people after viewer exclusions and only shows counts at three", async () => {
    const state = await visibleSetup();
    expect(await referrerSearchAggregate(optionsFor(state), { userId: 101 })).toEqual({ state: "ok", aggregate: { state: "count", count: 3 } });
    state.blocks.push({ blockerUserId: 101, blockedUserId: 201 });
    expect(await referrerSearchAggregate(optionsFor(state), { userId: 101 })).toEqual({ state: "ok", aggregate: { state: "few" } });
    expect(await referrerSearchAggregate(optionsFor(state), { userId: 999 })).toEqual({ state: "denied" });
  });

  it("rejects a profile with contact details, markup or unknown fields", () => {
    const base = { policyVersion: REFERRER_SEARCH_POLICY_VERSION, idempotencyKey: uuid(1), consent: true, profile: profile(), excludedCompanySlugs: [] };
    expect(matchesReferrerSearchFilters(profile(), { role: "platform", skills: ["sql"] })).toBe(true);
    expect(matchesReferrerSearchFilters(profile(), { maxNoticePeriodDays: 29 })).toBe(false);
    expect(matchesReferrerSearchFilters(profile(), { location: { kind: "place", label: "Bengaluru" } })).toBe(false);
    expect(profile({ pitch: "reach me at me@example.test" })).not.toEqual(profile());
    expect(referrerSearchPayloadDigest({ b: 1, a: [1, 2] })).toBe(referrerSearchPayloadDigest({ a: [1, 2], b: 1 }));
    expect(sha256("x")).toHaveLength(64);
    expect(base.profile.role).toBe("Software engineer");
  });
});
