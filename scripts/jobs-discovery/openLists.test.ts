import { describe, expect, it } from "vitest";
import {
  STORESIGNAL_CREDIT,
  STORESIGNAL_CREDIT_LINE,
  boardWebsiteFromEvidence,
  cleanBoardName,
  dedupeProvenEntries,
  greenhousePageWebsite,
  normalizeCompanyName,
  openListCandidates,
  openListEntryLine,
  openListExisting,
  parseOpenListCsv,
  provenOpenListEntry,
  type OpenListBoardRow,
} from "./openLists";

const row = (over: Partial<OpenListBoardRow> = {}): OpenListBoardRow => ({
  ats: "greenhouse", slug: "acme", companyName: "Acme", openJobs: 10,
  boardUrl: "https://boards.greenhouse.io/acme", apiUrl: "https://boards-api.greenhouse.io/v1/boards/acme/jobs", ...over,
});

describe("open-list CSV parsing (JOBS-sources-open-lists, D-609)", () => {
  it("reads StoreSignal columns, quoted commas and empty company names", () => {
    const csv = [
      "ats,slug,company_name,open_jobs,board_url,api_url",
      'greenhouse,acme,"Acme, Inc.",12,https://boards.greenhouse.io/acme,https://boards-api.greenhouse.io/v1/boards/acme/jobs',
      "ashby,openai,,906,https://jobs.ashbyhq.com/openai,https://api.ashbyhq.com/posting-api/job-board/openai",
      "lever,spotify,,0,https://jobs.lever.co/spotify,https://api.lever.co/v0/postings/spotify?mode=json",
    ].join("\n");
    const rows = parseOpenListCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ ats: "greenhouse", slug: "acme", companyName: "Acme, Inc.", openJobs: 12 });
    expect(rows[1]).toMatchObject({ ats: "ashby", slug: "openai", companyName: "", openJobs: 906 });
    expect(rows[2].openJobs).toBe(0);
  });

  it("refuses a list missing a required column", () => {
    expect(() => parseOpenListCsv("ats,slug,company_name\nashby,openai,OpenAI")).toThrow(/missing column open_jobs/);
  });
});

describe("open-list candidate filter", () => {
  const existing = openListExisting(
    [{ name: "Stripe", domain: "stripe.com" }],
    [{ board: { provider: "ashby", token: "openai" } }],
  );

  it("keeps permitted systems with valid tokens, drops unread systems, recorded boards, staffing/test names and over-cap boards", () => {
    const rows = [
      row({ ats: "greenhouse", slug: "acme", companyName: "Acme", openJobs: 50 }),
      row({ ats: "ashby", slug: "openai", companyName: "OpenAI", openJobs: 900 }),
      row({ ats: "greenhouse", slug: "stripe", companyName: "Stripe", openJobs: 700 }),
      row({ ats: "workable", slug: "acme", companyName: "Acme", openJobs: 40 }),
      row({ ats: "smartrecruiters", slug: "acme", companyName: "Acme", openJobs: 30 }),
      row({ ats: "greenhouse", slug: "acme", companyName: "Acme", openJobs: 20 }),
      row({ ats: "greenhouse", slug: "Bad_Token", companyName: "Bad", openJobs: 10 }),
      row({ ats: "greenhouse", slug: "staffco", companyName: "StaffCo Staffing", openJobs: 10 }),
      row({ ats: "greenhouse", slug: "testboard", companyName: "Test Board", openJobs: 10 }),
      row({ ats: "greenhouse", slug: "huge", companyName: "Huge", openJobs: 1501 }),
      row({ ats: "lever", slug: "beta", companyName: "Beta", openJobs: 5 }),
    ];
    const candidates = openListCandidates(rows, existing);
    expect(candidates.map(c => `${c.system}:${c.slug}`)).toEqual(["greenhouse:acme", "lever:beta"]);
    expect(candidates[0].openJobs).toBe(50);
  });

  it("normalizes names for the existing-seed check", () => {
    expect(normalizeCompanyName("EōS Fitness")).toBe("eosfitness");
    expect(normalizeCompanyName("Acme, Inc.")).toBe("acmeinc");
  });

  it("cleans board-page decorations from the recorded name without inventing one", () => {
    expect(cleanBoardName("Careers at Eucalyptus")).toBe("Eucalyptus");
    expect(cleanBoardName("Kaseya Careers")).toBe("Kaseya");
    expect(cleanBoardName("Eye Care Partners Career Opportunities")).toBe("Eye Care Partners");
    expect(cleanBoardName("LILT (Production)")).toBe("LILT");
    expect(cleanBoardName("Stone - Linkedin")).toBe("Stone");
    expect(cleanBoardName("Acme")).toBe("Acme");
  });
});

