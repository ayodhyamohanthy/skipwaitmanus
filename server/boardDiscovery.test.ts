import { describe, expect, it } from "vitest";
import {
  COMMON_CRAWL_SCOPES, commonCrawlCollectionSchema, commonCrawlIndexUrl,
  commonCrawlPageCountSchema, latestCommonCrawlCollection, parseCommonCrawlBoardPage,
} from "./boardDiscovery";

const descriptor = (id = "CC-MAIN-2026-48") => ({
  id, name: "Fixture index", timegate: `https://index.commoncrawl.org/${id}/`,
  "cdx-api": `https://index.commoncrawl.org/${id}-index`,
  from: "2026-11-20T00:00:00", to: "2026-11-30T23:59:59",
});
const archives = ["CC-MAIN-2012", "CC-MAIN-2009-2010", "CC-MAIN-2008-2009"].map(id => ({
  ...descriptor(id), name: "Historical archive fixture",
  from: `${id.slice(8, 12)}-01-01T00:00:00`, to: `${id.slice(-4)}-12-31T23:59:59`,
}));
const collection = { id: descriptor().id, endpoint: descriptor()["cdx-api"] };
const hostScope = { host: "jobs.lever.co", matchType: "host" } as const;
const row = (url = "https://jobs.lever.co/acme/jobs/1") => JSON.stringify({ url });
const success = (text: string) => {
  const result = parseCommonCrawlBoardPage(text);
  if (!result.ok) throw new Error(result.code);
  return result.candidates;
};

