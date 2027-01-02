import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuardedFetchOptions } from "./fetch";
import { ADMITTED_WORKDAY_TARGETS, setAdmittedWorkdayTargetsForTests, workdayTargetAdmitted } from "./sourceAdmission";
import {
  WORKDAY_DETAIL_RETRY_MS, WORKDAY_MIN_HOST_INTERVAL_MS, WORKDAY_PAGE_SIZE, WORKDAY_TOTAL_CAP, clearWorkdayThrottle, fetchWorkdayDetailRemoteType,
  fetchWorkdayJobBoard, noteWorkdayThrottle, parseWorkdayDetailRemoteType, resetWorkdayDetailStateForTests,
  resetWorkdayThrottleForTests, parseWorkdayPostingJsonLd, resolveWorkdayWorkModeInBackground, workdayDetailTargetOf,
  workdayDetailUrl, workdayHostReadyAt, workdayJobOf, workdayPagePostings, workdayPostingUrl, workdayRemoteTypeMode,
  workdaySearchBody, workdaySearchUrl, workdayTargetOf, workdayWorkModeFromLocation, workdayPodOf } from "./workday";

// The throttle is per host and lives in the module, so every test starts from a clean slate rather than inheriting a
// wait an earlier test set on purpose.
// Production admits exactly one tenant (Expedia, the only one that answers our client), so the reader's tests admit
// the target under test through the seam and put the production list back after.
const ACCENTURE = "accenture.wd103.myworkdayjobs.com/AccentureCareers";
const EXPEDIA = "expedia.wd108.myworkdayjobs.com/search";
const GENPACT = "genpact.wd108.myworkdayjobs.com/External_Careers";
const SALESFORCE = "salesforce.wd12.myworkdayjobs.com/External_Career_Site";
const POSTMAN = "postman.wd108.myworkdayjobs.com/careers";
const BARCLAYS = "barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays";
const BROWSERSTACK = "browserstack.wd3.myworkdayjobs.com/External";
const NVIDIA = "nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite";
const CROWDSTRIKE = "crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers";
const VISA = "visa.wd5.myworkdayjobs.com/Visa";
const SAMSUNG = "sec.wd3.myworkdayjobs.com/Samsung_Careers";
beforeEach(() => { resetWorkdayThrottleForTests(); setAdmittedWorkdayTargetsForTests([ACCENTURE]); });
afterEach(() => setAdmittedWorkdayTargetsForTests(null));

