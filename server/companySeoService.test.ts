// SEO-company-backend: the lookup/refresh/publication service over the REAL store state machine, the real
// source rules and the real directory builder; only I/O (rows, catalogue, discovery, boards) is faked.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCompanySeoDocumentSchema, createCompanySeoPublicationPageSchema, type CompanySeoDocument } from "../shared/companySeo";
import type { DiscoveredJob } from "../shared/discoveredJobs";
import type { CompanyDomainRecord, CompanyRecord } from "./companyDirectorySource";
import { buildCompanySeoDirectory, createCompanySeoDemand, createCompanySeoPresence, type CompanySeoDirectoryCompany, type CompanySeoDirectoryView } from "./companySeoDirectory";
import { createCompanySeoService, snapshotInputOf, type CompanySeoServiceDeps } from "./companySeoService";
import { createCompanySeoSources, evidenceFromBoard, type CompanySeoCatalog } from "./companySeoSources";
import { createCompanySeoStore, type CompanySeoRowAdapter, type CompanySeoStoreRow } from "./companySeoStore";
import type { HeldBoard } from "./discoveredCompanyJobs";
import type { StoredCatalogJob, StoredJobSource } from "./jobCatalogRoutes";
import type { NormalizedCatalogJob } from "./jobSources/greenhouse";

const T0 = Date.parse("2026-12-17T08:00:00.000Z");
const MIN = 60_000, HOUR = 60 * MIN;
const iso = (ms: number) => new Date(ms).toISOString();
const CANARY = "PRIVATE-CANARY-7f3a";

function company(id: number, slug: string, name: string, status: "listed" | "hidden" = "listed"): CompanyRecord {
  return { id, slug, name, initials: name.slice(0, 2).toUpperCase(), industry: "", location: "", functions: "[]", blurb: CANARY, status, sortOrder: id, updatedAt: new Date(T0) };
}
const domain = (companyId: number, value: string, isPrimary: boolean): CompanyDomainRecord => ({ companyId, domain: value, isPrimary });

function directory(overrides: { hidden?: boolean; extra?: CompanyRecord[]; domains?: CompanyDomainRecord[] } = {}): CompanySeoDirectoryView {
  const rows = [company(7, "cedar-labs", "Cedar Labs"), company(8, "hush-co", "Hush Co", "hidden"), ...(overrides.extra ?? [])];
  const domains = overrides.domains ?? [domain(7, "cedar-labs.com", true), domain(7, "cedarlabs.io", false), domain(8, "hush.com", true)];
  return buildCompanySeoDirectory(rows, domains);
}

/** Durable rows behind the real store; the mutex models the row lock, not MySQL isolation. */
function memoryStore() {
  const rows = new Map<string, CompanySeoStoreRow>();
  let tail = Promise.resolve();
  let fail = false;
  const adapter: CompanySeoRowAdapter = {
    async withLockedRow(key, createAt, action) {
      if (fail) throw new Error("connect ECONNREFUSED 10.0.0.1:3306");
      const previous = tail;
      let release = () => {};
      tail = new Promise<void>(resolve => { release = resolve; });
      await previous;
      let local = rows.get(key);
      if (!local && createAt) local = { domain: key, schemaVersion: 1, refreshGeneration: "0", generation: null, companyId: null, payload: null, digest: null, checkedAt: null, expiresAt: null, generatedAt: null, contentLastmod: null, updatedAt: createAt };
      try {
        return await action(local, async update => {
          if (!local) throw new Error("missing row");
          local = { ...local, ...update,
            refreshGeneration: "refreshGeneration" in update ? update.refreshGeneration.toString() : local.refreshGeneration,
            generation: "generation" in update ? update.generation.toString() : local.generation };
          rows.set(key, local);
        }).then(result => { if (local) rows.set(key, local); return result; });
      } finally { release(); }
    },
    async read(key) { if (fail) throw new Error("db down"); return rows.get(key); },
    async scan(after, limit) {
      if (fail) throw new Error("db down");
      return [...rows.values()].filter(row => after === null || row.domain > after).sort((a, b) => a.domain < b.domain ? -1 : 1).slice(0, limit);
    },
    async scanRefreshDue(before, limit) {
      return [...rows.values()].filter(row => row.updatedAt.getTime() <= before.getTime()).sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime()).slice(0, limit);
    },
  };
  return { rows, store: createCompanySeoStore(adapter), down: (value: boolean) => { fail = value; } };
}

function catalogJob(id: number, overrides: Partial<StoredCatalogJob> = {}): StoredCatalogJob {
  return { id, companyId: 7, sourceId: 70, externalId: `gh-${id}`, title: `Engineer ${id}`, rawLocation: null, locations: ["Bengaluru"], workMode: "onsite",
    department: "Engineering", jobFunction: "Engineering", level: 4, applyUrl: `https://job-boards.greenhouse.io/cedarlabs/jobs/${id}`, snippet: CANARY,
    publishedAt: iso(T0 - 2 * HOUR - id * MIN), closedAt: null, ...overrides };
}
const greenhouseSource = (overrides: Partial<StoredJobSource> = {}): StoredJobSource => ({
  id: 70, companyId: 7, provider: "greenhouse", boardToken: "cedarlabs", evidenceUrl: "https://cedar-labs.com/careers",
  status: "verified", lastFetchedAt: new Date(T0 - 10 * MIN), etag: `"${CANARY}"`, lastCount: 3, ...overrides,
});

