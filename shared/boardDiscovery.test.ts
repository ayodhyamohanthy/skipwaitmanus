import { describe, expect, expectTypeOf, it } from "vitest";
import {
  BOARD_DISCOVERY_ENABLED, BOARD_DISCOVERY_MAX_ENTITY_ID_LENGTH, BOARD_DISCOVERY_MAX_TOKEN_LENGTH,
  BOARD_DISCOVERY_MAX_URL_LENGTH, BOARD_DISCOVERY_PROVIDERS, BOARD_DISCOVERY_SOURCES,
  boardCandidateFromUrl, boardDiscoveryBoardCandidateSchema, boardDiscoveryCandidateSchema,
  boardDiscoveryCompanyCandidateSchema, boardDiscoveryProviderSchema, boardDiscoverySourceSchema,
  boardDiscoveryTokenSchema, type BoardDiscoveryBoardCandidate, type BoardDiscoveryCompanyCandidate,
} from "./boardDiscovery";

const board = { source: "common_crawl", provider: "greenhouse", token: "acme", boardUrl: "https://job-boards.greenhouse.io/acme" } as const;
const company = { source: "wikidata", entityId: "Q123", name: "Acme", domain: "acme.com", employeeCount: null } as const;
const roots = [
  ["https://boards.greenhouse.io/Acme/jobs/123", "greenhouse", "https://job-boards.greenhouse.io/acme"],
  ["https://job-boards.greenhouse.io/acme/jobs/123", "greenhouse", "https://job-boards.greenhouse.io/acme"],
  ["https://jobs.lever.co/Acme/123/apply", "lever", "https://jobs.lever.co/acme"],
  ["https://jobs.ashbyhq.com/Acme/123/application", "ashby", "https://jobs.ashbyhq.com/acme"],
  ["https://apply.workable.com/Acme/j/ABC/", "workable", "https://apply.workable.com/acme/"],
  ["https://ACME.workable.com/j/ABC", "workable", "https://apply.workable.com/acme/"],
  ["https://acme.jobs.personio.de/job/123", "personio", "https://acme.jobs.personio.de"],
  ["https://acme.jobs.personio.com/job/123", "personio", "https://acme.jobs.personio.com"],
  ["https://acme.teamtailor.com/jobs/123-engineer", "teamtailor", "https://acme.teamtailor.com"],
  ["https://acme.recruitee.com/o/engineer", "recruitee", "https://acme.recruitee.com"],
] as const;

