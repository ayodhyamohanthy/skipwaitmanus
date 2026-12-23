import { describe, expect, it } from "vitest";
import {
  boardSourceFromUrl,
  jobsIndexDailyCap,
  jobsIndexRunCheckLimit,
  jobsIndexRunRecordSchema,
  utcDayBounds,
  JOBS_INDEX_CANDIDATE_LIMIT,
  JOBS_INDEX_CAP_LADDER,
  JOBS_INDEX_LADDER_MIN_READS,
  JOBS_INDEX_DAILY_ADDITION_LIMIT,
  JOBS_INDEX_ENABLED,
  JOBS_INDEX_EVIDENCE_MARKER,
  jobsIndexBoardSourceSchema,
  jobsIndexCandidateSchema,
  jobsIndexSweepResultSchema,
  jobsIndexEvidenceUrl,
  JOBS_INDEX_PROVIDERS,
  type JobsIndexRunRecord,
} from "./jobsIndex";

const company = { name: "Acme", domain: "acme.com" };

describe("worldwide jobs-index contract", () => {
  it("is released (SEARCH-jobs-index-release; false is the rollback) and bounds both a sweep and its daily additions", () => {
    expect(JOBS_INDEX_ENABLED).toBe(true);
    // A run at the ladder's top step (5,000 a day) checks up to 417 companies an hour; 500 bounds any run.
    expect(JOBS_INDEX_CANDIDATE_LIMIT).toBe(500);
    expect(JOBS_INDEX_DAILY_ADDITION_LIMIT).toBe(200);
    expect(JOBS_INDEX_CAP_LADDER).toEqual([200, 1000, 5000]);
    expect(JOBS_INDEX_EVIDENCE_MARKER).toBe("skipwait-jobs-index-proof-v1");
  });

  it("accepts only a company name and verified-domain candidate", () => {
    expect(jobsIndexCandidateSchema.parse(company)).toEqual(company);
    for (const input of [
      { ...company, query: "Acme hiring" },
      { ...company, userId: 7 },
      { ...company, email: "person@example.invalid" },
      { ...company, domain: "acme.invalid" },
      { name: "", domain: "acme.com" },
    ]) expect(jobsIndexCandidateSchema.safeParse(input).success).toBe(false);
  });

  it("accepts every provider's canonical board root, with the provider set named explicitly", () => {
    const roots = [
      ["greenhouse", "https://job-boards.greenhouse.io/acme", "acme"],
      ["ashby", "https://jobs.ashbyhq.com/acme", "acme"],
      ["lever", "https://jobs.lever.co/acme", "acme"],
      ["lever", "https://jobs.eu.lever.co/acme", "acme"],
      ["workable", "https://apply.workable.com/acme/", "acme"],
      ["personio", "https://acme.jobs.personio.de", "acme"],
      ["personio", "https://acme.jobs.personio.com", "acme"],
      ["teamtailor", "https://acme.teamtailor.com", "acme"],
      ["recruitee", "https://acme.recruitee.com", "acme"],
      ["smartrecruiters", "https://api.smartrecruiters.com/v1/companies/Freshworks/postings", "Freshworks"],
    ] as const;
    // A set, not a count (D-1105): adding a provider means naming it here, with its grammar and its canonical
    // root, rather than bumping a number and hoping the root was thought about.
    expect([...JOBS_INDEX_PROVIDERS].sort()).toEqual(["ashby", "greenhouse", "lever", "personio", "recruitee", "smartrecruiters", "teamtailor", "workable"]);
    for (const [provider, root, boardToken] of roots) {
      const source = { provider, boardToken, evidenceUrl: jobsIndexEvidenceUrl(root) };
      expect(jobsIndexBoardSourceSchema.parse(source)).toEqual(source);
      expect(boardSourceFromUrl(provider, root)).toEqual(source);
    }
    expect(jobsIndexEvidenceUrl("https://job-boards.greenhouse.io/acme")).toBe("https://job-boards.greenhouse.io/acme#skipwait-jobs-index-proof-v1");
  });

  // D-1105: a board token is the identifier the provider itself uses in its own URLs. It is validated and never
  // rewritten, so what comes back out is what went in, byte for byte - and a token the provider would not use is
  // refused rather than corrected.
  it("keeps a board token exactly as the provider writes it", () => {
    const root = (token: string) => `https://api.smartrecruiters.com/v1/companies/${token}/postings`;
    const source = { provider: "smartrecruiters", boardToken: "Freshworks", evidenceUrl: jobsIndexEvidenceUrl(root("Freshworks")) };
    expect(jobsIndexBoardSourceSchema.parse(source).boardToken).toBe("Freshworks");
    expect(boardSourceFromUrl("smartrecruiters", root("Freshworks"))?.boardToken).toBe("Freshworks");
    // A lower-case identifier is a different string: it is stored as given, not silently capitalised to match.
    expect(boardSourceFromUrl("smartrecruiters", root("freshworks"))?.boardToken).toBe("freshworks");
    // The root is the postings path and nothing else: the board page is not the API root.
    expect(boardSourceFromUrl("smartrecruiters", "https://api.smartrecruiters.com/v1/companies/Freshworks")).toBeNull();
    expect(jobsIndexBoardSourceSchema.safeParse({ provider: "smartrecruiters", boardToken: "Fresh Works", evidenceUrl: jobsIndexEvidenceUrl(root("Fresh Works")) }).success).toBe(false);
  });

  it("rejects arbitrary URLs, forbidden providers, unknown fields and noncanonical roots", () => {
    const marked = (url: string) => jobsIndexEvidenceUrl(url);
    for (const input of [
      { provider: "smartrecruiters", boardToken: "acme", evidenceUrl: "https://jobs.smartrecruiters.com/acme" },
      { provider: "greenhouse", boardToken: "../acme", evidenceUrl: "https://job-boards.greenhouse.io/acme" },
      { provider: "greenhouse", boardToken: "acme", evidenceUrl: "javascript:alert(1)" },
      { provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://job-boards.greenhouse.io/acme", companyId: 7 },
      { provider: "greenhouse", boardToken: "acme", evidenceUrl: marked("https://job-boards.greenhouse.io:443/acme") },
      { provider: "greenhouse", boardToken: "acme", evidenceUrl: marked("https://user@job-boards.greenhouse.io/acme") },
      { provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://job-boards.greenhouse.io/acme?x=1#skipwait-jobs-index-proof-v1" },
      { provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://job-boards.greenhouse.io/acme#skipwait-jobs-index-proof-v1#extra" },
      { provider: "greenhouse", boardToken: "acme", evidenceUrl: marked("https://job-boards.greenhouse.io/other/../acme") },
      { provider: "greenhouse", boardToken: "acme", evidenceUrl: marked("https://job-boards.greenhouse.io/acme%2Fjobs") },
      { provider: "workable", boardToken: "acme", evidenceUrl: marked("https://apply.workable.com.evil.example/acme/") },
      { provider: "personio", boardToken: "acme", evidenceUrl: marked("https://acme.jobs.personio.co/acme") },
      { provider: "teamtailor", boardToken: "api", evidenceUrl: marked("https://api.teamtailor.com") },
      { provider: "recruitee", boardToken: "-acme", evidenceUrl: marked("https://-acme.recruitee.com") },
      { provider: "personio", boardToken: "acme-", evidenceUrl: marked("https://acme-.jobs.personio.de") },
    ]) expect(jobsIndexBoardSourceSchema.safeParse(input).success).toBe(false);
  });

  it("rejects impossible sweep totals instead of normalizing or truncating them", () => {
    expect(jobsIndexSweepResultSchema.parse({ processed: 3, added: 1, failed: 0 })).toEqual({ processed: 3, added: 1, failed: 0 });
    for (const output of [
      { processed: -1, added: 0, failed: 0 },
      { processed: 501, added: 0, failed: 0 },
      { processed: 1, added: 2, failed: 0 },
      { processed: 1, added: 0, failed: 2 },
      { processed: 1, added: 0, failed: 0, query: "Acme" },
    ]) expect(jobsIndexSweepResultSchema.safeParse(output).success).toBe(false);
  });

  it("binds evidence to exact canonical root and refuses aliases", () => {
    const marked = (url: string) => `${url}#skipwait-jobs-index-proof-v1`;
    expect(jobsIndexBoardSourceSchema.safeParse({ provider: "lever", boardToken: "acme", evidenceUrl: marked("https://jobs.eu.lever.co/acme") }).success).toBe(true);
    for (const [provider, boardToken, evidenceUrl] of [
      ["greenhouse", "acme", "https://job-boards.greenhouse.io/acme"],
      ["greenhouse", "acme", marked("https://job-boards.greenhouse.io/other")],
      ["greenhouse", "acme", marked("http://job-boards.greenhouse.io/acme")],
      ["greenhouse", "acme", marked("https://jobs.ashbyhq.com/acme")],
      ["ashby", "acme", marked("https://jobs.ashbyhq.com/acme?embed=1")],
      ["lever", "acme", marked("https://jobs.lever.co:8443/acme")],
      ["lever", "acme", marked("https://jobs.eu.lever.co/other")],
      ["workable", "acme", marked("https://apply.workable.com/acme")],
      ["personio", "acme", marked("https://acme.jobs.personio.com/")],
      ["teamtailor", "acme", marked("https://acme.teamtailor.com/jobs")],
      ["recruitee", "acme", marked("https://acme.recruitee.com/other")],
    ] as const) expect(jobsIndexBoardSourceSchema.safeParse({ provider, boardToken, evidenceUrl }).success).toBe(false);
  });

  it("reads a source only from a plain board page URL", () => {
    expect(boardSourceFromUrl("ashby", "https://jobs.ashbyhq.com/notion")).toEqual({ provider: "ashby", boardToken: "notion", evidenceUrl: "https://jobs.ashbyhq.com/notion#skipwait-jobs-index-proof-v1" });
    expect(boardSourceFromUrl("greenhouse", "https://job-boards.greenhouse.io/acme#x")).toBeNull();
    expect(boardSourceFromUrl("greenhouse", "not a url")).toBeNull();
    expect(boardSourceFromUrl("lever", "https://jobs.lever.co/acme/123")).toBeNull();
    expect(boardSourceFromUrl("greenhouse", "https://job-boards.greenhouse.io/acme#skipwait-jobs-index-proof-v1")).toBeNull();
    expect(boardSourceFromUrl("greenhouse", "https://job-boards.greenhouse.io:443/acme")).toBeNull();
  });

  it("refuses special-use domains and counts a UTC day", () => {
    for (const domain of ["acme.test", "acme.example", "acme.localhost", "acme.local"]) expect(jobsIndexCandidateSchema.safeParse({ name: "Acme", domain }).success).toBe(false);
    expect(jobsIndexCandidateSchema.parse({ name: " Acme ", domain: "ACME.COM" })).toEqual(company);
    expect(utcDayBounds(Date.parse("2026-12-02T23:59:59.999Z"))).toEqual({ start: new Date("2026-12-02T00:00:00.000Z"), end: new Date("2026-12-03T00:00:00.000Z") });
  });
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-20T12:00:00.000Z");
/** One record an hour from `fromMs` to `toMs` (exclusive) at `cap`, with the given reads and bad reads per record. */
function hourly(fromMs: number, toMs: number, cap: number, reads = 20, failed = 0, throttled = 0): JobsIndexRunRecord[] {
  const out: JobsIndexRunRecord[] = [];
  for (let at = fromMs; at < toMs; at += HOUR) out.push({ at, cap, reads, failed, throttled });
  return out;
}

describe("D-465 (5) daily cap ladder, derived from recorded runs", () => {
  it("starts at 200 with no history", () => {
    expect(jobsIndexDailyCap([], NOW)).toMatchObject({ cap: 200, step: 0, reason: "start" });
  });

  it("steps up one step after 7 days at a step with enough reads and fewer than 1% failed or throttled", () => {
    const week = hourly(NOW - 7 * DAY - HOUR, NOW, 200);
    expect(week.reduce((sum, record) => sum + record.reads, 0)).toBeGreaterThanOrEqual(JOBS_INDEX_LADDER_MIN_READS);
    expect(jobsIndexDailyCap(week, NOW)).toMatchObject({ cap: 1000, step: 1, reason: "stepped_up" });
    expect(jobsIndexDailyCap(hourly(NOW - 8 * DAY, NOW, 1000), NOW)).toMatchObject({ cap: 5000, step: 2, reason: "stepped_up" });
  });

  it("never skips a step, however long and clean the history", () => {
    const year = hourly(NOW - 365 * DAY, NOW, 200, 1000);
    expect(jobsIndexDailyCap(year, NOW).cap).toBe(1000);
    // Each later run records the cap it used, so the ladder climbs one step per 7 clean days, never two at once.
    let records: JobsIndexRunRecord[] = [];
    const seen: number[] = [];
    for (let at = NOW; at < NOW + 30 * DAY; at += HOUR) {
      const { cap } = jobsIndexDailyCap(records, at);
      if (seen[seen.length - 1] !== cap) seen.push(cap);
      records = [...records, { at, cap, reads: 20, failed: 0, throttled: 0 }];
    }
    expect(seen).toEqual([200, 1000, 5000]);
  });

  it("holds a step younger than 7 days, or with too few reads, or with a missing day", () => {
    expect(jobsIndexDailyCap(hourly(NOW - 6 * DAY, NOW, 200, 1000), NOW)).toMatchObject({ cap: 200, reason: "holding" });
    expect(jobsIndexDailyCap(hourly(NOW - 8 * DAY, NOW, 200, 1), NOW)).toMatchObject({ cap: 200, reason: "evidence_short" });
    const gap = hourly(NOW - 8 * DAY, NOW, 200, 100).filter(record => record.at < NOW - 4 * DAY || record.at >= NOW - 2 * DAY);
    expect(jobsIndexDailyCap(gap, NOW)).toMatchObject({ cap: 200, reason: "evidence_short" });
  });

  it("holds at 1% or more failed or throttled reads, counting both", () => {
    // 168 runs x 20 reads = 3,360 reads; 34 bad reads is just over 1%.
    const week = hourly(NOW - 7 * DAY, NOW, 200);
    const failedSome = week.map((record, index) => index < 17 ? { ...record, failed: 2 } : record);
    expect(jobsIndexDailyCap(failedSome, NOW)).toMatchObject({ cap: 200, reason: "too_many_failures" });
    const throttledSome = week.map((record, index) => index < 34 ? { ...record, throttled: 1 } : record);
    expect(jobsIndexDailyCap(throttledSome, NOW)).toMatchObject({ cap: 200, reason: "too_many_failures" });
    const justUnder = week.map((record, index) => index < 33 ? { ...record, throttled: 1 } : record);
    expect(jobsIndexDailyCap(justUnder, NOW).cap).toBe(1000);
  });

  it("drops back one step when reads at a higher step fail or are throttled 1% or more", () => {
    const history = [...hourly(NOW - 20 * DAY, NOW - 2 * DAY, 200), ...hourly(NOW - 2 * DAY, NOW, 1000, 30, 0, 1)];
    expect(jobsIndexDailyCap(history, NOW)).toMatchObject({ cap: 200, step: 0, reason: "stepped_down" });
  });

  it("stays at the top step, and never above the ceiling", () => {
    expect(jobsIndexDailyCap(hourly(NOW - 30 * DAY, NOW, 5000), NOW)).toMatchObject({ cap: 5000, reason: "top" });
    expect(jobsIndexDailyCap(hourly(NOW - 30 * DAY, NOW, 200), NOW, 200)).toMatchObject({ cap: 200, reason: "top" });
    expect(jobsIndexDailyCap(hourly(NOW - 30 * DAY, NOW, 5000), NOW, 1000).cap).toBe(1000);
  });

  it("ignores records from the future and refuses malformed ones", () => {
    expect(jobsIndexDailyCap(hourly(NOW + HOUR, NOW + 10 * DAY, 5000), NOW)).toMatchObject({ cap: 200, reason: "start" });
    for (const record of [
      { at: NOW, cap: 300, reads: 1, failed: 0, throttled: 0 },
      { at: NOW, cap: 200, reads: 1, failed: 1, throttled: 1 },
      { at: NOW, cap: 200, reads: -1, failed: 0, throttled: 0 },
      { at: NOW, cap: 200, reads: 1, failed: 0, throttled: 0, domain: "acme.com" },
    ]) expect(jobsIndexRunRecordSchema.safeParse(record).success).toBe(false);
  });

  it("scales a run's checks with the cap, within the per-run bound", () => {
    expect(JOBS_INDEX_CAP_LADDER.map(jobsIndexRunCheckLimit)).toEqual([20, 84, 417]);
    expect(jobsIndexRunCheckLimit(1_000_000)).toBe(JOBS_INDEX_CANDIDATE_LIMIT);
  });
});