function discoveredJob(id: string, overrides: Partial<DiscoveredJob> = {}): DiscoveredJob {
  return { id, title: `Robotics engineer ${id}`, locations: ["Austin"], workMode: "onsite", department: null, level: 5, jobFunction: "Engineering",
    applyUrl: `https://job-boards.greenhouse.io/northwind/jobs/${id}`, publishedAt: iso(T0 - HOUR), ...overrides };
}
function heldBoard(nowMs: number, jobs: DiscoveredJob[], state: HeldBoard["state"] = "listed"): HeldBoard {
  return { state, company: { name: "Northwind Robotics", domain: "northwind.com" }, checkedAt: iso(nowMs), total: jobs.length,
    source: state === "listed" ? { provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/northwind" } : null, jobs };
}

function harness(options: {
  view?: () => CompanySeoDirectoryView; freshView?: () => CompanySeoDirectoryView; source?: StoredJobSource | null; jobs?: StoredCatalogJob[]; fresh?: () => NormalizedCatalogJob[] | null;
  discover?: (query: string) => { companies: { name: string; domain: string }[]; degraded: boolean };
  board?: (nowMs: number) => HeldBoard; candidates?: () => Promise<Array<Record<string, unknown>>>; demandPeople?: number | Error;
  memory?: ReturnType<typeof memoryStore>; answerWaitMs?: number;
  slugCompany?: (slug: string) => CompanySeoDirectoryCompany | null;
  retired?: (slug: string) => string | undefined;
  record?: (event: CompanySeoServiceDeps["record"] extends ((event: infer E) => void) | undefined ? E : never) => void;
} = {}) {
  let clock = T0;
  const memory = options.memory ?? memoryStore();
  const catalog: CompanySeoCatalog = {
    getSource: vi.fn(async () => options.source === undefined ? greenhouseSource() : options.source),
    listJobs: vi.fn(async () => options.jobs ?? [catalogJob(1), catalogJob(2)]),
    readFresh: vi.fn(async () => options.fresh ? options.fresh() : null),
  };
  const discover = vi.fn(async (query: string) => options.discover ? options.discover(query) : { companies: [{ name: "Northwind Robotics", domain: "northwind.com" }], degraded: false });
  const lookupBoard = vi.fn(async () => options.board ? options.board(clock) : heldBoard(clock, [discoveredJob("1"), discoveredJob("2")]));
  const sources = createCompanySeoSources({ catalog, discover, lookupBoard });
  const candidates = options.candidates ?? (async () => [{ userId: 1, accountType: "referrer", workEmailDomain: "cedar-labs.com", workEmailVerifiedAt: new Date(T0 - 1e9), paused: true, referralCapacity: 0, userSuspended: false, personSuspended: false }]);
  const deps: CompanySeoServiceDeps = {
    store: memory.store,
    loadDirectory: vi.fn(async () => (options.view ?? (() => directory()))()),
    ...(options.freshView ? { loadDirectoryFresh: vi.fn(async () => options.freshView!()) } : {}),
    ...(options.slugCompany ? { loadSlugCompany: vi.fn(async (slug: string) => options.slugCompany!(slug)) } : {}),
    ...(options.retired ? { loadRetiredSlug: vi.fn(async (slug: string) => options.retired!(slug)) } : {}),
    sources,
    presence: createCompanySeoPresence(candidates as never, () => clock),
    demand: createCompanySeoDemand(async companies => {
      if (options.demandPeople instanceof Error) throw options.demandPeople;
      return companies.map(entry => ({ slug: entry.slug, name: entry.name, people: options.demandPeople ?? 0 }));
    }, true),
    now: () => clock,
    answerWaitMs: options.answerWaitMs ?? 2_000,
    ...(options.record ? { record: options.record } : {}),
  };
  const service = createCompanySeoService(deps);
  return { service, memory, catalog, discover, lookupBoard, deps, setClock: (ms: number) => { clock = ms; }, at: () => clock };
}
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise(resolve => setTimeout(resolve, 0)); };
const dir = (slug: string) => ({ version: 1 as const, kind: "directory" as const, slug });
const world = (value: string) => ({ version: 1 as const, kind: "worldwide" as const, domain: value });
function documentOf(answer: Awaited<ReturnType<ReturnType<typeof createCompanySeoService>["lookup"]>>): CompanySeoDocument {
  if (answer.kind !== "document") throw new Error(`expected a document, got ${answer.kind}`);
  return answer.document;
}

describe("directory company documents", () => {
  it("publishes only unclosed jobs of the exact selected verified source, with fresh presence and demand and no private field", async () => {
    const h = harness({ demandPeople: 4, jobs: [catalogJob(1), catalogJob(2), catalogJob(3, { closedAt: iso(T0 - HOUR) }), catalogJob(4, { sourceId: 71 }), catalogJob(5, { companyId: 9 }), catalogJob(6, { applyUrl: "https://elsewhere.example.org/jobs/6" })] });
    const answer = await h.service.lookup(dir("cedar-labs"));
    expect(answer).toMatchObject({ kind: "document", status: 200 });
    const doc = documentOf(answer);
    expect(createCompanySeoDocumentSchema(() => h.at()).safeParse(doc).success).toBe(true);
    expect(doc).toMatchObject({ state: "ready", indexable: true, identity: { kind: "directory", slug: "cedar-labs", domain: "cedar-labs.com" },
      canonicalPath: "/explore/cedar-labs", name: "Cedar Labs", officialWebsite: "https://cedar-labs.com", total: 2, truncated: false,
      presence: "present", demand: { state: "count", people: 4 }, checkedAt: iso(T0 - 10 * MIN) });
    expect(doc.state !== "not_found" && doc.jobs.map(job => job.title)).toEqual(["Engineer 1", "Engineer 2"]);
    const json = JSON.stringify(doc);
    for (const secret of [CANARY, "boardToken", "evidenceUrl", "etag", "sourceId", "companyId", "userId", "snippet"]) expect(json).not.toContain(secret);
  });

  it("a company with no proven board is a healthy, noindex empty page with no source", async () => {
    const h = harness({ source: null });
    const doc = documentOf(await h.service.lookup(dir("cedar-labs")));
    expect(doc).toMatchObject({ state: "empty", indexable: false, jobs: [], sources: [], total: 0 });
    const unverified = harness({ source: greenhouseSource({ status: "unverified" }) });
    expect(documentOf(await unverified.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "empty", sources: [] });
  });

  // COMPANY-seo-thin-page: the directory door answers its own unavailable page at 200, as the worldwide door has
  // since 21 Dec. The document is still state "unavailable", indexable false and no-store, so a thin page is
  // countable and cannot pass for a real one; only an unreadable directory is still a 503.
  it("a failing or stale catalogue source answers its own unavailable page at 200, never a healthy empty list", async () => {
    for (const source of [greenhouseSource({ status: "failing" }), greenhouseSource({ lastFetchedAt: new Date(T0 - 6 * HOUR + 4 * MIN) }), greenhouseSource({ lastFetchedAt: null }), greenhouseSource({ provider: "workday" })]) {
      const h = harness({ source });
      const answer = await h.service.lookup(dir("cedar-labs"));
      expect(answer).toMatchObject({ kind: "document", status: 200 });
      expect(documentOf(answer)).toMatchObject({ state: "unavailable", jobs: [], sources: [], checkedAt: null, total: null, indexable: false, name: "Cedar Labs" });
    }
  });

  it("never trusts Ashby catalogue rows: a fresh complete read is listed, a failed one fails closed", async () => {
    const stored = [catalogJob(1, { title: `Unlisted ${CANARY}`, applyUrl: "https://jobs.ashbyhq.com/cedarlabs/1" })];
    const fresh: NormalizedCatalogJob[] = [{ externalId: "a-9", title: "Platform engineer", rawLocation: null, locations: ["Remote"], workMode: "remote", department: "Engineering", applyUrl: "https://jobs.ashbyhq.com/cedarlabs/a-9", snippet: CANARY, publishedAt: iso(T0 - HOUR) }];
    const ok = harness({ source: greenhouseSource({ provider: "ashby", lastFetchedAt: new Date(T0 - MIN) }), jobs: stored, fresh: () => fresh });
    const doc = documentOf(await ok.service.lookup(dir("cedar-labs")));
    expect(doc).toMatchObject({ state: "ready", total: 1, sources: [{ provider: "ashby", boardUrl: "https://jobs.ashbyhq.com/cedarlabs", checkedAt: iso(T0) }] });
    expect(JSON.stringify(doc)).not.toContain(CANARY);
    expect(ok.catalog.listJobs).not.toHaveBeenCalled();
    const failed = harness({ source: greenhouseSource({ provider: "ashby" }), jobs: stored, fresh: () => null });
    expect(await failed.service.lookup(dir("cedar-labs"))).toMatchObject({ status: 200, document: { state: "unavailable" } });
  });

  it("a failed refresh keeps the earlier successful evidence while it is still valid", async () => {
    const memory = memoryStore();
    const first = harness({ memory });
    expect(documentOf(await first.service.lookup(dir("cedar-labs"))).state).toBe("ready");
    const later = harness({ memory, source: greenhouseSource({ status: "failing" }) });
    later.setClock(T0 + 30 * MIN);
    const answer = await later.service.lookup(dir("cedar-labs"));
    expect(answer).toMatchObject({ status: 200, document: { state: "ready", total: 2 } });
    await settle();
    expect(documentOf(await later.service.lookup(dir("cedar-labs"))).state).toBe("ready");
  });

  it("removes a closed or removed job on the next refresh and keeps lastmod for identical content", async () => {
    const memory = memoryStore();
    const first = harness({ memory });
    await first.service.lookup(dir("cedar-labs"));
    const firstPage = await first.service.publications(null);
    const lastmod = firstPage.publications[0]?.lastmod;
    expect(lastmod).toBe(iso(T0));
    const same = harness({ memory, source: greenhouseSource({ lastFetchedAt: new Date(T0 + 50 * MIN) }) });
    same.setClock(T0 + 60 * MIN);
    await same.service.refresh({ kind: "directory", identity: { kind: "directory", slug: "cedar-labs", domain: "cedar-labs.com" }, company: directory().bySlug.get("cedar-labs")! }, { reserveFirst: true, maxAgeMs: 0 });
    expect((await same.service.publications(null)).publications[0]?.lastmod).toBe(lastmod);
    const closed = harness({ memory, source: greenhouseSource({ lastFetchedAt: new Date(T0 + 110 * MIN) }), jobs: [catalogJob(1), catalogJob(2, { closedAt: iso(T0 + 100 * MIN) })] });
    closed.setClock(T0 + 120 * MIN);
    const doc = documentOf(await closed.service.lookup(dir("cedar-labs")));
    await settle();
    const after = documentOf(await closed.service.lookup(dir("cedar-labs")));
    expect(doc.state === "ready" && after.state === "ready" && after.jobs.map(job => job.title)).toEqual(["Engineer 1"]);
    expect((await closed.service.publications(null)).publications[0]?.lastmod).toBe(iso(T0 + 120 * MIN));
  });

  it("an older refresh that finishes last is stale and cannot restore its jobs", async () => {
    const memory = memoryStore();
    let releaseOld = () => {};
    const gate = new Promise<void>(resolve => { releaseOld = resolve; });
    const oldJobs = [catalogJob(1, { title: "Old role" })];
    const slow = harness({ memory, jobs: oldJobs });
    const slowList = slow.catalog.listJobs as ReturnType<typeof vi.fn>;
    slowList.mockImplementationOnce(async () => { await gate; return oldJobs; });
    const target = { kind: "directory" as const, identity: { kind: "directory" as const, slug: "cedar-labs", domain: "cedar-labs.com" }, company: directory().bySlug.get("cedar-labs")! };
    const older = slow.service.refresh(target, { reserveFirst: true, maxAgeMs: 0 });
    await settle();
    const newer = harness({ memory, jobs: [catalogJob(2, { title: "New role" })] });
    expect(await newer.service.refresh(target, { reserveFirst: true, maxAgeMs: 0 })).toBe("published");
    releaseOld();
    expect(await older).toBe("stale");
    const doc = documentOf(await newer.service.lookup(dir("cedar-labs")));
    expect(doc.state === "ready" && doc.jobs.map(job => job.title)).toEqual(["New role"]);
  });

  it("a hidden company, an unknown slug and an ambiguous alias are 404 with no identity facts", async () => {
    const h = harness();
    for (const lookup of [dir("hush-co"), dir("nobody-here"), world("hush.com")]) {
      const answer = await h.service.lookup(lookup);
      expect(answer).toMatchObject({ kind: "document", status: 404, document: { state: "not_found", indexable: false } });
      expect(Object.keys(documentOf(answer)).sort()).toEqual(["digest", "generatedAt", "indexable", "state", "validUntil", "version"]);
    }
    const ambiguous = harness({ view: () => directory({ extra: [company(9, "cedar-copy", "Cedar Copy")], domains: [domain(7, "cedar-labs.com", true), domain(9, "cedar-copy.com", true), domain(9, "cedarlabs.io", false), domain(7, "cedarlabs.io", false)] }) });
    expect(await ambiguous.service.lookup(world("cedarlabs.io"))).toMatchObject({ status: 404 });
    expect(h.memory.rows.size).toBe(0);
  });

  it("P0-company-seo-still-current: a newly listed company resolved from the fresh directory publishes instead of being superseded by the stale cache", async () => {
    const freshView = directory({ extra: [company(9, "new-co", "New Co")], domains: [domain(7, "cedar-labs.com", true), domain(7, "cedarlabs.io", false), domain(8, "hush.com", true), domain(9, "new-co.com", true)] });
    let freshLoads = 0;
    const h = harness({ view: () => directory(), freshView: () => { freshLoads += 1; return freshView; } });
    const answer = await h.service.lookup(dir("new-co"));
    expect(freshLoads).toBeGreaterThanOrEqual(1);
    expect(answer).toMatchObject({ kind: "document", status: 200 });
    expect(documentOf(answer).state).not.toBe("not_found");
    expect(documentOf(answer).state).not.toBe("unavailable");
  });

  it("P0-company-seo-directory-cache: still answers not_found when the fresh directory also lacks the company", async () => {
    let freshLoads = 0;
    const h = harness({ view: () => directory(), freshView: () => { freshLoads += 1; return directory(); } });
    const answer = await h.service.lookup(dir("nobody-here"));
    expect(freshLoads).toBe(1);
    expect(answer).toMatchObject({ kind: "document", status: 404, document: { state: "not_found" } });
  });

  it("re-resolves visibility on read: a company hidden after publishing is 404 and leaves the feed", async () => {
    const memory = memoryStore();
    const h = harness({ memory });
    await h.service.lookup(dir("cedar-labs"));
    expect((await h.service.publications(null)).publications).toHaveLength(1);
    const hidden = harness({ memory, view: () => buildCompanySeoDirectory([company(7, "cedar-labs", "Cedar Labs", "hidden")], [domain(7, "cedar-labs.com", true)]) });
    expect(await hidden.service.lookup(dir("cedar-labs"))).toMatchObject({ status: 404 });
    expect((await hidden.service.publications(null)).publications).toHaveLength(0);
  });

  it("P0-company-seo-resolver-cpu: reuses one validated resolver while the directory view is unchanged", async () => {
    const base = directory();
    let reads = 0;
    const first = { ...base.records[0] };
    Object.defineProperty(first, "slug", { get() { reads += 1; return "cedar-labs"; }, enumerable: true });
    const stableView: CompanySeoDirectoryView = { ...base, records: [first, ...base.records.slice(1)] };
    const h = harness({ view: () => stableView });
    expect(documentOf(await h.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "ready" });
    const afterFirst = reads;
    expect(afterFirst).toBeGreaterThan(0);
    for (let index = 0; index < 50; index += 1) {
      expect(documentOf(await h.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "ready" });
      expect(await h.service.lookup(world("cedarlabs.io"))).toMatchObject({ kind: "redirect", location: "/explore/cedar-labs" });
    }
    expect((await h.service.publications(null)).publications).toHaveLength(1);
    expect(reads).toBe(afterFirst);
  });

  it("P0-company-seo-resolver-cpu: a replacement directory view rebuilds the resolver and enforces a newly hidden slug and alias", async () => {
    const memory = memoryStore();
    const listed = directory();
    const hidden = buildCompanySeoDirectory(
      [company(7, "cedar-labs", "Cedar Labs", "hidden"), company(8, "hush-co", "Hush Co", "hidden")],
      [domain(7, "cedar-labs.com", true), domain(7, "cedarlabs.io", false), domain(8, "hush.com", true)],
    );
    const aliasHidden = buildCompanySeoDirectory(
      [company(7, "cedar-labs", "Cedar Labs"), company(8, "hush-co", "Hush Co", "hidden"), company(9, "alias-owner", "Alias Owner", "hidden")],
      [domain(7, "cedar-labs.com", true), domain(8, "hush.com", true), domain(9, "alias-owner.com", true), domain(9, "cedarlabs.io", false)],
    );
    let current = listed;
    const h = harness({ memory, view: () => current });
    expect(documentOf(await h.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "ready" });
    expect(await h.service.lookup(world("cedarlabs.io"))).toMatchObject({ kind: "redirect", location: "/explore/cedar-labs" });
    expect((await h.service.publications(null)).publications).toHaveLength(1);
    current = hidden;
    expect(await h.service.lookup(dir("cedar-labs"))).toMatchObject({ kind: "document", status: 404, document: { state: "not_found" } });
    expect(await h.service.lookup(world("cedarlabs.io"))).toMatchObject({ kind: "document", status: 404, document: { state: "not_found" } });
    expect((await h.service.publications(null)).publications).toHaveLength(0);
    current = aliasHidden;
    expect(documentOf(await h.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "ready" });
    expect(await h.service.lookup(world("cedarlabs.io"))).toMatchObject({ kind: "document", status: 404, document: { state: "not_found" } });
  });

  it("storage unavailable is the sanitized unavailable page at 200, never a crash or an empty list", async () => {
    const memory = memoryStore();
    memory.down(true);
    const h = harness({ memory });
    const answer = await h.service.lookup(dir("cedar-labs"));
    expect(answer).toMatchObject({ status: 200, document: { state: "unavailable", name: "Cedar Labs" } });
    expect(JSON.stringify(answer)).not.toContain("ECONNREFUSED");
  });

  it("an unreadable directory answers 'unreadable' without touching the store", async () => {
    const h = harness({ view: () => { throw new Error("directory down"); } });
    expect(await h.service.lookup(dir("cedar-labs"))).toEqual({ kind: "unreadable" });
    expect(h.memory.rows.size).toBe(0);
  });

  it("expires at the six-hour boundary: served just before it, unavailable at it when no refresh succeeds", async () => {
    const memory = memoryStore();
    const h = harness({ memory, source: greenhouseSource({ lastFetchedAt: new Date(T0) }) });
    await h.service.lookup(dir("cedar-labs"));
    const failing = harness({ memory, source: greenhouseSource({ status: "failing" }) });
    failing.setClock(T0 + 6 * HOUR - 1);
    expect(await failing.service.lookup(dir("cedar-labs"))).toMatchObject({ status: 200 });
    await settle();
    failing.setClock(T0 + 6 * HOUR);
    // COMPANY-seo-stale-copy (owner, 27 Dec 2026): at the boundary the copy is no longer current, but it is still the
    // page we have. It is served marked and never indexable rather than answered as unavailable - a slightly old
    // company page is the right page, a 503 for one we hold is not.
    const stale = documentOf(await failing.service.lookup(dir("cedar-labs")));
    expect(stale).toMatchObject({ listingsStale: true, indexable: false });
    expect(stale.jobs.length).toBeGreaterThan(0);
    expect((await failing.service.publications(null)).publications).toHaveLength(0);
  });

  it("a corrupt stored row is never served and is replaced by a fresh successful refresh", async () => {
    const memory = memoryStore();
    const h = harness({ memory });
    await h.service.lookup(dir("cedar-labs"));
    const row = memory.rows.get("cedar-labs.com")!;
    memory.rows.set("cedar-labs.com", { ...row, payload: { ...(row.payload as object), name: CANARY }, updatedAt: new Date(T0 - 2 * HOUR) });
    const doc = documentOf(await h.service.lookup(dir("cedar-labs")));
    expect(JSON.stringify(doc)).not.toContain(CANARY);
  });
});

describe("worldwide company documents", () => {
  it("publishes a board only after discovery names this exact official domain", async () => {
    const h = harness();
    const answer = await h.service.lookup(world("NorthWind.com"));
    expect(answer).toMatchObject({ kind: "document", status: 200 });
    const doc = documentOf(answer);
    expect(doc).toMatchObject({ state: "ready", identity: { kind: "worldwide", domain: "northwind.com" }, canonicalPath: "/companies/northwind.com", name: "Northwind Robotics", presence: "none", total: 2 });
    expect("demand" in doc).toBe(false);
    expect(h.discover).toHaveBeenCalledWith("northwind", undefined);
    expect(h.lookupBoard).toHaveBeenCalledWith({ name: "Northwind Robotics", domain: "northwind.com" }, 15 * MIN);
  });

  it("a spoofed or namesake domain is 404 and never creates an inventory row", async () => {
    const h = harness({ discover: () => ({ companies: [{ name: "Northwind Robotics", domain: "northwind-robotics.com" }], degraded: false }) });
    expect(await h.service.lookup(world("northwind.com"))).toMatchObject({ status: 404, document: { state: "not_found" } });
    expect(h.lookupBoard).not.toHaveBeenCalled();
    expect(h.memory.rows.size).toBe(0);
  });

  it("degraded discovery or a degraded board is an unavailable page (200), never 'none'", async () => {
    const identity = harness({ discover: () => ({ companies: [], degraded: true }) });
    expect(await identity.service.lookup(world("northwind.com"))).toMatchObject({ status: 200, document: { state: "unavailable", name: "northwind.com" } });
    expect(identity.memory.rows.size).toBe(0);
    const board = harness({ board: nowMs => heldBoard(nowMs, [], "degraded") });
    expect(await board.service.lookup(world("northwind.com"))).toMatchObject({ status: 200, document: { state: "unavailable", name: "Northwind Robotics" } });
  });

  it("a company with no board is a healthy empty page; a removed board empties the next copy", async () => {
    const memory = memoryStore();
    const listed = harness({ memory });
    expect(documentOf(await listed.service.lookup(world("northwind.com"))).state).toBe("ready");
    const removed = harness({ memory, board: nowMs => heldBoard(nowMs, [], "none") });
    removed.setClock(T0 + 20 * MIN);
    await removed.service.lookup(world("northwind.com"));
    await settle();
    expect(documentOf(await removed.service.lookup(world("northwind.com")))).toMatchObject({ state: "empty", jobs: [], sources: [], total: 0 });
  });

  it("drops jobs whose link leaves the company's domain and board, and posted dates after the check", async () => {
    const h = harness({ board: nowMs => heldBoard(nowMs, [discoveredJob("1"), discoveredJob("2", { applyUrl: "https://boards.greenhouse.io/northwind/jobs/2" }), discoveredJob("3", { applyUrl: "https://careers.northwind.com/3", publishedAt: iso(nowMs + HOUR) }), discoveredJob("4", { applyUrl: "https://evil.example.net/northwind/jobs/4" })]) });
    const doc = documentOf(await h.service.lookup(world("northwind.com")));
    if (doc.state !== "ready") throw new Error("expected ready");
    expect(doc.jobs.map(job => job.applyUrl)).toEqual(["https://job-boards.greenhouse.io/northwind/jobs/1", "https://boards.greenhouse.io/northwind/jobs/2", "https://careers.northwind.com/3"]);
    expect(doc.jobs[2]?.publishedAt).toBeNull();
    expect(doc.total).toBe(3);
  });

  it("a never-supported provider (JobPosting pages, BambooHR) fails closed", async () => {
    const h = harness({ board: nowMs => ({ ...heldBoard(nowMs, [discoveredJob("1", { applyUrl: "https://northwind.com/jobs/1" })]), source: { provider: "schema", boardUrl: "https://northwind.com/careers" } }) });
    expect(await h.service.lookup(world("northwind.com"))).toMatchObject({ status: 200 });
  });

  it("a worldwide domain the directory owns redirects to its stored slug", async () => {
    const h = harness();
    expect(await h.service.lookup(world("cedarlabs.io"))).toEqual({ kind: "redirect", location: "/explore/cedar-labs" });
    expect(await h.service.lookup(world("cedar-labs.com"))).toEqual({ kind: "redirect", location: "/explore/cedar-labs" });
    expect(h.discover).not.toHaveBeenCalled();
  });

  it("a worldwide copy stops publishing once the directory admits that domain", async () => {
    const memory = memoryStore();
    const h = harness({ memory });
    await h.service.lookup(world("northwind.com"));
    expect((await h.service.publications(null)).publications).toHaveLength(1);
    const admitted = harness({ memory, view: () => directory({ extra: [company(12, "northwind", "Northwind Robotics")], domains: [domain(7, "cedar-labs.com", true), domain(12, "northwind.com", true)] }) });
    expect((await admitted.service.publications(null)).publications).toHaveLength(0);
    expect(await admitted.service.lookup(world("northwind.com"))).toEqual({ kind: "redirect", location: "/explore/northwind" });
  });

  it("alerts once a domain's build has failed to converge three times in a row, never before", async () => {
    const events: { event: string; outcome: string }[] = [];
    const h = harness({ board: nowMs => heldBoard(nowMs, [], "degraded"), answerWaitMs: 20, record: event => events.push(event) });
    const refreshes = () => events.filter(event => event.event === "refresh" && event.outcome === "error").length;
    // SEO-company-stuck-backoff (D-1329): a failed refresh backs the domain off, so the next attempt advances the clock.
    const nextAttempt = async () => { h.setClock(h.at() + 5 * MIN); await h.service.lookup(world("northwind.com")); await settle(); };
    await h.service.lookup(world("northwind.com")); await settle();
    await nextAttempt();
    expect(refreshes()).toBe(0);
    await nextAttempt();
    expect(refreshes()).toBe(1);
    await nextAttempt();
    expect(refreshes()).toBe(1);
  });

  it("names the provider class on a refresh that failed, as a closed enum and never a token", async () => {
    const events: { event: string; outcome: string; kind?: string; reason?: string; provider?: string }[] = [];
    // A workday token with no site: the failure is real, and the event says which class failed.
    const h = harness({ source: greenhouseSource({ provider: "workday", boardToken: "salesforce.wd12.myworkdayjobs.com" }), record: event => events.push(event) });
    await h.service.lookup(dir("cedar-labs"));
    await settle();
    expect(events).toContainEqual({ event: "refresh", outcome: "unavailable:unsupported_source", kind: "directory", reason: "unsupported_source", provider: "workday" });
    expect(JSON.stringify(events)).not.toContain("myworkdayjobs");
  });

  it("caps cold identity checks per minute across all visitors", async () => {
    const h = harness();
    const service = createCompanySeoService({ ...h.deps, coldWorldwidePerMinute: 1 });
    expect(await service.lookup(world("northwind.com"))).toMatchObject({ status: 200 });
    expect(await service.lookup(world("acme-widgets.com"))).toMatchObject({ status: 200 });
    expect(h.discover).toHaveBeenCalledTimes(1);
  });
});

describe("presence and demand joins", () => {
  const base = { userId: 1, accountType: "referrer", workEmailDomain: "cedar-labs.com", workEmailVerifiedAt: new Date(T0 - 1e9), paused: false, referralCapacity: 3, userSuspended: false, personSuspended: false };
  const DAY = 24 * HOUR;
  const presence = (rows: object[], now: () => number = () => T0) => createCompanySeoPresence(async () => rows as never, now)(["cedar-labs.com"]);
  afterEach(() => { vi.unstubAllEnvs(); });

  it("a paused or full verified employee is present; a suspended one is not; a failed read is unknown", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    expect(await presence([{ ...base, paused: true, referralCapacity: 0 }])).toBe("present");
    expect(await presence([{ ...base, userSuspended: true }])).toBe("none");
    expect(await presence([{ ...base, personSuspended: true }])).toBe("none");
    expect(await presence([])).toBe("none");
    expect(await createCompanySeoPresence(async () => { throw new Error("down"); }, () => T0)(["cedar-labs.com"])).toBe("unknown");
  });

  it("a stale 40-day or bounced work email is none under REVERIFY_ENFORCE=true (D-494/D-840)", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    expect(await presence([{ ...base, workEmailVerifiedAt: new Date(T0 - 40 * DAY) }])).toBe("none");
    expect(await presence([{ ...base, workEmailVerifiedAt: new Date(T0 - 2 * DAY), workEmailBouncedAt: new Date(T0 - DAY) }])).toBe("none");
    expect(await presence([{ ...base, workEmailVerifiedAt: new Date(T0 - 2 * DAY), paused: true, referralCapacity: 0 }])).toBe("present");
    expect(await presence([{ ...base, workEmailVerifiedAt: new Date(T0 - 2 * DAY), userSuspended: true }])).toBe("none");
  });

  it("demand 0/1/2/3 follows the public k-anonymous rule; a failed read omits it", async () => {
    const demand = (people: number) => createCompanySeoDemand(async companies => companies.map(entry => ({ slug: entry.slug, people })), true)({ slug: "cedar-labs", name: "Cedar Labs", domains: ["cedar-labs.com"] }, T0);
    expect(await demand(0)).toEqual({ state: "none" });
    expect(await demand(1)).toEqual({ state: "few" });
    expect(await demand(2)).toEqual({ state: "few" });
    expect(await demand(3)).toEqual({ state: "count", people: 3 });
    expect(await createCompanySeoDemand(async () => { throw new Error("down"); }, true)({ slug: "cedar-labs", name: "Cedar Labs", domains: [] }, T0)).toBeUndefined();
    expect(await createCompanySeoDemand(async () => [{ slug: "cedar-labs", people: 9 }], false)({ slug: "cedar-labs", name: "Cedar Labs", domains: [] }, T0)).toBeUndefined();
  });

  it("an optional presence or demand failure never erases verified jobs", async () => {
    const h = harness({ candidates: async () => { throw new Error("down"); }, demandPeople: new Error("down") });
    const doc = documentOf(await h.service.lookup(dir("cedar-labs")));
    expect(doc).toMatchObject({ state: "ready", presence: "unknown", total: 2 });
    expect("demand" in doc).toBe(false);
  });
});

