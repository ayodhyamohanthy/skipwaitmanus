import { beforeEach, describe, expect, it } from "vitest";
import type { BoardIo } from "../discoveredJobBoards";
import { lookupDiscoveredCompanyJobs, resetDiscoveredJobsCache } from "../discoveredCompanyJobs";
import { careerTargetOf, careerTargets, noBoardHere, probeCareerBoard, readCareerBoard } from "./careerBoards";
import { nothingToReadHere } from "./officialCareers";

function fixtureIo(world: Record<string, string | object>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    text: async url => {
      calls.push(url);
      const hit = world[url];
      return typeof hit === "string"
        ? { ok: true, text: hit, bytes: hit.length }
        : { ok: false, reason: "http_error", status: 404 };
    },
    json: async url => {
      calls.push(url);
      const hit = world[url];
      return typeof hit === "object" && hit !== null
        ? { ok: true, payload: hit, bytes: 1 }
        : { ok: false, reason: "http_error", status: 404 };
    },
    leverPace: async () => undefined,
  };
  return { io, calls };
}

describe("probeCareerBoard empty and self-named guessed boards (P0-discovered-empty-board, D-500)", () => {
  it("treats empty Workable widget boards for Microsoft and Razorpay as absent when guessed by slug", async () => {
    const microsoft = { name: "Microsoft", domain: "microsoft.com" };
    const razorpay = { name: "Razorpay", domain: "razorpay.com" };
    const { io } = fixtureIo({
      "https://apply.workable.com/api/v1/widget/accounts/microsoft": {
        name: "Microsoft",
        description: "",
        jobs: [],
      },
      "https://apply.workable.com/api/v1/widget/accounts/razorpay": {
        name: "Razorpay",
        description: null,
        jobs: [],
      },
    });

    expect(
      await probeCareerBoard(
        io,
        { provider: "workable", token: "microsoft", boardUrl: "https://apply.workable.com/microsoft/" },
        microsoft,
      ),
    ).toEqual({ status: "absent" });

    expect(
      await probeCareerBoard(
        io,
        { provider: "workable", token: "razorpay", boardUrl: "https://apply.workable.com/razorpay/" },
        razorpay,
      ),
    ).toEqual({ status: "absent" });
  });

  it("still accepts an empty career board when the official careers page links to it directly", async () => {
    const company = { name: "Example", domain: "example.com" };
    const { io } = fixtureIo({
      "https://apply.workable.com/api/v1/widget/accounts/example": {
        name: "Example",
        description: "",
        jobs: [],
      },
    });

    const result = await probeCareerBoard(
      io,
      {
        provider: "workable",
        token: "example",
        boardUrl: "https://apply.workable.com/example/",
        officialLink: true,
      },
      company,
    );
    expect(result).toMatchObject({
      status: "found",
      provider: "workable",
      boardUrl: "https://apply.workable.com/example/",
      jobs: [],
    });
  });

  it("treats an empty guessed Recruitee or Personio feed as absent without fetching the HTML page for name evidence", async () => {
    const company = { name: "Swiggy", domain: "swiggy.com" };
    const { io, calls } = fixtureIo({
      "https://swiggy.recruitee.com/api/offers/": { offers: [] },
    });

    const result = await probeCareerBoard(
      io,
      { provider: "recruitee", token: "swiggy", boardUrl: "https://swiggy.recruitee.com" },
      company,
    );
    expect(result).toEqual({ status: "absent" });
    expect(calls).not.toContain("https://swiggy.recruitee.com");
  });
});

// Follow-up to P0-discovered-empty-board (D-500). Replayed from the real providers on Dec 9 2026: with the empty
// Workable tenant treated as absent, Microsoft, Razorpay, Google and Deloitte still answered "degraded" ("We
// couldn't reach the careers board just now"), never "none", because one provider's "no such tenant" answer was
// read as a failed read.
type Refusal = { ok: false; reason: "redirect_refused" | "http_error" | "network_error"; status?: number };
const isRefusal = (hit: unknown): hit is Refusal => typeof hit === "object" && hit !== null && "ok" in hit && hit.ok === false;
/** Like fixtureIo, and a URL may also answer with a refused read. Anything unlisted is a 404. */
function refusingIo(world: Record<string, string | object>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    text: async url => { calls.push(url); const hit = world[url]; return isRefusal(hit) ? hit : typeof hit === "string" ? { ok: true, text: hit, bytes: hit.length } : { ok: false, reason: "http_error", status: 404 }; },
    json: async url => { calls.push(url); const hit = world[url]; return isRefusal(hit) ? hit : typeof hit === "object" && hit !== null ? { ok: true, payload: hit, bytes: 1 } : { ok: false, reason: "http_error", status: 404 }; },
    leverPace: async () => undefined,
  };
  return { io, calls };
}
/** What Recruitee answers for every tenant it does not host: robots.txt -> 301 recruitee.com/careers_not_hosted. */
const NOT_HOSTED: Refusal = { ok: false, reason: "redirect_refused", status: 301 };
const widget = (token: string) => `https://apply.workable.com/api/v1/widget/accounts/${token}`;
const EMPTY_WIDGET = (name: string) => ({ name, description: "", jobs: [] });
const microsoft = { name: "Microsoft", domain: "microsoft.com" };
const razorpay = { name: "Razorpay", domain: "razorpay.com" };
const swiggy = { name: "Swiggy", domain: "swiggy.com" };

