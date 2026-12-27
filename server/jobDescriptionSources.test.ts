// SEARCH-full-description (D-465 (6), D-452 (4)): reading one posting's own description from the
// board that proved it. The request is built from the validated store record, never from a link a
// caller supplies; one request at a time per host; a provider's 429 or 403 stops reads for a while;
// and only text nodes leave. Every payload below is synthetic.
import { afterEach, describe, expect, it, vi } from "vitest";
import { jobDescriptionBlockSchema } from "../shared/jobDescription";
import {
  ASHBY_BOARD_CACHE_BOARDS, DESCRIPTION_BUSY_BACKOFF_MS, DESCRIPTION_REFUSED_BACKOFF_MS, DESCRIPTION_SOURCE_TIMEOUT_MS,
  DESCRIPTION_VALIDATOR_POSTINGS, createPostingDescriptionReader, descriptionFromPayload, postingRequestFor,
} from "./jobDescriptionSources";
import type { JobDescriptionRecord } from "./jobDescriptionStore";
import { JOB_SOURCE_USER_AGENT } from "./jobSources/fetch";
import { LEVER_CRAWL_DELAY_MS, resetLeverCrawlDelay } from "./jobSources/lever";

const record = (overrides: Partial<JobDescriptionRecord> = {}): JobDescriptionRecord => ({
  jobId: 7, companyId: 42, sourceId: 13, sourceCompanyId: 42,
  companyName: "Example Labs", companyStatus: "listed", closedAt: null, sourceStatus: "verified",
  provider: "greenhouse", boardToken: "examplelabs", externalId: "4012345",
  evidenceUrl: "https://boards.greenhouse.io/examplelabs",
  applyUrl: "https://boards.greenhouse.io/examplelabs/jobs/4012345", ...overrides,
});
const lever = (overrides: Partial<JobDescriptionRecord> = {}) => record({
  provider: "lever", boardToken: "examplelabs", externalId: "0f1e2d3c-aaaa-bbbb-cccc-123456789abc",
  evidenceUrl: "https://jobs.lever.co/examplelabs", applyUrl: "https://jobs.lever.co/examplelabs/0f1e2d3c-aaaa-bbbb-cccc-123456789abc", ...overrides,
});
const ashby = (overrides: Partial<JobDescriptionRecord> = {}) => record({
  provider: "ashby", boardToken: "examplelabs", externalId: "9a8b7c6d-1111-2222-3333-abcdefabcdef",
  evidenceUrl: "https://jobs.ashbyhq.com/examplelabs", applyUrl: "https://jobs.ashbyhq.com/examplelabs/9a8b7c6d-1111-2222-3333-abcdefabcdef", ...overrides,
});
/** Bosch's SmartRecruiters board (D-1256); the job API and the posting endpoint both answer for it. */
const smartRecruiters = (overrides: Partial<JobDescriptionRecord> = {}) => record({
  provider: "smartrecruiters", boardToken: "boschgroup", externalId: "744000168971898",
  evidenceUrl: "https://jobs.smartrecruiters.com/BoschGroup",
  applyUrl: "https://jobs.smartrecruiters.com/BoschGroup/744000168971898", ...overrides,
});
/** Providers jobCatalogProviderSchema carries and this reader has no branch for. */
const workable = (overrides: Partial<JobDescriptionRecord> = {}) => record({
  provider: "workable", boardToken: "examplelabs", externalId: "abc123def456",
  evidenceUrl: "https://apply.workable.com/examplelabs", applyUrl: "https://apply.workable.com/examplelabs/j/abc123def456", ...overrides,
});
const personio = (overrides: Partial<JobDescriptionRecord> = {}) => record({
  provider: "personio", boardToken: "examplelabs", externalId: "987654",
  evidenceUrl: "https://examplelabs.jobs.personio.de", applyUrl: "https://examplelabs.jobs.personio.de/job/987654", ...overrides,
});
const teamtailor = (overrides: Partial<JobDescriptionRecord> = {}) => record({
  provider: "teamtailor", boardToken: "examplelabs", externalId: "12345",
  evidenceUrl: "https://examplelabs.teamtailor.com", applyUrl: "https://examplelabs.teamtailor.com/jobs/12345", ...overrides,
});

type FetchImpl = NonNullable<NonNullable<Parameters<typeof createPostingDescriptionReader>[0]>["fetchImpl"]>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** A reader on a hand-moved clock: `sleep` advances it, so crawl delays cost no real time. */
function harness(respond: (url: string) => Response | Promise<Response>) {
  const clock = { now: 1_800_000_000_000 };
  const calls: Array<{ url: string; headers: Record<string, string>; at: number }> = [];
  const fetchImpl: FetchImpl = async (url, options) => {
    calls.push({ url: String(url), headers: { ...(options?.headers as Record<string, string>) }, at: clock.now });
    return respond(String(url));
  };
  const sleeps: number[] = [];
  const reader = createPostingDescriptionReader({
    fetchImpl, now: () => clock.now,
    sleep: async ms => { sleeps.push(ms); clock.now += ms; },
  });
  return { reader, calls, clock, sleeps };
}

