// SEO-company-backend: the public evidence rules for one checked board (bounds, links, sources, names).
import { describe, expect, it } from "vitest";
import { COMPANY_SEO_JOB_LIMIT, boardUrlsFor, createCompanySeoSources, discoveryQueryOf, evidenceFromBoard } from "./companySeoSources";
import type { NormalizedCatalogJob } from "./jobSources/greenhouse";
import type { StoredCatalogJob, StoredJobSource } from "./jobCatalogRoutes";

const T0 = Date.parse("2026-12-17T08:00:00.000Z");
const raw = (index: number, over: Partial<Parameters<typeof evidenceFromBoard>[0]["jobs"][number]> = {}) => ({
  externalId: `PROVIDER-ID-${index}`, title: `Role ${index}`, locations: ["Pune"], level: 3, jobFunction: "Engineering", publishedAt: new Date(T0 - index * 60_000).toISOString(),
  applyUrl: `https://job-boards.greenhouse.io/cedarlabs/jobs/${index}`, ...over,
});
const input = (jobs: ReturnType<typeof raw>[], over: Partial<Parameters<typeof evidenceFromBoard>[0]> = {}) => ({
  domain: "cedar-labs.com", name: "Cedar Labs", provider: "greenhouse" as const, boardUrls: boardUrlsFor("greenhouse", "cedarlabs"), checkedAtMs: T0, jobs, ...over,
});

describe("company SEO source evidence", () => {
  it("lists at most 50 jobs newest first, counts the rest and marks the page truncated", () => {
    const evidence = evidenceFromBoard(input(Array.from({ length: 60 }, (_, index) => raw(index + 1))))!;
    expect(evidence.jobs).toHaveLength(COMPANY_SEO_JOB_LIMIT);
    expect(evidence).toMatchObject({ state: "ready", total: 60, truncated: true });
    expect(evidence.jobs[0]?.title).toBe("Role 1");
    const extra = evidenceFromBoard(input([raw(1)], { extraTotal: 4 }))!;
    expect(extra).toMatchObject({ total: 5, truncated: true });
  });

  it("uses opaque public ids, never the provider's id, and drops duplicates", () => {
    const evidence = evidenceFromBoard(input([raw(1), raw(1)]))!;
    expect(evidence.jobs).toHaveLength(1);
    expect(evidence.jobs[0]?.id).toMatch(/^j[a-f0-9]{40}$/);
    expect(JSON.stringify(evidence)).not.toContain("PROVIDER-ID");
  });

  it("keeps only the board sources a listed job references; an empty board keeps its one checked source", () => {
    const both = evidenceFromBoard(input([raw(1), raw(2, { applyUrl: "https://boards.greenhouse.io/cedarlabs/jobs/2" })]))!;
    expect(both.sources.map(source => source.boardUrl)).toEqual(["https://job-boards.greenhouse.io/cedarlabs", "https://boards.greenhouse.io/cedarlabs"]);
    const empty = evidenceFromBoard(input([]))!;
    expect(empty).toMatchObject({ state: "empty", total: 0, truncated: false, jobs: [] });
    expect(empty.sources).toEqual([{ key: "greenhouse-1", provider: "greenhouse", boardUrl: "https://job-boards.greenhouse.io/cedarlabs", checkedAt: new Date(T0).toISOString() }]);
  });

  it("refuses a link outside the company's domain or the board's own path, and sanitizes text", () => {
    const evidence = evidenceFromBoard(input([
      raw(1, { applyUrl: "https://job-boards.greenhouse.io/othercorp/jobs/1" }),
      raw(2, { applyUrl: "https://cedar-labs.com.evil.net/jobs/2" }),
      raw(3, { applyUrl: "https://jobs.cedar-labs.com/3", title: "  Data\u0000 engineer \n", locations: ["  ", "Pune", "Pune", "x".repeat(250)] }),
      raw(4, { title: " \u0007 " }),
      raw(5, { applyUrl: "javascript:alert(1)" }),
    ]))!;
    expect(evidence.jobs.map(job => job.applyUrl)).toEqual(["https://jobs.cedar-labs.com/3"]);
    expect(evidence.jobs[0]).toMatchObject({ title: "Data engineer", locations: ["Pune", "x".repeat(200)] });
  });

  it("an unusable name or board yields no evidence", () => {
    expect(evidenceFromBoard(input([raw(1)], { name: " \u0000 " }))).toBeNull();
    expect(evidenceFromBoard(input([raw(1)], { boardUrls: ["http://user:pw@10.0.0.1/board"] }))).toBeNull();
    expect(boardUrlsFor("greenhouse", "../etc")).toEqual([]);
  });

  it("board paths per provider follow the provider's public hosts", () => {
    expect(boardUrlsFor("lever", "acme", "https://jobs.eu.lever.co/acme")).toEqual(["https://jobs.eu.lever.co/acme"]);
    expect(boardUrlsFor("lever", "acme", "https://acme.com/careers")).toEqual(["https://jobs.lever.co/acme"]);
    expect(boardUrlsFor("workable", "acme")).toEqual(["https://apply.workable.com/acme/"]);
    expect(boardUrlsFor("recruitee", "Acme")).toEqual(["https://acme.recruitee.com"]);
  });

  it("links a JobTech source to the public Platsbanken annonser board, not the API", () => {
    expect(boardUrlsFor("jobtech", "Arbetsförmedlingen")).toEqual(["https://arbetsformedlingen.se/platsbanken/annonser"]);
    expect(boardUrlsFor("jobtech", "Region Stockholm")).toEqual(["https://arbetsformedlingen.se/platsbanken/annonser"]);
  });

  it("keeps JobTech jobs whose apply link is on the public Platsbanken board path", () => {
    const evidence = evidenceFromBoard({
      domain: "arbetsformedlingen.se", name: "Arbetsförmedlingen", provider: "jobtech",
      boardUrls: boardUrlsFor("jobtech", "Arbetsförmedlingen"), checkedAtMs: T0,
      jobs: [raw(1, { applyUrl: "https://arbetsformedlingen.se/platsbanken/annonser/1" })],
    });
    expect(evidence?.jobs.map(job => job.applyUrl)).toEqual(["https://arbetsformedlingen.se/platsbanken/annonser/1"]);
  });

  it("asks discovery the registrable domain's first label", () => {
    expect(discoveryQueryOf("northwind.com")).toBe("northwind");
    expect(discoveryQueryOf("acme-widgets.co.uk")).toBe("acme widgets");
  });
});