describe("Common Crawl collection boundary", () => {
  it("selects the semantic latest year/week, not metadata order or a pinned collection", () => {
    const latest = descriptor("CC-MAIN-2027-02");
    expect(latestCommonCrawlCollection([descriptor("CC-MAIN-2026-53"), latest, descriptor()]))
      .toEqual({ ok: true, collection: { id: latest.id, endpoint: latest["cdx-api"] } });
    expect(latestCommonCrawlCollection([descriptor("CC-MAIN-2026-09"), descriptor("CC-MAIN-2026-48")]))
      .toEqual({ ok: true, collection });
    expect(commonCrawlCollectionSchema.parse(collection)).toEqual(collection);
    expect(latestCommonCrawlCollection([{ id: collection.id, "cdx-api": collection.endpoint }]))
      .toEqual({ ok: true, collection });
  });

  it("accepts exact duplicates, rejects contradictory optional metadata, and bounds descriptors", () => {
    expect(latestCommonCrawlCollection([descriptor(), descriptor()])).toEqual({ ok: true, collection });
    expect(latestCommonCrawlCollection([descriptor(), { ...descriptor(), name: "Contradiction" }]))
      .toEqual({ ok: false, code: "conflicting_collections" });
    expect(latestCommonCrawlCollection(Array.from({ length: 512 }, () => descriptor())).ok).toBe(true);
    expect(latestCommonCrawlCollection(Array.from({ length: 513 }, () => descriptor())))
      .toEqual({ ok: false, code: "invalid_collections" });
    expect(latestCommonCrawlCollection([])).toEqual({ ok: false, code: "no_collections" });
  });

  it("accepts 130 descriptors including the three documented legacy archives, selecting only a modern index", () => {
    const latest = descriptor("CC-MAIN-2026-47");
    const older = Array.from({ length: 126 }, (_, index) =>
      descriptor(`CC-MAIN-${2023 + Math.floor(index / 53)}-${String(index % 53 + 1).padStart(2, "0")}`));
    const payload = [latest, ...older, ...archives];
    expect(payload).toHaveLength(130);
    expect(latestCommonCrawlCollection(payload))
      .toEqual({ ok: true, collection: { id: latest.id, endpoint: latest["cdx-api"] } });
  });

  it("validates archive-only metadata but never selects or builds a request for those archives", () => {
    expect(latestCommonCrawlCollection(archives)).toEqual({ ok: false, code: "no_collections" });
    for (const archive of archives) {
      expect(latestCommonCrawlCollection([archive])).toEqual({ ok: false, code: "no_collections" });
      const legacy = { id: archive.id, endpoint: archive["cdx-api"] };
      expect(commonCrawlCollectionSchema.safeParse(legacy).success).toBe(false);
      expect(commonCrawlIndexUrl(legacy, hostScope, null)).toEqual({ ok: false, code: "invalid_collection" });
    }
  });

  it("validates legacy endpoint, timegate and metadata just as strictly as modern descriptors", () => {
    for (const archive of archives) {
      const malformed = [
        { ...archive, "cdx-api": `${archive["cdx-api"]}?url=evil` },
        { ...archive, "cdx-api": "https://index.commoncrawl.org/CC-MAIN-2026-47-index" },
        { ...archive, "cdx-api": archive["cdx-api"].replace(".org/", ".org:443/") },
        { ...archive, timegate: "https://evil.example/" }, { ...archive, timegate: `${archive.timegate}#evil` },
        { ...archive, from: "not a date" }, { ...archive, extra: true },
      ];
      for (const invalid of malformed) {
        expect(latestCommonCrawlCollection([descriptor(), invalid])).toEqual({ ok: false, code: "invalid_collections" });
      }
      expect(latestCommonCrawlCollection([archive, { ...archive, name: "Contradiction" }]))
        .toEqual({ ok: false, code: "conflicting_collections" });
    }
  });

  it.each(["CC-MAIN-2013", "CC-MAIN-2026", "CC-MAIN-2010-2011", "CC-MAIN-2009-2008", "CC-MAIN-2008-2010"])
    ("rejects unknown year/year-range descriptors rather than ignoring them: %s", id => {
      expect(latestCommonCrawlCollection([descriptor(), descriptor(id)]))
        .toEqual({ ok: false, code: "invalid_collections" });
    });

  it.each([
    null, {}, "[]", [null], [{ ...descriptor(), id: "CC-MAIN-2026-00" }],
    [{ ...descriptor(), id: "CC-MAIN-2026-54" }], [{ ...descriptor(), id: "CC-MAIN-2026-9" }],
    [{ ...descriptor(), id: "CC-MAIN-2026-48/../evil" }], [{ ...descriptor(), name: 42 }],
    [{ ...descriptor(), name: "x".repeat(257) }], [{ ...descriptor(), timegate: "https://evil.example/" }],
    [{ ...descriptor(), from: "not a date" }], [{ ...descriptor(), to: 42 }],
    [{ ...descriptor(), from: "2026-02-30T00:00:00" }], [{ ...descriptor(), extra: true }],
    [descriptor(), { ...descriptor("CC-MAIN-2025-48"), "cdx-api": "https://evil.example/" }],
  ])("rejects the whole malformed metadata payload: %j", payload => {
    expect(latestCommonCrawlCollection(payload)).toEqual({ ok: false, code: "invalid_collections" });
  });

  it.each([
    "http://index.commoncrawl.org/CC-MAIN-2026-48-index",
    "https://evil.example/CC-MAIN-2026-48-index",
    "https://index.commoncrawl.org.evil.example/CC-MAIN-2026-48-index",
    "https://user:pass@index.commoncrawl.org/CC-MAIN-2026-48-index",
    "https://index.commoncrawl.org:443/CC-MAIN-2026-48-index",
    "https://index.commoncrawl.org/CC-MAIN-2026-47-index",
    "https://index.commoncrawl.org/CC-MAIN-2026-48-index/",
    "https://index.commoncrawl.org/other/../CC-MAIN-2026-48-index",
    "https://index.commoncrawl.org/CC-MAIN-2026-48-index?url=evil",
    "https://index.commoncrawl.org/CC-MAIN-2026-48-index#evil",
  ])("never follows an endpoint variant: %s", endpoint => {
    expect(commonCrawlCollectionSchema.safeParse({ ...collection, endpoint }).success).toBe(false);
    expect(latestCommonCrawlCollection([{ ...descriptor(), "cdx-api": endpoint }]).ok).toBe(false);
    expect(commonCrawlIndexUrl({ ...collection, endpoint }, hostScope, null))
      .toEqual({ ok: false, code: "invalid_collection" });
  });
});