afterEach(() => { resetLeverCrawlDelay(); vi.useRealTimers(); });

const GREENHOUSE_BODY = {
  id: 4012345, title: "Staff Engineer",
  content: "&lt;h2&gt;About the role&lt;/h2&gt;&lt;p&gt;Build the ledger &amp;amp; keep it right.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Own a service&lt;/li&gt;&lt;li&gt;Mentor two engineers&lt;/li&gt;&lt;/ul&gt;",
};

/** The live API's shape for Bosch 744000168971898 on 25 Dec 2026, with every section filled. */
const SMARTRECRUITERS_BODY = {
  id: "744000168971898",
  name: "Internship 2027, Mobility Aftermarket, Customer Supply Chain Services",
  company: { identifier: "BoschGroup", name: "Bosch Group" },
  jobAd: { sections: {
    companyDescription: { title: "Company Description", text: "<p>Welcome to Bosch.</p><p>Shaped by your ideas.</p>" },
    jobDescription: { title: "Job Description", text: "<ul><li>Own supply chain activities</li><li>Manage order processing</li></ul>" },
    qualifications: { title: "Qualifications", text: "<ul><li>Current student</li><li>Good English</li></ul>" },
    additionalInformation: { title: "Additional Information", text: "<p><strong>Your future job offers you</strong><br>Flexible working hours.</p>" },
  } },
};
const SMARTRECRUITERS_BLOCKS = [
  { type: "heading", level: 3, text: "Company Description" },
  { type: "paragraph", text: "Welcome to Bosch." },
  { type: "paragraph", text: "Shaped by your ideas." },
  { type: "heading", level: 3, text: "Job Description" },
  { type: "list", ordered: false, items: ["Own supply chain activities", "Manage order processing"] },
  { type: "heading", level: 3, text: "Qualifications" },
  { type: "list", ordered: false, items: ["Current student", "Good English"] },
  { type: "heading", level: 3, text: "Additional Information" },
  { type: "paragraph", text: "Your future job offers you" },
  { type: "paragraph", text: "Flexible working hours." },
];

describe("the request for one posting", () => {
  it("builds each provider's own public endpoint from the stored board token and posting id", () => {
    expect(postingRequestFor(record())).toEqual({ host: "boards-api.greenhouse.io", url: "https://boards-api.greenhouse.io/v1/boards/examplelabs/jobs/4012345", board: false });
    expect(postingRequestFor(lever())).toEqual({ host: "api.lever.co", url: "https://api.lever.co/v0/postings/examplelabs/0f1e2d3c-aaaa-bbbb-cccc-123456789abc", board: false });
    expect(postingRequestFor(ashby())).toEqual({ host: "api.ashbyhq.com", url: "https://api.ashbyhq.com/posting-api/job-board/examplelabs", board: true });
    expect(postingRequestFor(smartRecruiters())).toEqual({ host: "api.smartrecruiters.com", url: "https://api.smartrecruiters.com/v1/companies/boschgroup/postings/744000168971898", board: false });
    expect(postingRequestFor(smartRecruiters({ boardToken: "BoschGroup" }))?.url).toBe("https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/744000168971898");
  });

  it("reads a Lever board in the EU region from the EU API, by token prefix or by the page that proved it", () => {
    expect(postingRequestFor(lever({ boardToken: "eu:examplelabs" }))?.url).toBe("https://api.eu.lever.co/v0/postings/examplelabs/0f1e2d3c-aaaa-bbbb-cccc-123456789abc");
    expect(postingRequestFor(lever({ evidenceUrl: "https://jobs.eu.lever.co/examplelabs" }))?.host).toBe("api.eu.lever.co");
  });

  it("reads the same posting whether the row holds the posting page or, before its next sync, the form (issue #3054)", () => {
    expect(postingRequestFor(lever({ applyUrl: `${lever().applyUrl}/apply` }))).toEqual(postingRequestFor(lever()));
    expect(postingRequestFor(ashby({ applyUrl: `${ashby().applyUrl}/application` }))).toEqual(postingRequestFor(ashby()));
  });

  it("never turns the apply link or the evidence page into the request", () => {
    for (const row of [record(), lever(), ashby(), smartRecruiters()]) {
      const request = postingRequestFor(row);
      expect(request?.url).not.toContain(new URL(row.applyUrl).hostname);
      expect(["boards-api.greenhouse.io", "api.lever.co", "api.eu.lever.co", "api.ashbyhq.com", "api.smartrecruiters.com"]).toContain(request?.host);
    }
  });

  it.each([
    ["a token with URL anatomy", record({ boardToken: "examplelabs/../admin" })],
    ["a token with a host in it", record({ boardToken: "evil.example/jobs?x=" })],
    ["a non-numeric Greenhouse id", record({ externalId: "4012345?content=true" })],
    ["a Greenhouse id with a leading zero", record({ externalId: "0401" })],
    ["a Lever id with a path", lever({ externalId: "abc/def" })],
    ["a Lever token with spaces", lever({ boardToken: "example labs" })],
    ["an Ashby id with a query", ashby({ externalId: "9a8b?x=1" })],
    ["a non-ASCII token", ashby({ boardToken: "exämple" })],
    ["a SmartRecruiters token with URL anatomy", smartRecruiters({ boardToken: "bosch/../admin" })],
    ["a SmartRecruiters token with a host in it", smartRecruiters({ boardToken: "evil.example/jobs?x=" })],
    ["a SmartRecruiters id with a query", smartRecruiters({ externalId: "744000168971898?x=1" })],
    ["a SmartRecruiters id with a path", smartRecruiters({ externalId: "744000/other" })],
    ["a non-ASCII SmartRecruiters token", smartRecruiters({ boardToken: "bösch" })],
  ])("refuses %s before any request", (_name, row) => {
    expect(postingRequestFor(row)).toBeNull();
  });
});