describe("a tenant the provider does not host is absent, not a failed read (D-500 follow-up)", () => {
  beforeEach(() => resetDiscoveredJobsCache());

  it("reads a definitive answer as no board, and anything a retry could change as a failure", () => {
    expect(noBoardHere({ reason: "redirect_refused", status: 301 })).toBe(true);
    expect(noBoardHere({ reason: "refused_host" })).toBe(true);
    expect(noBoardHere({ reason: "http_error", status: 404 })).toBe(true);
    expect(noBoardHere({ reason: "http_error", status: 410 })).toBe(true);
    for (const failure of [{ reason: "network_error" }, { reason: "http_error", status: 500 }, { reason: "http_error", status: 429 }, { reason: "http_error", status: 403 }, { reason: "over_cap" }, { reason: "invalid_json" }, { reason: "unsafe_destination" }]) {
      expect(noBoardHere(failure)).toBe(false);
    }
  });

  it("is absent when its robots.txt redirects away, as Recruitee does for an unknown tenant", async () => {
    const { io, calls } = refusingIo({ "https://microsoft.recruitee.com/robots.txt": NOT_HOSTED });
    expect(await probeCareerBoard(io, { provider: "recruitee", token: "microsoft", boardUrl: "https://microsoft.recruitee.com" }, microsoft)).toEqual({ status: "absent" });
    expect(calls).toEqual(["https://microsoft.recruitee.com/robots.txt"]);
  });

  it("still fails, never absent, when the provider could not be reached", async () => {
    const { io } = refusingIo({ "https://microsoft.recruitee.com/robots.txt": { ok: false, reason: "network_error" } });
    expect(await probeCareerBoard(io, { provider: "recruitee", token: "microsoft", boardUrl: "https://microsoft.recruitee.com" }, microsoft)).toEqual({ status: "failed", reason: "network_error" });
  });

  it.each([
    ["Microsoft", microsoft],
    ["Razorpay", razorpay],
  ])("lets the %s lookup settle on none instead of degraded (the live Dec 9 answers, replayed)", async (name, company) => {
    const token = company.domain.split(".")[0] ?? "";
    const { io } = refusingIo({ [widget(token)]: EMPTY_WIDGET(name), [`https://${token}.recruitee.com/robots.txt`]: NOT_HOSTED });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: "none", source: null, jobs: [], total: 0 });
  });

  it("caches that settled none, so the same company is not re-read on every visit", async () => {
    const { io, calls } = refusingIo({ [widget("microsoft")]: EMPTY_WIDGET("Microsoft"), "https://microsoft.recruitee.com/robots.txt": NOT_HOSTED });
    await lookupDiscoveredCompanyJobs(microsoft, { io });
    const reads = calls.length;
    expect((await lookupDiscoveredCompanyJobs(microsoft, { io })).state).toBe("none");
    expect(calls).toHaveLength(reads);
  });

  it("keeps the lookup degraded while a provider is genuinely unreachable", async () => {
    const { io } = refusingIo({ [widget("microsoft")]: EMPTY_WIDGET("Microsoft"), "https://microsoft.recruitee.com/robots.txt": { ok: false, reason: "network_error" } });
    expect((await lookupDiscoveredCompanyJobs(microsoft, { io })).state).toBe("degraded");
  });
});