// COMPANY-phenom-jobs-empty: a phenom board is the employer's own careers host (careers.cisco.com), and its own
// postings apply on the employer's ATS host (cisco.wd5.myworkdayjobs.com), which is neither the company domain nor
// the board path. The employer's apply host is the host the board's own payload carries; any other host is dropped.
describe("company SEO source evidence for a phenom board (COMPANY-phenom-jobs-empty)", () => {
  const phenomRaw = (index: number, over: Partial<Parameters<typeof evidenceFromBoard>[0]["jobs"][number]> = {}) =>
    raw(index, { applyUrl: `https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Role_${index}/apply`, ...over });
  const phenomInput = (jobs: ReturnType<typeof raw>[], over: Partial<Parameters<typeof evidenceFromBoard>[0]> = {}) => ({
    domain: "cisco.com", name: "Cisco", provider: "phenom" as const,
    boardUrls: boardUrlsFor("phenom", "careers.cisco.com"), checkedAtMs: T0, jobs, ...over,
  });

  it("lists a phenom board's own postings that apply on the employer's Workday host", () => {
    const evidence = evidenceFromBoard(phenomInput(Array.from({ length: 60 }, (_, index) => phenomRaw(index + 1))))!;
    expect(evidence).toMatchObject({ state: "ready", total: 60, truncated: true });
    expect(evidence.jobs).toHaveLength(COMPANY_SEO_JOB_LIMIT);
    expect(evidence.jobs.every(job => job.applyUrl.startsWith("https://cisco.wd5.myworkdayjobs.com/"))).toBe(true);
    expect(evidence.sources).toEqual([{ key: "phenom-1", provider: "phenom", boardUrl: "https://careers.cisco.com/", checkedAt: new Date(T0).toISOString() }]);
  });

  it("still drops a phenom job whose applyUrl is on an unrelated host", () => {
    const evidence = evidenceFromBoard(phenomInput([
      phenomRaw(1),
      phenomRaw(2),
      phenomRaw(3, { applyUrl: "https://evil.example.com/job/3" }),
      phenomRaw(4, { applyUrl: "https://othercorp.wd5.myworkdayjobs.com/job/4" }),
    ]))!;
    expect(evidence.jobs.map(job => job.applyUrl)).toEqual([phenomRaw(1).applyUrl, phenomRaw(2).applyUrl]);
  });

  it("keeps today's domain/board-path rule for every other provider", () => {
    const evidence = evidenceFromBoard(input([
      raw(1, { applyUrl: "https://cisco.wd5.myworkdayjobs.com/Cisco_Careers/job/Role_1/apply" }),
    ]))!;
    expect(evidence).toMatchObject({ state: "empty", jobs: [], total: 0 });
  });
});