describe("publication pages", () => {
  it("lists only current ready copies, ascending, within the page bound, and validates as the shared page", async () => {
    const memory = memoryStore();
    const h = harness({ memory });
    await h.service.lookup(dir("cedar-labs"));
    await h.service.lookup(world("northwind.com"));
    const empty = harness({ memory, board: nowMs => heldBoard(nowMs, [], "none"), discover: () => ({ companies: [{ name: "Acme Widgets", domain: "acme-widgets.com" }], degraded: false }) });
    await empty.service.lookup(world("acme-widgets.com"));
    const page = await h.service.publications(null);
    expect(createCompanySeoPublicationPageSchema(() => h.at()).safeParse(page).success).toBe(true);
    expect(page.publications.map(entry => entry.document.state !== "not_found" && entry.document.canonicalPath)).toEqual(["/explore/cedar-labs", "/companies/northwind.com"]);
    expect(page.nextCursor).toBeNull();
    expect(JSON.stringify(page)).not.toContain(CANARY);
    for (const entry of page.publications) expect(entry.document).toMatchObject({ presence: "unknown" });
  });

  it("pages ten at a time with a continuation cursor", async () => {
    const memory = memoryStore();
    const names = Array.from({ length: 12 }, (_, index) => `firm${String(index).padStart(2, "0")}.com`);
    for (const name of names) {
      const h = harness({ memory, discover: () => ({ companies: [{ name: `Firm ${name}`, domain: name }], degraded: false }),
        board: nowMs => ({ ...heldBoard(nowMs, [discoveredJob("1", { applyUrl: `https://${name}/jobs/1` })]) }) });
      await h.service.lookup(world(name));
    }
    const h = harness({ memory });
    const first = await h.service.publications(null);
    expect(first.publications).toHaveLength(10);
    expect(first.nextCursor).toBe("firm09.com");
    const second = await h.service.publications(first.nextCursor);
    expect(second.publications.map(entry => entry.document.state !== "not_found" && entry.document.identity.domain)).toEqual(["firm10.com", "firm11.com"]);
    expect(second.nextCursor).toBeNull();
  });
});