describe("a company site that will not serve our crawler is skipped, not a failed read (D-500 follow-up)", () => {
  beforeEach(() => resetDiscoveredJobsCache());

  it("skips a page the site refuses or does not have, and fails only on what a retry could fix", () => {
    for (const status of [401, 403, 404, 410, 451]) expect(nothingToReadHere({ reason: "http_error", status })).toBe(true);
    for (const reason of ["refused_host", "unsafe_destination", "redirect_refused"]) expect(nothingToReadHere({ reason })).toBe(true);
    for (const failure of [{ reason: "network_error" }, { reason: "http_error", status: 500 }, { reason: "http_error", status: 503 }, { reason: "http_error", status: 429 }, { reason: "http_error" }, { reason: "over_cap" }]) {
      expect(nothingToReadHere(failure)).toBe(false);
    }
  });

  it("settles on none when robots.txt answers 403, as www.swiggy.com does", async () => {
    const { io } = refusingIo({
      "https://www.swiggy.com/robots.txt": { ok: false, reason: "http_error", status: 403 },
      "https://swiggy.com/robots.txt": NOT_HOSTED,
      "https://careers.swiggy.com/robots.txt": NOT_HOSTED,
      "https://swiggy.recruitee.com/robots.txt": NOT_HOSTED,
    });
    expect(await lookupDiscoveredCompanyJobs(swiggy, { io })).toMatchObject({ state: "none", source: null, jobs: [], total: 0 });
  });

  it("stays degraded when the company site is failing, so a later visit checks it again", async () => {
    const { io, calls } = refusingIo({ "https://www.swiggy.com/careers": { ok: false, reason: "http_error", status: 503 } });
    expect((await lookupDiscoveredCompanyJobs(swiggy, { io })).state).toBe("degraded");
    const reads = calls.length;
    await lookupDiscoveredCompanyJobs(swiggy, { io });
    expect(calls.length).toBeGreaterThan(reads);
  });
});

// SEARCH-board-discovery-providers: the raw reader the discovery providers share (D-465, D-504).
const company = { name: "Official Company", domain: "official.example" };

function teamtailorFeed(start: number, count: number, name = "Board Vendor"): string {
  const jobs = Array.from({ length: count }, (_, index) => {
    const id = start + index;
    return `<item><guid>${id}</guid><title>Engineer ${id}</title><link>https://careers.official.example/jobs/${id}</link></item>`;
  }).join("");
  return `<rss><channel><title>${name}</title>${jobs}</channel></rss>`;
}

function rawFixtureIo(responses: Record<string, string | object>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    json: async (url) => {
      calls.push(url);
      const payload = responses[url];
      return payload === undefined || typeof payload === "string"
        ? { ok: false, reason: "http_error", status: 404 }
        : { ok: true, payload, bytes: 1 };
    },
    text: async (url) => {
      calls.push(url);
      const text = responses[url];
      if (url.endsWith("/robots.txt") && text === undefined) {
        const robots = "User-agent: *\nAllow: /";
        return { ok: true, text: robots, bytes: robots.length };
      }
      return text === undefined || typeof text !== "string"
        ? { ok: false, reason: "http_error", status: 404 }
        : { ok: true, text, bytes: text.length };
    },
    leverPace: async () => undefined,
  };
  return { io, calls };
}