// COMPANY-workday-seo-source (D-1291): a real Workday token is `host/site` (salesforce.wd12.myworkdayjobs.com/
// External_Career_Site) and every posting applies on the site's locale-prefixed path (/en-US/<site>/job/...).
// The locale allowance is Workday-only and same-site: another career site on the same host or another host is dropped.
describe("company SEO source evidence for a Workday board (COMPANY-workday-seo-source)", () => {
  const workdayToken = "salesforce.wd12.myworkdayjobs.com/External_Career_Site";
  const workdayBoardUrl = "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site";
  const workdayRaw = (index: number, over: Partial<Parameters<typeof evidenceFromBoard>[0]["jobs"][number]> = {}) =>
    raw(index, { applyUrl: `https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/Taiwan---Remote/Role_${index}`, ...over });
  const workdayInput = (jobs: ReturnType<typeof raw>[], over: Partial<Parameters<typeof evidenceFromBoard>[0]> = {}) => ({
    domain: "salesforce.com", name: "Salesforce", provider: "workday" as const,
    boardUrls: boardUrlsFor("workday", workdayToken), checkedAtMs: T0, jobs, ...over,
  });

  it("builds the board URL from a host/site token and refuses host-only, extra-segment and bad-character tokens", () => {
    expect(boardUrlsFor("workday", workdayToken)).toEqual([workdayBoardUrl]);
    expect(boardUrlsFor("workday", "Salesforce.WD12.MyWorkdayJobs.com/External_Career_Site")).toEqual([workdayBoardUrl]);
    for (const token of [
      "salesforce.wd12.myworkdayjobs.com",
      "salesforce.wd12.myworkdayjobs.com/",
      "salesforce.wd12.myworkdayjobs.com/External_Career_Site/extra",
      "salesforce.wd12.myworkdayjobs.com/External Career Site",
      "salesforce.wd12.myworkdayjobs.com/../Other_Site",
      "not a host/External_Career_Site",
    ]) expect(boardUrlsFor("workday", token)).toEqual([]);
  });

  it("lists a verified Workday source's locale-prefixed jobs as ready with the true total", async () => {
    const fetchedAt = new Date(T0 - 60 * 60_000);
    const applyUrl = "https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/Taiwan---Remote/Manager--Tableau_JR371573-1";
    const { sources, calls } = sourcesWith({
      source: storedSource({ provider: "workday", boardToken: workdayToken, lastFetchedAt: fetchedAt }),
      storedJobs: [{
        id: 1, companyId: directoryCompany.id, sourceId: 7, externalId: "JR371573",
        title: "Manager, Tableau", rawLocation: "Taiwan - Remote", locations: ["Taiwan - Remote"], workMode: "remote",
        department: "Engineering", jobFunction: "Engineering", level: 4, applyUrl, snippet: "",
        publishedAt: new Date(T0 - 2 * 60 * 60_000).toISOString(), closedAt: null,
      }],
    });
    const outcome = await sources.readDirectory({ id: 3, name: "Salesforce", primaryDomain: "salesforce.com" }, T0);
    expect(outcome.status).toBe("healthy");
    expect(outcome.status === "healthy" && outcome.evidence).toMatchObject({
      state: "ready", total: 1, checkedAtMs: fetchedAt.getTime(),
      sources: [{ key: "workday-1", provider: "workday", boardUrl: workdayBoardUrl, checkedAt: fetchedAt.toISOString() }],
    });
    expect(outcome.status === "healthy" && outcome.evidence.jobs.map(item => item.applyUrl)).toEqual([applyUrl]);
    expect(calls).toEqual({ readFresh: 0, listJobs: 1 });
  });

  it("drops a Workday job from another site on the same host or from another host", () => {
    const otherLocale = "https://salesforce.wd12.myworkdayjobs.com/en-GB/External_Career_Site/job/Role_5";
    const evidence = evidenceFromBoard(workdayInput([
      workdayRaw(1),
      workdayRaw(2, { applyUrl: "https://salesforce.wd12.myworkdayjobs.com/en-US/Other_Site/job/Taiwan---Remote/Role_2" }),
      workdayRaw(3, { applyUrl: "https://othercorp.wd5.myworkdayjobs.com/en-US/External_Career_Site/job/Taiwan---Remote/Role_3" }),
      workdayRaw(4, { applyUrl: "https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site-evil/job/Taiwan---Remote/Role_4" }),
      workdayRaw(5, { applyUrl: otherLocale }),
    ]))!;
    expect(evidence.jobs.map(item => item.applyUrl)).toEqual([workdayRaw(1).applyUrl, otherLocale]);
    expect(evidence.sources).toEqual([{ key: "workday-1", provider: "workday", boardUrl: workdayBoardUrl, checkedAt: new Date(T0).toISOString() }]);
  });

  it("keeps today's containment rule for non-Workday providers with a locale-looking path", () => {
    const evidence = evidenceFromBoard(input([
      raw(1, { applyUrl: "https://job-boards.greenhouse.io/en-US/cedarlabs/jobs/1" }),
      raw(2, { applyUrl: "https://job-boards.greenhouse.io/cedarlabs/jobs/2" }),
    ]))!;
    expect(evidence.jobs.map(item => item.applyUrl)).toEqual(["https://job-boards.greenhouse.io/cedarlabs/jobs/2"]);
  });

  // COMPANY-ashby-apply-path-case (D-15000): an Ashby apply URL carries the org in display case
  // (jobs.ashbyhq.com/ElevenLabs/<uuid>) while the board token is lowercase (/elevenlabs).
  it("accepts an Ashby apply path in the org's display case and drops another org or host", () => {
    const ashby = (applyUrl: string) => evidenceFromBoard({
      domain: "elevenlabs.io", name: "ElevenLabs", provider: "ashby", boardUrls: boardUrlsFor("ashby", "elevenlabs"), checkedAtMs: T0,
      jobs: [raw(1, { applyUrl })],
    })!;
    const display = ashby("https://jobs.ashbyhq.com/ElevenLabs/777342d9-9256-4227-8aaa-8bd8e4b6a08b");
    expect(display).toMatchObject({ state: "ready", total: 1 });
    expect(display.jobs.map(item => item.applyUrl)).toEqual(["https://jobs.ashbyhq.com/ElevenLabs/777342d9-9256-4227-8aaa-8bd8e4b6a08b"]);
    expect(ashby("https://jobs.ashbyhq.com/OtherOrg/777342d9-9256-4227-8aaa-8bd8e4b6a08b")).toMatchObject({ state: "empty", total: 0 });
    expect(ashby("https://jobs.ashbyhq.com.evil.test/ElevenLabs/777342d9-9256-4227-8aaa-8bd8e4b6a08b")).toMatchObject({ state: "empty", total: 0 });
    const greenhouse = evidenceFromBoard(input([raw(1, { applyUrl: "https://job-boards.greenhouse.io/CedarLabs/jobs/1" })]))!;
    expect(greenhouse).toMatchObject({ state: "empty", total: 0 });
  });
});

