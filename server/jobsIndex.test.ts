import { describe, expect, it, vi } from "vitest";
import { DrizzleQueryError } from "drizzle-orm";
import { companies, companyDomains, companyJobSources, operationalActivityLogs } from "../drizzle/schema";
import {
  boardProof,
  createBoardProof,
  recordedSeedBoard,
  createDrizzleJobsIndexStore,
  createJobsIndex,
  type JobsIndexLookupResult,
  type JobsIndexRegistration,
  type JobsIndexStore,
} from "./jobsIndex";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import type { BoardIo } from "./discoveredJobBoards";
import type { GuardedFetchResult, GuardedTextResult } from "./jobSources/fetch";
import { BOARD_DISCOVERY_ENABLED } from "../shared/boardDiscovery";
import {
  JOBS_INDEX_COMPANY_ADDED_ACTION,
  JOBS_INDEX_SOURCE_ADDED_ACTION,
  type JobsIndexCandidate,
} from "../shared/jobsIndex";

const company: JobsIndexCandidate = { name: "Acme", domain: "acme.com" };
const boardUrl = "https://job-boards.greenhouse.io/acme";
const NOW = new Date("2026-12-02T12:00:00.000Z");

/** Atomic per call, like the MySQL store's unique keys: a board and a domain are registered at most once. */
function memoryStore() {
  const companiesByDomain = new Map<string, JobsIndexCandidate>();
  const sources = new Map<string, JobsIndexRegistration>();
  const store: JobsIndexStore = {
    async registerSource(input) {
      await Promise.resolve();
      const key = `${input.source.provider}:${input.source.boardToken}`;
      const existing = sources.get(key);
      if (existing) return existing.company.domain === input.company.domain ? "already_indexed" : "conflict";
      companiesByDomain.set(input.company.domain, input.company);
      sources.set(key, input);
      return "added";
    },
  };
  return { store, companies: companiesByDomain, sources };
}

const listed: JobsIndexLookupResult = { state: "listed", source: { provider: "greenhouse", boardUrl }, name: "Acme", proof: "domain" };