describe("reusable raw career board reader", () => {
  it("returns provider evidence without injecting official company identity", async () => {
    const target = {
      provider: "teamtailor",
      token: "vendor",
      boardUrl: "https://careers.official.example",
      officialLink: true,
    } as const;
    const feedUrl = "https://careers.official.example/jobs.rss";
    const { io } = rawFixtureIo({ [feedUrl]: teamtailorFeed(1, 1, "Board Vendor") });

    const raw = await readCareerBoard(io, target);
    expect(raw).toMatchObject({
      status: "found",
      evidence: { name: "Board Vendor", jobHosts: ["careers.official.example"] },
    });
    if (raw.status === "found") expect(raw.evidence.website).toBeUndefined();

    const wrapped = await probeCareerBoard(io, target, company);
    expect(wrapped).toMatchObject({
      status: "found",
      evidence: { name: "Board Vendor", website: "https://official.example" },
    });
  });

  it("reads a Teamtailor feed on a custom official company domain", async () => {
    const target = {
      provider: "teamtailor",
      token: "vendor",
      boardUrl: "https://careers.official.example",
      officialLink: true,
    } as const;
    const feedUrl = "https://careers.official.example/jobs.rss";
    const { io, calls } = rawFixtureIo({ [feedUrl]: teamtailorFeed(1, 1, company.name) });

    expect(await probeCareerBoard(io, target, company)).toMatchObject({
      status: "found",
      boardUrl: "https://careers.official.example",
      evidence: { website: "https://official.example" },
    });
    expect(calls).toContain(feedUrl);
  });

  it("keeps an empty custom Recruitee board nameless and raw until wrapper enrichment", async () => {
    const target = { provider: "recruitee", token: "vendor", boardUrl: "https://careers.official.example", officialLink: true } as const;
    const { io, calls } = rawFixtureIo({ "https://careers.official.example/api/offers/": { offers: [] } });

    expect(await readCareerBoard(io, target)).toMatchObject({
      status: "found", jobs: [], evidence: { name: undefined, website: undefined, jobHosts: [] },
    });
    expect(await probeCareerBoard(io, target, company)).toMatchObject({
      status: "found", jobs: [], evidence: { name: undefined, website: "https://official.example", jobHosts: [] },
    });
    expect(calls).not.toContain(target.boardUrl);
  });

  it("uses only observed page names and job hosts for speculative boards", async () => {
    const target = { provider: "recruitee", token: "vendor", boardUrl: "https://vendor.recruitee.com" } as const;
    const { io, calls } = rawFixtureIo({
      "https://vendor.recruitee.com/api/offers/": { offers: [
        { id: 1, title: "Engineer", careers_url: "https://JOBS.Source.Example/one" },
        { id: 2, title: "Designer", careers_url: "https://jobs.source.example/two" },
        { id: 3, title: "Analyst", careers_url: "https://another.example/three" },
      ] },
      [target.boardUrl]: "<title>Jobs at Observed Employer</title>",
    });

    const raw = await readCareerBoard(io, target);
    expect(raw).toMatchObject({
      status: "found", evidence: { name: "Observed Employer", website: undefined, jobHosts: ["jobs.source.example", "another.example"] },
    });
    expect(await probeCareerBoard(io, target, company)).toEqual(raw);
    expect(calls).toContain(target.boardUrl);
  });

  it("preserves the Workable feed's name without substituting the company or slug", async () => {
    const target = { provider: "workable", token: "vendor", boardUrl: "https://apply.workable.com/vendor/" } as const;
    const { io } = rawFixtureIo({
      "https://apply.workable.com/api/v1/widget/accounts/vendor": {
        name: "Observed Employer", jobs: [{ shortcode: "one", title: "Engineer", url: "https://jobs.source.example/one" }],
      },
    });
    const raw = await readCareerBoard(io, target);
    expect(raw).toMatchObject({
      status: "found", evidence: { name: "Observed Employer", website: undefined, jobHosts: ["jobs.source.example"] },
    });
    expect(await probeCareerBoard(io, target, company)).toEqual(raw);
  });

  it.each([
    ["de", "https://vendor.jobs.personio.de/job/1"],
    ["com", "https://vendor.jobs.personio.com/job/1"],
  ])("retains the observed Personio .%s board origin through reading and job links", async (region, url) => {
    const origin = `https://vendor.jobs.personio.${region}`;
    const target = careerTargetOf(url);
    expect(target).toEqual({ provider: "personio", token: "vendor", boardUrl: origin });
    if (!target) throw new Error("Expected observed Personio target");
    const { io, calls } = rawFixtureIo({
      [`${origin}/xml?language=en`]: "<workzag-jobs><position><id>1</id><subcompany>Observed Employer</subcompany><name>Engineer</name></position></workzag-jobs>",
    });
    expect(await readCareerBoard(io, target)).toMatchObject({
      status: "found", boardUrl: origin, jobs: [{ applyUrl: url }],
      evidence: { name: "Observed Employer", website: undefined, jobHosts: [`vendor.jobs.personio.${region}`] },
    });
    expect(calls).toEqual([`${origin}/robots.txt`, `${origin}/xml?language=en`]);
  });

  it("returns null for malformed target URLs", () => {
    expect(careerTargetOf("not a URL")).toBeNull();
    expect(careerTargetOf("https://%")).toBeNull();
  });

  it("returns the complete Teamtailor result only after every page succeeds", async () => {
    const target = { provider: "teamtailor", token: "vendor", boardUrl: "https://vendor.teamtailor.com" } as const;
    const root = "https://vendor.teamtailor.com/jobs.rss";
    const { io, calls } = rawFixtureIo({
      [root]: teamtailorFeed(0, 100, "Vendor"),
      [`${root}?offset=100`]: teamtailorFeed(100, 1, "Vendor"),
    });

    const result = await readCareerBoard(io, target);
    expect(result).toMatchObject({ status: "found", jobs: expect.arrayContaining([expect.objectContaining({ externalId: "100" })]) });
    if (result.status === "found") expect(result.jobs).toHaveLength(101);
    expect(calls).toContain(`${root}?offset=100`);
  });

  it("does not return the first page when a later Teamtailor page fails", async () => {
    const target = { provider: "teamtailor", token: "vendor", boardUrl: "https://vendor.teamtailor.com" } as const;
    const root = "https://vendor.teamtailor.com/jobs.rss";
    const { io } = rawFixtureIo({ [root]: teamtailorFeed(0, 100, "Vendor") });

    expect(await readCareerBoard(io, target)).toEqual({ status: "failed", reason: "http_error" });
  });

  it.each(["bamboohr", "rippling"] as const)("makes no reads for prohibited %s boards", async provider => {
    const target = careerTargets("vendor").find(candidate => candidate.provider === provider);
    if (!target) throw new Error(`Expected a ${provider} target`);
    const { io, calls } = rawFixtureIo({});

    expect(await readCareerBoard(io, target)).toEqual({ status: "absent" });
    expect(calls).toEqual([]);
  });
});