// COMPANY-greenhouse-apply-host: a Greenhouse board's jobs apply on a regional Greenhouse host
// (job-boards.eu.greenhouse.io/<token>/jobs/...), the embed path (boards.greenhouse.io/embed/job_app?for=<token>), or
// the employer's own careers host; all three sit outside the canonical job-boards.greenhouse.io/<token> path.
describe("company SEO source evidence for a Greenhouse board (COMPANY-greenhouse-apply-host)", () => {
  const greenhouseRaw = (index: number, over: Partial<Parameters<typeof evidenceFromBoard>[0]["jobs"][number]> = {}) =>
    raw(index, { applyUrl: `https://job-boards.eu.greenhouse.io/cedarlabs/jobs/${index}`, ...over });

  it("lists a greenhouse board's jobs that apply on a regional job-boards.<region>.greenhouse.io host under its own token", () => {
    const evidence = evidenceFromBoard(input([
      greenhouseRaw(1),
      greenhouseRaw(2, { applyUrl: "https://job-boards.anz.greenhouse.io/cedarlabs/jobs/2" }),
    ]))!;
    expect(evidence).toMatchObject({ state: "ready", total: 2 });
    expect(evidence.jobs.map(job => job.applyUrl)).toEqual([
      "https://job-boards.eu.greenhouse.io/cedarlabs/jobs/1",
      "https://job-boards.anz.greenhouse.io/cedarlabs/jobs/2",
    ]);
  });

  it("still drops a regional greenhouse link for another token, a lookalike host or a suffix", () => {
    const evidence = evidenceFromBoard(input([
      greenhouseRaw(1),
      greenhouseRaw(2, { applyUrl: "https://job-boards.eu.greenhouse.io/othercorp/jobs/2" }),
      greenhouseRaw(3, { applyUrl: "https://job-boards.eu.greenhouse.io/cedarlabs-evil/jobs/3" }),
      greenhouseRaw(4, { applyUrl: "https://job-boards.eu.greenhouse.io.evil.example/cedarlabs/jobs/4" }),
      greenhouseRaw(5, { applyUrl: "https://evil.example/job-boards.eu.greenhouse.io/cedarlabs/jobs/5" }),
      greenhouseRaw(6, { applyUrl: "https://job-boards.eu.greenhouse.io/cedarlabs/jobs/6" }),
    ]))!;
    expect(evidence.jobs.map(job => job.applyUrl)).toEqual([
      "https://job-boards.eu.greenhouse.io/cedarlabs/jobs/1",
      "https://job-boards.eu.greenhouse.io/cedarlabs/jobs/6",
    ]);
  });

  it("accepts the greenhouse embed path only for the board's own token", () => {
    const embed = "https://boards.greenhouse.io/embed/job_app?for=cedarlabs&token=8122744&gh_jid=1";
    const evidence = evidenceFromBoard(input([
      raw(1, { applyUrl: embed }),
      raw(2, { applyUrl: "https://boards.greenhouse.io/embed/job_app?for=othercorp&token=8122744&gh_jid=2" }),
    ]))!;
    expect(evidence).toMatchObject({ state: "ready", total: 1 });
    expect(evidence.jobs.map(job => job.applyUrl)).toEqual([embed]);
  });

  it("lists a greenhouse board's jobs that apply on the employer's own careers host its payload carries, and drops other hosts", () => {
    const pinterest = (index: number, over: Partial<Parameters<typeof evidenceFromBoard>[0]["jobs"][number]> = {}) =>
      raw(index, { applyUrl: `https://www.pinterestcareers.com/jobs/?gh_jid=${index}`, ...over });
    const evidence = evidenceFromBoard({
      domain: "pinterest.com", name: "Pinterest", provider: "greenhouse", boardUrls: boardUrlsFor("greenhouse", "pinterest"), checkedAtMs: T0,
      jobs: [
        pinterest(1), pinterest(2), pinterest(3),
        pinterest(4, { applyUrl: "https://www.pinterestcareers.com.evil.example/jobs/?gh_jid=4" }),
        pinterest(5, { applyUrl: "https://othercorp.myworkdayjobs.com/job/5" }),
        pinterest(6, { applyUrl: "https://www.othercorp.com/jobs/?gh_jid=6" }),
      ],
    })!;
    expect(evidence).toMatchObject({ state: "ready", total: 3 });
    expect(evidence.jobs.map(job => job.applyUrl)).toEqual([pinterest(1).applyUrl, pinterest(2).applyUrl, pinterest(3).applyUrl]);
  });
});