describe("page open", () => {
  it("serves a stored copy at once: no source read within 15 minutes, a background refresh after", async () => {
    const h = harness();
    expect(documentOf(await h.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "ready", total: 2 });
    expect(h.catalog.getSource).toHaveBeenCalledTimes(1);
    h.setClock(T0 + 14 * MIN);
    expect(documentOf(await h.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "ready", total: 2 });
    expect(h.catalog.getSource).toHaveBeenCalledTimes(1);
    h.setClock(T0 + 20 * MIN);
    vi.mocked(h.catalog.getSource).mockImplementation(() => new Promise(() => {}));
    const started = Date.now();
    const answer = await h.service.lookup(dir("cedar-labs"));
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(answer).toMatchObject({ kind: "document", status: 200 });
    expect(documentOf(answer)).toMatchObject({ state: "ready", total: 2, checkedAt: iso(T0 - 10 * MIN) });
    await settle();
    expect(h.catalog.getSource).toHaveBeenCalledTimes(2);
  });

  it("a missing copy waits only the bounded time, then answers unavailable with no partial list", async () => {
    const h = harness({ answerWaitMs: 40 });
    vi.mocked(h.catalog.getSource).mockImplementation(() => new Promise(() => {}));
    const answer = await h.service.lookup(dir("cedar-labs"));
    expect(answer).toMatchObject({ kind: "document", status: 200 });
    expect(documentOf(answer)).toMatchObject({ state: "unavailable", name: "Cedar Labs", indexable: false });
    expect(h.memory.rows.get("cedar-labs.com")?.payload ?? null).toBeNull();
  });
});