describe("Common Crawl compressed-block pagination", () => {
  it.each([0, 1, 2, 3001, Number.MAX_SAFE_INTEGER])("accepts %i blocks, not row counts", blocks => {
    expect(commonCrawlPageCountSchema.parse({ pages: blocks, blocks, pageSize: 1 }))
      .toEqual({ pages: blocks, blocks, pageSize: 1 });
  });
  it.each([
    { pages: 1, blocks: 3000, pageSize: 1 }, { pages: 0, blocks: 1, pageSize: 1 },
    { pages: 1, blocks: 0, pageSize: 1 }, { pages: 1, blocks: 1, pageSize: 0 },
    { pages: 1, blocks: 2, pageSize: 2 }, { pages: -1, blocks: -1, pageSize: 1 },
    { pages: 0.5, blocks: 0.5, pageSize: 1 }, { pages: "1", blocks: 1, pageSize: 1 },
    { pages: Number.MAX_SAFE_INTEGER + 1, blocks: Number.MAX_SAFE_INTEGER + 1, pageSize: 1 },
    { pages: Infinity, blocks: Infinity, pageSize: 1 }, { pages: 1, blocks: NaN, pageSize: 1 },
    { pages: 1, blocks: 1 }, { pages: 1, blocks: 1, pageSize: 1, rows: 3000 },
  ])("rejects invalid counts: %j", payload => {
    expect(commonCrawlPageCountSchema.safeParse(payload).success).toBe(false);
  });

  it("builds only the exact declared host/domain scopes and fixed query parameters", () => {
    expect(COMMON_CRAWL_SCOPES).toEqual([
      ...["boards.greenhouse.io", "job-boards.greenhouse.io", "jobs.lever.co", "jobs.ashbyhq.com", "apply.workable.com"]
        .map(host => ({ host, matchType: "host" })),
      ...["recruitee.com", "teamtailor.com", "jobs.personio.de", "jobs.personio.com", "workable.com"]
        .map(host => ({ host, matchType: "domain" })),
    ]);
    for (const scope of COMMON_CRAWL_SCOPES) {
      for (const page of [null, 0, 12, Number.MAX_SAFE_INTEGER]) {
        const result = commonCrawlIndexUrl(collection, scope, page);
        if (!result.ok) throw new Error(result.code);
        const url = new URL(result.url);
        expect(`${url.origin}${url.pathname}`).toBe(collection.endpoint);
        expect(Object.fromEntries(url.searchParams)).toEqual({
          url: scope.host, matchType: scope.matchType, pageSize: "1",
          ...(page === null ? { showNumPages: "true" } : { page: String(page), output: "json", fl: "url", filter: "=status:200" }),
        });
        expect(url.hash).toBe("");
      }
    }
  });

  it("rejects mutated scopes, collection fields and invalid page numbers before building URLs", () => {
    for (const host of ["evil.example", "smartrecruiters.com", "bamboohr.com", "rippling.com", "myworkdayjobs.com", "jobs.lever.co?url=evil"]) {
      expect(commonCrawlIndexUrl(collection, { ...hostScope, host }, 0))
        .toEqual({ ok: false, code: "invalid_scope" });
    }
    expect(commonCrawlIndexUrl(collection, { ...hostScope, matchType: "domain" }, 0).ok).toBe(false);
    expect(commonCrawlIndexUrl(collection, { ...hostScope, extra: true }, 0).ok).toBe(false);
    expect(commonCrawlIndexUrl({ ...collection, extra: true }, hostScope, 0).ok).toBe(false);
    for (const page of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(commonCrawlIndexUrl(collection, hostScope, page)).toEqual({ ok: false, code: "invalid_page" });
    }
  });
});