const NORMALIZED = (index: number, over: Partial<NormalizedCatalogJob> = {}): NormalizedCatalogJob => ({
  externalId: `PROVIDER-ID-${index}`, title: `Role ${index}`, rawLocation: "Pune", locations: ["Pune"], workMode: "onsite",
  department: "Engineering", applyUrl: `https://job-boards.greenhouse.io/cedarlabs/jobs/${index}`, snippet: "",
  publishedAt: new Date(T0 - index * 60_000).toISOString(), ...over,
});
const storedSource = (over: Partial<StoredJobSource> = {}): StoredJobSource => ({
  id: 7, companyId: 3, provider: "greenhouse", boardToken: "cedarlabs", evidenceUrl: "",
  status: "verified", lastFetchedAt: new Date(T0 - 7 * 60 * 60_000), etag: "e1", lastCount: 2, ...over,
});
const directoryCompany = { id: 3, name: "Cedar Labs", primaryDomain: "cedar-labs.com" };

function sourcesWith(over: {
  source?: StoredJobSource | null;
  readFresh?: () => Promise<NormalizedCatalogJob[] | null>;
  storedJobs?: StoredCatalogJob[];
} = {}) {
  const calls = { readFresh: 0, listJobs: 0 };
  const sources = createCompanySeoSources({
    catalog: {
      getSource: async () => (over.source === undefined ? storedSource() : over.source),
      listJobs: async () => { calls.listJobs += 1; return over.storedJobs ?? []; },
      readFresh: async () => { calls.readFresh += 1; return over.readFresh ? await over.readFresh() : null; },
    },
    discover: async () => ({ companies: [], degraded: false }),
    lookupBoard: async () => { throw new Error("readDirectory never calls lookupBoard"); },
  });
  return { sources, calls };
}

// JOBS-refused-beats-allowlist (owner, 27 Dec 2026): the company page states its jobs in plain HTML, so a refusal
// applied only to the catalog route would leave the same postings readable here - by a person and by a crawler.
describe("company SEO never publishes a board whose host is refused", () => {
  it("answers no-board and reads nothing when the stored board's host is refused", async () => {
    const { sources, calls } = sourcesWith({
      source: storedSource({ provider: "sitemap", boardToken: "careers.hcltech.com", evidenceUrl: "https://careers.hcltech.com/sitemap.xml", lastFetchedAt: null }),
      readFresh: async () => [NORMALIZED(1)],
    });
    const outcome = await sources.readDirectory(directoryCompany, T0);
    // COMPANY-seo-refused-reason (owner, 30 Dec 2026): the page says we declined on the site's terms, not that we
    // cannot read it, and no read is attempted.
    expect(outcome).toEqual({ status: "unavailable", reason: "source_refused", provider: "sitemap" });
    expect(calls).toEqual({ readFresh: 0, listJobs: 0 });
  });

  it("still publishes an admitted board that no refusal covers", async () => {
    const { sources } = sourcesWith({
      source: storedSource({ provider: "sitemap", boardToken: "careers.capgemini.com", evidenceUrl: "https://careers.capgemini.com/sitemap.xml", lastFetchedAt: new Date(T0 - 60 * 60_000) }),
      storedJobs: [{
        id: 1, companyId: 3, sourceId: 7, externalId: "1", title: "Role", rawLocation: null, locations: ["Remote"],
        workMode: "remote", department: null, jobFunction: null, level: 5, applyUrl: "https://careers.capgemini.com/job/1",
        snippet: "", publishedAt: new Date(T0 - 60_000).toISOString(), closedAt: null,
      } as StoredCatalogJob],
    });
    const outcome = await sources.readDirectory(directoryCompany, T0);
    expect(outcome.status).toBe("healthy");
  });
});