describe("second route: provider public careers page JobPosting data (D-609)", () => {
  const postingPage = (title: string, url: string) => `<html><head><title>Careers</title></head><body>
    <script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting", title, url, description: "Build things.",
      hiringOrganization: { name: "Acme", sameAs: "https://acme.com" },
      jobLocation: { address: { addressLocality: "Berlin", addressCountry: "Germany" } },
    })}</script></body></html>`;
  const outage: Refusal = { ok: false, reason: "http_error", status: 503 };
  const cases = [
    { provider: "workable", token: "acme", boardUrl: "https://apply.workable.com/acme/", feed: widget("acme"), page: postingPage("Engineer", "https://apply.workable.com/acme/j/one/") },
    { provider: "recruitee", token: "acme", boardUrl: "https://acme.recruitee.com", feed: "https://acme.recruitee.com/api/offers/", page: postingPage("Engineer", "https://acme.recruitee.com/o/one") },
    { provider: "personio", token: "acme", boardUrl: "https://acme.jobs.personio.de", feed: "https://acme.jobs.personio.de/xml?language=en", page: postingPage("Engineer", "https://acme.jobs.personio.de/job/1") },
    { provider: "teamtailor", token: "acme", boardUrl: "https://acme.teamtailor.com", feed: "https://acme.teamtailor.com/jobs.rss", page: postingPage("Engineer", "https://acme.teamtailor.com/jobs/1") },
  ] as const;

  it.each(cases)("$provider reads its public careers page JobPosting data when the feed fails", async ({ provider, token, boardUrl, feed, page }) => {
    const { io } = refusingIo({
      [`${new URL(boardUrl).origin}/robots.txt`]: "User-agent: *\nAllow: /\n",
      [feed]: outage,
      [boardUrl]: page,
    });
    const result = await readCareerBoard(io, { provider, token, boardUrl });
    expect(result).toMatchObject({
      status: "found", provider, boardUrl,
      jobs: [{ title: "Engineer", locations: ["Berlin, Germany"], snippet: "Build things." }],
    });
  });

  it.each(cases)("$provider keeps its failed read when both routes fail and the last good list stays", async ({ provider, token, boardUrl, feed }) => {
    const { io } = refusingIo({
      [`${new URL(boardUrl).origin}/robots.txt`]: "User-agent: *\nAllow: /\n",
      [feed]: outage,
      [boardUrl]: outage,
    });
    expect(await readCareerBoard(io, { provider, token, boardUrl }))
      .toEqual({ status: "failed", reason: "http_error" });
  });

  it("keeps a board failed, not partial, when the fallback page has no JobPosting data", async () => {
    const { io } = refusingIo({
      "https://acme.recruitee.com/robots.txt": "User-agent: *\nAllow: /\n",
      "https://acme.recruitee.com/api/offers/": outage,
      "https://acme.recruitee.com": "<html><body>Loading jobs...</body></html>",
    });
    expect(await readCareerBoard(io, { provider: "recruitee", token: "acme", boardUrl: "https://acme.recruitee.com" }))
      .toEqual({ status: "failed", reason: "http_error" });
  });
});

describe("D-1025: a board token that is a hostname names where the postings live", () => {
  it("treats a dotted token as a Teamtailor board on the employer's own domain", () => {
    expect(careerTargets("career.spendesk.com")).toEqual([{ provider: "teamtailor", token: "career.spendesk.com", boardUrl: "https://career.spendesk.com" }]);
    expect(careerTargets("wise.jobs")).toEqual([{ provider: "teamtailor", token: "wise.jobs", boardUrl: "https://wise.jobs" }]);
  });

  it("keeps a bare token on the provider's own subdomain shape", () => {
    expect(careerTargets("spendesk")).toContainEqual({ provider: "teamtailor", token: "spendesk", boardUrl: "https://spendesk.teamtailor.com" });
  });

  it("still refuses a token that is neither a bare identifier nor a host", () => {
    expect(careerTargets("Careers Spendesk")).toEqual([]);
    expect(careerTargets("-bad-")).toEqual([]);
    expect(careerTargets("a".repeat(64))).toEqual([]);
  });
});