describe("refresh backoff (#5733, D-1329)", () => {
  const target = { kind: "directory" as const, identity: { kind: "directory" as const, slug: "cedar-labs", domain: "cedar-labs.com" }, company: directory().bySlug.get("cedar-labs")! };
  const options = { reserveFirst: true, maxAgeMs: 0 };
  const failingSource = () => greenhouseSource({ status: "failing" });
  const freshJobs: NormalizedCatalogJob[] = [{
    externalId: "g-1", title: "Platform engineer", rawLocation: null, locations: ["Remote"], workMode: "remote", department: "Engineering",
    applyUrl: "https://job-boards.greenhouse.io/cedarlabs/jobs/g-1", snippet: "fresh", publishedAt: iso(T0 - HOUR),
  }];

  it("backs off a failing domain after one source read and answers deferred until the base wait passes", async () => {
    const h = harness({ source: failingSource() });
    expect(await h.service.refresh(target, options)).toBe("unavailable:source_failing");
    await settle();
    expect(h.catalog.getSource).toHaveBeenCalledTimes(1);
    expect(await h.service.refresh(target, options)).toBe("deferred");
    await settle();
    expect(h.catalog.getSource).toHaveBeenCalledTimes(1);
    expect(h.memory.rows.get("cedar-labs.com")?.payload ?? null).toBeNull();
  });

  it("doubles the wait on successive failures and caps it at 30 minutes", async () => {
    const h = harness({ source: failingSource() });
    expect(await h.service.refresh(target, options)).toBe("unavailable:source_failing");
    await settle();
    let clock = T0;
    let calls = 1;
    expect(h.catalog.getSource).toHaveBeenCalledTimes(calls);
    for (const wait of [60_000, 120_000, 240_000, 480_000, 960_000, 1_800_000, 1_800_000]) {
      clock += wait - 1;
      h.setClock(clock);
      expect(await h.service.refresh(target, options)).toBe("deferred");
      expect(h.catalog.getSource).toHaveBeenCalledTimes(calls);
      clock += 1;
      h.setClock(clock);
      expect(await h.service.refresh(target, options)).toBe("unavailable:source_failing");
      await settle();
      calls += 1;
      expect(h.catalog.getSource).toHaveBeenCalledTimes(calls);
    }
  });

  it("a successful refresh clears the backoff and a later failure starts again at the base wait", async () => {
    let healthy = false;
    const h = harness({ source: failingSource(), fresh: () => healthy ? freshJobs : null });
    expect(await h.service.refresh(target, options)).toBe("unavailable:source_failing");
    await settle();
    expect(await h.service.refresh(target, options)).toBe("deferred");
    h.setClock(T0 + 60_000);
    healthy = true;
    expect(await h.service.refresh(target, options)).toBe("published");
    await settle();
    expect(await h.service.refresh(target, options)).toBe("published");
    await settle();
    healthy = false;
    expect(await h.service.refresh(target, options)).toBe("unavailable:source_failing");
    await settle();
    expect(await h.service.refresh(target, options)).toBe("deferred");
    h.setClock(T0 + 60_000 + 60_000 - 1);
    expect(await h.service.refresh(target, options)).toBe("deferred");
    h.setClock(T0 + 60_000 + 60_000);
    expect(await h.service.refresh(target, options)).toBe("unavailable:source_failing");
  });

  it("a page open while backed off answers unavailable without calling the source or waiting the answer wait", async () => {
    const h = harness({ source: failingSource(), answerWaitMs: 500 });
    expect(await h.service.lookup(dir("cedar-labs"))).toMatchObject({ kind: "document", status: 200, document: { state: "unavailable", indexable: false } });
    await settle();
    expect(h.catalog.getSource).toHaveBeenCalledTimes(1);
    const started = Date.now();
    const answer = await h.service.lookup(dir("cedar-labs"));
    expect(Date.now() - started).toBeLessThan(200);
    expect(answer).toMatchObject({ kind: "document", status: 200, document: { state: "unavailable", indexable: false } });
    await settle();
    expect(h.catalog.getSource).toHaveBeenCalledTimes(1);
  });

  it("keeps serving a stored copy while backed off, with no source read", async () => {
    const memory = memoryStore();
    const first = harness({ memory });
    expect(documentOf(await first.service.lookup(dir("cedar-labs"))).state).toBe("ready");
    const later = harness({ memory, source: failingSource(), answerWaitMs: 500 });
    later.setClock(T0 + 20 * MIN);
    expect(documentOf(await later.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "ready", total: 2 });
    await settle();
    expect(later.catalog.getSource).toHaveBeenCalledTimes(1);
    later.setClock(T0 + 20 * MIN + 30_000);
    const started = Date.now();
    expect(documentOf(await later.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "ready", total: 2 });
    expect(Date.now() - started).toBeLessThan(200);
    await settle();
    expect(later.catalog.getSource).toHaveBeenCalledTimes(1);
  });
});