describe("company SEO directory read when the stored copy is too old to publish", () => {
  it("re-reads that one board on the page open and answers with the fresh list (D-452 (8))", async () => {
    const { sources, calls } = sourcesWith({ readFresh: async () => [NORMALIZED(1), NORMALIZED(2)] });
    const outcome = await sources.readDirectory(directoryCompany, T0);
    expect(outcome.status).toBe("healthy");
    expect(outcome.status === "healthy" && outcome.evidence).toMatchObject({ state: "ready", total: 2, checkedAtMs: T0 });
    expect(outcome.status === "healthy" && outcome.evidence.jobs).toHaveLength(2);
    expect(calls).toEqual({ readFresh: 1, listJobs: 0 });
  });

  it("re-reads a board that was never fetched and answers healthy empty when the fresh list is empty", async () => {
    const { sources, calls } = sourcesWith({ source: storedSource({ lastFetchedAt: null }), readFresh: async () => [] });
    const outcome = await sources.readDirectory(directoryCompany, T0);
    expect(outcome).toMatchObject({ status: "healthy", evidence: { state: "empty", jobs: [], total: 0, checkedAtMs: T0 } });
    expect(calls).toEqual({ readFresh: 1, listJobs: 0 });
  });

  // COMPANY-seo-stale-listings (owner, 2 Jan 2027): the failed re-read now consults the stored jobs before giving up, so
  // listJobs is called once on this path. With nothing stored the answer is unchanged: unavailable, stale_source.
  it("still fails closed with stale_source when that one read returns null and nothing is stored", async () => {
    const { sources, calls } = sourcesWith({ readFresh: async () => null });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "stale_source", provider: "greenhouse" });
    expect(calls).toEqual({ readFresh: 1, listJobs: 1 });
  });

  it("still fails closed with stale_source when that one read throws and nothing is stored", async () => {
    const { sources, calls } = sourcesWith({ readFresh: async () => { throw new Error("provider timeout"); } });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "stale_source", provider: "greenhouse" });
    expect(calls).toEqual({ readFresh: 1, listJobs: 1 });
  });

  // COMPANY-seo-stale-listings (owner, 2 Jan 2027): a board that cannot be reached right now does not erase the jobs we
  // hold. Inside the 24-hour stale bound those stored jobs are served, marked, and never as current listings.
  it("serves the stored jobs as marked stale evidence when the board cannot be re-checked", async () => {
    const { sources, calls } = sourcesWith({
      readFresh: async () => null,
      storedJobs: [{
        id: 9, companyId: 3, sourceId: 7, externalId: "jr-9", title: "Staff Engineer", rawLocation: null, locations: ["Remote"],
        workMode: "remote", department: null, jobFunction: null, level: 5, applyUrl: "https://boards.greenhouse.io/cedarlabs/jobs/9",
        snippet: "", publishedAt: new Date(T0 - 60_000).toISOString(), closedAt: null,
      } as StoredCatalogJob],
    });
    const outcome = await sources.readDirectory(directoryCompany, T0);
    expect(outcome).toMatchObject({ status: "healthy", staleEvidence: true });
    expect(outcome.status === "healthy" && outcome.evidence).toMatchObject({ state: "ready", total: 1, checkedAtMs: T0 - 7 * 60 * 60_000 });
    expect(calls).toEqual({ readFresh: 1, listJobs: 1 });
  });

  it("refuses to serve stored jobs older than the stale bound", async () => {
    const { sources } = sourcesWith({
      source: storedSource({ lastFetchedAt: new Date(T0 - 25 * 60 * 60_000) }),
      readFresh: async () => null,
      storedJobs: [{
        id: 9, companyId: 3, sourceId: 7, externalId: "jr-9", title: "Staff Engineer", rawLocation: null, locations: ["Remote"],
        workMode: "remote", department: null, jobFunction: null, level: 5, applyUrl: "https://boards.greenhouse.io/cedarlabs/jobs/9",
        snippet: "", publishedAt: new Date(T0 - 60_000).toISOString(), closedAt: null,
      } as StoredCatalogJob],
    });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "stale_source", provider: "greenhouse" });
  });

  it("never serves stored jobs for a failing source, where the stored copy is not known to be good", async () => {
    const { sources, calls } = sourcesWith({
      source: storedSource({ status: "failing" }),
      readFresh: async () => null,
      storedJobs: [{
        id: 9, companyId: 3, sourceId: 7, externalId: "jr-9", title: "Staff Engineer", rawLocation: null, locations: ["Remote"],
        workMode: "remote", department: null, jobFunction: null, level: 5, applyUrl: "https://boards.greenhouse.io/cedarlabs/jobs/9",
        snippet: "", publishedAt: new Date(T0 - 60_000).toISOString(), closedAt: null,
      } as StoredCatalogJob],
    });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "source_failing", provider: "greenhouse" });
    expect(calls.listJobs).toBe(0);
  });

  it("never re-reads a board whose stored copy is still publishable", async () => {
    const { sources, calls } = sourcesWith({ source: storedSource({ lastFetchedAt: new Date(T0 - 60 * 60_000) }) });
    const outcome = await sources.readDirectory(directoryCompany, T0);
    expect(outcome).toMatchObject({ status: "healthy", evidence: { state: "empty" } });
    expect(calls).toEqual({ readFresh: 0, listJobs: 1 });
  });

  it("keeps the Ashby open-read path unchanged: a fresh read lists jobs and a failed read is read_failed", async () => {
    const ashbyJob = NORMALIZED(1, { applyUrl: "https://jobs.ashbyhq.com/cedarlabs/PROVIDER-ID-1" });
    const ok = sourcesWith({ source: storedSource({ provider: "ashby", boardToken: "cedarlabs", lastFetchedAt: new Date(T0 - 60_000) }), readFresh: async () => [ashbyJob] });
    expect(await ok.sources.readDirectory(directoryCompany, T0)).toMatchObject({ status: "healthy", evidence: { state: "ready", total: 1, checkedAtMs: T0 } });
    expect(ok.calls).toEqual({ readFresh: 1, listJobs: 0 });
    const failed = sourcesWith({ source: storedSource({ provider: "ashby", boardToken: "cedarlabs" }), readFresh: async () => null });
    expect(await failed.sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "read_failed", provider: "ashby" });
  });

  it("keeps an unsupported provider unsupported without a re-read", async () => {
    const { sources, calls } = sourcesWith({ source: storedSource({ provider: "workday" }) });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "unsupported_source", provider: "workday" });
    expect(calls).toEqual({ readFresh: 0, listJobs: 0 });
  });
});