describe("board discovery contracts", () => {
  it("is released (false is the rollback) and admits the permitted providers as a named set", () => {
    expect(BOARD_DISCOVERY_ENABLED).toBe(true);
    // A set, not a count (D-1105): adding a provider means naming it here, its grammar and its canonical root.
    expect([...BOARD_DISCOVERY_PROVIDERS].sort()).toEqual(["ashby", "greenhouse", "lever", "personio", "recruitee", "smartrecruiters", "teamtailor", "workable"]);
    expect(BOARD_DISCOVERY_SOURCES).toEqual(["common_crawl", "wikidata"]);
    for (const provider of BOARD_DISCOVERY_PROVIDERS) expect(boardDiscoveryProviderSchema.parse(provider)).toBe(provider);
    for (const source of BOARD_DISCOVERY_SOURCES) expect(boardDiscoverySourceSchema.parse(source)).toBe(source);
    for (const provider of ["workday", "rippling", "bamboohr", "schema", "other"]) {
      expect(boardDiscoveryProviderSchema.safeParse(provider).success).toBe(false);
      expect(boardDiscoveryCandidateSchema.safeParse({ ...board, provider }).success).toBe(false);
    }
    expect(boardDiscoverySourceSchema.safeParse("seed").success).toBe(false);
  });

  it("round-trips source-discriminated candidates without fabricating company identity or proof", () => {
    const address = boardDiscoveryCandidateSchema.parse(JSON.parse(JSON.stringify(board)));
    const official = boardDiscoveryCandidateSchema.parse(JSON.parse(JSON.stringify(company)));
    if (address.source !== "common_crawl" || official.source !== "wikidata") throw new Error("Wrong candidate variant");
    expectTypeOf(address).toEqualTypeOf<BoardDiscoveryBoardCandidate>();
    expectTypeOf(official).toEqualTypeOf<BoardDiscoveryCompanyCandidate>();
    expect(address).toEqual(board);
    expect(official).toEqual(company);
    expect(address).not.toHaveProperty("domain");
    expect(address).not.toHaveProperty("name");
    expect(official).not.toHaveProperty("provider");
    expect(official).not.toHaveProperty("token");
  });

  it.each([
    { ...board, domain: "acme.com" }, { ...board, name: "Acme" }, { ...board, status: "verified" },
    { ...company, provider: "greenhouse" }, { ...company, token: "acme" }, { ...company, extra: true },
    { ...board, source: "wikidata" }, { ...company, source: "common_crawl" },
    { ...board, source: undefined }, { ...company, source: "unknown" },
    { ...board, token: undefined }, { ...board, boardUrl: undefined },
    { ...company, domain: undefined }, { ...company, name: undefined },
    { ...company, entityId: undefined }, { ...company, employeeCount: undefined },
  ])("rejects unknown, mixed-variant and missing fields: %j", value => {
    expect(boardDiscoveryCandidateSchema.safeParse(value).success).toBe(false);
  });

  it.each([
    { ...board, provider: "lever" }, { ...board, token: "other" },
    { ...board, boardUrl: "https://boards.greenhouse.io/acme" },
    { ...board, boardUrl: "http://job-boards.greenhouse.io/acme" },
    { ...board, boardUrl: `${board.boardUrl}/jobs/123` },
    { ...board, boardUrl: `${board.boardUrl}?tracking=1` },
    { ...board, boardUrl: `${board.boardUrl}#tracking` },
    { ...board, boardUrl: "https://job-boards.greenhouse.io:443/acme" },
    { ...board, boardUrl: "https://attacker.com/acme" },
  ])("requires matching provider/token and an already canonical stored root: %j", value => {
    expect(boardDiscoveryBoardCandidateSchema.safeParse(value).success).toBe(false);
  });

  it("uses the existing reader token and index company limits", () => {
    expect(BOARD_DISCOVERY_MAX_TOKEN_LENGTH).toBe(63);
    expect(BOARD_DISCOVERY_MAX_URL_LENGTH).toBe(2_000);
    expect(boardDiscoveryTokenSchema.parse("a-1")).toBe("a-1");
    expect(boardDiscoveryTokenSchema.safeParse("a".repeat(63)).success).toBe(true);
    // D-1105: the shared grammar here is the permissive superset so a provider that names its companies in
    // capitals (smartrecruiters: "Freshworks") can be recorded; the provider's own grammar still decides in
    // jobsIndexBoardSourceSchema. "Acme" is therefore valid at this layer and refused for greenhouse there.
    expect(boardDiscoveryTokenSchema.parse("Acme")).toBe("Acme");
    for (const token of ["", "a".repeat(64), "ac_me", "ac.me", "-acme", "acme/other", "acme\\other", "a b", "é"]) {
      expect(boardDiscoveryTokenSchema.safeParse(token).success, token).toBe(false);
    }
    const normalized = boardDiscoveryCompanyCandidateSchema.parse({ ...company, name: "  株式会社 Acme  ", domain: " ACME.COM ", employeeCount: 0 });
    expect(normalized).toEqual({ ...company, name: "株式会社 Acme", domain: "acme.com", employeeCount: 0 });
    expect(boardDiscoveryCompanyCandidateSchema.safeParse({ ...company, name: "a".repeat(160) }).success).toBe(true);
    expect(boardDiscoveryCompanyCandidateSchema.safeParse({ ...company, name: "a".repeat(161) }).success).toBe(false);
    expect(boardDiscoveryCompanyCandidateSchema.safeParse({ ...company, name: " " }).success).toBe(false);
    for (const domain of ["acme.test", "acme.localhost", "gmail.com", "127.0.0.1", "localhost", "https://acme.com", "acme.com/path", "a".repeat(256)]) {
      expect(boardDiscoveryCompanyCandidateSchema.safeParse({ ...company, domain }).success, domain).toBe(false);
    }
  });

  it("bounds Wikidata IDs and requires a nullable nonnegative safe employee count", () => {
    expect(BOARD_DISCOVERY_MAX_ENTITY_ID_LENGTH).toBe(21);
    for (const entityId of ["Q1", `Q${"9".repeat(20)}`]) {
      expect(boardDiscoveryCompanyCandidateSchema.safeParse({ ...company, entityId }).success).toBe(true);
    }
    for (const entityId of ["Q", "Q0", "Q01", "q123", " Q123", "https://www.wikidata.org/entity/Q123", `Q${"9".repeat(21)}`]) {
      expect(boardDiscoveryCompanyCandidateSchema.safeParse({ ...company, entityId }).success).toBe(false);
    }
    for (const employeeCount of [null, 0, 1, Number.MAX_SAFE_INTEGER]) {
      expect(boardDiscoveryCompanyCandidateSchema.safeParse({ ...company, employeeCount }).success).toBe(true);
    }
    for (const employeeCount of [-1, 0.1, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, "12", true]) {
      expect(boardDiscoveryCompanyCandidateSchema.safeParse({ ...company, employeeCount }).success).toBe(false);
    }
  });
});