describe("Common Crawl NDJSON board pages", () => {
  it("canonicalizes supported URLs and deduplicates provider/token across aliases and job paths", () => {
    const urls = [
      "http://boards.greenhouse.io/ACME/jobs/1", "https://job-boards.greenhouse.io/acme/jobs/2",
      "https://jobs.lever.co/acme/1", "https://jobs.ashbyhq.com/acme/1",
      "https://apply.workable.com/acme/j/1", "https://acme.workable.com/j/2",
      "https://acme.recruitee.com/o/a", "https://acme.teamtailor.com/jobs/1",
      "https://acme.jobs.personio.de/job/1",
    ];
    const candidates = success(urls.map(url => row(url)).join("\r\n") + "\r\n");
    expect(candidates.map(candidate => `${candidate.provider}:${candidate.token}`))
      .toEqual(["greenhouse:acme", "lever:acme", "ashby:acme", "workable:acme", "recruitee:acme", "teamtailor:acme", "personio:acme"]);
    expect(candidates[0].boardUrl).toBe("https://job-boards.greenhouse.io/acme");
  });

  it.each(["de", "com"])("preserves the Personio %s host and deduplicates its own job paths", suffix => {
    const boardUrl = `https://acme.jobs.personio.${suffix}`;
    expect(success([row(`${boardUrl}/job/1`), row(`${boardUrl}/job/2`)].join("\n")))
      .toEqual([{ source: "common_crawl", provider: "personio", token: "acme", boardUrl }]);
  });

  it("rejects ambiguous provider/token identities with different canonical URLs, with no partial result", () => {
    const de = row("https://acme.jobs.personio.de/job/1"), com = row("https://acme.jobs.personio.com/job/2");
    for (const pair of [[de, com], [com, de]]) {
      expect(parseCommonCrawlBoardPage([row(), ...pair].join("\n")))
        .toEqual({ ok: false, code: "conflicting_candidate" });
    }
  });

  it("discards restricted, infrastructure and unsupported URLs without marking a page as the end", () => {
    const text = ["https://jobs.smartrecruiters.com/acme", "https://acme.bamboohr.com/careers",
      "https://ats.rippling.com/acme/jobs", "https://acme.wd1.myworkdayjobs.com/jobs",
      "https://api.lever.co/v0/postings/acme", "https://jobs.lever.co:443/acme", "", "not a url"]
      .map(url => row(url)).join("\n");
    expect(parseCommonCrawlBoardPage(text)).toEqual({ ok: true, candidates: [] });
    for (const empty of ["", "\n", " \r\n\t"]) expect(parseCommonCrawlBoardPage(empty)).toEqual({ ok: true, candidates: [] });
  });

  it.each(["{}", "null", "[]", '"url"', '{"url":42}', '{"url":null}', '{"url":"https://jobs.lever.co/acme","status":"200"}'])
    ("rejects the whole page for an invalid row: %s", invalid => {
      expect(parseCommonCrawlBoardPage(`${row()}\n${invalid}`)).toEqual({ ok: false, code: "invalid_row" });
    });
  it("closes malformed JSON without leaking URLs, raw rows or partial candidates", () => {
    expect(parseCommonCrawlBoardPage(`${row()}\n{"url":"sensitive`)).toEqual({ ok: false, code: "invalid_json" });
  });
  it("bounds lines at 3000 with an optional final newline; empty lines cannot bypass it", () => {
    expect(success(`${Array.from({ length: 3000 }, () => row()).join("\n")}\n`)).toHaveLength(1);
    expect(parseCommonCrawlBoardPage(Array.from({ length: 3001 }, () => row()).join("\n")))
      .toEqual({ ok: false, code: "too_many_lines" });
    expect(parseCommonCrawlBoardPage("\n".repeat(3001))).toEqual({ ok: false, code: "too_many_lines" });
  });
  it("measures UTF-8 bytes, accepting exactly 8 KiB per line and 4 MiB per page", () => {
    const sizedRow = (bytes: number) => row() + " ".repeat(bytes - Buffer.byteLength(row()));
    expect(success(sizedRow(8192))).toHaveLength(1);
    expect(parseCommonCrawlBoardPage(sizedRow(8193))).toEqual({ ok: false, code: "line_too_large" });
    expect(parseCommonCrawlBoardPage(row("é".repeat(4096)))).toEqual({ ok: false, code: "line_too_large" });
    const page = `${Array.from({ length: 511 }, () => sizedRow(8191)).join("\n")}\n${sizedRow(8192)}`;
    expect(Buffer.byteLength(page)).toBe(4 * 1024 * 1024);
    expect(success(page)).toHaveLength(1);
    expect(parseCommonCrawlBoardPage(`${page} `)).toEqual({ ok: false, code: "page_too_large" });
    expect(parseCommonCrawlBoardPage(row("é".repeat(2 * 1024 * 1024)))).toEqual({ ok: false, code: "page_too_large" });
  });
});