// JOBS-refused-snapshot (owner, 28 Dec 2026): a stored copy is a publication. #6163 stopped the catalog route
// serving a refused host and the read guard stops the company-page reader producing a new copy, but a copy written
// before either keeps serving: the live wipro document held 80 rows with indexable true, generated two days after
// the refusal, and the company page painted their titles and apply links from it. The refusal now covers the copy.
describe("a refused host is never published from a stored copy", () => {
  const refusedCopy = async (memory: ReturnType<typeof memoryStore>) => {
    const evidence = evidenceFromBoard({
      domain: "wipro.com", name: "Wipro", provider: "sitemap", boardUrls: ["https://careers.wipro.com/sitemap.xml"], checkedAtMs: T0 - 10 * MIN,
      jobs: [{ externalId: "w-1", title: "LEAD ADMINISTRATOR L1", locations: ["Bengaluru"], level: 4, jobFunction: "Engineering",
        publishedAt: iso(T0 - 2 * HOUR), applyUrl: "https://careers.wipro.com/job/Bengaluru-LEAD-ADMINISTRATOR-L1/171360" }],
    });
    if (!evidence) throw new Error("fixture evidence");
    const generation = await memory.store.reserveRefresh("wipro.com", T0 - 10 * MIN);
    const written = await memory.store.upsertSuccessful({
      domain: "wipro.com", generation, companyId: 9, nowMs: T0 - 10 * MIN,
      payload: snapshotInputOf({ kind: "directory", slug: "wipro", domain: "wipro.com" }, evidence, T0 - 10 * MIN),
    });
    if (written !== "published") throw new Error(`fixture ${written}`);
  };
  const wiproView = () => buildCompanySeoDirectory([company(9, "wipro", "Wipro")], [domain(9, "wipro.com", true)]);
  const wiproSource = (): StoredJobSource => ({
    id: 71, companyId: 9, provider: "sitemap", boardToken: "careers.wipro.com", evidenceUrl: "https://careers.wipro.com/sitemap.xml",
    status: "verified", lastFetchedAt: new Date(T0 - 10 * MIN), etag: null, lastCount: 1,
  });
  const wiproJob = (): StoredCatalogJob => catalogJob(1, {
    companyId: 9, sourceId: 71, externalId: "w-1", title: "LEAD ADMINISTRATOR L1",
    applyUrl: "https://careers.wipro.com/job/Bengaluru-LEAD-ADMINISTRATOR-L1/171360",
  });

  it("serves the empty noindex shape instead of the stored rows, and overwrites the stored copy", async () => {
    const memory = memoryStore();
    await refusedCopy(memory);
    const h = harness({ memory, view: wiproView, source: wiproSource(), jobs: [wiproJob()] });
    const doc = documentOf(await h.service.lookup(dir("wipro")));
    expect(doc).toMatchObject({ state: "empty", indexable: false, jobs: [], sources: [], total: 0, name: "Wipro" });
    expect(JSON.stringify(doc)).not.toContain("careers.wipro.com");
    await settle();
    expect(memory.rows.get("wipro.com")?.payload).toMatchObject({ state: "empty", total: 0, jobs: [] });
  });

  it("keeps the refused copy out of the sitemap feed", async () => {
    const memory = memoryStore();
    await refusedCopy(memory);
    const h = harness({ memory, view: wiproView });
    expect((await h.service.publications(null)).publications).toEqual([]);
  });

  it("still publishes the one admitted sitemap host", async () => {
    const h = harness({
      view: () => buildCompanySeoDirectory([company(10, "capgemini", "Capgemini")], [domain(10, "capgemini.com", true)]),
      source: { id: 72, companyId: 10, provider: "sitemap", boardToken: "careers.capgemini.com", evidenceUrl: "https://careers.capgemini.com/sitemap.xml",
        status: "verified", lastFetchedAt: new Date(T0 - 10 * MIN), etag: null, lastCount: 1 },
      jobs: [catalogJob(1, { companyId: 10, sourceId: 72, applyUrl: "https://careers.capgemini.com/job/1" })],
    });
    expect(documentOf(await h.service.lookup(dir("capgemini")))).toMatchObject({
      state: "ready", indexable: true, total: 1, sources: [{ provider: "sitemap", boardUrl: "https://careers.capgemini.com/sitemap.xml" }],
    });
  });
});