// COMPANY-seo-dead-source (owner, 30 Dec 2026): a dead row is a catalogue judgement, not a fact about the board, so
// the page's own read decides what it says. It lists a board that answers and says the board is gone when it does not,
// never "no listed jobs were found", and it never offers a retry the catalogue itself will not make.
describe("company SEO directory read when the catalogue marks the source dead", () => {
  const dead = (over: Partial<StoredJobSource> = {}) => storedSource({ status: "dead", lastFetchedAt: new Date(T0 - 40 * 60 * 60_000), ...over });

  it("lists the board when the dead row's board answers", async () => {
    const { sources, calls } = sourcesWith({ source: dead(), readFresh: async () => [NORMALIZED(1), NORMALIZED(2)] });
    const outcome = await sources.readDirectory(directoryCompany, T0);
    expect(outcome.status).toBe("healthy");
    expect(outcome.status === "healthy" && outcome.evidence.state).toBe("ready");
    expect(outcome.status === "healthy" && outcome.evidence.jobs).toHaveLength(2);
    expect(calls).toEqual({ readFresh: 1, listJobs: 0 });
  });

  it("says the board is gone when that one read answers nothing", async () => {
    const { sources } = sourcesWith({ source: dead(), readFresh: async () => null });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "source_dead", provider: "greenhouse" });
  });

  it("keeps source_dead when that one read throws", async () => {
    const { sources } = sourcesWith({ source: dead(), readFresh: async () => { throw new Error("provider timeout"); } });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "source_dead", provider: "greenhouse" });
  });

  it("still reads nothing for a dead board its host's terms refuse", async () => {
    const { sources, calls } = sourcesWith({
      source: dead({ provider: "sitemap", boardToken: "careers.wipro.com", evidenceUrl: "https://careers.wipro.com/sitemap.xml" }),
      readFresh: async () => [NORMALIZED(1)],
    });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "source_refused", provider: "sitemap" });
    expect(calls).toEqual({ readFresh: 0, listJobs: 0 });
  });
});