describe("workday admission", () => {
  it("admits exactly the tenants that answer our client", () => {
    setAdmittedWorkdayTargetsForTests(null);
    expect(ADMITTED_WORKDAY_TARGETS).toEqual([EXPEDIA, GENPACT, SALESFORCE, POSTMAN, BARCLAYS, BROWSERSTACK, NVIDIA, CROWDSTRIKE, VISA, SAMSUNG]);
  });

  it("admits Genpact, Salesforce and Postman by exact host and site, and no neighbouring site on the same host", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    for (const boardToken of [GENPACT, SALESFORCE, POSTMAN]) {
      expect(workdayTargetAdmitted(workdayTargetOf(boardToken)!)).toBe(true);
    }
    // Same host, different site segment: not admitted.
    for (const boardToken of ["genpact.wd108.myworkdayjobs.com/campussite", "salesforce.wd12.myworkdayjobs.com/Slack", "postman.wd108.myworkdayjobs.com/External"]) {
      expect(workdayTargetAdmitted(workdayTargetOf(boardToken)!)).toBe(false);
    }
    // A bare host with no site is refused even though its site is admitted.
    expect(workdayTargetAdmitted({ host: "genpact.wd108.myworkdayjobs.com", site: null })).toBe(false);
  });

  it("reads a newly admitted tenant through fetchJobBoard", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    const { fetchJobBoard } = await import("./greenhouse");
    let seen = "";
    const fetchImpl = (async (url: string) => {
      seen = String(url);
      return new Response(JSON.stringify({ total: 2000, jobPostings: [{ title: "Specialist - F&A - R2R 4A", externalPath: "/job/Bucharest/Specialist_JR10042550", postedOn: "Posted Today", bulletFields: ["JR10042550", "Bucharest, Romania"] }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as Parameters<typeof fetchJobBoard>[1]["fetchImpl"];
    const result = await fetchJobBoard({ provider: "workday", boardToken: GENPACT }, { fetchImpl });
    expect(seen).toBe("https://genpact.wd108.myworkdayjobs.com/wday/cxs/genpact/External_Careers/jobs");
    expect(result.ok && result.jobs.map(job => job.title)).toEqual(["Specialist - F&A - R2R 4A"]);
  });

  // COMPANY-workday-refusals (owner, 29 Dec 2026): the old name said all five hosts answer "a Cloudflare challenge",
  // which was false for Accenture and imprecise for the rest. All five are still refused, because none can be read to
  // completion, and each reason below is what was measured rather than a general claim about the host:
  //   citi      robots.txt disallows the site the token names (`Disallow: /2/`), refused before any request;
  //   target    one 200 at 13:26:35 on 27 Dec between 429s at 13:24:14, 13:24:25, 13:26:14, 13:26:55 and 13:27:15,
  //             against a board needing ~100 pages;
  //   workday   200 at 13:24:14 on 27 Dec then 429 on all four attempts through 13:27:26, against ~17 pages;
  //   ghr       genuinely challenged to the catalog client;
  //   accenture a cold 200 with total 2000 on 27 Dec and a 429 on the first request on 29 Dec - it varies by the day,
  //             and 2000 openings at 20 a page is 100 pages either way, so the reason is page count, not a challenge.
  // The assertion is unchanged: refused, and refused before any request is made.
  it("refuses each Workday tenant that cannot be read whole, before any request, for the reason recorded per tenant", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    let called = 0;
    const fetchImpl = (async () => { called += 1; return new Response("{}", { status: 200 }); }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    for (const boardToken of [
      ACCENTURE,
      "citi.wd5.myworkdayjobs.com/2",
      "target.wd5.myworkdayjobs.com/targetcareers",
      "ghr.wd1.myworkdayjobs.com/lateral-us",
      "workday.wd5.myworkdayjobs.com/Workday",
    ]) expect(await fetchWorkdayJobBoard({ provider: "workday", boardToken }, { fetchImpl })).toEqual({ ok: false, reason: "invalid_input" });
    expect(called).toBe(0);
  });

  it("reaches the reader through fetchJobBoard once admitted, instead of being refused before it runs", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    const { fetchJobBoard } = await import("./greenhouse");
    let seen = "";
    const fetchImpl = (async (url: string) => {
      seen = String(url);
      // The board's total matches what this stub serves: a read short of a real total is now refused as partial, and
      // this test is about the reader being reached at all, not about paging.
      return new Response(JSON.stringify({ total: 1, jobPostings: [{ title: "Pricing Analyst II", externalPath: "/job/Bellevue/Pricing-Analyst-II_R-1", postedOn: "Posted Today", locationsText: "Bellevue, Washington", bulletFields: ["R-1"] }] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as Parameters<typeof fetchJobBoard>[1]["fetchImpl"];
    const result = await fetchJobBoard({ provider: "workday", boardToken: EXPEDIA }, { fetchImpl });
    expect(seen).toBe("https://expedia.wd108.myworkdayjobs.com/wday/cxs/expedia/search/jobs");
    expect(result.ok && result.jobs.map(job => job.title)).toEqual(["Pricing Analyst II"]);
  });
});

const TARGET = workdayTargetOf("accenture.wd103.myworkdayjobs.com/AccentureCareers")!;
const posting = (n: number, location = "Bengaluru") => ({
  title: `Product Designer ${n}`,
  externalPath: `/job/Bengaluru/Product-Designer_${14969240 + n}`,
  postedOn: "Posted 18 Days Ago",
  bulletFields: [`R00${n}`, location],
});

describe("Workday token shape (D-1025, widened additively)", () => {
  it("reads a host plus one site segment", () => {
    expect(workdayTargetOf("accenture.wd103.myworkdayjobs.com/AccentureCareers")).toEqual({
      host: "accenture.wd103.myworkdayjobs.com", site: "AccentureCareers", tenant: "accenture",
    });
  });

  it("still reads a bare host, so a provider that needs only a host is unchanged", () => {
    expect(workdayTargetOf("accenture.wd103.myworkdayjobs.com")).toEqual({
      host: "accenture.wd103.myworkdayjobs.com", site: null, tenant: "accenture",
    });
  });

  it("refuses a scheme, a deeper path, a trailing slash, a port and a query rather than cleaning them up", () => {
    for (const bad of [
      "https://accenture.wd103.myworkdayjobs.com/AccentureCareers",
      "accenture.wd103.myworkdayjobs.com/AccentureCareers/job",
      "accenture.wd103.myworkdayjobs.com/",
      "accenture.wd103.myworkdayjobs.com:443",
      "accenture.wd103.myworkdayjobs.com/AccentureCareers?x=1",
      "not a host",
      "",
    ]) expect(workdayTargetOf(bad)).toBeNull();
  });

  it("has no search URL without a site, because the site cannot be guessed from the host", () => {
    expect(workdaySearchUrl(TARGET)).toBe("https://accenture.wd103.myworkdayjobs.com/wday/cxs/accenture/AccentureCareers/jobs");
    expect(workdaySearchUrl(workdayTargetOf("accenture.wd103.myworkdayjobs.com")!)).toBeNull();
  });

  it("builds the posting page the issue measured, and refuses a path that is not a posting", () => {
    expect(workdayPostingUrl(TARGET, "/job/Bengaluru/Product-Designer_14969243"))
      .toBe("https://accenture.wd103.myworkdayjobs.com/en-US/AccentureCareers/job/Bengaluru/Product-Designer_14969243");
    expect(workdayPostingUrl(TARGET, "/refreshFacet/x")).toBeNull();
    expect(workdayPostingUrl(TARGET, "/job/../../admin")).toBeNull();
  });
});

describe("Workday postings", () => {
  it("maps one posting: req id from bulletFields, location, and the posting page as the apply URL", () => {
    expect(workdayJobOf(TARGET, posting(1))).toEqual({
      externalId: "R001", title: "Product Designer 1", rawLocation: "Bengaluru", locations: ["Bengaluru"],
      workMode: "unknown", department: null,
      applyUrl: "https://accenture.wd103.myworkdayjobs.com/en-US/AccentureCareers/job/Bengaluru/Product-Designer_14969241",
      snippet: "", publishedAt: null,
    });
  });

  it("never invents a date from \"Posted 18 Days Ago\", and never invents a location", () => {
    const job = workdayJobOf(TARGET, { title: "Designer", externalPath: "/job/X/Designer_R00361731", postedOn: "Posted 18 Days Ago", bulletFields: ["R00361731"] })!;
    expect(job.publishedAt).toBeNull();
    expect(job.locations).toEqual([]);
    expect(job.rawLocation).toBeNull();
  });

  it("drops a posting with no title or no path instead of guessing one", () => {
    expect(workdayJobOf(TARGET, { externalPath: "/job/X/Y_1", bulletFields: ["1"] })).toBeNull();
    expect(workdayJobOf(TARGET, { title: "Designer", bulletFields: ["1"] })).toBeNull();
  });

  it("rejects a payload that is not a Workday search response", () => {
    expect(workdayPagePostings({ total: 0 })).toBeNull();
    expect(workdayPagePostings(null)).toBeNull();
    expect(workdayPagePostings({ jobPostings: [] })).toEqual([]);
  });
});

describe("Workday reader pages until a short page and never on total", () => {
  const respond = (pages: Array<{ total: number; postings: ReturnType<typeof posting>[] }>) => {
    let call = 0;
    const seen: string[] = [];
    const fetchImpl = (async (url: string, init: { body?: string }) => {
      seen.push(String(init?.body ?? ""));
      const page = pages[Math.min(call, pages.length - 1)];
      call += 1;
      return new Response(JSON.stringify({ total: page.total, jobPostings: page.postings }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    return { fetchImpl, bodies: () => seen };
  };

  it("keeps paging when total says 0 but the page is full", async () => {
    const full = Array.from({ length: WORKDAY_PAGE_SIZE }, (_, i) => posting(i + 1));
    const { fetchImpl, bodies } = respond([{ total: 0, postings: full }, { total: 0, postings: [posting(99)] }]);
    const result = await fetchWorkdayJobBoard({ provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" }, { fetchImpl });
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.jobs).toHaveLength(WORKDAY_PAGE_SIZE + 1);
    expect(bodies()).toHaveLength(2);
    expect(bodies()[1]).toContain(`"offset":${WORKDAY_PAGE_SIZE}`);
  });

  it("stops on the 112th posting when the board's last page is short, which is Expedia's measured shape", async () => {
    const sizes = [20, 20, 20, 20, 20, 12];
    let call = 0;
    const fetchImpl = (async () => {
      const size = sizes[Math.min(call, sizes.length - 1)];
      const start = call * WORKDAY_PAGE_SIZE;
      call += 1;
      const postings = Array.from({ length: size }, (_, i) => posting(start + i + 1));
      return new Response(JSON.stringify({ total: 112, jobPostings: postings }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" },
      { fetchImpl, sleep: async () => undefined },
    );
    expect(result.ok && result.jobs).toHaveLength(112);
    expect(call).toBe(6);
  });

  it("reads an empty tenant as an empty board, not as a failure and not by stopping on total", async () => {
    let call = 0;
    const fetchImpl = (async () => { call += 1; return new Response(JSON.stringify({ total: 0, jobPostings: [] }), { status: 200, headers: { "content-type": "application/json" } }); }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard({ provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" }, { fetchImpl });
    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.jobs).toEqual([]);
    expect(call).toBe(1);
  });

  it("stops on a short page even when total is the 2000 cap", async () => {
    const { fetchImpl, bodies } = respond([{ total: 2000, postings: [posting(1), posting(2)] }]);
    const result = await fetchWorkdayJobBoard({ provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" }, { fetchImpl });
    expect(result.ok && result.jobs).toHaveLength(2);
    expect(bodies()).toHaveLength(1);
  });

  it("refuses a source that is not an admitted host and site before any request", async () => {
    let called = 0;
    const fetchImpl = (async () => { called += 1; return new Response("{}", { status: 200 }); }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    for (const boardToken of [
      "expedia.wd108.myworkdayjobs.com/External",
      "accenture.wd103.myworkdayjobs.com/AccentureLeadershipCareers",
      "accenture.wd103.myworkdayjobs.com",
      "evil.example.com/AccentureCareers",
    ]) expect(await fetchWorkdayJobBoard({ provider: "workday", boardToken }, { fetchImpl })).toEqual({ ok: false, reason: "invalid_input" });
    expect(called).toBe(0);
  });

  it("sends the search body the issue measured", () => {
    expect(workdaySearchBody("design", 20)).toBe('{"appliedFacets":{},"limit":20,"offset":20,"searchText":"design"}');
  });

describe("Workday throttling is a rate signal, not an error to retry", () => {
  const token = "accenture.wd103.myworkdayjobs.com/AccentureCareers";
  const host = "accenture.wd103.myworkdayjobs.com";

  it("honours the provider's Retry-After, and makes no request at all while the host is inside its wait", async () => {
    resetWorkdayThrottleForTests();
    let calls = 0;
    const throttled = (async () => {
      calls += 1;
      return new Response("slow down", { status: 429, headers: { "retry-after": "2" } });
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const first = await fetchWorkdayJobBoard({ provider: "workday", boardToken: token }, { fetchImpl: throttled });
    expect(first).toMatchObject({ ok: false, status: 429 });
    expect(calls).toBe(1);
    expect(workdayHostReadyAt(host)).toBeGreaterThan(Date.now());

    // The next sweep inside the wait makes zero requests, and still reports a throttle rather than a hard failure.
    const second = await fetchWorkdayJobBoard({ provider: "workday", boardToken: token }, { fetchImpl: throttled });
    expect(second).toMatchObject({ ok: false, status: 429 });
    expect(calls).toBe(1);
  });

  it("never retries inside the request that earned the 429", async () => {
    resetWorkdayThrottleForTests();
    const full = Array.from({ length: WORKDAY_PAGE_SIZE }, (_, i) => posting(i + 1));
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 2) return new Response("slow down", { status: 429 });
      return new Response(JSON.stringify({ total: 0, jobPostings: full }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard({ provider: "workday", boardToken: token }, { fetchImpl });
    expect(result).toMatchObject({ ok: false, status: 429 });
    expect(calls).toBe(2);
  });

  it("backs off exponentially with jitter when no Retry-After is sent, and clears on a good read", async () => {
    resetWorkdayThrottleForTests();
    const first = noteWorkdayThrottle(host, null, 1_000_000);
    expect(first).toBeGreaterThan(1_000_000);
    const second = noteWorkdayThrottle(host, null, 1_000_000);
    expect(second - 1_000_000).toBeGreaterThan(first - 1_000_000);
    clearWorkdayThrottle(host);
    expect(workdayHostReadyAt(host)).toBe(0);
  });

  // Live 31 Dec 2026 12:00:27Z: crowdstrike.wd5, visa.wd5 and sec.wd3/Samsung were refused with 429 in the same
  // second. wd5 is one pod, so the two tenants on it are one rate limit and our per-tenant key saw two hosts.
  it("shares one wait across tenants on the same pod, because Workday limits the pod", async () => {
    resetWorkdayThrottleForTests();
    noteWorkdayThrottle("crowdstrike.wd5.myworkdayjobs.com", 60_000, 1_000_000);
    expect(workdayHostReadyAt("visa.wd5.myworkdayjobs.com")).toBeGreaterThan(1_000_000);
    expect(workdayPodOf("visa.wd5.myworkdayjobs.com")).toBe("wd5.myworkdayjobs.com");
    // A different pod is a different limit and is not held.
    expect(workdayHostReadyAt("sec.wd3.myworkdayjobs.com")).toBe(0);
    // A host that is not a Workday pod is its own key, so nothing else is accidentally held.
    expect(workdayPodOf("careers.example.com")).toBe("careers.example.com");
  });

  it("makes no request for a second tenant on a refused pod", async () => {
    resetWorkdayThrottleForTests();
    setAdmittedWorkdayTargetsForTests([CROWDSTRIKE, VISA]);
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response("slow down", { status: 429, headers: { "retry-after": "2" } });
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const first = await fetchWorkdayJobBoard({ provider: "workday", boardToken: "crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers" }, { fetchImpl });
    expect(first).toMatchObject({ ok: false, status: 429 });
    const callsAfterFirst = calls;
    const second = await fetchWorkdayJobBoard({ provider: "workday", boardToken: "visa.wd5.myworkdayjobs.com/Visa" }, { fetchImpl });
    expect(second).toMatchObject({ ok: false, status: 429 });
    // The second tenant on the refused pod asks nothing: the wait belongs to the pod, not to the employer's host.
    expect(calls).toBe(callsAfterFirst);
  });

  it("keeps the wait per host, so one tenant's refusal does not silently pass to another employer", async () => {
    resetWorkdayThrottleForTests();
    noteWorkdayThrottle(host, 60_000);
    expect(workdayHostReadyAt("other.wd1.myworkdayjobs.com")).toBe(0);
    expect(workdayHostReadyAt(host)).toBeGreaterThan(0);
  });
});

describe("Workday does not re-read a board that has nothing new at the top", () => {
  it("stops after the first page when every posting on it is already known", async () => {
    const full = Array.from({ length: WORKDAY_PAGE_SIZE }, (_, i) => posting(i + 1));
    let calls = 0;
    const fetchImpl = (async () => { calls += 1; return new Response(JSON.stringify({ total: 2000, jobPostings: full }), { status: 200, headers: { "content-type": "application/json" } }); }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" },
      { fetchImpl, knownExternalIds: full.map((_, i) => `R00${i + 1}`) },
    );
    expect(calls).toBe(1);
    expect(result.ok && result.jobs).toHaveLength(WORKDAY_PAGE_SIZE);
    // JOBS-accumulate (owner, 23 Dec 2026): this read stopped at page one because it already held every id on it. The
    // board is not whole, so it must not close a posting it never read: the result says so even though its etag is
    // cleared for the next sweep to start at the top.
    expect(result.ok && result.notModified === false && result.whole).toBe(false);
    expect(result.ok && result.etag).toBeNull();
  });

  it("walks the whole board when the first page carries an id it has never seen", async () => {
    const full = Array.from({ length: WORKDAY_PAGE_SIZE }, (_, i) => posting(i + 1));
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ total: 2000, jobPostings: calls === 1 ? full : [posting(99)] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" },
      { fetchImpl, knownExternalIds: full.slice(1).map((_, i) => `R00${i + 2}`) },
    );
    expect(calls).toBe(2);
    expect(result.ok && result.jobs).toHaveLength(WORKDAY_PAGE_SIZE + 1);
  });
});

describe("Workday posting facts come from the posting page's JSON-LD, never from the list", () => {
  // The block Accenture's own page served on 22 Dec 2026 for Product-Designer_14969243.
  const PAGE = `<html><head><script type="application/ld+json">${JSON.stringify({
    "@context": "http://schema.org", "@type": "JobPosting", title: "Product Designer", datePosted: "2026-12-11",
    identifier: { "@type": "PropertyValue", name: "Product Designer", value: "14969243" },
    jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", addressCountry: "India", addressLocality: "Bengaluru, BDC10A" } },
  })}</script></head><body></body></html>`;

  it("reads title, posted date, country, city and req id out of one block", () => {
    expect(parseWorkdayPostingJsonLd(PAGE)).toEqual({
      title: "Product Designer", postedAt: "2026-12-11", country: "India", locality: "Bengaluru, BDC10A", reqId: "14969243",
    });
  });

  it("returns null rather than a partial answer when the page carries no JobPosting block", () => {
    expect(parseWorkdayPostingJsonLd("<html><body>Sign in to continue</body></html>")).toBeNull();
    expect(parseWorkdayPostingJsonLd('<script type="application/ld+json">{"@type":"Organization","name":"Accenture"}</script>')).toBeNull();
    expect(parseWorkdayPostingJsonLd('<script type="application/ld+json">not json</script>')).toBeNull();
  });

  it("never claims a country or a city the page did not state", () => {
    const sparse = `<script type="application/ld+json">{"@type":"JobPosting","title":"Designer"}</script>`;
    expect(parseWorkdayPostingJsonLd(sparse)).toEqual({ title: "Designer", postedAt: null, country: null, locality: null, reqId: null });
  });
});

describe("Workday spacing and budget, because the limit is a short window per client", () => {
  const full = () => Array.from({ length: WORKDAY_PAGE_SIZE }, (_, i) => posting(i + 1));

  it("holds the host's minimum interval between two requests instead of firing back to back", async () => {
    const slept: number[] = [];
    let calls = 0;
    const fetchImpl = (async () => { calls += 1; return new Response(JSON.stringify({ total: 0, jobPostings: full() }), { status: 200, headers: { "content-type": "application/json" } }); }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" },
      { fetchImpl, maxPages: 2, sleep: async ms => { slept.push(ms); } },
    );
    expect(calls).toBe(2);
    expect(slept).toHaveLength(1);
    expect(slept[0]).toBeGreaterThan(0);
    expect(slept[0]).toBeLessThanOrEqual(3_000);
  });

  it("stops at its page budget, publishing what it read with a cursor rather than a truncated board as complete", async () => {
    let calls = 0;
    // Each page serves its own twenty postings, the way a real board does. A stub that repeats one page now ends the
    // walk on the second page, because a window that adds no new ids is the end of the board.
    const fetchImpl = (async (_url: string, init: { body?: string }) => {
      calls += 1;
      const offset = JSON.parse(String(init?.body ?? "{}")).offset ?? 0;
      const rows = Array.from({ length: WORKDAY_PAGE_SIZE }, (_, n) => posting(offset + n + 1));
      return new Response(JSON.stringify({ total: 2000, jobPostings: rows }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" },
      { fetchImpl, pageBudget: 3, sleep: async () => undefined },
    );
    // Partial, not complete: the rows are published, the cursor says where the next sweep carries on, and the route
    // labels a board that still carries a cursor "partial" (isPartialBoardCursor). Each page serves its own twenty
    // postings, so sixty distinct ids are read and the cursor stands at 60.
    expect(result.ok && result.jobs).toHaveLength(WORKDAY_PAGE_SIZE * 3);
    // JOBS-absence-by-pass: the cursor carries the pass it belongs to (`cursor:<offset>@pass:<iso>`).
    expect(result.ok && result.etag).toMatch(new RegExp(`^cursor:${WORKDAY_PAGE_SIZE * 3}@pass:`));
    expect(calls).toBe(3);
  });

  it("does not spend a budget stop on a board that simply ends", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ total: 0, jobPostings: [posting(1)] }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: "accenture.wd103.myworkdayjobs.com/AccentureCareers" },
      { fetchImpl, pageBudget: 3, sleep: async () => undefined },
    );
    expect(result.ok).toBe(true);
  });
});
});

// Measured on the live boards on 23 Dec 2026, after the first sweep published 50 of Expedia's 115 postings with no
// location on any of them: the location lives in `locationsText`, and `bulletFields` carries only the requisition id.
describe("Workday location and completeness (measured 23 Dec 2026)", () => {
  const target = workdayTargetOf(EXPEDIA)!;
  const page = (total: number, rows: unknown[]) => new Response(JSON.stringify({ total, jobPostings: rows }), { status: 200, headers: { "content-type": "application/json" } });
  const read = (bodies: unknown[], opts: { fetchImpl?: unknown } = {}) => {
    let call = 0;
    const fetchImpl = (async () => page(bodies[0] && typeof bodies[0] === "object" && "total" in (bodies[0] as object) ? (bodies[0] as { total: number }).total : 0, ((bodies[Math.min(call++, bodies.length - 1)] as { jobPostings?: unknown[] }).jobPostings ?? []))) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    return fetchWorkdayJobBoard({ provider: "workday", boardToken: EXPEDIA }, { fetchImpl: (opts.fetchImpl as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"]) ?? fetchImpl, sleep: async () => {} });
  };

  it("takes the location from locationsText, which is where these boards put it", () => {
    setAdmittedWorkdayTargetsForTests(null);
    const job = workdayJobOf(target, {
      title: "Operations Specialist",
      externalPath: "/job/India---Gurgaon/Operations-Specialist_R-111937",
      postedOn: "Posted Today",
      locationsText: "India - Gurgaon",
      bulletFields: ["R-111937"],
    });
    expect(job).toMatchObject({ externalId: "R-111937", rawLocation: "India - Gurgaon", locations: ["India - Gurgaon"] });
  });

  it("keeps the second bullet field as the fallback for a board with no locationsText", () => {
    const job = workdayJobOf(target, { title: "Product Designer", externalPath: "/job/Bengaluru/Product-Designer_R-2", bulletFields: ["R-2", "Bengaluru, India"] });
    expect(job).toMatchObject({ rawLocation: "Bengaluru, India", locations: ["Bengaluru, India"] });
  });

  it("does not turn a multi-location count into a place", () => {
    const job = workdayJobOf(target, { title: "Business Resilience Manager", externalPath: "/job/x/y_R-3", locationsText: "2 Locations", bulletFields: ["R-3"] });
    expect(job).toMatchObject({ rawLocation: "2 Locations", locations: [] });
  });

  it("ends the pass when the board stops serving new rows short of the total it reports", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    const rows = Array.from({ length: 20 }, (_, n) => posting(n));
    const short = Array.from({ length: 10 }, (_, n) => posting(100 + n));
    const result = await read([{ total: 115, jobPostings: rows }, { total: 115, jobPostings: short }]);
    // The board says 115 and then serves the same ten rows again. A window that adds nothing is the end of what it will
    // give, so the pass completes at the 30 distinct postings it actually served rather than climbing a cursor forever
    // towards a total the board does not honour. The rows still surface; only the label changes.
    expect(result.ok && result.jobs).toHaveLength(30);
    expect(result.ok && result.etag).toBeNull();
    // The read started at the top and ended at the board's own end, so it was itself a whole pass over the board.
    expect(result.ok && result.notModified === false && result.passComplete).toBe("end");
  });

  it("reports complete when the read matches the board's total", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    const rows = Array.from({ length: 20 }, (_, n) => posting(n));
    const last = Array.from({ length: 10 }, (_, n) => posting(100 + n));
    const result = await read([{ total: 30, jobPostings: rows }, { total: 30, jobPostings: last }]);
    expect(result.ok).toBe(true);
    expect(result.ok && result.jobs.length).toBe(30);
  });
});

// A board larger than the sweep's page budget must still publish what it read, labelled partial, and carry on from
// where it stopped on the next sweep instead of restarting at the top (owner, 23 Dec 2026).
describe("Workday partial boards and the resume cursor (23 Dec 2026)", () => {
  const page = (total: number, rows: unknown[]) => new Response(JSON.stringify({ total, jobPostings: rows }), { status: 200, headers: { "content-type": "application/json" } });
  const full = (start: number) => Array.from({ length: WORKDAY_PAGE_SIZE }, (_, i) => posting(start + i));

  it("publishes what it read with a cursor when the budget runs out before the board ends", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    const fetchImpl = (async () => page(2000, full(1))) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard({ provider: "workday", boardToken: EXPEDIA }, { fetchImpl, pageBudget: 1, sleep: async () => {} });
    expect(result.ok).toBe(true);
    expect(result.ok && result.jobs.length).toBe(WORKDAY_PAGE_SIZE);
    expect(result.ok && result.etag).toMatch(new RegExp(`^cursor:${WORKDAY_PAGE_SIZE}@pass:`));
    // The same shape the route reads as "partial" (isPartialBoardCursor in sync.ts).
    expect(result.ok ? result.etag : "").toMatch(/^cursor:\d+@pass:/);
  });

  // Measured live on Salesforce, 23 Dec 2026 18:00Z: the sixteenth window reached the end of a 1,193-posting board,
  // the read reported itself whole because it had finished, and the publication closed the 863 postings the previous
  // windows had collected. The page then said complete over 96. A finished accumulation is not a whole board.
  it("does not report a resumed read that reaches the end as a whole board", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    // The last window of an accumulation: resuming at 1180 and reading one page reaches the board's 1,193, so the walk
    // ends here. The rows this window does not contain are held from the previous windows, not gone.
    const fetchImpl = (async () => page(1193, full(1181))) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: EXPEDIA, etag: "cursor:1180" },
      { fetchImpl, sleep: async () => {} },
    );
    expect(result.ok).toBe(true);
    // The walk is over, so the cursor clears; but the read is not whole, so nothing may be closed on it.
    expect(result.ok && result.etag).toBeNull();
    expect(result.ok && result.notModified === false && result.whole).toBe(false);
  });

  // Genpact, measured 24-25 Dec 2026: published 1,185 flat across six sweeps while resumesAt climbed 4200 -> 4680. The
  // walk could not end: Workday's total is its 2,000 cap, a capped total is never trusted as a size, and past the end
  // the API keeps returning full pages of ids already served, so no short page ever arrives.
  // JOBS-cap-repeat (owner, 26 Dec 2026): at the cap the repetition is the cap talking, not the board ending. This is
  // Genpact, which closed 255 live postings on a repeated window at a 2,000 total and had 100 of them re-added by the
  // next pass. The end must name itself `cap` so the store closes nothing on it.
  it("ends at the cap, closing nothing, when a window repeats on a board reporting the cap", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    const repeated = full(1);
    const fetchImpl = (async () => page(2000, repeated)) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: EXPEDIA, etag: "cursor:100" },
      { fetchImpl, sleep: async () => {} },
    );
    expect(result.ok).toBe(true);
    expect(result.ok && result.jobs.length).toBe(WORKDAY_PAGE_SIZE);
    expect(result.ok && result.etag).toBeNull();
    expect(result.ok && result.notModified === false && result.passComplete).toBe("cap");
    expect(result.ok && result.notModified === false && result.whole).toBe(false);
  });

  // The same repeated window on a board that reports a size below the cap is still the board's own end: the board told
  // us how many postings it has and then stopped adding new ones, so the pass may close what it did not return.
  it("ends the pass on a repeated window when the board's reported total is below the cap", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    const repeated = full(1);
    const fetchImpl = (async () => page(1193, repeated)) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: EXPEDIA, etag: "cursor:100" },
      { fetchImpl, sleep: async () => {} },
    );
    expect(result.ok).toBe(true);
    expect(result.ok && result.notModified === false && result.passComplete).toBe(true);
    expect(result.ok && result.notModified === false && result.whole).toBe(false);
  });

  it("ends the pass without a request once the resume point is past the API's own cap", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    let calls = 0;
    const fetchImpl = (async () => { calls += 1; return page(2000, full(1)); }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: EXPEDIA, etag: "cursor:4680" },
      { fetchImpl, sleep: async () => {} },
    );
    expect(result.ok).toBe(true);
    expect(calls).toBe(0);
    expect(result.ok && result.etag).toBeNull();
    // A cap end names itself, so the store can refuse to close a posting on it.
    expect(result.ok && result.notModified === false && result.passComplete).toBe("cap");
  });

  // JOBS-workday-count-unobservable (31 Dec 2026): the cursor moves 120 postings a sweep (1800 -> 1920 -> 2040), so a
  // resumed read never STARTS at the cap; it crosses it inside the walk. Workday reports total 0 after the first page,
  // so a resumed read cannot learn the board is capped from the payload either. Live genpact, 09:29Z 31 Dec: the read
  // resumed at 1920 ended as an ordinary end, published no cap flag and closed 43 postings (2049 -> 2006).
  it("ends at the cap when a resumed read crosses it inside the walk, without asking past it", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    const offsets: number[] = [];
    const fetchImpl = (async (_url: string, init: { body?: string }) => {
      const offset = Number(JSON.parse(String(init?.body ?? "{}")).offset);
      offsets.push(offset);
      // Past the cap the API has nothing new: an empty window, exactly what a capped search returns.
      return offset >= WORKDAY_TOTAL_CAP ? page(0, []) : page(0, full(offset + 1));
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: EXPEDIA, etag: "cursor:1920" },
      { fetchImpl, pageBudget: 6, sleep: async () => {} },
    );
    expect(result.ok).toBe(true);
    expect(offsets).toEqual([1920, 1940, 1960, 1980]);
    expect(result.ok && result.jobs.length).toBe(WORKDAY_TOTAL_CAP - 1920);
    expect(result.ok && result.etag).toBeNull();
    // A cap end names itself, so the store closes nothing on it and the listing can say the pass ended at the cap.
    expect(result.ok && result.notModified === false && result.passComplete).toBe("cap");
    expect(result.ok && result.notModified === false && result.whole).toBe(false);
  });

  it("reports a single pass that starts at the top and reaches the end as whole", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    const fetchImpl = (async () => page(3, [posting(1), posting(2), posting(3)])) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard({ provider: "workday", boardToken: EXPEDIA }, { fetchImpl, sleep: async () => {} });
    expect(result.ok && result.etag).toBeNull();
    expect(result.ok && result.notModified === false && result.whole).toBe(true);
  });

  it("resumes from the cursor instead of reading the top again", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    const bodies: string[] = [];
    const fetchImpl = (async (_url: string, init: { body?: string }) => {
      bodies.push(String(init?.body ?? ""));
      return page(2000, full(21));
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: EXPEDIA, etag: `cursor:${WORKDAY_PAGE_SIZE}` },
      { fetchImpl, pageBudget: 1, sleep: async () => {} },
    );
    expect(JSON.parse(bodies[0]).offset).toBe(WORKDAY_PAGE_SIZE);
    expect(result.ok && result.jobs[0].externalId).toBe("R0021");
    expect(result.ok && result.etag).toMatch(new RegExp(`^cursor:${WORKDAY_PAGE_SIZE * 2}@pass:`));
  });

  it("clears the cursor when the read reaches the board's own total, so the board is complete", async () => {
    setAdmittedWorkdayTargetsForTests(null);
    let call = 0;
    const fetchImpl = (async () => {
      call += 1;
      return call === 1 ? page(30, full(1)) : page(30, Array.from({ length: 10 }, (_, i) => posting(21 + i)));
    }) as unknown as Parameters<typeof fetchWorkdayJobBoard>[1]["fetchImpl"];
    const result = await fetchWorkdayJobBoard({ provider: "workday", boardToken: EXPEDIA }, { fetchImpl, pageBudget: 6, sleep: async () => {} });
    expect(result.ok && result.jobs.length).toBe(30);
    expect(result.ok && result.etag).toBe(null);
  });
});

// JOBS-workday-work-mode (#5730): the list payload carries no mode, so the posting's own location label is read
// ("Remote, UK", "Hybrid - London", "Taiwan - Remote"); a label with no mode word stays unknown, never onsite.
describe("Workday work mode from the posting's own location label (#5730)", () => {
  const target = workdayTargetOf(GENPACT)!;

  it.each([
    ["Remote, UK", "remote"],
    ["Remote, WA, US", "remote"],
    ["Taiwan - Remote", "remote"],
    ["Hybrid - London", "hybrid"],
    ["Japan - Tokyo", "unknown"],
    ["1702-HS Malaysia: Sunway Geo Tower Jalan, Selangor, Malaysia", "unknown"],
    ["India - Gurgaon", "unknown"],
  ])("reads %s as %s and leaves the stored location unchanged", (location, mode) => {
    const job = workdayJobOf(target, { title: "Role", externalPath: "/job/x/y_1", locationsText: location });
    expect(job?.workMode).toBe(mode);
    expect(job?.locations).toEqual([location]);
  });

  it("never defaults a label with no mode word to onsite", () => {
    expect(workdayJobOf(target, { title: "Role", externalPath: "/job/x/y_1", locationsText: "Bengaluru" })?.workMode).toBe("unknown");
    expect(workdayWorkModeFromLocation("")).toBe("unknown");
    expect(workdayWorkModeFromLocation(null)).toBe("unknown");
  });
});

// Observed live on the admitted tenants 27 Dec 2026: Genpact answers remoteType "Hybrid"/"Office", Salesforce
// "Remote Home-Based"/"Office - Flexible"; Postman and Expedia answer no remoteType at all.
describe("Workday detail remoteType mapping (#5730)", () => {
  it.each([
    ["Remote Home-Based", "remote"],
    ["remote home-based", "remote"],
    ["Hybrid", "hybrid"],
    ["Office", "onsite"],
    ["On-Site", "onsite"],
    ["Office - Flexible", "unknown"],
    ["", "unknown"],
    [null, "unknown"],
    ["Something New", "unknown"],
  ])("maps %j to %s", (value, mode) => expect(workdayRemoteTypeMode(value)).toBe(mode));

  it("reads jobPostingInfo.remoteType and returns null for a payload without a detail answer", () => {
    expect(parseWorkdayDetailRemoteType({ jobPostingInfo: { remoteType: "Remote Home-Based" } })).toEqual({ remoteType: "Remote Home-Based" });
    expect(parseWorkdayDetailRemoteType({ jobPostingInfo: { title: "Role" } })).toEqual({ remoteType: null });
    expect(parseWorkdayDetailRemoteType({ errorCode: "404", message: "Not found" })).toBeNull();
    expect(parseWorkdayDetailRemoteType(null)).toBeNull();
  });
});

describe("Workday detail endpoint from the posting's apply URL (#5730)", () => {
  const apply = "https://genpact.wd108.myworkdayjobs.com/en-US/External_Careers/job/1702-HS-Malaysia-Sunway-Geo-Tower-Jalan-Selangor-Malaysia/Associate---Trust---Safety-5A_JR10039654";

  it("builds the CXS detail URL, stripping the locale segment and a trailing /apply", () => {
    const parsed = workdayDetailTargetOf(apply)!;
    expect(parsed.target).toEqual({ host: "genpact.wd108.myworkdayjobs.com", site: "External_Careers", tenant: "genpact" });
    expect(parsed.externalPath).toBe("/job/1702-HS-Malaysia-Sunway-Geo-Tower-Jalan-Selangor-Malaysia/Associate---Trust---Safety-5A_JR10039654");
    expect(workdayDetailUrl(parsed.target, parsed.externalPath)).toBe(
      "https://genpact.wd108.myworkdayjobs.com/wday/cxs/genpact/External_Careers/job/1702-HS-Malaysia-Sunway-Geo-Tower-Jalan-Selangor-Malaysia/Associate---Trust---Safety-5A_JR10039654",
    );
    expect(workdayDetailTargetOf(`${apply}/apply`)?.externalPath).toBe(parsed.externalPath);
    expect(workdayDetailTargetOf("https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/Taiwan---Remote/Manager--Tableau_JR371573-1")?.target.site).toBe("External_Career_Site");
  });

  it("refuses a non-Workday, insecure or malformed URL", () => {
    for (const bad of [
      "https://example.com/job/x/y",
      "http://genpact.wd108.myworkdayjobs.com/en-US/External_Careers/job/x/y",
      "https://genpact.wd108.myworkdayjobs.com/en-US/External_Careers/",
      "https://genpact.wd108.myworkdayjobs.com/en-US/External_Careers/job/x/../y",
      "not a url", "",
    ]) expect(workdayDetailTargetOf(bad), bad).toBeNull();
  });
});

describe("Workday detail read stays bounded and never invents a mode (#5730)", () => {
  const apply = "https://genpact.wd108.myworkdayjobs.com/en-US/External_Careers/job/Malaysia/Role_JR1";
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  beforeEach(() => { resetWorkdayDetailStateForTests(); setAdmittedWorkdayTargetsForTests([GENPACT]); });

  it("sources the mode from remoteType and persists it over unknown", async () => {
    const persist = vi.fn(async () => true);
    let seen = "";
    const fetchImpl = (async (url: string) => { seen = String(url); return json({ jobPostingInfo: { remoteType: "Remote Home-Based" } }); }) as unknown as GuardedFetchOptions["fetchImpl"];
    await resolveWorkdayWorkModeInBackground(91, apply, { fetchImpl, persist, now: () => 1_000_000, sleep: async () => {} });
    expect(seen).toBe("https://genpact.wd108.myworkdayjobs.com/wday/cxs/genpact/External_Careers/job/Malaysia/Role_JR1");
    expect(persist).toHaveBeenCalledWith(91, "remote");
  });

  it("persists nothing for Office - Flexible or a missing remoteType", async () => {
    for (const remoteType of ["Office - Flexible", undefined]) {
      resetWorkdayDetailStateForTests();
      const persist = vi.fn(async () => true);
      const fetchImpl = (async () => json({ jobPostingInfo: remoteType === undefined ? { title: "x" } : { remoteType } })) as unknown as GuardedFetchOptions["fetchImpl"];
      await resolveWorkdayWorkModeInBackground(92, apply, { fetchImpl, persist, now: () => 1_000_000, sleep: async () => {} });
      expect(persist).not.toHaveBeenCalled();
    }
  });

  it("leaves the row unknown on a malformed detail answer", async () => {
    const persist = vi.fn(async () => true);
    const fetchImpl = (async () => json({ unexpected: true })) as unknown as GuardedFetchOptions["fetchImpl"];
    await resolveWorkdayWorkModeInBackground(94, apply, { fetchImpl, persist, now: () => 1_000_000, sleep: async () => {} });
    expect(persist).not.toHaveBeenCalled();
  });

  it("records a 429 on the host, persists nothing and does not retry the same job", async () => {
    let calls = 0;
    const persist = vi.fn(async () => true);
    const fetchImpl = (async () => { calls += 1; return json({ error: "rate limited" }, 429); }) as unknown as GuardedFetchOptions["fetchImpl"];
    const now = 1_000_000;
    await resolveWorkdayWorkModeInBackground(93, apply, { fetchImpl, persist, now: () => now, sleep: async () => {} });
    expect(calls).toBe(1);
    expect(persist).not.toHaveBeenCalled();
    expect(workdayHostReadyAt("genpact.wd108.myworkdayjobs.com")).toBeGreaterThan(now);
    await resolveWorkdayWorkModeInBackground(93, apply, { fetchImpl, persist, now: () => now + WORKDAY_DETAIL_RETRY_MS - 1, sleep: async () => {} });
    expect(calls).toBe(1);
  });

  it("makes no request for a tenant that is not admitted", async () => {
    setAdmittedWorkdayTargetsForTests([ACCENTURE]);
    let calls = 0;
    const fetchImpl = (async () => { calls += 1; return json({ jobPostingInfo: { remoteType: "Remote Home-Based" } }); }) as unknown as GuardedFetchOptions["fetchImpl"];
    expect(await fetchWorkdayDetailRemoteType(workdayTargetOf(GENPACT)!, "/job/x/y_1", { fetchImpl })).toEqual({ ok: false, reason: "invalid_input" });
    expect(calls).toBe(0);
  });

  it("holds the host's minimum interval before a second detail request", async () => {
    let clock = 1_000_000; const sleeps: number[] = [];
    const fetchImpl = (async () => json({ jobPostingInfo: { remoteType: "Hybrid" } })) as unknown as GuardedFetchOptions["fetchImpl"];
    const target = workdayTargetOf(GENPACT)!;
    await fetchWorkdayDetailRemoteType(target, "/job/x/y_1", { fetchImpl, now: () => clock, sleep: async ms => { sleeps.push(ms); clock += ms; } });
    await fetchWorkdayDetailRemoteType(target, "/job/x/y_2", { fetchImpl, now: () => clock, sleep: async ms => { sleeps.push(ms); clock += ms; } });
    expect(sleeps).toEqual([WORKDAY_MIN_HOST_INTERVAL_MS]);
  });
});