describe("verified worldwide jobs-index admission", () => {
  it("registers the proven employer and source once; a replay is idempotent", async () => {
    const memory = memoryStore();
    const lookup = vi.fn(async () => listed);
    const index = createJobsIndex({ store: memory.store, lookup });

    expect(await index.indexCandidate(company, NOW)).toEqual({ status: "added" });
    expect(await index.indexCandidate(company, NOW)).toEqual({ status: "already_indexed" });
    expect(memory.companies.size).toBe(1);
    expect(memory.sources.size).toBe(1);
    expect([...memory.sources.values()][0]).toMatchObject({
      company,
      source: { provider: "greenhouse", boardToken: "acme", evidenceUrl: `${boardUrl}#skipwait-jobs-index-proof-v1` },
      now: NOW,
    });
  });

  it("adds a company once when the same proof is replayed concurrently", async () => {
    const memory = memoryStore();
    const index = createJobsIndex({ store: memory.store, lookup: async () => listed });
    const results = await Promise.all(Array.from({ length: 5 }, () => index.indexCandidate(company, NOW)));
    expect(results.filter(result => result.status === "added")).toHaveLength(1);
    expect(results.filter(result => result.status === "already_indexed")).toHaveLength(4);
    expect(memory.sources.size).toBe(1);
  });

  it.each([
    { state: "none" as const, expected: "not_proven" },
    { state: "degraded" as const, expected: "unavailable" },
  ])("does not admit a board when lookup is $state", async ({ state, expected }) => {
    const memory = memoryStore();
    const lookup = vi.fn(async (): Promise<JobsIndexLookupResult> => ({ state, source: null }));
    const index = createJobsIndex({ store: memory.store, lookup });

    expect(await index.indexCandidate(company, NOW)).toEqual({ status: expected });
    expect(memory.companies.size).toBe(0);
    expect(memory.sources.size).toBe(0);
  });

  it("refuses a lookup result whose board URL does not match the declared provider", async () => {
    const memory = memoryStore();
    for (const url of ["https://evil.example/acme", "https://jobs.lever.co/acme", "https://job-boards.greenhouse.io/acme/jobs/1", "https://job-boards.greenhouse.io/acme?x=1"]) {
      const lookup = vi.fn(async (): Promise<JobsIndexLookupResult> => ({ ...listed, source: { provider: "greenhouse", boardUrl: url } }));
      const index = createJobsIndex({ store: memory.store, lookup });
      expect(await index.indexCandidate(company, NOW)).toEqual({ status: "not_proven" });
    }
    expect(memory.companies.size).toBe(0);
    expect(memory.sources.size).toBe(0);
  });

  it("rejects malformed identity before any board lookup or persistence", async () => {
    const memory = memoryStore();
    const lookup = vi.fn(async () => listed);
    const index = createJobsIndex({ store: memory.store, lookup });

    for (const input of [{ ...company, query: "Acme hiring" }, { ...company, userId: 7 }, { ...company, domain: "acme.invalid" }, { name: "", domain: "acme.com" }, null]) {
      expect(await index.indexCandidate(input, NOW)).toEqual({ status: "not_proven" });
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(memory.sources.size).toBe(0);
  });

  it("needs an on-domain proof for a name it does not trust, and stores the board's own name", async () => {
    const memory = memoryStore();
    const nameOnly = createJobsIndex({ store: memory.store, lookup: async () => ({ ...listed, proof: "name" }) });
    expect(await nameOnly.indexCandidate({ name: "acme", domain: "acme.com" }, NOW, { origin: "suggestion" })).toEqual({ status: "not_proven" });
    const nameless = createJobsIndex({ store: memory.store, lookup: async () => ({ ...listed, name: undefined }) });
    expect(await nameless.indexCandidate({ name: "acme", domain: "acme.com" }, NOW, { origin: "reach" })).toEqual({ status: "not_proven" });
    expect(memory.sources.size).toBe(0);

    const onDomain = createJobsIndex({ store: memory.store, lookup: async () => ({ ...listed, name: "  Acme   Robotics " }) });
    expect(await onDomain.indexCandidate({ name: "typed by a seeker", domain: "acme.com" }, NOW, { origin: "suggestion" })).toEqual({ status: "added" });
    expect([...memory.sources.values()][0]).toMatchObject({ company: { name: "Acme Robotics", domain: "acme.com" }, origin: "suggestion" });
  });

  it("applies the full D-424 (3) rule, name arm included, to a trusted directory or seed name", async () => {
    const memory = memoryStore();
    const lookup = vi.fn(async (): Promise<JobsIndexLookupResult> => ({ ...listed, name: "Acme, Inc.", proof: "name" }));
    const index = createJobsIndex({ store: memory.store, lookup });
    expect(await index.indexCandidate(company, NOW, { origin: "directory", nameTrusted: true })).toEqual({ status: "added" });
    expect(lookup).toHaveBeenCalledWith(company, { nameTrusted: true });
    expect([...memory.sources.values()][0]).toMatchObject({ company, origin: "directory" });
  });

  it("hands the run's ladder cap to the store with the registration", async () => {
    const registerSource = vi.fn(async (_input: JobsIndexRegistration) => "added" as const);
    const index = createJobsIndex({ store: { registerSource }, lookup: async () => listed });
    await index.indexCandidate(company, NOW, { nameTrusted: true, dailyLimit: 1000 });
    await index.indexCandidate(company, NOW, { nameTrusted: true });
    expect(registerSource.mock.calls.map(([input]) => input.dailyLimit)).toEqual([1000, undefined]);
  });

  it("passes through a store's refusal and surfaces a store failure", async () => {
    const refusing: JobsIndexStore = { registerSource: async () => "hidden" };
    expect(await createJobsIndex({ store: refusing, lookup: async () => listed }).indexCandidate(company, NOW)).toEqual({ status: "hidden" });
    const broken: JobsIndexStore = { registerSource: async () => { throw new Error("db down"); } };
    await expect(createJobsIndex({ store: broken, lookup: async () => listed }).indexCandidate(company, NOW)).rejects.toThrow("db down");
  });
});

describe("D-424 (3) board proof", () => {
  const evidence = (over: Partial<{ name: string; website: string; jobHosts: string[] }> = {}) => ({ jobHosts: ["job-boards.greenhouse.io"], ...over });

  it("tells an on-domain proof from a name-under-domain-label proof, and refuses a namesake", () => {
    expect(boardProof(evidence({ website: "https://www.acme.com/about" }), "anything", company)).toBe("domain");
    expect(boardProof(evidence({ jobHosts: ["careers.acme.com"] }), "acme-jobs", company)).toBe("domain");
    expect(boardProof(evidence({ name: "Acme Inc." }), "acme", company)).toBe("name");
    // Same name, another slug: a namesake board is never the company's.
    expect(boardProof(evidence({ name: "Acme" }), "acmecorp", company)).toBeNull();
    // Right slug, another company's name or website.
    expect(boardProof(evidence({ name: "Acme Bricks" }), "acme", company)).toBeNull();
    expect(boardProof(evidence({ website: "https://acme.co.uk", name: "Acme" }), "acmeuk", company)).toBeNull();
  });

  type Reply = { json?: GuardedFetchResult; text?: GuardedTextResult };
  function fakeIo(replies: Record<string, Reply | (() => Promise<GuardedFetchResult>)>) {
    const urls: string[] = [];
    const notFound: GuardedFetchResult = { ok: false, reason: "http_error", status: 404 };
    const io: BoardIo = {
      async json(url) {
        urls.push(url);
        const reply = replies[url];
        if (typeof reply === "function") return reply();
        return reply?.json ?? notFound;
      },
      async text(url) {
        urls.push(url);
        const reply = replies[url];
        return typeof reply === "function" ? { ok: false, reason: "network_error" } : reply?.text ?? { ok: false, reason: "http_error", status: 404 };
      },
      leverPace: async () => undefined,
    };
    return { io, urls };
  }
  const greenhouse = (token: string, name: string, host = "job-boards.greenhouse.io"): Record<string, Reply> => ({
    [`https://boards-api.greenhouse.io/v1/boards/${token}`]: { json: { ok: true, payload: { name }, bytes: 10 } },
    [`https://boards-api.greenhouse.io/v1/boards/${token}/jobs`]: { json: { ok: true, bytes: 10, payload: { jobs: [{ id: 1, title: "Software Engineer", absolute_url: `https://${host}/${token}/jobs/1`, location: { name: "Remote" } }] } } },
  });

  it("finds the company's own board and never reads SmartRecruiters", async () => {
    const { io, urls } = fakeIo(greenhouse("acme", "Acme"));
    await expect(createBoardProof({ io })(company, { nameTrusted: true })).resolves.toEqual({ state: "listed", source: { provider: "greenhouse", boardUrl }, name: "Acme", proof: "name" });
    expect(urls.some(url => url.includes("smartrecruiters"))).toBe(false);
  });

  it("refuses a namesake board under another slug", async () => {
    // The slug "acmerobotics" is not acme.io's label, so a board calling itself "Acme Robotics" there proves nothing.
    const candidate = { name: "Acme Robotics", domain: "acme.io" };
    const { io, urls } = fakeIo({ ...greenhouse("acmerobotics", "Acme Robotics"), ...greenhouse("acme-robotics", "Acme Robotics") });
    await expect(createBoardProof({ io })(candidate, { nameTrusted: true })).resolves.toEqual({ state: "none", source: null });
    expect(urls).toContain("https://boards-api.greenhouse.io/v1/boards/acmerobotics/jobs");
    expect(urls).toContain("https://boards-api.greenhouse.io/v1/boards/acme-robotics/jobs");
  });

  it("skips a name-only board for an untrusted name but accepts an on-domain board after it", async () => {
    const { io } = fakeIo({
      ...greenhouse("acme", "Acme"),
      "https://api.ashbyhq.com/posting-api/job-board/acme": { json: { ok: true, bytes: 2, payload: { jobs: [] } } },
      "https://jobs.ashbyhq.com/acme": { text: { ok: true, bytes: 10, text: '"organization":{"name":"Acme","publicWebsite":"https://acme.com","hostedJobsPageSlug":"acme"}' } },
    });
    await expect(createBoardProof({ io })(company, { nameTrusted: false })).resolves.toEqual({ state: "listed", source: { provider: "ashby", boardUrl: "https://jobs.ashbyhq.com/acme" }, name: "Acme", proof: "domain" });
  });

  // JOBS-index-seed-boards (D-570): the board the company's own site names is read first; the proof still decides.
  it("reads a recorded board first and admits it only when the proof holds", async () => {
    const recordedBoard = () => ({ provider: "greenhouse" as const, token: "acmehq", boardUrl: "https://job-boards.greenhouse.io/acmehq" });
    const onDomain = fakeIo(greenhouse("acmehq", "Acme", "careers.acme.com"));
    await expect(createBoardProof({ io: onDomain.io, recordedBoard })(company, { nameTrusted: true })).resolves.toEqual({
      state: "listed", source: { provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/acmehq" }, name: "Acme", proof: "domain",
    });
    expect(onDomain.urls[0]).toBe("https://boards-api.greenhouse.io/v1/boards/acmehq");
    // Same name, another slug and no link to acme.com: a recorded board that fails boardProof is never admitted.
    const namesake = fakeIo(greenhouse("acmehq", "Acme"));
    await expect(createBoardProof({ io: namesake.io, recordedBoard })(company, { nameTrusted: true })).resolves.toEqual({ state: "none", source: null });
    expect(namesake.urls).toContain("https://boards-api.greenhouse.io/v1/boards/acme");
  });

  it("turns a seed board into its canonical target, and none for an unrecorded company", () => {
    const boards = new Map([["acme.com", { provider: "lever" as const, token: "acme-inc", region: "eu" as const }], ["beta.io", { provider: "ashby" as const, token: "beta" }]]);
    expect(recordedSeedBoard(company, boards)).toEqual({ provider: "lever", token: "acme-inc", boardUrl: "https://jobs.eu.lever.co/acme-inc" });
    expect(recordedSeedBoard({ name: "Beta", domain: "beta.io" }, boards)).toEqual({ provider: "ashby", token: "beta", boardUrl: "https://jobs.ashbyhq.com/beta" });
  });

  // D-1103 (4): the silent null. A recorded board naming a provider the discovery lane does not know is a seed
  // defect and must fail with the provider named, so the next person gets a red build instead of an empty board.
  // smartrecruiters is the provider that exposed this: recording it before it is registered returned null and the
  // company page simply stayed empty.
  it("refuses a recorded board whose provider is not registered, naming the provider", () => {
    // The name moved from smartrecruiters to workday when smartrecruiters registered (D-1105): the test is about
    // a provider that is not registered at all, so it names one that is not.
    const boards = new Map([["acme.com", { provider: "workday", token: "acme" }]]);
    expect(() => recordedSeedBoard({ name: "Acme", domain: "acme.com" }, boards as never)).toThrow(/workday/);
    expect(() => recordedSeedBoard({ name: "Acme", domain: "acme.com" }, boards as never)).toThrow(/not a registered discovery provider/);
    expect(recordedSeedBoard({ name: "Gamma", domain: "gamma.dev" }, boards)).toBeNull();
  });

  it("reads a failed board as degraded, never as none", async () => {
    const { io } = fakeIo({ "https://boards-api.greenhouse.io/v1/boards/acme": async () => ({ ok: false, reason: "network_error" }) });
    await expect(createBoardProof({ io })(company, { nameTrusted: true })).resolves.toEqual({ state: "degraded", source: null });
  });

  it.each([
    ["workable", "https://apply.workable.com/acme/", "https://apply.workable.com/api/v1/widget/accounts/acme", { name: "Acme", jobs: [{ shortcode: "one", title: "Engineer", url: "https://apply.workable.com/acme/j/one/" }] }],
    ["personio", "https://acme.jobs.personio.com", "https://acme.jobs.personio.com/xml?language=en", "<workzag-jobs><position><id>1</id><subcompany>Acme</subcompany><name>Engineer</name></position></workzag-jobs>"],
    ["teamtailor", "https://acme.teamtailor.com", "https://acme.teamtailor.com/jobs.rss", "<rss><channel><title>Acme</title><item><guid>1</guid><title>Engineer</title><link>https://acme.teamtailor.com/jobs/1</link></item></channel></rss>"],
    ["recruitee", "https://acme.recruitee.com", "https://acme.recruitee.com/api/offers/", { offers: [{ id: 1, title: "Engineer", company_name: "Acme", careers_url: "https://acme.recruitee.com/o/one" }] }],
  ] as const)("proves an exact %s target with the existing trusted-name rule", async (provider, boardUrl, feed, payload) => {
    const { io, urls } = fakeIo({ [feed]: typeof payload === "string" ? { text: { ok: true, text: payload, bytes: payload.length } } : { json: { ok: true, payload, bytes: 1 } } });
    const lookup = createBoardProof({ io, target: { provider, token: "acme", boardUrl } });
    expect(await lookup(company, { nameTrusted: true })).toEqual({ state: "listed", source: { provider, boardUrl }, name: "Acme", proof: "name" });
    expect(await lookup(company, { nameTrusted: false })).toEqual({ state: "none", source: null });
    expect(urls.filter(url => !url.endsWith("/robots.txt"))).toEqual([feed, feed]);
  });

  it("admits Workable from independent domain evidence, with the observed name, while discovery is on", async () => {
    const { io } = fakeIo({ "https://apply.workable.com/api/v1/widget/accounts/acme": { json: { ok: true, bytes: 1,
      payload: { name: "Acme Robotics", jobs: [{ shortcode: "one", title: "Engineer", url: "https://careers.acme.com/one" }] } } } });
    expect(await createBoardProof({ io, discoveryProviders: true })(company, { nameTrusted: false })).toEqual({ state: "listed",
      source: { provider: "workable", boardUrl: "https://apply.workable.com/acme/" }, name: "Acme Robotics", proof: "domain" });
  });

  it("adds the four permitted providers by default once released, and keeps the three-provider rollback (D-504)", async () => {
    expect(BOARD_DISCOVERY_ENABLED).toBe(true);
    const workable = { "https://apply.workable.com/api/v1/widget/accounts/acme": { json: { ok: true, bytes: 1,
      payload: { name: "Acme Robotics", jobs: [{ shortcode: "one", title: "Engineer", url: "https://careers.acme.com/one" }] } } } };
    const released = fakeIo(workable);
    expect(await createBoardProof({ io: released.io })(company, { nameTrusted: false })).toEqual({ state: "listed",
      source: { provider: "workable", boardUrl: "https://apply.workable.com/acme/" }, name: "Acme Robotics", proof: "domain" });
    const rolledBack = fakeIo(workable);
    expect(await createBoardProof({ io: rolledBack.io, discoveryProviders: false })(company, { nameTrusted: false })).toEqual({ state: "none", source: null });
    const hosts = new Set(rolledBack.urls.map(url => new URL(url).hostname));
    expect(Array.from(hosts).some(host => /workable|personio|teamtailor|recruitee/.test(host))).toBe(false);
    expect(Array.from(hosts)).toEqual(expect.arrayContaining(["boards-api.greenhouse.io", "api.ashbyhq.com", "api.lever.co"]));
  });

  it("answers degraded at the deadline and reads nothing more after it", async () => {
    vi.useFakeTimers();
    try {
      let release: (value: GuardedFetchResult) => void = () => undefined;
      const { io, urls } = fakeIo({ "https://boards-api.greenhouse.io/v1/boards/acme": () => new Promise(resolve => { release = resolve; }) });
      const pending = createBoardProof({ io, deadlineMs: 1_000 })(company, { nameTrusted: true });
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(pending).resolves.toEqual({ state: "degraded", source: null });
      const before = urls.length;
      release({ ok: false, reason: "http_error", status: 404 });
      await vi.advanceTimersByTimeAsync(10);
      expect(urls.length).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("MySQL jobs-index store", () => {
  const T = new Date("2026-12-02T12:00:00.000Z");
  const source = { provider: "greenhouse" as const, boardToken: "acme", evidenceUrl: `${boardUrl}#skipwait-jobs-index-proof-v1` };
  const betaSource = { provider: "greenhouse" as const, boardToken: "beta", evidenceUrl: "https://job-boards.greenhouse.io/beta#skipwait-jobs-index-proof-v1" };
  const registration = (over: Partial<JobsIndexRegistration> = {}): JobsIndexRegistration => ({ company, source, origin: "seed", now: T, ...over });
  const companyRow = (id: number, over: Row = {}): Row => ({ id, slug: `company-${id}`, name: `Directory ${id}`, initials: "D", industry: "", location: "", functions: "[]", blurb: "", status: "listed", sortOrder: 0, createdAt: T, updatedAt: T, ...over });
  const domainRow = (id: number, companyId: number, domain: string): Row => ({ id, companyId, domain, isPrimary: true, createdAt: T });
  const sourceAudit = (id: number, at: Date): Row => ({ id, actorUserId: null, action: JOBS_INDEX_SOURCE_ADDED_ACTION, outcome: "success", resourceType: "company_job_source", resourceId: String(id), companyDomain: `c${id}.com`, metadata: "{}", createdAt: at });
  type Fixture = ReturnType<typeof createInMemoryDrizzle>;
  const storeOf = (fixture: Fixture, db: unknown = fixture.db) => createDrizzleJobsIndexStore({ db: async () => db as never });
  const empty = () => createInMemoryDrizzle([[companies, []], [companyDomains, []], [companyJobSources, []], [operationalActivityLogs, []]]);

  it("admits a new company through the D-423 writes plus one verified source, then a replay adds nothing", async () => {
    const fixture = empty();
    const store = storeOf(fixture);
    await expect(store.registerSource(registration())).resolves.toBe("added");
    await expect(store.registerSource(registration())).resolves.toBe("already_indexed");

    expect(fixture.rows(companies)).toEqual([expect.objectContaining({ name: "Acme", status: "listed", slug: "acme" })]);
    expect(fixture.rows(companyDomains)).toEqual([expect.objectContaining({ companyId: 1, domain: "acme.com", isPrimary: true })]);
    expect(fixture.rows(companyJobSources)).toEqual([expect.objectContaining({ companyId: 1, provider: "greenhouse", boardToken: "acme", status: "verified", verifiedAt: T, evidenceUrl: source.evidenceUrl })]);
    expect(fixture.rows(operationalActivityLogs)).toEqual([
      expect.objectContaining({ actorUserId: null, action: JOBS_INDEX_COMPANY_ADDED_ACTION, resourceType: "company", resourceId: "1", companyDomain: "acme.com", metadata: '{"source":"jobs-index"}' }),
      expect.objectContaining({ actorUserId: null, action: JOBS_INDEX_SOURCE_ADDED_ACTION, resourceType: "company_job_source", resourceId: "1", companyDomain: "acme.com", metadata: '{"provider":"greenhouse","boardToken":"acme","origin":"seed"}' }),
    ]);
  });

  it("adds only the source to a directory company that already owns the domain", async () => {
    const fixture = createInMemoryDrizzle([[companies, [companyRow(4, { name: "Acme" })]], [companyDomains, [domainRow(1, 4, "acme.com")]], [companyJobSources, []], [operationalActivityLogs, []]]);
    await expect(storeOf(fixture).registerSource(registration({ origin: "directory" }))).resolves.toBe("added");
    expect(fixture.rows(companies)).toHaveLength(1);
    expect(fixture.rows(companyJobSources)).toEqual([expect.objectContaining({ companyId: 4, status: "verified" })]);
    expect(fixture.rows(operationalActivityLogs).map(row => row.action)).toEqual([JOBS_INDEX_SOURCE_ADDED_ACTION]);
  });

  it("writes nothing for a hidden company, an already indexed one, or a board another company holds", async () => {
    const hidden = createInMemoryDrizzle([[companies, [companyRow(4, { status: "hidden" })]], [companyDomains, [domainRow(1, 4, "acme.com")]], [companyJobSources, []], [operationalActivityLogs, []]]);
    await expect(storeOf(hidden).registerSource(registration())).resolves.toBe("hidden");
    expect(hidden.rows(companyJobSources)).toEqual([]);

    const covered = createInMemoryDrizzle([[companies, [companyRow(4)]], [companyDomains, [domainRow(1, 4, "acme.com")]], [companyJobSources, [{ id: 9, companyId: 4, provider: "lever", boardToken: "acme", evidenceUrl: "https://acme.com/careers", status: "failing", createdAt: T, updatedAt: T }]], [operationalActivityLogs, []]]);
    await expect(storeOf(covered).registerSource(registration())).resolves.toBe("already_indexed");
    expect(covered.rows(companyJobSources)).toHaveLength(1);

    const taken = createInMemoryDrizzle([[companies, [companyRow(5)]], [companyDomains, [domainRow(1, 5, "other.com")]], [companyJobSources, [{ id: 9, companyId: 5, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://other.com/careers", status: "verified", createdAt: T, updatedAt: T }]], [operationalActivityLogs, []]]);
    await expect(storeOf(taken).registerSource(registration())).resolves.toBe("conflict");
    expect(taken.rows(companies)).toHaveLength(1);
    expect(taken.rows(operationalActivityLogs)).toEqual([]);
  });

  it("holds the persisted UTC-day cap of 200 additions", async () => {
    const today = Array.from({ length: 199 }, (_, i) => sourceAudit(i + 1, new Date(T.getTime() - i * 60_000)));
    const yesterday = sourceAudit(500, new Date("2026-12-01T23:59:59.000Z"));
    const fixture = createInMemoryDrizzle([[companies, []], [companyDomains, []], [companyJobSources, []], [operationalActivityLogs, [...today, yesterday]]]);
    const store = storeOf(fixture);
    const beta = { name: "Beta", domain: "beta.com" };
    await expect(store.registerSource(registration())).resolves.toBe("added");
    await expect(store.registerSource(registration({ company: beta, source: betaSource }))).resolves.toBe("daily_cap");
    expect(fixture.rows(companies).map(row => row.name)).toEqual(["Acme"]);
    // The next UTC day starts a new count.
    await expect(store.registerSource(registration({ now: new Date("2026-12-03T00:00:01.000Z"), company: beta, source: betaSource }))).resolves.toBe("added");
  });

  it("holds the run's ladder cap instead of 200, and never more than the ceiling", async () => {
    const today = Array.from({ length: 200 }, (_, i) => sourceAudit(i + 1, new Date(T.getTime() - i * 60_000)));
    const fixture = createInMemoryDrizzle([[companies, []], [companyDomains, []], [companyJobSources, []], [operationalActivityLogs, today]]);
    const store = storeOf(fixture);
    await expect(store.registerSource(registration())).resolves.toBe("daily_cap");
    await expect(store.registerSource(registration({ dailyLimit: 1000 }))).resolves.toBe("added");
    const full = createInMemoryDrizzle([[companies, []], [companyDomains, []], [companyJobSources, []],
      [operationalActivityLogs, Array.from({ length: 5000 }, (_, i) => sourceAudit(i + 1, new Date(T.getTime() - (i % 600) * 60_000)))]]);
    await expect(storeOf(full).registerSource(registration({ dailyLimit: 1_000_000 }))).resolves.toBe("daily_cap");
  });

  it("leaves nothing half-written when a write fails inside the transaction", async () => {
    const fixture = empty();
    const failing = {
      ...fixture.db,
      transaction: <T>(run: (tx: typeof fixture.db) => Promise<T>) => fixture.db.transaction(tx => run({
        ...tx,
        insert: (table: Parameters<typeof tx.insert>[0]) => {
          if (table === companyJobSources) throw new Error("connection lost");
          return tx.insert(table);
        },
      } as typeof fixture.db)),
    };
    await expect(storeOf(fixture, failing).registerSource(registration())).rejects.toThrow("connection lost");
    expect(fixture.rows(companies)).toEqual([]);
    expect(fixture.rows(companyDomains)).toEqual([]);
    expect(fixture.rows(operationalActivityLogs)).toEqual([]);
  });

  it("answers a concurrent winner's duplicate key with the committed state on one retry", async () => {
    const fixture = empty();
    let attempts = 0;
    const racing = {
      ...fixture.db,
      transaction: async <T>(run: (tx: typeof fixture.db) => Promise<T>): Promise<T> => {
        attempts += 1;
        if (attempts === 1) {
          // Another runner commits the same board first; this attempt then loses on the unique key.
          await storeOf(fixture).registerSource(registration());
          throw new DrizzleQueryError("insert into `companyJobSources`", [], Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY", errno: 1062 }));
        }
        return fixture.db.transaction(run);
      },
    };
    await expect(storeOf(fixture, racing).registerSource(registration())).resolves.toBe("already_indexed");
    expect(attempts).toBe(2);
    expect(fixture.rows(companies)).toHaveLength(1);
    expect(fixture.rows(companyJobSources)).toHaveLength(1);
  });

  const lockError = (errno: number) =>
    new DrizzleQueryError("select count(*) from `operationalActivityLogs` for update", [], Object.assign(new Error("lock"), { errno }));

  it("still retries a duplicate-key race after a deadlock retry has already been spent", async () => {
    const fixture = empty();
    let attempts = 0;
    const racing = {
      ...fixture.db,
      transaction: async <T>(run: (tx: typeof fixture.db) => Promise<T>): Promise<T> => {
        attempts += 1;
        if (attempts === 1) throw lockError(1213);
        if (attempts === 2) {
          // The deadlock retry starts before the winner commits, then loses on the unique key.
          await storeOf(fixture).registerSource(registration());
          throw new DrizzleQueryError("insert into `companies`", [], Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY", errno: 1062 }));
        }
        return fixture.db.transaction(run);
      },
    };
    await expect(storeOf(fixture, racing).registerSource(registration())).resolves.toBe("already_indexed");
    expect(attempts).toBe(3);
    expect(fixture.rows(companies)).toHaveLength(1);
    expect(fixture.rows(companyJobSources)).toHaveLength(1);
  });

  it("retries a deadlock victim on the cap's locking read, and the retry counts the committed winner", async () => {
    const fixture = empty();
    let attempts = 0;
    const racing = {
      ...fixture.db,
      transaction: async <T>(run: (tx: typeof fixture.db) => Promise<T>): Promise<T> => {
        attempts += 1;
        if (attempts === 1) {
          // The other admission takes the day's one place; InnoDB rolls this one back as the deadlock victim.
          await storeOf(fixture).registerSource(registration({ company: { name: "Beta", domain: "beta.com" }, source: betaSource, dailyLimit: 1 }));
          throw lockError(1213);
        }
        return fixture.db.transaction(run);
      },
    };
    await expect(storeOf(fixture, racing).registerSource(registration({ dailyLimit: 1 }))).resolves.toBe("daily_cap");
    expect(attempts).toBe(2);
    expect(fixture.rows(companyJobSources)).toEqual([expect.objectContaining({ boardToken: "beta" })]);
  });

  it("rides out three consecutive deadlock errors with jittered backoff and then adds once", async () => {
    const fixture = empty();
    let attempts = 0;
    const delays: number[] = [];
    const racing = {
      ...fixture.db,
      transaction: async <T>(run: (tx: typeof fixture.db) => Promise<T>): Promise<T> => {
        attempts += 1;
        if (attempts <= 3) throw lockError(1213);
        return fixture.db.transaction(run);
      },
    };
    const store = createDrizzleJobsIndexStore({
      db: async () => racing as never,
      sleep: async ms => { delays.push(ms); },
      random: () => 0.5,
    });
    await expect(store.registerSource(registration())).resolves.toBe("added");
    expect(attempts).toBe(4);
    expect(delays).toHaveLength(3);
    for (const delay of delays) {
      expect(delay).toBeGreaterThanOrEqual(10);
      expect(delay).toBeLessThanOrEqual(80);
    }
    expect(fixture.rows(companyJobSources)).toHaveLength(1);
  });

  it("gives up after the final lock attempt and rethrows the last error", async () => {
    const fixture = empty();
    let attempts = 0;
    const delays: number[] = [];
    const failing = { ...fixture.db, transaction: async () => { attempts += 1; throw lockError(1213); } };
    const store = createDrizzleJobsIndexStore({
      db: async () => failing as never,
      sleep: async ms => { delays.push(ms); },
      random: () => 0.5,
    });
    await expect(store.registerSource(registration())).rejects.toBeInstanceOf(DrizzleQueryError);
    expect(attempts).toBe(5);
    expect(delays).toHaveLength(4);
    expect(fixture.rows(companies)).toEqual([]);
  });

  it("gives up after the final lock attempt and never retries any other database error", async () => {
    for (const [errno, expected] of [[1205, 5], [1213, 5], [1146, 1]] as const) {
      const fixture = empty();
      let attempts = 0;
      const failing = { ...fixture.db, transaction: async () => { attempts += 1; throw lockError(errno); } };
      const store = createDrizzleJobsIndexStore({ db: async () => failing as never, sleep: async () => {} });
      await expect(store.registerSource(registration())).rejects.toBeInstanceOf(DrizzleQueryError);
      expect(attempts).toBe(expected);
      expect(fixture.rows(companies)).toEqual([]);
    }
  });
});