describe("company SEO directory read when the selected source is failing (issue #2912)", () => {
  const failing = (over: Partial<StoredJobSource> = {}) => storedSource({ status: "failing", ...over });

  it("re-reads that one board on the page open and answers with the fresh jobs", async () => {
    const { sources, calls } = sourcesWith({ source: failing(), readFresh: async () => [NORMALIZED(1), NORMALIZED(2)] });
    const outcome = await sources.readDirectory(directoryCompany, T0);
    expect(outcome.status).toBe("healthy");
    expect(outcome.status === "healthy" && outcome.evidence).toMatchObject({ state: "ready", total: 2, checkedAtMs: T0 });
    expect(outcome.status === "healthy" && outcome.evidence.jobs).toHaveLength(2);
    expect(calls).toEqual({ readFresh: 1, listJobs: 0 });
  });

  it("answers healthy empty when that one fresh read lists no jobs", async () => {
    const { sources, calls } = sourcesWith({ source: failing(), readFresh: async () => [] });
    expect(await sources.readDirectory(directoryCompany, T0)).toMatchObject({ status: "healthy", evidence: { state: "empty", jobs: [], total: 0, checkedAtMs: T0 } });
    expect(calls).toEqual({ readFresh: 1, listJobs: 0 });
  });

  it("keeps source_failing when that one read returns null", async () => {
    const { sources, calls } = sourcesWith({ source: failing(), readFresh: async () => null });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "source_failing", provider: "greenhouse" });
    expect(calls).toEqual({ readFresh: 1, listJobs: 0 });
  });

  it("keeps source_failing when that one read throws", async () => {
    const { sources, calls } = sourcesWith({ source: failing(), readFresh: async () => { throw new Error("provider timeout"); } });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "source_failing", provider: "greenhouse" });
    expect(calls).toEqual({ readFresh: 1, listJobs: 0 });
  });

  it("drops fresh jobs whose links stay off the company's board, like the stale-copy path", async () => {
    const { sources, calls } = sourcesWith({
      source: failing(),
      readFresh: async () => [NORMALIZED(1, { applyUrl: "https://job-boards.greenhouse.io/othercorp/jobs/1" })],
    });
    expect(await sources.readDirectory(directoryCompany, T0)).toMatchObject({ status: "healthy", evidence: { state: "empty", jobs: [], total: 0, checkedAtMs: T0 } });
    expect(calls).toEqual({ readFresh: 1, listJobs: 0 });
  });

  it("stays healthy empty with no re-read for an unverified source", async () => {
    const { sources, calls } = sourcesWith({ source: storedSource({ status: "unverified" }) });
    expect(await sources.readDirectory(directoryCompany, T0)).toMatchObject({ status: "healthy", evidence: { state: "empty" } });
    expect(calls).toEqual({ readFresh: 0, listJobs: 0 });
  });

  it("keeps an unsupported failing provider unsupported without a re-read", async () => {
    const { sources, calls } = sourcesWith({ source: failing({ provider: "workday" }) });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "unsupported_source", provider: "workday" });
    expect(calls).toEqual({ readFresh: 0, listJobs: 0 });
  });
});

// COMPANY-seo-workday-token (owner, 27 Dec 2026): a Workday token is "host/site" and carries a "/", which the
// single-segment gate rejected before any I/O. Four directory companies answered "unavailable"/"unsupported_source"
// - Salesforce, Expedia, Genpact, Postman - while /api/companies/<slug>/jobs read 50 jobs each, provider workday,
// sourceStatus verified. These are their real tokens, and the traversal shapes the gate existed to stop.
describe("company SEO workday tokens", () => {
  const REAL: [string, string][] = [
    ["salesforce.wd12.myworkdayjobs.com/External_Career_Site", "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site"],
    ["expedia.wd108.myworkdayjobs.com/search", "https://expedia.wd108.myworkdayjobs.com/search"],
    ["genpact.wd108.myworkdayjobs.com/External_Careers", "https://genpact.wd108.myworkdayjobs.com/External_Careers"],
    ["postman.wd108.myworkdayjobs.com/careers", "https://postman.wd108.myworkdayjobs.com/careers"],
    ["sec.wd3.myworkdayjobs.com/Samsung_Careers", "https://sec.wd3.myworkdayjobs.com/Samsung_Careers"],
  ];

  it("builds the site's own search page for every real token", () => {
    for (const [token, url] of REAL) expect(boardUrlsFor("workday", token)).toEqual([url]);
  });

  it("refuses a token that is not exactly two safe segments, so no path segment can be smuggled", () => {
    const refused = [
      "../etc/passwd", "host.com/../etc", "host.com/..", "salesforce.wd12.myworkdayjobs.com/../../admin",
      "salesforce.wd12.myworkdayjobs.com/", "/External_Career_Site", "salesforce.wd12.myworkdayjobs.com",
      "salesforce.wd12.myworkdayjobs.com/a/b", "salesforce.wd12.myworkdayjobs.com//site", "host.com/si te",
      "host.com/site?x=1", "host.com/site#frag", "nodots/site", ".host.com/site", "host.com/-site",
    ];
    for (const token of refused) expect(boardUrlsFor("workday", token)).toEqual([]);
  });

  it("reads a workday directory company as healthy instead of unsupported_source", async () => {
    const source = storedSource({ provider: "workday", boardToken: "salesforce.wd12.myworkdayjobs.com/External_Career_Site", lastFetchedAt: new Date(T0 - 60_000) });
    const { sources, calls } = sourcesWith({ source });
    const outcome = await sources.readDirectory(directoryCompany, T0);
    expect(outcome).toMatchObject({ status: "healthy", evidence: { state: "empty" } });
    expect(outcome.status === "healthy" && outcome.evidence.sources.map(entry => entry.boardUrl))
      .toEqual(["https://salesforce.wd12.myworkdayjobs.com/External_Career_Site"]);
    expect(calls).toEqual({ readFresh: 0, listJobs: 1 });
  });

  it("still fails closed when a workday token has no site", async () => {
    const { sources, calls } = sourcesWith({ source: storedSource({ provider: "workday", boardToken: "salesforce.wd12.myworkdayjobs.com" }) });
    expect(await sources.readDirectory(directoryCompany, T0)).toEqual({ status: "unavailable", reason: "unsupported_source", provider: "workday" });
    expect(calls).toEqual({ readFresh: 0, listJobs: 0 });
  });
});