describe("a provider payload becomes text blocks", () => {
  it("decodes Greenhouse's escaped HTML into a heading, a paragraph and a list", () => {
    const result = descriptionFromPayload(record(), GREENHOUSE_BODY);
    expect(result).toEqual({ ok: true, blocks: [
      { type: "heading", level: 2, text: "About the role" },
      { type: "paragraph", text: "Build the ledger & keep it right." },
      { type: "list", ordered: false, items: ["Own a service", "Mentor two engineers"] },
    ] });
    if (result.ok) for (const block of result.blocks) expect(jobDescriptionBlockSchema.safeParse(block).success).toBe(true);
  });

  it("refuses a payload for a different posting, and says so when there is no description", () => {
    expect(descriptionFromPayload(record(), { ...GREENHOUSE_BODY, id: 999 })).toEqual({ ok: false, reason: "invalid_content" });
    expect(descriptionFromPayload(record(), { id: 4012345 })).toEqual({ ok: false, reason: "no_description" });
    expect(descriptionFromPayload(record(), { id: 4012345, content: "   " })).toEqual({ ok: false, reason: "no_description" });
    expect(descriptionFromPayload(record(), "<html>not json</html>")).toEqual({ ok: false, reason: "invalid_content" });
  });

  it("puts a Lever posting together in reading order: description, each titled list, then the closing section", () => {
    const result = descriptionFromPayload(lever(), {
      id: "0f1e2d3c-aaaa-bbbb-cccc-123456789abc", text: "Data Engineer",
      description: "<div>We move <b>money</b> safely.</div>",
      lists: [
        { text: "What you'll do", content: "<li>Model pipelines</li><li>Review SQL</li>" },
        { text: "Requirements: C++ & <templates>", content: "<li>5 years</li>" },
      ],
      additional: "<p>We are an equal opportunity employer.</p>",
    });
    expect(result).toEqual({ ok: true, blocks: [
      { type: "paragraph", text: "We move money safely." },
      { type: "heading", level: 3, text: "What you'll do" },
      { type: "list", ordered: false, items: ["Model pipelines", "Review SQL"] },
      { type: "heading", level: 3, text: "Requirements: C++ & <templates>" },
      { type: "list", ordered: false, items: ["5 years"] },
      { type: "paragraph", text: "We are an equal opportunity employer." },
    ] });
  });

  it("takes an Ashby posting from its board by id, HTML first and plain text second", () => {
    const board = { jobs: [
      { id: "other", title: "Other", descriptionHtml: "<p>Not this one.</p>" },
      { id: "9a8b7c6d-1111-2222-3333-abcdefabcdef", title: "Designer", descriptionHtml: "<h3>Team</h3><p>Design systems.</p>" },
    ] };
    expect(descriptionFromPayload(ashby(), board)).toEqual({ ok: true, blocks: [{ type: "heading", level: 3, text: "Team" }, { type: "paragraph", text: "Design systems." }] });
    const plain = { jobs: [{ id: "9a8b7c6d-1111-2222-3333-abcdefabcdef", title: "Designer", descriptionPlain: "First paragraph.\n\nSecond <b>stays literal</b>." }] };
    expect(descriptionFromPayload(ashby(), plain)).toEqual({ ok: true, blocks: [{ type: "paragraph", text: "First paragraph." }, { type: "paragraph", text: "Second <b>stays literal</b>." }] });
    expect(descriptionFromPayload(ashby(), { jobs: [{ id: "other", title: "Other", descriptionHtml: "<p>x</p>" }] })).toEqual({ ok: false, reason: "posting_removed" });
    expect(descriptionFromPayload(ashby(), { jobs: [{ id: "9a8b7c6d-1111-2222-3333-abcdefabcdef", title: "Designer" }] })).toEqual({ ok: false, reason: "no_description" });
  });

  it("reduces a SmartRecruiters posting's four sections in reading order, each with its own title", () => {
    const result = descriptionFromPayload(smartRecruiters(), SMARTRECRUITERS_BODY);
    expect(result).toEqual({ ok: true, blocks: SMARTRECRUITERS_BLOCKS });
    if (result.ok) for (const block of result.blocks) expect(jobDescriptionBlockSchema.safeParse(block).success).toBe(true);
  });

  it("refuses a SmartRecruiters payload for another posting, and says so when no section carries text", () => {
    expect(descriptionFromPayload(smartRecruiters(), { ...SMARTRECRUITERS_BODY, id: "744000168971899" })).toEqual({ ok: false, reason: "invalid_content" });
    expect(descriptionFromPayload(smartRecruiters(), { ...SMARTRECRUITERS_BODY, id: 744000168971898 })).toEqual({ ok: false, reason: "invalid_content" });
    expect(descriptionFromPayload(smartRecruiters(), { id: "744000168971898" })).toEqual({ ok: false, reason: "no_description" });
    expect(descriptionFromPayload(smartRecruiters(), { id: "744000168971898", jobAd: { sections: {} } })).toEqual({ ok: false, reason: "no_description" });
    expect(descriptionFromPayload(smartRecruiters(), { id: "744000168971898", jobAd: { sections: { jobDescription: { title: "Job Description", text: "   " } } } })).toEqual({ ok: false, reason: "no_description" });
    expect(descriptionFromPayload(smartRecruiters(), "<html>not json</html>")).toEqual({ ok: false, reason: "invalid_content" });
  });

  it("ignores a SmartRecruiters section this reader does not know, and keeps a known one beside it", () => {
    const payload = { id: "744000168971898", jobAd: { sections: {
      benefits: { title: "Benefits", text: "<p>Free lunch.</p>" },
      jobDescription: { title: "Job Description", text: "<p>Real duties.</p>" },
    } } };
    expect(descriptionFromPayload(smartRecruiters(), payload)).toEqual({
      ok: true, blocks: [{ type: "heading", level: 3, text: "Job Description" }, { type: "paragraph", text: "Real duties." }],
    });
    expect(descriptionFromPayload(smartRecruiters(), { id: "744000168971898", jobAd: { sections: { benefits: { title: "Benefits", text: "<p>Free lunch.</p>" } } } })).toEqual({ ok: false, reason: "no_description" });
  });

  it("lets no script, style, image, link target or event handler through as text or markup", () => {
    const hostile = "<p>Real duties.</p><script>alert('x')</script><style>p{display:none}</style><img src=x onerror=alert(1)><a href=\"javascript:alert(2)\">Apply here</a><iframe src=\"https://evil.example\"></iframe>";
    for (const result of [
      descriptionFromPayload(record(), { id: 4012345, content: hostile.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") }),
      descriptionFromPayload(lever(), { id: "0f1e2d3c-aaaa-bbbb-cccc-123456789abc", text: "x", description: hostile }),
      descriptionFromPayload(ashby(), { jobs: [{ id: "9a8b7c6d-1111-2222-3333-abcdefabcdef", title: "x", descriptionHtml: hostile }] }),
      descriptionFromPayload(smartRecruiters(), { id: "744000168971898", jobAd: { sections: { jobDescription: { title: "Job Description", text: hostile } } } }),
    ]) {
      expect(result.ok).toBe(true);
      const text = JSON.stringify(result);
      expect(text).toContain("Real duties.");
      expect(text).toContain("Apply here");
      expect(text).not.toMatch(/alert|onerror|javascript:|evil\.example|display:none|<script|<img|<iframe/);
    }
  });
});

describe("reading the posting", () => {
  it("makes one guarded request to the provider, named as SkipWait's crawler, and returns the blocks", async () => {
    const test = harness(() => json(GREENHOUSE_BODY));
    await expect(test.reader.read(record())).resolves.toMatchObject({ ok: true, blocks: [{ type: "heading" }, { type: "paragraph" }, { type: "list" }] });
    expect(test.calls.map(call => call.url)).toEqual(["https://boards-api.greenhouse.io/v1/boards/examplelabs/jobs/4012345"]);
    expect(test.calls[0].headers).toMatchObject({ "user-agent": JOB_SOURCE_USER_AGENT, accept: "application/json" });
    expect(test.calls[0].headers).not.toHaveProperty("cookie");
    expect(test.calls[0].headers).not.toHaveProperty("authorization");
  });

  it("makes no request at all for a record it cannot turn into a safe request", async () => {
    const test = harness(() => json(GREENHOUSE_BODY));
    await expect(test.reader.read(record({ boardToken: "examplelabs/../admin" }))).resolves.toEqual({ ok: false, reason: "source_unavailable" });
    expect(test.calls).toHaveLength(0);
  });

  it("makes no request for a SmartRecruiters record whose token or id carries URL anatomy", async () => {
    const test = harness(() => json(SMARTRECRUITERS_BODY));
    await expect(test.reader.read(smartRecruiters({ externalId: "744000168971898?x=1" }))).resolves.toEqual({ ok: false, reason: "source_unavailable" });
    await expect(test.reader.read(smartRecruiters({ boardToken: "bosch/../admin" }))).resolves.toEqual({ ok: false, reason: "source_unavailable" });
    expect(test.calls).toHaveLength(0);
  });

  it("reads a SmartRecruiters posting from the employer's own posting endpoint and returns its sections as blocks", async () => {
    const test = harness(() => json(SMARTRECRUITERS_BODY));
    await expect(test.reader.read(smartRecruiters())).resolves.toEqual({ ok: true, blocks: SMARTRECRUITERS_BLOCKS });
    expect(test.calls.map(call => call.url)).toEqual(["https://api.smartrecruiters.com/v1/companies/boschgroup/postings/744000168971898"]);
    expect(test.calls[0].headers).toMatchObject({ "user-agent": JOB_SOURCE_USER_AGENT, accept: "application/json" });
    expect(test.calls[0].headers).not.toHaveProperty("cookie");
    expect(test.calls[0].headers).not.toHaveProperty("authorization");
  });

  it("reads a 404 from SmartRecruiters' own posting URL as posting_removed", async () => {
    const test = harness(() => new Response("gone", { status: 404 }));
    await expect(test.reader.read(smartRecruiters())).resolves.toEqual({ ok: false, reason: "posting_removed" });
    expect(test.calls).toHaveLength(1);
  });

  it("backs api.smartrecruiters.com off after a 429 and reads again once the pause is over", async () => {
    let limited = true;
    const test = harness(() => (limited ? new Response("slow down", { status: 429 }) : json(SMARTRECRUITERS_BODY)));
    await expect(test.reader.read(smartRecruiters())).resolves.toEqual({ ok: false, reason: "busy" });
    limited = false;
    await expect(test.reader.read(smartRecruiters({ externalId: "744000169005489" }))).resolves.toEqual({ ok: false, reason: "busy" });
    expect(test.calls).toHaveLength(1);
    test.clock.now += DESCRIPTION_BUSY_BACKOFF_MS - 1;
    await expect(test.reader.read(smartRecruiters())).resolves.toEqual({ ok: false, reason: "busy" });
    expect(test.calls).toHaveLength(1);
    test.clock.now += 1;
    await expect(test.reader.read(smartRecruiters())).resolves.toEqual({ ok: true, blocks: SMARTRECRUITERS_BLOCKS });
    expect(test.calls).toHaveLength(2);
  });

  it.each([
    [404, "posting_removed"], [410, "posting_removed"], [500, "source_unavailable"], [503, "source_unavailable"],
  ] as const)("answers HTTP %i as %s and keeps reading afterwards", async (status, reason) => {
    let fail = true;
    const test = harness(() => (fail ? new Response("x", { status }) : json(GREENHOUSE_BODY)));
    await expect(test.reader.read(record())).resolves.toEqual({ ok: false, reason });
    fail = false;
    await expect(test.reader.read(record())).resolves.toMatchObject({ ok: true });
    expect(test.calls).toHaveLength(2);
  });

  it("stops reading a host that answers 429 until the pause is over, and says busy meanwhile", async () => {
    let limited = true;
    const test = harness(() => (limited ? new Response("slow down", { status: 429 }) : json(GREENHOUSE_BODY)));
    await expect(test.reader.read(record())).resolves.toEqual({ ok: false, reason: "busy" });
    limited = false;
    await expect(test.reader.read(record({ externalId: "4012399" }))).resolves.toEqual({ ok: false, reason: "busy" });
    expect(test.calls).toHaveLength(1);
    test.clock.now += DESCRIPTION_BUSY_BACKOFF_MS - 1;
    await expect(test.reader.read(record())).resolves.toEqual({ ok: false, reason: "busy" });
    expect(test.calls).toHaveLength(1);
    test.clock.now += 1;
    await expect(test.reader.read(record())).resolves.toMatchObject({ ok: true });
    expect(test.calls).toHaveLength(2);
  });

  it.each([401, 403, 451])("treats HTTP %i as a refusal: no further reads of that host for the longer pause", async status => {
    let refused = true;
    const test = harness(() => (refused ? new Response("no", { status }) : json(GREENHOUSE_BODY)));
    await expect(test.reader.read(record())).resolves.toEqual({ ok: false, reason: "policy_disallowed" });
    refused = false;
    test.clock.now += DESCRIPTION_BUSY_BACKOFF_MS;
    await expect(test.reader.read(record())).resolves.toEqual({ ok: false, reason: "policy_disallowed" });
    expect(test.calls).toHaveLength(1);
    test.clock.now += DESCRIPTION_REFUSED_BACKOFF_MS;
    await expect(test.reader.read(record())).resolves.toMatchObject({ ok: true });
    expect(DESCRIPTION_REFUSED_BACKOFF_MS).toBeGreaterThan(DESCRIPTION_BUSY_BACKOFF_MS);
  });

  it("pauses one host only: a refused Greenhouse leaves Lever readable", async () => {
    const test = harness(url => (url.includes("greenhouse") ? new Response("no", { status: 403 }) : json({ id: "0f1e2d3c-aaaa-bbbb-cccc-123456789abc", text: "x", description: "<p>Lever text.</p>" })));
    await expect(test.reader.read(record())).resolves.toEqual({ ok: false, reason: "policy_disallowed" });
    await expect(test.reader.read(lever())).resolves.toEqual({ ok: true, blocks: [{ type: "paragraph", text: "Lever text." }] });
  });

  it("reports an unreachable provider, a redirect, a broken body and an oversized body without inventing text", async () => {
    const unreachable = harness(() => { throw new TypeError("fetch failed"); });
    await expect(unreachable.reader.read(record())).resolves.toEqual({ ok: false, reason: "source_unavailable" });
    const redirect = harness(() => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }));
    await expect(redirect.reader.read(record())).resolves.toEqual({ ok: false, reason: "source_unavailable" });
    expect(redirect.calls).toHaveLength(1);
    const broken = harness(() => new Response("<html>maintenance</html>", { status: 200 }));
    await expect(broken.reader.read(record())).resolves.toEqual({ ok: false, reason: "invalid_content" });
    const huge = harness(() => new Response("{}", { status: 200, headers: { "content-length": String(64 * 1024 * 1024) } }));
    await expect(huge.reader.read(record())).resolves.toEqual({ ok: false, reason: "over_cap" });
  });

  it("answers timeout when the provider does not reply in time", async () => {
    vi.useFakeTimers();
    const reader = createPostingDescriptionReader({ fetchImpl: () => new Promise<Response>(() => {}) });
    const pending = reader.read(record());
    await vi.advanceTimersByTimeAsync(DESCRIPTION_SOURCE_TIMEOUT_MS + 1);
    await expect(pending).resolves.toEqual({ ok: false, reason: "timeout" });
  });

  it("sends one request at a time to a host", async () => {
    let active = 0;
    let peak = 0;
    const release: Array<() => void> = [];
    const reader = createPostingDescriptionReader({
      fetchImpl: () => new Promise<Response>(resolve => {
        active += 1; peak = Math.max(peak, active);
        release.push(() => { active -= 1; resolve(json(GREENHOUSE_BODY)); });
      }),
    });
    const reads = [reader.read(record()), reader.read(record()), reader.read(record())];
    await vi.waitFor(() => expect(release).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(release).toHaveLength(1);
    release[0]();
    await vi.waitFor(() => expect(release).toHaveLength(2));
    release[1]();
    await vi.waitFor(() => expect(release).toHaveLength(3));
    release[2]();
    await expect(Promise.all(reads)).resolves.toHaveLength(3);
    expect(peak).toBe(1);
  });

  it("keeps Lever's one-second gap between requests", async () => {
    const test = harness(() => json({ id: "0f1e2d3c-aaaa-bbbb-cccc-123456789abc", text: "x", description: "<p>Text.</p>" }));
    await test.reader.read(lever());
    await test.reader.read(lever());
    expect(test.calls).toHaveLength(2);
    expect(test.calls[1].at - test.calls[0].at).toBeGreaterThanOrEqual(LEVER_CRAWL_DELAY_MS);
    expect(test.sleeps).toEqual([LEVER_CRAWL_DELAY_MS]);
  });
});

describe("an Ashby board is read once for all its postings", () => {
  const board = (ids: string[]) => ({ jobs: ids.map(id => ({ id, title: `Role ${id}`, descriptionHtml: `<p>Duties for ${id}.</p>` })) });
  const first = "9a8b7c6d-1111-2222-3333-abcdefabcdef";
  const second = "11111111-2222-3333-4444-555555555555";

  it("serves two postings of one board from a single read, and reads again after fifteen minutes", async () => {
    const test = harness(() => json(board([first, second])));
    await expect(test.reader.read(ashby())).resolves.toEqual({ ok: true, blocks: [{ type: "paragraph", text: `Duties for ${first}.` }] });
    await expect(test.reader.read(ashby({ externalId: second }))).resolves.toEqual({ ok: true, blocks: [{ type: "paragraph", text: `Duties for ${second}.` }] });
    expect(test.calls.map(call => call.url)).toEqual(["https://api.ashbyhq.com/posting-api/job-board/examplelabs"]);
    test.clock.now += 15 * 60_000;
    await test.reader.read(ashby());
    expect(test.calls).toHaveLength(2);
  });

  it("joins concurrent reads of one board into one request", async () => {
    let resolveBoard: (response: Response) => void = () => {};
    const calls: string[] = [];
    const reader = createPostingDescriptionReader({ fetchImpl: url => { calls.push(String(url)); return new Promise<Response>(resolve => { resolveBoard = resolve; }); } });
    const reads = [reader.read(ashby()), reader.read(ashby({ externalId: second }))];
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    resolveBoard(json(board([first, second])));
    await expect(Promise.all(reads)).resolves.toEqual([
      { ok: true, blocks: [{ type: "paragraph", text: `Duties for ${first}.` }] },
      { ok: true, blocks: [{ type: "paragraph", text: `Duties for ${second}.` }] },
    ]);
    expect(calls).toHaveLength(1);
  });

  it("says a posting that left the board was removed, without another read inside the window", async () => {
    const test = harness(() => json(board([first])));
    await test.reader.read(ashby());
    await expect(test.reader.read(ashby({ externalId: second }))).resolves.toEqual({ ok: false, reason: "posting_removed" });
    expect(test.calls).toHaveLength(1);
  });

  it("does not remember a failed board read, and remembers only a few boards", async () => {
    let fail = true;
    const test = harness(url => (fail ? new Response("x", { status: 500 }) : json(board([first]))));
    await expect(test.reader.read(ashby())).resolves.toEqual({ ok: false, reason: "source_unavailable" });
    fail = false;
    await expect(test.reader.read(ashby())).resolves.toMatchObject({ ok: true });
    expect(test.calls).toHaveLength(2);
    for (let index = 0; index < ASHBY_BOARD_CACHE_BOARDS; index += 1) await test.reader.read(ashby({ boardToken: `board${index}` }));
    const before = test.calls.length;
    await test.reader.read(ashby());
    expect(test.calls.length).toBe(before + 1);
  });
});

describe("conditional reads: a posting the source says is unchanged is not downloaded again (D-452 (4))", () => {
  const tagged = (body: unknown, etag: string) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json", etag } });
  const unchanged = () => new Response(null, { status: 304 });
  const validators = (calls: Array<{ headers: Record<string, string> }>) => calls.map(call => call.headers["if-none-match"]);
  /** The source answers in the order given, then keeps saying "unchanged". */
  const scripted = (...answers: Array<() => Response>) => harness(() => (answers.shift() ?? unchanged)());
  const NEW_DUTIES = { ...GREENHOUSE_BODY, content: "&lt;p&gt;New duties.&lt;/p&gt;" };

  it("sends back the validator a posting came with and reuses the text on the source's 304", async () => {
    const test = scripted(() => tagged(GREENHOUSE_BODY, 'W/"v1"'));
    const first = await test.reader.read(record());
    expect(first).toMatchObject({ ok: true });
    await expect(test.reader.read(record())).resolves.toEqual(first);
    expect(validators(test.calls)).toEqual([undefined, 'W/"v1"']);
  });

  it("takes the new text and the new validator when the posting changed", async () => {
    const test = scripted(() => tagged(GREENHOUSE_BODY, '"v1"'), () => tagged(NEW_DUTIES, '"v2"'));
    await test.reader.read(record());
    const changed = await test.reader.read(record());
    expect(changed).toEqual({ ok: true, blocks: [{ type: "paragraph", text: "New duties." }] });
    await expect(test.reader.read(record())).resolves.toEqual(changed);
    expect(validators(test.calls)).toEqual([undefined, '"v1"', '"v2"']);
  });

  it("stays a plain read when the source gives no validator, or one that is not a single entity-tag", async () => {
    const test = scripted(() => json(GREENHOUSE_BODY), () => tagged(GREENHOUSE_BODY, '"a", "b"'), () => json(GREENHOUSE_BODY));
    for (let read = 0; read < 3; read += 1) await expect(test.reader.read(record())).resolves.toMatchObject({ ok: true });
    expect(validators(test.calls)).toEqual([undefined, undefined, undefined]);
  });

  it("drops the validator the moment a newer answer comes without one", async () => {
    const test = scripted(() => tagged(GREENHOUSE_BODY, '"v1"'), () => json(NEW_DUTIES), () => json(NEW_DUTIES));
    for (let read = 0; read < 3; read += 1) await test.reader.read(record());
    expect(validators(test.calls)).toEqual([undefined, '"v1"', undefined]);
  });

  it("forgets a removed posting, and keeps the validator through a failed read", async () => {
    const test = scripted(
      () => tagged(GREENHOUSE_BODY, '"v1"'), () => new Response("x", { status: 500 }), unchanged,
      () => new Response("gone", { status: 404 }), () => json(GREENHOUSE_BODY),
    );
    const first = await test.reader.read(record());
    await expect(test.reader.read(record())).resolves.toEqual({ ok: false, reason: "source_unavailable" });
    await expect(test.reader.read(record())).resolves.toEqual(first);
    await expect(test.reader.read(record())).resolves.toEqual({ ok: false, reason: "posting_removed" });
    await expect(test.reader.read(record())).resolves.toEqual(first);
    expect(validators(test.calls)).toEqual([undefined, '"v1"', '"v1"', '"v1"', undefined]);
  });

  it("never takes a 304 nobody asked for as an answer", async () => {
    const test = scripted(unchanged);
    await expect(test.reader.read(record())).resolves.toEqual({ ok: false, reason: "source_unavailable" });
    expect(validators(test.calls)).toEqual([undefined]);
  });

  it("keeps each posting's validator to that posting's own address", async () => {
    const leverBody = { id: lever().externalId, description: "<p>Lever duties.</p>" };
    const test = harness(url => (url.includes("lever") ? tagged(leverBody, '"lever-1"') : tagged(GREENHOUSE_BODY, '"greenhouse-1"')));
    await test.reader.read(lever());
    await test.reader.read(record());
    await test.reader.read(record({ externalId: "4012346" }));
    await test.reader.read(lever());
    await test.reader.read(record());
    expect(test.calls.map(call => [new URL(call.url).pathname.split("/").pop(), call.headers["if-none-match"]])).toEqual([
      [lever().externalId, undefined], ["4012345", undefined], ["4012346", undefined],
      [lever().externalId, '"lever-1"'], ["4012345", '"greenhouse-1"'],
    ]);
  });

  it("remembers validators for a bounded number of postings, oldest forgotten first", async () => {
    const test = harness(url => {
      const id = Number(url.split("/").pop());
      return tagged({ ...GREENHOUSE_BODY, id }, `"v-${id}"`);
    });
    const firstId = 5_000_000;
    for (let offset = 0; offset <= DESCRIPTION_VALIDATOR_POSTINGS; offset += 1) await test.reader.read(record({ externalId: String(firstId + offset) }));
    await test.reader.read(record({ externalId: String(firstId) }));
    await test.reader.read(record({ externalId: String(firstId + DESCRIPTION_VALIDATOR_POSTINGS) }));
    expect(validators(test.calls.slice(-2))).toEqual([undefined, `"v-${firstId + DESCRIPTION_VALIDATOR_POSTINGS}"`]);
  });

  it("asks an Ashby board again with its validator after the window, and a 304 opens another window", async () => {
    const first = "9a8b7c6d-1111-2222-3333-abcdefabcdef", second = "11111111-2222-3333-4444-555555555555";
    const board = (ids: string[]) => ({ jobs: ids.map(id => ({ id, title: `Role ${id}`, descriptionHtml: `<p>Duties for ${id}.</p>` })) });
    const test = scripted(() => tagged(board([first, second]), '"board-1"'), unchanged, () => tagged(board([first]), '"board-2"'));
    await test.reader.read(ashby());
    test.clock.now += 15 * 60_000;
    await expect(test.reader.read(ashby({ externalId: second }))).resolves.toEqual({ ok: true, blocks: [{ type: "paragraph", text: `Duties for ${second}.` }] });
    await test.reader.read(ashby());
    expect(validators(test.calls)).toEqual([undefined, '"board-1"']);
    test.clock.now += 15 * 60_000;
    await expect(test.reader.read(ashby({ externalId: second }))).resolves.toEqual({ ok: false, reason: "posting_removed" });
    test.clock.now += 15 * 60_000;
    await expect(test.reader.read(ashby())).resolves.toEqual({ ok: true, blocks: [{ type: "paragraph", text: `Duties for ${first}.` }] });
    expect(validators(test.calls)).toEqual([undefined, '"board-1"', '"board-1"', '"board-2"']);
  });
});

// JOBS-description-no-reader (D-1301): a provider this reader has no branch for is a permanent limit, not a
// reachability failure. It makes no request, claims no removal, and answers unsupported_source so the page
// can say plainly that SkipWait does not read that careers site here instead of offering a dead-end retry.
describe("a provider this reader does not implement", () => {
  it("builds no request at all for workable, personio and teamtailor, rather than asking another company's API", () => {
    for (const row of [workable(), personio(), teamtailor()]) expect(postingRequestFor(row)).toBeNull();
  });

  it("reports the permanent no-reader reason and never a removed posting, without fetching anything", async () => {
    for (const row of [workable(), personio(), teamtailor()]) {
      const { reader, calls } = harness(() => json({ jobs: [] }, 404));
      const result = await reader.read(row);
      expect(result).toEqual({ ok: false, reason: "unsupported_source" });
      expect(calls).toEqual([]);
    }
  });

  it("keeps source_unavailable for a provider this reader implements when the read itself fails", async () => {
    for (const row of [record(), lever(), smartRecruiters(), ashby()]) {
      const { reader, calls } = harness(() => new Response("x", { status: 500 }));
      await expect(reader.read(row)).resolves.toEqual({ ok: false, reason: "source_unavailable" });
      expect(calls).toHaveLength(1);
    }
  });

  it("does not turn such a payload into an Ashby board's description", () => {
    const payload = { id: "744000168971898", name: "Internship 2027", jobAd: { sections: { jobDescription: { text: "<p>Real work</p>" } } } };
    for (const row of [workable(), personio(), teamtailor()]) expect(descriptionFromPayload(row, payload)).toEqual({ ok: false, reason: "unsupported_source" });
  });
});