// ---------------------------------------------------------------- transport composition (runtime row)
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { createBoardDiscoveryStore, type BoardDiscoveryDatabase } from "./boardDiscoveryStore";
import { boardDiscoveryCursors, boardDiscoveryMonths, boardDiscoverySources } from "../drizzle/schema";
import { boardDiscoveryRetryAfter, COMMON_CRAWL_COLLECTION_LIST_URL, harvestBoardDiscoveryStep } from "./boardDiscovery";

const HARVEST_NOW = new Date("2026-12-12T12:00:00.000Z");
const HARVEST_OWNER = "0123456789abcdef0123456789abcdef";
const harvestScope = { host: "jobs.personio.de", matchType: "domain" } as const;
const collectionPayload = [{
  id: "CC-MAIN-2026-47", name: "Fixture index", timegate: "https://index.commoncrawl.org/CC-MAIN-2026-47/",
  "cdx-api": "https://index.commoncrawl.org/CC-MAIN-2026-47-index",
  from: "2026-11-20T00:00:00", to: "2026-11-30T23:59:59",
}];
const harvestSeed = () => [
  [boardDiscoverySources, [{ source: "common_crawl", leaseOwner: null, leaseUntil: null, fence: BigInt(0), nextDispatchAt: HARVEST_NOW, backoffUntil: null, requestSequence: BigInt(0), inflightMonth: null, inflightScope: null, inflightPage: null, inflightKind: null, lastError: null }]],
  [boardDiscoveryMonths, [{ source: "common_crawl", month: "2026-12", requestsUsed: 0 }]],
  [boardDiscoveryCursors, [{ source: "common_crawl", month: "2026-12", scope: "domain:jobs.personio.de", collectionId: null, collectionEndpoint: null, totalPages: null, nextPage: BigInt(0), dataDispatches: 0, retryCount: 0, version: BigInt(0), state: "pending" }]],
] as const;

