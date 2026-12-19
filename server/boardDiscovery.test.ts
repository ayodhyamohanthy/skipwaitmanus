import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  COMMON_CRAWL_SCOPES, commonCrawlCollectionSchema, commonCrawlIndexUrl,
  commonCrawlPageCountSchema, latestCommonCrawlCollection, parseCommonCrawlBoardPage,
  commonCrawlRawBlockUrl, commonCrawlRawBlocksForScope, commonCrawlRawClusterIndexUrl,
  commonCrawlRawScopePrefixes, createCommonCrawlRawIndexCache, parseCommonCrawlClusterIndex,
  parseCommonCrawlRawBlock, commonCrawlWalkCollections, nextCommonCrawlWalkCollection,
  commonCrawlWalkYieldStopped,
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

describe("Common Crawl older-collection walk (D-616)", () => {
  const walkCollections = (payload: unknown) => {
    const result = commonCrawlWalkCollections(payload);
    if (!result.ok) throw new Error(result.code);
    return result.collections;
  };
  const walkIds = (payload: unknown) => walkCollections(payload).map(collection => collection.id);

  it("orders collections newest first by ordinal and skips legacy and pre-2023 ids", () => {
    expect(walkIds([descriptor("CC-MAIN-2023-06"), descriptor("CC-MAIN-2026-48"), descriptor("CC-MAIN-2026-09"),
      descriptor("CC-MAIN-2024-51"), descriptor("CC-MAIN-2022-51"), ...archives])).toEqual([
      "CC-MAIN-2026-48", "CC-MAIN-2026-09", "CC-MAIN-2024-51", "CC-MAIN-2023-06",
    ]);
    // The ordinal is the year and week, so 2026-01 is newer than 2025-53.
    expect(walkIds([descriptor("CC-MAIN-2025-53"), descriptor("CC-MAIN-2026-01")])).toEqual(["CC-MAIN-2026-01", "CC-MAIN-2025-53"]);
    // Exact duplicates collapse; conflicting optional metadata fails the whole list.
    expect(walkIds([descriptor(), descriptor()])).toEqual([descriptor().id]);
    expect(commonCrawlWalkCollections([descriptor(), { ...descriptor(), name: "Contradiction" }]))
      .toEqual({ ok: false, code: "conflicting_collections" });
    // Nothing from 2023 on: only archives and older weekly crawls.
    expect(commonCrawlWalkCollections(archives)).toEqual({ ok: false, code: "no_collections" });
    expect(commonCrawlWalkCollections([descriptor("CC-MAIN-2022-51")])).toEqual({ ok: false, code: "no_collections" });
    // Whatever is wrong with the payload still fails it whole, exactly as the latest pick does.
    expect(commonCrawlWalkCollections([descriptor(), descriptor("CC-MAIN-2013")])).toEqual({ ok: false, code: "invalid_collections" });
    expect(commonCrawlWalkCollections([descriptor(), { ...descriptor(), extra: true }])).toEqual({ ok: false, code: "invalid_collections" });
    expect(commonCrawlWalkCollections(Array.from({ length: 513 }, () => descriptor("CC-MAIN-2026-48"))))
      .toEqual({ ok: false, code: "invalid_collections" });
    expect(commonCrawlWalkCollections([])).toEqual({ ok: false, code: "no_collections" });
    expect(commonCrawlWalkCollections(null)).toEqual({ ok: false, code: "invalid_collections" });
  });

  it("walks newest, then older by ordinal; a newer crawl pre-empts and legacy ids are never chosen", () => {
    const payload = [descriptor("CC-MAIN-2023-06"), descriptor("CC-MAIN-2026-48"),
      descriptor("CC-MAIN-2026-09"), descriptor("CC-MAIN-2024-51")];
    const ordered = walkCollections(payload);
    const nextId = (walked: readonly number[], list = ordered) => {
      const next = nextCommonCrawlWalkCollection(list, walked);
      if (!next.ok) throw new Error(next.code);
      return next.collection === null ? null : next.collection.id;
    };
    expect(nextId([])).toBe("CC-MAIN-2026-48");
    expect(nextId([202648])).toBe("CC-MAIN-2026-09");
    expect(nextId([202648, 202609])).toBe("CC-MAIN-2024-51");
    expect(nextId([202648, 202609, 202451])).toBe("CC-MAIN-2023-06");
    expect(nextId([202648, 202609, 202451, 202306])).toBeNull();
    // A newer crawl in collinfo pre-empts the walk, then the walk resumes below the floor it reached.
    const preempted = walkCollections([...payload, descriptor("CC-MAIN-2026-52")]);
    expect(nextId([202648, 202609], preempted)).toBe("CC-MAIN-2026-52");
    expect(nextId([202652, 202648, 202609], preempted)).toBe("CC-MAIN-2024-51");
    // Any collection newer than the newest one walked pre-empts, not only the leader of the list.
    expect(nextId([202609], ordered)).toBe("CC-MAIN-2026-48");
    for (const bad of [[-1], [202648, Number.MAX_SAFE_INTEGER], [1.5], ["202648"], null, {}]) {
      expect(nextCommonCrawlWalkCollection(ordered, bad)).toEqual({ ok: false, code: "invalid_input" });
    }
    const old = [{ id: "CC-MAIN-2022-51", endpoint: "https://index.commoncrawl.org/CC-MAIN-2022-51-index" }];
    expect(nextCommonCrawlWalkCollection(old, [202648])).toEqual({ ok: false, code: "invalid_input" });
    expect(nextCommonCrawlWalkCollection(ordered, [])).toEqual({ ok: true, collection: ordered[0] });
  });

  it("stops a collection whose proven boards are under 1 % after its first 500 candidates", () => {
    expect(commonCrawlWalkYieldStopped(499, 0)).toBe(false);
    expect(commonCrawlWalkYieldStopped(500, 0)).toBe(true);
    expect(commonCrawlWalkYieldStopped(500, 4)).toBe(true);
    expect(commonCrawlWalkYieldStopped(500, 5)).toBe(false);
    expect(commonCrawlWalkYieldStopped(1000, 9)).toBe(true);
    expect(commonCrawlWalkYieldStopped(1000, 10)).toBe(false);
    expect(commonCrawlWalkYieldStopped(600, 6)).toBe(false);
    expect(commonCrawlWalkYieldStopped(5, 5)).toBe(false);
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
import { boardDiscoveryCandidates, boardDiscoveryCursors, boardDiscoveryMonths, boardDiscoverySources } from "../drizzle/schema";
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


describe("Common Crawl raw-index fallback boundaries", () => {
  const rawHostScope = { host: "jobs.ashbyhq.com", matchType: "host" } as const;
  const rawDomainScope = { host: "jobs.personio.de", matchType: "domain" } as const;
  const rawCollection = { id: "CC-MAIN-2026-51", endpoint: "https://index.commoncrawl.org/CC-MAIN-2026-51-index" };
  const rawHostCluster = [
    "com,acme,alpha)/a 20261214000000\tcdx-00001.gz\t10\t20\t1",
    "com,ashbyhq,jobs)/alpha/job 20261214000000\tcdx-00002.gz\t30\t40\t1",
    "com,ashbyhq,jobs)/zeta/job 20261214000000\tcdx-00003.gz\t50\t60\t1",
    "com,ashbyhq,jobs)/zeta/robots.txt 20261214000000\tcdx-00004.gz\t70\t80\t1",
    "com,ashbyhq,jobs2)/x 20261214000000\tcdx-00099.gz\t90\t100\t1",
  ].join("\n");
  const rawDomainCluster = [
    "de,personio,jobs)/exact 20261214000000\tcdx-00010.gz\t10\t20\t1",
    "de,personio,jobs,acme)/job 20261214000000\tcdx-00011.gz\t30\t40\t1",
    "de,personio,jobs2)/other 20261214000000\tcdx-00012.gz\t50\t60\t1",
    "de,personio,zeta)/other 20261214000000\tcdx-00013.gz\t70\t80\t1",
  ].join("\n");
  const blockOf = (...lines: string[]) => new Uint8Array(gzipSync(Buffer.from(lines.join("\n") + "\n")));
  const cdxLine = (url: string, status = "200") => `com,ashbyhq,jobs)/x 20261214031204 ${JSON.stringify({ url, status, mime: "text/html" })}`;

  it("derives only bounded exact-host and subdomain SURT prefixes for each declared scope", () => {
    expect(commonCrawlRawScopePrefixes(rawHostScope)).toEqual({ ok: true, prefixes: ["com,ashbyhq,jobs)/"] });
    expect(commonCrawlRawScopePrefixes(rawDomainScope)).toEqual({ ok: true, prefixes: ["de,personio,jobs)/", "de,personio,jobs,"] });
    for (const bad of [
      { host: "evil.example", matchType: "host" }, { host: "jobs.ashbyhq.com", matchType: "domain" },
      { host: "jobs.ashbyhq.com", matchType: "host", extra: true }, null,
    ]) expect(commonCrawlRawScopePrefixes(bad)).toEqual({ ok: false, code: "invalid_scope" });
  });

  it("selects the predecessor plus every block across a host range without touching its neighbor", () => {
    const parsed = parseCommonCrawlClusterIndex(rawHostCluster, [rawHostScope]);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(commonCrawlRawBlocksForScope(parsed.index, rawHostScope)).toEqual([
      { shard: "cdx-00001.gz", offset: 10, length: 20 },
      { shard: "cdx-00002.gz", offset: 30, length: 40 },
      { shard: "cdx-00003.gz", offset: 50, length: 60 },
      { shard: "cdx-00004.gz", offset: 70, length: 80 },
    ]);
    expect(commonCrawlRawBlocksForScope(parsed.index, rawDomainScope)).toEqual([]);
  });

  it("merges exact-host and subdomain blocks for a domain scope and excludes neighboring hosts", () => {
    const parsed = parseCommonCrawlClusterIndex(rawDomainCluster, [rawDomainScope]);
    if (!parsed.ok) throw new Error(parsed.code);
    expect(commonCrawlRawBlocksForScope(parsed.index, rawDomainScope)).toEqual([
      { shard: "cdx-00010.gz", offset: 10, length: 20 },
      { shard: "cdx-00011.gz", offset: 30, length: 40 },
    ]);
  });

  it("builds only official raw-index URLs with validated shard and range blocks", () => {
    expect(commonCrawlRawClusterIndexUrl(rawCollection)).toEqual({
      ok: true, url: "https://data.commoncrawl.org/cc-index/collections/CC-MAIN-2026-51/indexes/cluster.idx",
    });
    expect(commonCrawlRawBlockUrl(rawCollection, { shard: "cdx-00038.gz", offset: 10, length: 20 })).toEqual({
      ok: true, url: "https://data.commoncrawl.org/cc-index/collections/CC-MAIN-2026-51/indexes/cdx-00038.gz",
    });
    expect(commonCrawlRawClusterIndexUrl({ ...rawCollection, endpoint: "https://evil.example/index" }))
      .toEqual({ ok: false, code: "invalid_collection" });
    for (const block of [
      { shard: "../cdx-00001.gz", offset: 0, length: 1 }, { shard: "cdx-00001.gz", offset: -1, length: 1 },
      { shard: "cdx-00001.gz", offset: 0, length: 0 }, { shard: "cdx-00001.gz", offset: Number.MAX_SAFE_INTEGER, length: 1 },
      { shard: "cdx-00001.gz", offset: 0, length: 1, extra: true }, null,
    ]) expect(commonCrawlRawBlockUrl(rawCollection, block)).toEqual({ ok: false, code: "invalid_block" });
  });

  it("fails closed for malformed or unsafe cluster index lines", () => {
    for (const line of [
      "only-two\tfields", "com,acme)/a notadate\tcdx-00001.gz\t0\t10\t1",
      "com,acme)/a 20261214000000\t../cdx-00001.gz\t0\t10\t1",
      "com,acme)/a 20261214000000\tcdx-00001.gz\t-1\t10\t1",
      "com,acme)/a 20261214000000\tcdx-00001.gz\t0\t0\t1",
      "com,acme)/a 20261214000000\tcdx-00001.gz\t0\t10\t1\textra",
    ]) expect(parseCommonCrawlClusterIndex(line, [rawHostScope])).toEqual({ ok: false, code: "invalid_cluster" });
  });

  it("parses a gzipped raw CDX block into scope-filtered 200 candidates and rejects malformed blocks", () => {
    const bytes = blockOf(
      cdxLine("https://jobs.ashbyhq.com/acme/job/1"),
      cdxLine("https://jobs.ashbyhq.com/acme/job/2", "404"),
      cdxLine("https://jobs.ashbyhq.com/acme/job/3", "200"),
      `com,ashbyhq,jobs)/acme 20261214031204 ${JSON.stringify({ url: "https://jobs.ashbyhq.com/extra/job/4", status: "200", redirect: "https://jobs.ashbyhq.com/extra", truncated: "length" })}`,
      cdxLine("https://jobs.lever.co/other/1", "200"),
      cdxLine("https://boards.greenhouse.io/other/jobs/1", "200"),
    );
    const parsed = parseCommonCrawlRawBlock(bytes, rawHostScope);
    expect(parsed).toEqual({ ok: true, candidates: [
      { source: "common_crawl", provider: "ashby", token: "acme", boardUrl: "https://jobs.ashbyhq.com/acme" },
      { source: "common_crawl", provider: "ashby", token: "extra", boardUrl: "https://jobs.ashbyhq.com/extra" },
    ] });
    expect(parseCommonCrawlRawBlock(new Uint8Array([1, 2, 3]), rawHostScope)).toEqual({ ok: false, code: "invalid_block" });
    expect(parseCommonCrawlRawBlock(blockOf('com,ashbyhq,jobs)/x 20261214031204 {"url": 42, "status": "200"}'), rawHostScope))
      .toEqual({ ok: false, code: "invalid_block" });
    expect(parseCommonCrawlRawBlock(blockOf('com,ashbyhq,jobs)/x 20261214031204 {"url": "https://jobs.ashbyhq.com/a/1", "status": "200", "extra": true}'), rawHostScope))
      .toEqual({ ok: false, code: "invalid_block" });
    const long = `com,ashbyhq,jobs)/x 20261214031204 {"url":"https://jobs.ashbyhq.com/${"a".repeat(9000)}","status":"200"}`;
    expect(parseCommonCrawlRawBlock(blockOf(long), rawHostScope)).toEqual({ ok: false, code: "line_too_large" });
    const many = Array.from({ length: 3001 }, (_, i) => cdxLine(`https://jobs.ashbyhq.com/acme/job/${i}`, "404"));
    expect(parseCommonCrawlRawBlock(blockOf(...many), rawHostScope)).toEqual({ ok: false, code: "too_many_lines" });
  });

  it("caches a parsed cluster index per collection and remembers raw fallback per scope", () => {
    const parsed = parseCommonCrawlClusterIndex(rawHostCluster, [rawHostScope]);
    if (!parsed.ok) throw new Error(parsed.code);
    const cache = createCommonCrawlRawIndexCache(2);
    expect(cache.get(rawCollection.id)).toBeUndefined();
    cache.set(rawCollection.id, parsed.index);
    expect(cache.get(rawCollection.id)).toBe(parsed.index);
    expect(cache.prefersRaw(rawCollection.id, rawHostScope)).toBe(false);
    cache.preferRaw(rawCollection.id, rawHostScope);
    expect(cache.prefersRaw(rawCollection.id, rawHostScope)).toBe(true);
    expect(cache.prefersRaw(rawCollection.id, rawDomainScope)).toBe(false);
    cache.set("CC-MAIN-2026-47", parsed.index);
    cache.set("CC-MAIN-2026-48", parsed.index);
    expect(cache.get(rawCollection.id)).toBeUndefined();
  });
});


describe("board discovery raw-index fallback (D-608)", () => {
  const rawScope = { host: "jobs.personio.de", matchType: "domain" } as const;
  const rawCollection = { id: "CC-MAIN-2026-48", endpoint: "https://index.commoncrawl.org/CC-MAIN-2026-48-index" };
  const clusterText = [
    "de,personio,jobs)/exact 20261214000000\tcdx-00010.gz\t10\t20\t1",
    "de,personio,jobs,acme)/job 20261214000000\tcdx-00011.gz\t30\t40\t1",
  ].join("\n");
  const blockOf = (...lines: string[]) => new Uint8Array(gzipSync(Buffer.from(lines.join("\n") + "\n")));
  const block10 = blockOf('de,personio,jobs)/acme 20261214031204 {"url":"https://acme.jobs.personio.de/job/1","status":"200"}');
  const block11 = blockOf('de,personio,jobs,beta 20261214031204 {"url":"https://beta.jobs.personio.de/job/2","status":"200"}');
  const clusterUrl = "https://data.commoncrawl.org/cc-index/collections/CC-MAIN-2026-48/indexes/cluster.idx";
  const block10Url = "https://data.commoncrawl.org/cc-index/collections/CC-MAIN-2026-48/indexes/cdx-00010.gz";
  const block11Url = "https://data.commoncrawl.org/cc-index/collections/CC-MAIN-2026-48/indexes/cdx-00011.gz";
  const navy = { ok: false as const, status: 503, retryAfter: "120" };

  const pinnedSeed = (cursor: Record<string, unknown> = {}) => [
    [boardDiscoverySources, [{ source: "common_crawl", leaseOwner: null, leaseUntil: null, fence: BigInt(1), nextDispatchAt: HARVEST_NOW, backoffUntil: null, requestSequence: BigInt(1), inflightMonth: null, inflightScope: null, inflightPage: null, inflightKind: null, lastError: null }]],
    [boardDiscoveryMonths, [{ source: "common_crawl", month: "2026-12", requestsUsed: 1 }]],
    [boardDiscoveryCursors, [{
      source: "common_crawl", month: "2026-12", scope: "domain:jobs.personio.de",
      collectionId: rawCollection.id, collectionEndpoint: rawCollection.endpoint, totalPages: null, nextPage: BigInt(0),
      dataDispatches: 0, retryCount: 0, version: BigInt(2), state: "pending", ...cursor,
    }]],
  ] as const;
  const pageSeed = () => pinnedSeed({ totalPages: BigInt(2), nextPage: BigInt(0), state: "reading", version: BigInt(4) });
  const harness = (seed: readonly unknown[]) => {
    const fixture = createInMemoryDrizzle(seed as never);
    let at = HARVEST_NOW.getTime();
    const store = createBoardDiscoveryStore({ database: async () => fixture.db as unknown as BoardDiscoveryDatabase, clock: () => new Date(at), enabled: () => true });
    return { fixture, store, advance: (ms: number) => { at += ms; }, now: () => new Date(at) };
  };

  it("reads a throttled count and then its blocks from raw index, caching cluster.idx once and skipping the broken CDX pages", async () => {
    const h = harness(pinnedSeed());
    const cache = createCommonCrawlRawIndexCache();
    const calls: string[] = [];
    const transport = async (url: string, options?: { range?: { start: number; endInclusive: number } }) => {
      calls.push(url);
      if (url.includes("showNumPages=true")) return navy;
      if (url === clusterUrl) return { ok: true as const, status: 200, text: clusterText };
      if (url === block10Url) { expect(options?.range).toEqual({ start: 10, endInclusive: 29 }); return { ok: true as const, status: 206, text: "", bytes: block10 }; }
      if (url === block11Url) { expect(options?.range).toEqual({ start: 30, endInclusive: 69 }); return { ok: true as const, status: 206, text: "", bytes: block11 }; }
      throw new Error(`unexpected raw-index request: ${url}`);
    };
    const step = () => harvestBoardDiscoveryStep({ store: h.store, transport, source: "common_crawl", month: "2026-12", scope: rawScope, owner: HARVEST_OWNER, now: h.now, rawCache: cache });
    expect(await step()).toEqual({ status: "step", kind: "count", committed: true, next: "page" });
    expect(h.fixture.rows(boardDiscoveryCursors)[0]).toMatchObject({ collectionId: rawCollection.id, totalPages: BigInt(2), nextPage: BigInt(0), dataDispatches: 0, state: "reading" });
    h.advance(10_000);
    expect(await step()).toEqual({ status: "step", kind: "page", committed: true, next: "page" });
    h.advance(10_000);
    expect(await step()).toEqual({ status: "step", kind: "page", committed: true, next: "complete" });
    h.advance(10_000);
    expect(await step()).toEqual({ status: "complete" });
    expect(calls).toEqual([
      expect.stringContaining("showNumPages=true"),
      clusterUrl, block10Url, block11Url,
    ]);
    expect(calls.filter(url => url.includes("page=0") || url.includes("page=1"))).toEqual([]);
    expect(h.fixture.rows(boardDiscoveryMonths)[0]).toMatchObject({ requestsUsed: 4 });
    expect(h.fixture.rows(boardDiscoveryCursors)[0]).toMatchObject({ totalPages: BigInt(2), nextPage: BigInt(2), dataDispatches: 2, state: "complete" });
    expect(h.fixture.rows(boardDiscoveryCandidates).map(row => row.token).sort()).toEqual(["acme", "beta"]);
  });

  it("falls back to raw ranges when a later CDX page fails and commits the same page result and queue entries", async () => {
    const h = harness(pageSeed());
    const cache = createCommonCrawlRawIndexCache();
    const calls: string[] = [];
    const transport = async (url: string, options?: { range?: { start: number; endInclusive: number } }) => {
      calls.push(url);
      if (url.includes("page=0")) return navy;
      if (url === clusterUrl) return { ok: true as const, status: 200, text: clusterText };
      if (url === block10Url) { expect(options?.range).toEqual({ start: 10, endInclusive: 29 }); return { ok: true as const, status: 206, text: "", bytes: block10 }; }
      throw new Error(`unexpected fallback request: ${url}`);
    };
    const result = await harvestBoardDiscoveryStep({ store: h.store, transport, source: "common_crawl", month: "2026-12", scope: rawScope, owner: HARVEST_OWNER, now: h.now, rawCache: cache });
    expect(result).toEqual({ status: "step", kind: "page", committed: true, next: "page" });
    expect(calls).toEqual([expect.stringContaining("page=0"), clusterUrl, block10Url]);
    expect(h.fixture.rows(boardDiscoveryCursors)[0]).toMatchObject({ nextPage: BigInt(1), dataDispatches: 1, state: "reading" });
    expect(h.fixture.rows(boardDiscoveryCandidates).map(row => row.token)).toEqual(["acme"]);
  });

  it("records a failed raw range read with the normal cooldown, then retries the same page from the cached raw index", async () => {
    const h = harness(pageSeed());
    const cache = createCommonCrawlRawIndexCache();
    const calls: string[] = [];
    let blockAttempts = 0;
    const transport = async (url: string) => {
      calls.push(url);
      if (url.includes("page=0")) return navy;
      if (url === clusterUrl) return { ok: true as const, status: 200, text: clusterText };
      if (url === block10Url) {
        blockAttempts += 1;
        return blockAttempts === 1
          ? { ok: false as const, status: 503, retryAfter: "7200" }
          : { ok: true as const, status: 206, text: "", bytes: block10 };
      }
      throw new Error(`unexpected retry request: ${url}`);
    };
    const step = () => harvestBoardDiscoveryStep({ store: h.store, transport, source: "common_crawl", month: "2026-12", scope: rawScope, owner: HARVEST_OWNER, now: h.now, rawCache: cache });
    const failed = await step();
    expect(failed).toMatchObject({ status: "failed", code: "http_503" });
    if (failed.status !== "failed") throw new Error("expected failed");
    expect(failed.backoffUntil).toBe("2026-12-12T14:00:00.000Z");
    expect(h.fixture.rows(boardDiscoveryCursors)[0]).toMatchObject({ nextPage: BigInt(0), state: "source_unavailable" });
    expect(h.fixture.rows(boardDiscoveryCandidates)).toEqual([]);
    expect(await step()).toMatchObject({ status: "backoff", retryAt: failed.backoffUntil });
    h.advance(Date.parse(failed.backoffUntil) - h.now().getTime());
    expect(await step()).toEqual({ status: "step", kind: "page", committed: true, next: "page" });
    expect(calls.filter(url => url.includes("page=0"))).toHaveLength(1);
    expect(calls.filter(url => url === clusterUrl)).toHaveLength(1);
    expect(calls.filter(url => url === block10Url)).toHaveLength(2);
    expect(h.fixture.rows(boardDiscoveryCandidates).map(row => row.token)).toEqual(["acme"]);
  });

  it("records a failed raw cluster read with the same backoff and never fetches a block", async () => {
    const h = harness(pageSeed());
    const cache = createCommonCrawlRawIndexCache();
    const calls: string[] = [];
    const transport = async (url: string) => {
      calls.push(url);
      if (url.includes("page=0")) return navy;
      if (url === clusterUrl) return { ok: false as const, status: 429, retryAfter: "60" };
      throw new Error(`unexpected block fetch: ${url}`);
    };
    const failed = await harvestBoardDiscoveryStep({ store: h.store, transport, source: "common_crawl", month: "2026-12", scope: rawScope, owner: HARVEST_OWNER, now: h.now, rawCache: cache });
    expect(failed).toMatchObject({ status: "failed", code: "http_429", backoffUntil: "2026-12-13T12:00:00.000Z" });
    expect(calls).toEqual([expect.stringContaining("page=0"), clusterUrl]);
    expect(h.fixture.rows(boardDiscoveryCursors)[0]).toMatchObject({ nextPage: BigInt(0), state: "source_unavailable" });
  });
});

describe("board discovery older-collection walk through the harvester (D-616)", () => {
  const scopeA = { host: "jobs.personio.de", matchType: "domain" } as const;
  const scopeB = { host: "jobs.lever.co", matchType: "host" } as const;
  const keyOf = (scope: typeof scopeA | typeof scopeB): string => `${scope.matchType}:${scope.host}`;
  const fixture = (id: string) => ({
    id, name: "Fixture index", timegate: `https://index.commoncrawl.org/${id}/`,
    "cdx-api": `https://index.commoncrawl.org/${id}-index`, from: "2026-11-20T00:00:00", to: "2026-11-30T23:59:59",
  });
  const cursorSeed = (scope: typeof scopeA | typeof scopeB, over: Record<string, unknown> = {}) => ({
    source: "common_crawl", month: "2026-12", scope: keyOf(scope), collectionId: null, collectionEndpoint: null,
    totalPages: null, nextPage: BigInt(0), dataDispatches: 0, retryCount: 0, version: BigInt(0), state: "pending", ...over,
  });
  const walkSeed = (collectionId: string, over: Record<string, unknown> = {}) => ({
    source: "common_crawl", month: "2026-12", scope: `collection:${collectionId}`, collectionId,
    collectionEndpoint: over.collectionEndpoint ?? "0-0", totalPages: BigInt(Number(over.candidates ?? 0)),
    nextPage: BigInt(Number(over.provenBoards ?? 0)), version: BigInt(Number(over.admissions ?? 0)),
    dataDispatches: 0, retryCount: 0, state: "reading", ...over,
  });
  const harness = (options: {
    collections: () => unknown;
    scopes?: readonly (typeof scopeA | typeof scopeB)[];
    requestsUsed?: number;
    cursors?: readonly unknown[];
    walk?: readonly unknown[];
    extra?: readonly (readonly [unknown, readonly unknown[]])[];
  }) => {
    const scopes = options.scopes ?? [scopeA, scopeB];
    const spent = options.requestsUsed ?? 0;
    const fixtureRows = createInMemoryDrizzle([
      [boardDiscoverySources, [{ source: "common_crawl", leaseOwner: null, leaseUntil: null, fence: BigInt(spent), nextDispatchAt: HARVEST_NOW, backoffUntil: null, requestSequence: BigInt(spent), inflightMonth: null, inflightScope: null, inflightPage: null, inflightKind: null, lastError: null }]],
      [boardDiscoveryMonths, [{ source: "common_crawl", month: "2026-12", requestsUsed: options.requestsUsed ?? 0 }]],
      [boardDiscoveryCursors, [...(options.cursors ?? scopes.map(scope => cursorSeed(scope))), ...(options.walk ?? [])]],
      ...((options.extra ?? []) as readonly (readonly [unknown, readonly unknown[]])[]),
    ] as never);
    let at = HARVEST_NOW.getTime();
    const requests: string[] = [];
    const store = createBoardDiscoveryStore({
      database: async () => fixtureRows.db as unknown as BoardDiscoveryDatabase, clock: () => new Date(at), enabled: () => true, scopes,
    });
    const transport = async (url: string) => {
      requests.push(url);
      if (url === COMMON_CRAWL_COLLECTION_LIST_URL) return { ok: true as const, status: 200, text: JSON.stringify(options.collections()) };
      if (url.includes("showNumPages=true")) return { ok: true as const, status: 200, text: JSON.stringify({ pages: 1, blocks: 1, pageSize: 1 }) };
      const parsed = new URL(url);
      const id = /CC-MAIN-[0-9]{4}-[0-9]{2}/.exec(url)?.[0] ?? "";
      const ordinal = id.slice(8, 12) + id.slice(13);
      const host = parsed.searchParams.get("url") ?? "";
      return { ok: true as const, status: 200,
        text: `${JSON.stringify({ url: host === "jobs.lever.co" ? `https://jobs.lever.co/acme${ordinal}/jobs/1` : `https://acme${ordinal}.jobs.personio.de/jobs/1` })}\n` };
    };
    return {
      fixture: fixtureRows, requests,
      step: (scope: typeof scopeA | typeof scopeB) => harvestBoardDiscoveryStep({
        store, transport, source: "common_crawl", month: "2026-12", scope, owner: HARVEST_OWNER, now: () => new Date(at),
      }),
      advance: (ms = 10_000) => { at += ms; },
      walk: (collectionId: string) => fixtureRows.rows(boardDiscoveryCursors).find(row => row.scope === `collection:${collectionId}`),
      cursor: (scope: typeof scopeA | typeof scopeB) => fixtureRows.rows(boardDiscoveryCursors).find(row => row.scope === keyOf(scope)),
      listRequests: () => requests.filter(url => url === COMMON_CRAWL_COLLECTION_LIST_URL).length,
    };
  };
  /** Finish the collection the scope is pinned to: count, then its single page. */
  const finish = async (h: ReturnType<typeof harness>, scope: typeof scopeA | typeof scopeB) => {
    h.advance();
    expect(await h.step(scope)).toEqual({ status: "step", kind: "count", committed: true, next: "page" });
    h.advance();
    expect(await h.step(scope)).toEqual({ status: "step", kind: "page", committed: true, next: "complete" });
    h.advance();
  };

  it("walks the newest collection, waits for every scope, then opens the next older one from 2023", async () => {
    const h = harness({ collections: () => ["CC-MAIN-2026-47", "CC-MAIN-2026-46", "CC-MAIN-2023-51", "CC-MAIN-2022-51", "CC-MAIN-2012"].map(fixture) });
    // Scope A reads the newest collection: metadata, count, page.
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    await finish(h, scopeA);
    expect(h.walk("CC-MAIN-2026-47")).toMatchObject({ state: "reading", totalPages: BigInt(1), nextPage: BigInt(0) });
    // Scope B has not finished it: scope A waits without a request.
    expect(await h.step(scopeA)).toEqual({ status: "complete" });
    expect(await h.step(scopeA)).toEqual({ status: "complete" });
    expect(h.requests).toHaveLength(3);
    expect(h.walk("CC-MAIN-2026-46")).toBeUndefined();
    // Scope B joins the open collection, then finishes it; only then does the walk open the next older one.
    h.advance();
    expect(await h.step(scopeB)).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    await finish(h, scopeB);
    expect(await h.step(scopeB)).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    expect(h.walk("CC-MAIN-2026-47")).toMatchObject({ state: "complete" });
    expect(h.walk("CC-MAIN-2026-46")).toMatchObject({ state: "reading", collectionId: "CC-MAIN-2026-46" });
    expect(h.cursor(scopeB)).toMatchObject({ collectionId: "CC-MAIN-2026-46", state: "pending" });
    // Scope B finishes 46, then waits for scope A, which joins 46 without reading collinfo again.
    await finish(h, scopeB);
    expect(await h.step(scopeB)).toEqual({ status: "complete" });
    expect(h.walk("CC-MAIN-2026-46")).toMatchObject({ state: "reading" });
    const lists = h.listRequests();
    h.advance();
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "count", committed: true, next: "page" });
    expect(h.listRequests()).toBe(lists);
    expect(h.cursor(scopeA)).toMatchObject({ collectionId: "CC-MAIN-2026-46" });
    h.advance();
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "page", committed: true, next: "complete" });
    h.advance();
    // Both scopes finished 46: the walk opens 2023-51, never the 2022 or legacy crawl.
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    expect(h.walk("CC-MAIN-2026-46")).toMatchObject({ state: "complete" });
    expect(h.walk("CC-MAIN-2023-51")).toMatchObject({ state: "reading" });
    expect(h.walk("CC-MAIN-2022-51")).toBeUndefined();
    await finish(h, scopeA);
    expect(await h.step(scopeB)).toEqual({ status: "step", kind: "count", committed: true, next: "page" });
    h.advance();
    expect(await h.step(scopeB)).toEqual({ status: "step", kind: "page", committed: true, next: "complete" });
    h.advance();
    // Nothing older is left from 2023: the walk records the month finished and asks nothing more.
    expect(await h.step(scopeB)).toEqual({ status: "step", kind: "metadata", committed: true, next: "complete" });
    expect(h.walk("CC-MAIN-2023-51")).toMatchObject({ state: "complete", dataDispatches: 1 });
    const spent = h.requests.length;
    expect(await h.step(scopeA)).toEqual({ status: "complete" });
    expect(await h.step(scopeB)).toEqual({ status: "complete" });
    expect(h.requests).toHaveLength(spent);
    // Every request of every collection came out of the same month's budget.
    expect(h.fixture.rows(boardDiscoveryMonths)[0]).toMatchObject({ requestsUsed: spent });
    expect(spent).toBeLessThanOrEqual(100);
  });

  it("pre-empts the walk when a newer crawl appears in collinfo and resumes below the floor it reached", async () => {
    let published = ["CC-MAIN-2026-47", "CC-MAIN-2026-46", "CC-MAIN-2023-51"];
    const h = harness({ collections: () => published.map(fixture), scopes: [scopeA] });
    // Scope A walks 47 and then 46 before the new crawl is published.
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    await finish(h, scopeA);
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    await finish(h, scopeA);
    expect(h.walk("CC-MAIN-2026-46")).toMatchObject({ state: "reading" });
    // A newer crawl appears: the next metadata step pre-empts the walk to it.
    published = ["CC-MAIN-2026-48", ...published];
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    expect(h.walk("CC-MAIN-2026-46")).toMatchObject({ state: "complete" });
    expect(h.walk("CC-MAIN-2026-48")).toMatchObject({ state: "reading" });
    await finish(h, scopeA);
    // Once the newer crawl is finished, the walk resumes below the floor it had reached (46), not at 47.
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    expect(h.walk("CC-MAIN-2026-48")).toMatchObject({ state: "complete" });
    expect(h.walk("CC-MAIN-2023-51")).toMatchObject({ state: "reading" });
  });

  it("skips the rest of a collection whose proven boards are under 1 % after 500 candidates", async () => {
    const prior = {
      id: 1, source: "common_crawl", provider: "personio", token: "prior",
      boardUrl: "https://prior.jobs.personio.de", firstSeen: new Date(HARVEST_NOW.getTime() - 1000), outcome: "proven",
    };
    const h = harness({
      collections: () => ["CC-MAIN-2026-47", "CC-MAIN-2026-46"].map(fixture), scopes: [scopeA],
      cursors: [cursorSeed(scopeA, { collectionId: "CC-MAIN-2026-47", collectionEndpoint: "https://index.commoncrawl.org/CC-MAIN-2026-47-index",
        totalPages: BigInt(2), nextPage: BigInt(0), dataDispatches: 0, retryCount: 0, version: BigInt(4), state: "reading" })],
      walk: [walkSeed("CC-MAIN-2026-47", { collectionEndpoint: "1-1", candidates: 499, provenBoards: 1 })],
      extra: [[boardDiscoveryCandidates, [prior]]],
    });
    // Its next page reaches 500 candidates with one proven: the walk caps the rest of the collection.
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "page", committed: true, next: "page" });
    expect(h.walk("CC-MAIN-2026-47")).toMatchObject({ totalPages: BigInt(500), nextPage: BigInt(1), state: "capped", collectionEndpoint: "1-2" });
    expect(h.requests.filter(url => url.includes("page=0"))).toHaveLength(1);
    // The remaining page is never read: the scope ends capped and the walk opens the next older collection.
    h.advance();
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    expect(h.requests.filter(url => url.includes("CC-MAIN-2026-47-index") && url.includes("page=1"))).toEqual([]);
    expect(h.walk("CC-MAIN-2026-47")).toMatchObject({ state: "capped", totalPages: BigInt(500), nextPage: BigInt(1) });
    expect(h.walk("CC-MAIN-2026-46")).toMatchObject({ state: "reading" });
    expect(h.cursor(scopeA)).toMatchObject({ collectionId: "CC-MAIN-2026-46", state: "pending" });
  });

  it("holds the month's request budget across collections and stops at the cap before the older one starts", async () => {
    const h = harness({ collections: () => ["CC-MAIN-2026-47", "CC-MAIN-2026-46"].map(fixture), scopes: [scopeA], requestsUsed: 97 });
    expect(await h.step(scopeA)).toEqual({ status: "step", kind: "metadata", committed: true, next: "count" });
    await finish(h, scopeA);
    expect(h.fixture.rows(boardDiscoveryMonths)[0]).toMatchObject({ requestsUsed: 100 });
    // The newest collection spent the last three requests: the older one never starts this month.
    expect(await h.step(scopeA)).toEqual({ status: "capped", limit: "monthly_requests" });
    expect(h.requests).toHaveLength(3);
    expect(h.walk("CC-MAIN-2026-47")).toMatchObject({ state: "complete" });
    expect(h.walk("CC-MAIN-2026-46")).toBeUndefined();
    expect(h.cursor(scopeA)).toMatchObject({ state: "capped", totalPages: null });
    expect(h.fixture.rows(boardDiscoveryMonths)[0]).toMatchObject({ requestsUsed: 100 });
  });
});