describe("board evidence and the D-570 domain proof", () => {
  it("reads the Greenhouse board page's orgUrl or logo link, never a board host", () => {
    expect(greenhousePageWebsite('{"orgUrl":"https://www.anduril.com/"}')).toBe("https://www.anduril.com/");
    expect(greenhousePageWebsite('{"logo":{"href":"https://www.svetness.com/","url":"x"}}')).toBe("https://www.svetness.com/");
    expect(greenhousePageWebsite('{"logo":{"href":null,"url":"x"}}')).toBeUndefined();
    expect(boardWebsiteFromEvidence({ name: "Acme", jobHosts: ["job-boards.greenhouse.io"] }, '{"orgUrl":"https://acme.com/"}')).toBe("https://acme.com/");
    expect(boardWebsiteFromEvidence({ name: "Acme", jobHosts: ["job-boards.greenhouse.io"] })).toBeUndefined();
    expect(boardWebsiteFromEvidence({ name: "Acme", website: "https://www.ashbyhq.com/", jobHosts: [] })).toBeUndefined();
    expect(boardWebsiteFromEvidence({ name: "Acme", website: "https://acme.notion.site/", jobHosts: [] })).toBeUndefined();
  });

  it("ties a board to the official domain its own evidence names (Ashby website, Greenhouse job host, Greenhouse page)", () => {
    const ashby = provenOpenListEntry({
      provider: "ashby", token: "openai", openJobs: 906,
      evidence: { name: "OpenAI", website: "https://openai.com/", jobHosts: ["jobs.ashbyhq.com"] },
    });
    expect(ashby).toMatchObject({ name: "OpenAI", domain: "openai.com", board: { provider: "ashby", token: "openai" }, proof: "domain" });

    const greenhouse = provenOpenListEntry({
      provider: "greenhouse", token: "stripe", openJobs: 745,
      evidence: { name: "Stripe", jobHosts: ["stripe.com"] },
    });
    expect(greenhouse).toMatchObject({ name: "Stripe", domain: "stripe.com", proof: "domain" });

    const page = provenOpenListEntry({
      provider: "greenhouse", token: "andurilindustries", openJobs: 2636,
      evidence: { name: "Anduril Industries", jobHosts: ["boards.greenhouse.io"] },
      pageHtml: '{"orgUrl":"https://www.anduril.com/"}',
    });
    expect(page).toMatchObject({ name: "Anduril Industries", domain: "anduril.com", proof: "domain" });
  });

  it("records nothing when the board's evidence names no official domain or only a board vendor", () => {
    expect(provenOpenListEntry({
      provider: "greenhouse", token: "prolificacademicltd", openJobs: 4174,
      evidence: { name: "Prolific Academic Ltd", jobHosts: ["job-boards.greenhouse.io"] },
    })).toBeNull();
    expect(provenOpenListEntry({
      provider: "ashby", token: "acme", openJobs: 5,
      evidence: { name: "Acme", website: "https://jobs.ashbyhq.com/acme", jobHosts: [] },
    })).toBeNull();
    expect(provenOpenListEntry({
      provider: "greenhouse", token: "acme", openJobs: 5,
      evidence: { name: "Acme", jobHosts: ["boards.greenhouse.io"] },
      pageHtml: '{"orgUrl":"https://www.greenhouse.io/"}',
    })).toBeNull();
    // A job site or social profile is never a company official domain (C6 Bank named linkedin.com in the Dec 2026 run).
    expect(provenOpenListEntry({
      provider: "greenhouse", token: "c6bank", openJobs: 20,
      evidence: { name: "C6 Bank", website: "https://www.linkedin.com/company/c6-bank/", jobHosts: [] },
    })).toBeNull();
  });
});

describe("dedupe, line format and the licence credit", () => {
  const existing = openListExisting([{ name: "Stripe", domain: "stripe.com" }], []);
  const entry = (name: string, domain: string, token = name.toLowerCase()) => ({
    name, domain, board: { provider: "ashby" as const, token }, openJobs: 10, proof: "domain" as const,
  });

  it("keeps one entry per domain and name and skips the existing seed", () => {
    const kept = dedupeProvenEntries([
      entry("Stripe", "stripe.com"),
      entry("Acme", "acme.com"),
      entry("Acme Inc", "acme.com"),
      entry("Acme Two", "acme.com"),
      entry("Beta", "beta.io"),
    ], existing);
    expect(kept.map(e => e.name)).toEqual(["Acme", "Beta"]);
  });

  it("formats a seed line and carries the StoreSignal credit with its link and licence", () => {
    expect(openListEntryLine(entry("Acme", "acme.com"))).toBe('  { name: "Acme", domain: "acme.com", board: { provider: "ashby", token: "acme" } },');
    expect(STORESIGNAL_CREDIT_LINE).toContain("StoreSignal ATS job boards directory");
    expect(STORESIGNAL_CREDIT_LINE).toContain(STORESIGNAL_CREDIT.url);
    expect(STORESIGNAL_CREDIT_LINE).toContain("CC BY 4.0");
    expect(STORESIGNAL_CREDIT_LINE).toContain(STORESIGNAL_CREDIT.licenseUrl);
  });
});