describe("board discovery transport composition (runtime row)", () => {
  it("parses Retry-After seconds and dates, never returning a past instant", () => {
    expect(boardDiscoveryRetryAfter("120", HARVEST_NOW.getTime())).toBe("2026-12-12T12:02:00.000Z");
    expect(boardDiscoveryRetryAfter(new Date(HARVEST_NOW.getTime() + 60_000).toUTCString(), HARVEST_NOW.getTime()))
      .toBe("2026-12-12T12:01:00.000Z");
    expect(boardDiscoveryRetryAfter("0", HARVEST_NOW.getTime())).toBe("2026-12-12T12:00:00.000Z");
    expect(boardDiscoveryRetryAfter("invalid", HARVEST_NOW.getTime())).toBeNull();
    expect(boardDiscoveryRetryAfter(null, HARVEST_NOW.getTime())).toBeNull();
  });

  it("runs metadata → count → page through one transport and settles the scope complete", async () => {
    const fixture = createInMemoryDrizzle(harvestSeed() as never);
    let at = HARVEST_NOW.getTime();
    const store = createBoardDiscoveryStore({ database: async () => fixture.db as unknown as BoardDiscoveryDatabase, clock: () => new Date(at), enabled: () => true });
    const requests: string[] = [];
    const transport = async (url: string) => {
      requests.push(url);
      if (url === COMMON_CRAWL_COLLECTION_LIST_URL) return { ok: true as const, status: 200, text: JSON.stringify(collectionPayload) };
      if (url.includes("showNumPages=true")) return { ok: true as const, status: 200, text: JSON.stringify({ pages: 1, blocks: 1, pageSize: 1 }) };
      return { ok: true as const, status: 200, text: `${JSON.stringify({ url: "https://acme.jobs.personio.de/jobs/1" })}\n` };
    };
    const run = () => harvestBoardDiscoveryStep({ store, transport, source: "common_crawl", month: "2026-12", scope: harvestScope, owner: HARVEST_OWNER, now: () => new Date(at) });
    expect(await run()).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    at += 10_000;
    expect(await run()).toEqual({ status: "step", kind: "count", committed: true, next: "page" });
    at += 10_000;
    expect(await run()).toEqual({ status: "step", kind: "page", committed: true, next: "complete" });
    expect(requests).toHaveLength(3);
    expect(requests[0]).toBe(COMMON_CRAWL_COLLECTION_LIST_URL);
    expect(requests[1]).toContain("showNumPages=true");
    at += 10_000;
    expect(await run()).toEqual({ status: "complete" });
    expect(requests).toHaveLength(3);
  });

  it("records a source failure with its cooldown and never dispatches during backoff", async () => {
    const fixture = createInMemoryDrizzle(harvestSeed() as never);
    let at = HARVEST_NOW.getTime();
    const store = createBoardDiscoveryStore({ database: async () => fixture.db as unknown as BoardDiscoveryDatabase, clock: () => new Date(at), enabled: () => true });
    let calls = 0;
    const transport = async () => { calls += 1; return { ok: false as const, status: 429, retryAfter: "7200" }; };
    const failed = await harvestBoardDiscoveryStep({ store, transport, source: "common_crawl", month: "2026-12", scope: harvestScope, owner: HARVEST_OWNER, now: () => new Date(at) });
    expect(failed).toMatchObject({ status: "failed", code: "http_429" });
    if (failed.status !== "failed") throw new Error("failed");
    // A 429 blocks at least 24 hours even when Retry-After is shorter, and the longer value wins.
    expect(failed.backoffUntil).toBe("2026-12-13T12:00:00.000Z");
    expect(await harvestBoardDiscoveryStep({ store, transport, source: "common_crawl", month: "2026-12", scope: harvestScope, owner: HARVEST_OWNER, now: () => new Date(at) }))
      .toEqual({ status: "backoff", retryAt: "2026-12-13T12:00:00.000Z" });
    expect(calls).toBe(1);
  });

  it("records an invalid metadata payload as invalid_schema without advancing the cursor", async () => {
    const fixture = createInMemoryDrizzle(harvestSeed() as never);
    const store = createBoardDiscoveryStore({ database: async () => fixture.db as unknown as BoardDiscoveryDatabase, clock: () => HARVEST_NOW, enabled: () => true });
    const failed = await harvestBoardDiscoveryStep({
      store, source: "common_crawl", month: "2026-12", scope: harvestScope, owner: HARVEST_OWNER, now: () => HARVEST_NOW,
      transport: async () => ({ ok: true as const, status: 200, text: "not json" }),
    });
    expect(failed).toMatchObject({ status: "failed", code: "invalid_schema", backoffUntil: "2026-12-12T13:00:00.000Z" });
    expect(fixture.rows(boardDiscoveryCursors)[0]).toMatchObject({ collectionId: null, state: "source_unavailable" });
  });

  it("does nothing while the rollback switch is off", async () => {
    const store = createBoardDiscoveryStore({ database: async () => null, enabled: () => false });
    let calls = 0;
    const result = await harvestBoardDiscoveryStep({
      store, source: "common_crawl", month: "2026-12", scope: harvestScope, owner: HARVEST_OWNER, now: () => HARVEST_NOW,
      transport: async () => { calls += 1; return { ok: true as const, status: 200, text: "[]" }; },
    });
    expect(result).toEqual({ status: "off" });
    expect(calls).toBe(0);
  });
});