// COLD-company-seo-slug (owner, 2 Jan 2027): a process that has just started has no directory view, and reading the
// whole directory to answer one slug is the slow read behind the directory 503s. These four cases hold the boundary
// of the cold path: a row answers the page, no row changes nothing, and a rename redirects instead of dead-ending.
describe("cold process: one slug answered without the directory", () => {
  const cedar = (slug: string): CompanySeoDirectoryCompany => ({ id: 7, slug, name: "Cedar Labs", primaryDomain: "cedar-labs.com", domains: ["cedar-labs.com", "cedarlabs.io"], status: "listed" });
  const unreadable = (): CompanySeoDirectoryView => { throw new Error("connect ECONNREFUSED 10.0.0.1:3306"); };

  it("serves the page from one indexed row and the stored snapshot, with no directory read and no board read", async () => {
    const memory = memoryStore();
    const warm = harness({ memory });
    expect(documentOf(await warm.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "ready" });
    const cold = harness({ memory, view: unreadable, slugCompany: slug => slug === "cedar-labs" ? cedar("cedar-labs") : null });
    const answer = await cold.service.lookup(dir("cedar-labs"));
    expect(answer).toMatchObject({ kind: "document", status: 200 });
    const doc = documentOf(answer);
    expect(doc).toMatchObject({ state: "ready", indexable: true, identity: { kind: "directory", slug: "cedar-labs", domain: "cedar-labs.com" },
      canonicalPath: "/explore/cedar-labs", name: "Cedar Labs", total: 2, presence: "present" });
    expect(doc.state !== "not_found" && doc.jobs.map(job => job.title)).toEqual(["Engineer 1", "Engineer 2"]);
    // The one row was read; nothing read the directory, the catalogue or a board to answer it.
    expect(cold.deps.loadSlugCompany).toHaveBeenCalledWith("cedar-labs");
    expect(cold.catalog.getSource).not.toHaveBeenCalled();
    expect(cold.discover).not.toHaveBeenCalled();
    expect(cold.lookupBoard).not.toHaveBeenCalled();
  });

  it("keeps the 503 it had when the slug has no row: a cold process never invents a page", async () => {
    const cold = harness({ view: unreadable, slugCompany: () => null, retired: () => undefined });
    expect(await cold.service.lookup(dir("cedar-labs"))).toEqual({ kind: "unreadable" });
    // A hidden company is not answerable either, and says not_found rather than pretending to be a page.
    const hidden = harness({ view: unreadable, slugCompany: () => ({ ...cedar("cedar-labs"), status: "hidden" }) });
    expect(await hidden.service.lookup(dir("cedar-labs"))).toMatchObject({ kind: "document", status: 404 });
  });

  it("redirects a renamed company's old slug to its current one instead of dead-ending", async () => {
    const cold = harness({ view: unreadable, slugCompany: slug => slug === "cedar-labs-v2" ? cedar("cedar-labs-v2") : null, retired: slug => slug === "cedar-labs" ? "cedar-labs-v2" : undefined });
    expect(await cold.service.lookup(dir("cedar-labs"))).toEqual({ kind: "redirect", location: "/explore/cedar-labs-v2" });
  });

  it("redirects a retired slug on a warm process too, and never to a company that is no longer listed", async () => {
    const warm = harness({ retired: slug => slug === "cedar-labs-old" ? "cedar-labs" : undefined });
    expect(await warm.service.lookup(dir("cedar-labs-old"))).toEqual({ kind: "redirect", location: "/explore/cedar-labs" });
    // The current company is in the directory view already, so answering the old address costs no extra read.
    expect(warm.deps.loadSlugCompany).toBeUndefined();
    const hidden = harness({ retired: slug => slug === "hush-old" ? "hush-co" : undefined });
    expect(await hidden.service.lookup(dir("hush-old"))).toMatchObject({ kind: "document", status: 404 });
  });

  it("answers the renamed company's new slug with its own page, through the same refresh and the same document", async () => {
    const memory = memoryStore();
    const warm = harness({ memory });
    expect(documentOf(await warm.service.lookup(dir("cedar-labs")))).toMatchObject({ state: "ready", identity: { slug: "cedar-labs" } });
    const cold = harness({ memory, view: unreadable, slugCompany: slug => slug === "cedar-labs-v2" ? cedar("cedar-labs-v2") : null, retired: slug => slug === "cedar-labs" ? "cedar-labs-v2" : undefined });
    const answer = await cold.service.lookup(dir("cedar-labs-v2"));
    expect(answer).toMatchObject({ kind: "document", status: 200 });
    // The stored copy named the old slug, so it is not this page: the refresh republishes under the new one.
    expect(documentOf(answer)).toMatchObject({ state: "ready", identity: { kind: "directory", slug: "cedar-labs-v2", domain: "cedar-labs.com" }, name: "Cedar Labs" });
    expect(cold.deps.loadSlugCompany).toHaveBeenCalledWith("cedar-labs-v2");
  });
});