describe("boardCandidateFromUrl", () => {
  it.each(roots)("extracts %s", (url, provider, boardUrl) => {
    const expected = { source: "common_crawl", provider, token: "acme", boardUrl };
    expect(boardCandidateFromUrl(url)).toEqual(expected);
    expect(boardDiscoveryCandidateSchema.parse(expected)).toEqual(expected);
    expect(boardCandidateFromUrl(boardUrl)).toEqual(expected);
    expect(boardCandidateFromUrl(`${boardUrl}?tracking=%2Fapi#fragment`)).toEqual(expected);
    expect(boardCandidateFromUrl(`${url}?tracking=1#application`)).toEqual(expected);
  });

  it.each(roots)("normalizes archived HTTP only on the supported host: %s", (url, provider, boardUrl) => {
    expect(boardCandidateFromUrl(url.replace("https:", "http:"))).toEqual({ source: "common_crawl", provider, token: "acme", boardUrl });
  });

  it("deduplicates board roots/job paths without collapsing identical slugs across providers", () => {
    const identities = new Set(roots.map(([url]) => {
      const candidate = boardCandidateFromUrl(url);
      if (!candidate) throw new Error(`Missing board: ${url}`);
      return `${candidate.provider}:${candidate.token}`;
    }));
    expect(identities.size).toBe(7);
    expect(boardCandidateFromUrl("HTTPS://BOARDS.GREENHOUSE.IO/ACME/")).toEqual(board);
    expect(boardCandidateFromUrl("https://jobs.lever.co/a-1/jobs/123")).toMatchObject({ provider: "lever", token: "a-1" });
  });

  it.each([
    "", "not a url", "/acme", "//jobs.lever.co/acme", "ftp://jobs.lever.co/acme", "https:///jobs.lever.co/acme",
    "https://jobs.lever.co/", "https://jobs.lever.co//acme", "https://jobs.lever.co/ac_me", "https://jobs.lever.co/ac.me",
    "https://jobs.lever.co/-acme", "https://jobs.lever.co/é", `https://jobs.lever.co/${"a".repeat(64)}`,
    "https://attacker.com/acme", "https://jobs.lever.co.attacker.com/acme", "https://sub.jobs.lever.co/acme",
    "https://jobs.lever.co./acme", "https://job%73.lever.co/acme", "https://jobs.lever.co@attacker.com/acme",
    "https://jobs.lever.co\\@attacker.com/acme", "https://user:pass@jobs.lever.co/acme", "https://@jobs.lever.co/acme",
    "https://jobs.lever.co:443/acme", "http://jobs.lever.co:80/acme", "https://jobs.lever.co:8443/acme",
    "https://jobs.lever.co:/acme", " https://jobs.lever.co/acme", "https://jobs.lever.co/acme\n",
    "https://jobs.le\tver.co/acme", "https://jobs.lever.co/acme\\jobs/1", "https://jobs.lever.co/other/../acme",
    "https://jobs.lever.co/./acme", "https://jobs.lever.co/acme/%2e%2e/other", "https://jobs.lever.co/acme%2fother",
    "https://jobs.lever.co/acme%5Cother", "https://jobs.lever.co/%2e/acme", "https://jobs.lever.co/acme/jobs%2F123",
    "https://jobs.lever.co/acme/jobs%252f123", "https://jobs.lever.co/acme/%252e%252e/other",
    "https://boards-api.greenhouse.io/v1/boards/acme", "https://api.lever.co/v0/postings/acme", "https://api.ashbyhq.com/posting-api/job-board/acme",
    "https://jobs.eu.lever.co/acme", "https://job-boards.eu.greenhouse.io/acme", "https://boards.eu.greenhouse.io/acme",
    "https://jobs.smartrecruiters.com/acme", "https://ats.rippling.com/acme/jobs", "https://acme.bamboohr.com/careers",
    "https://acme.wd1.myworkdayjobs.com/en-US/jobs", "https://acme.icims.com/jobs", "https://acme.breezy.hr",
    "https://jobs.personio.de", "https://acme.personio.de", "https://acme.jobs.personio.de.attacker.com",
    "https://sub.acme.jobs.personio.de", "https://acme-.jobs.personio.com", "https://teamtailor.com", "https://recruitee.com",
    "https://acme.teamtailor.com.attacker.com", "https://sub.acme.teamtailor.com", "https://sub.acme.recruitee.com",
    "https://apply.workable.com", "https://acme.workable.com.attacker.com", "https://sub.acme.workable.com",
  ])("rejects an unsupported or ambiguous address: %s", url => {
    expect(boardCandidateFromUrl(url)).toBeNull();
  });

  it("rejects reserved infrastructure tokens, host labels and unsafe variants of every supported address", () => {
    for (const reserved of ["api", "jobs", "embed", "j", "v0", "v1", "posting-api", "postings", "www", "app", "apply", "support"]) {
      expect(boardDiscoveryTokenSchema.safeParse(reserved).success, reserved).toBe(false);
      for (const base of ["https://boards.greenhouse.io/", "https://jobs.lever.co/", "https://jobs.ashbyhq.com/", "https://apply.workable.com/"]) {
        expect(boardCandidateFromUrl(`${base}${reserved}/acme`)).toBeNull();
      }
      for (const suffix of ["jobs.personio.de", "jobs.personio.com", "teamtailor.com", "recruitee.com", "workable.com"]) {
        expect(boardCandidateFromUrl(`https://${reserved}.${suffix}/jobs/1`)).toBeNull();
      }
    }
    for (const [url] of roots) {
      const parsed = new URL(url);
      for (const authority of [`user:pass@${parsed.host}`, `@${parsed.host}`, `${parsed.host}:443`, `${parsed.host}:8443`]) {
        expect(boardCandidateFromUrl(`https://${authority}${parsed.pathname}`)).toBeNull();
      }
    }
  });

  it("bounds raw URL work before discarding tracking data", () => {
    const base = "https://jobs.lever.co/acme?tracking=";
    expect(boardCandidateFromUrl(base + "x".repeat(BOARD_DISCOVERY_MAX_URL_LENGTH - base.length))).toMatchObject({ provider: "lever", token: "acme" });
    expect(boardCandidateFromUrl(base + "x".repeat(BOARD_DISCOVERY_MAX_URL_LENGTH - base.length + 1))).toBeNull();
    const url = `https://jobs.lever.co/${"a".repeat(63)}`;
    expect(boardCandidateFromUrl(url)).toMatchObject({ token: "a".repeat(63) });
  });
});
