// SEARCH-job-pages-pages (D-545): the Pages Function serves a role's real facts, canonical path,
// JobPosting data and a request link to plain fetches, and falls back to today's response on failure.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../functions/jobs/[id]";
import { jobsResultsJobSchema } from "../shared/jobsResults";

const SHELL = `<!doctype html><html><head><title>Generic</title><meta name="description" content="generic" /><meta name="robots" content="index" /><link rel="canonical" href="https://skipwait.me/jobs" /><meta property="og:title" content="generic" /><meta property="og:description" content="generic" /><meta property="og:url" content="https://skipwait.me/jobs" /><meta name="twitter:title" content="generic" /><meta name="twitter:description" content="generic" /></head><body><div id="root"></div></body></html>`;
const LANDING = `<!doctype html><html><head><title>landing</title></head><body><div id="root"><main>landing</main></div></body></html>`;
const JOB = jobsResultsJobSchema.parse({
  id: 91, companySlug: "acme", companyName: "Acme", title: "Senior Software Engineer",
  locations: ["Bengaluru", "Remote"], workMode: "hybrid", department: "Engineering", jobFunction: "Engineering",
  level: 4, applyUrl: "https://careers.example.test/jobs/91", snippet: "Build reliable systems </script><script>alert(1)</script>",
  publishedAt: "2026-12-10T08:00:00.000Z", referrerPresence: "none", employmentType: "full_time",
  postedSalary: { min: 1000, max: 2000, currency: "USD", period: "month" },
});
const OTHER_JOB = { ...JOB, id: 92, title: "Product Designer", snippet: "Design clear flows." };

type Answer = Response | "throw" | Error;
const HOME_LANDING = `<!doctype html><html><head><title>Search jobs and ask a verified employee for a referral — skipwait.me</title><meta name="description" content="home" /><meta name="robots" content="index" /><link rel="canonical" href="https://skipwait.me/" /><meta property="og:title" content="home" /><meta property="og:description" content="home" /><meta property="og:url" content="https://skipwait.me/" /></head><body><div id="root"><main>home</main></div></body></html>`;

function context(segment: string, options: { shell?: Response | "throw"; method?: string; api?: Answer | Answer[]; description?: Answer; landing?: string } = {}) {
  const next = vi.fn(async () => new Response(options.landing ?? LANDING, { status: 200, headers: { "content-type": "text/html" } }));
  const assets = vi.fn(async () => {
    if (options.shell === "throw") throw new Error("no assets");
    return options.shell ?? new Response(SHELL, { status: 200 });
  });
  let call = 0;
  const jobCalls: string[] = [];
  const descriptionCalls: string[] = [];
  const answerOf = (answer: Answer | undefined, fallback: () => Response): Response => {
    if (answer === "throw") throw new Error("network");
    if (answer instanceof Error) throw answer;
    return answer ?? fallback();
  };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/description")) {
      descriptionCalls.push(url);
      return answerOf(options.description, () => new Response(JSON.stringify({ error: "Not found" }), { status: 404 }));
    }
    jobCalls.push(url);
    const index = call;
    call += 1;
    const answer = Array.isArray(options.api) ? options.api[index] : options.api ?? new Response(JSON.stringify({ job: JOB }), { status: 200 });
    return answerOf(answer, () => new Response(JSON.stringify({ job: JOB }), { status: 200 }));
  });
  vi.stubGlobal("fetch", fetchMock);
  const ctx = {
    params: { id: segment }, request: new Request(`https://skipwait.me/jobs/${segment}`, { method: options.method ?? "GET" }),
    env: { ASSETS: { fetch: assets } }, next,
  };
  return { ctx, next, assets, fetchMock, jobCalls, descriptionCalls };
}
const run = async (ctx: unknown) => onRequest(ctx as never);

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("functions/jobs/[id]", () => {
  it("answers a canonical role path with server-rendered facts, self-canonical and JobPosting data", async () => {
    const { ctx, next, assets } = context("91-senior-software-engineer");
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(response.headers.get("x-skipwait-snapshot")).toBe("job");
    expect(String(assets.mock.calls[0]?.[0])).toBe("https://skipwait.me/jobs-shell");
    expect(next).not.toHaveBeenCalled();
    expect(html).toContain("<title>Senior Software Engineer at Acme — skipwait.me</title>");
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/jobs/91-senior-software-engineer" />');
    expect(html).toContain('<meta property="og:url" content="https://skipwait.me/jobs/91-senior-software-engineer" />');
    expect(html).toContain("<h1>Senior Software Engineer</h1>");
    expect(html).toContain('<a href="/explore/acme">Acme</a>');
    expect(html).toContain("Bengaluru · Remote");
    expect(html).toContain("Hybrid");
    expect(html).toContain("Full-time");
    expect(html).toContain('<time datetime="2026-12-10">2026-12-10</time>');
    expect(html).toContain("/ask?jobUrl=https%3A%2F%2Fcareers.example.test%2Fjobs%2F91");
    expect(html).toContain("&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    const ld = /<script type="application\/ld\+json" data-skipwait-jsonld="job-posting">(.*?)<\/script>/.exec(html);
    expect(ld).not.toBeNull();
    expect(ld?.[1]).not.toContain("<");
    const posting = JSON.parse(ld?.[1] ?? "null") as Record<string, unknown>;
    expect(posting["@type"]).toBe("JobPosting");
    expect(posting.title).toBe("Senior Software Engineer");
    expect(posting.description).toBe("Build reliable systems </script><script>alert(1)</script> Read the full description on Acme’s careers site.");
    expect(posting.datePosted).toBe("2026-12-10");
    expect(posting.employmentType).toBe("FULL_TIME");
    expect(posting.directApply).toBe(false);
    expect(posting.hiringOrganization).toMatchObject({ "@type": "Organization", name: "Acme", url: "https://skipwait.me/explore/acme" });
    expect(posting.jobLocation).toEqual([
      { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: "Bengaluru", addressCountry: "IN" } },
    ]);
    expect(posting.jobLocationType).toBeUndefined();
    expect(posting.applicantLocationRequirements).toBeUndefined();
    expect(posting.baseSalary).toMatchObject({ "@type": "MonetaryAmount", currency: "USD", value: { minValue: 1000, maxValue: 2000, unitText: "MONTH" } });
  });

  it("puts the posting's own description in JobPosting.description once the full description is available", async () => {
    const description = {
      state: "available", jobId: 91, companyName: "Acme", sourceUrl: "https://careers.example.test/jobs/91",
      readAt: "2026-12-10T08:00:00.000Z", expiresAt: "2026-12-10T08:15:00.000Z",
      blocks: [
        { type: "heading", level: 3, text: "Company Description" },
        { type: "paragraph", text: "Welcome to Bosch </script><script>alert(1)</script>." },
        { type: "list", ordered: false, items: ["Own supply chain activities", "Manage order processing"] },
      ],
    };
    const { ctx } = context("91-senior-software-engineer", { description: new Response(JSON.stringify(description), { status: 200 }) });
    const html = await (await run(ctx)).text();
    const ld = /<script type="application\/ld\+json" data-skipwait-jsonld="job-posting">(.*?)<\/script>/.exec(html);
    expect(ld).not.toBeNull();
    expect(ld?.[1]).not.toContain("<");
    const posting = JSON.parse(ld?.[1] ?? "null") as Record<string, unknown>;
    expect(posting.description).toBe("Company Description\n\nWelcome to Bosch </script><script>alert(1)</script>.\n\nOwn supply chain activities\nManage order processing");
    expect(posting.description).not.toContain("Read the full description on");
  });

  it("carries the employee work-email invitation on a job page with no referrer and with referrers", async () => {
    const { ctx } = context("91-senior-software-engineer");
    const html = await (await run(ctx)).text();
    const invitation = '<aside aria-label="For employees"><a data-job-page-invitation href="/refer">Work at Acme? Verify your work email to help.</a><p>Referrers are never paid and never ask you for money. You decide whether to refer, following your employer’s process.</p></aside>';
    expect(html).toContain(invitation);
    const present = jobsResultsJobSchema.parse({ ...JOB, id: 96, title: "Present Role", referrerPresence: "present" });
    const presentHtml = await (await run(context("96-present-role", { api: new Response(JSON.stringify({ job: present })) }).ctx)).text();
    expect(presentHtml).toContain(invitation);
    const amp = jobsResultsJobSchema.parse({ ...JOB, id: 97, title: "Ampersand Role", companyName: "Smith & Sons" });
    const ampHtml = await (await run(context("97-ampersand-role", { api: new Response(JSON.stringify({ job: amp })) }).ctx)).text();
    expect(ampHtml).toContain("Work at Smith &amp; Sons? Verify your work email to help.");
    expect(ampHtml).not.toContain("Work at Smith & Sons? Verify your work email to help.");
  });

  it("emits a country address and an applicant country for each label of a remote role", async () => {
    const remote = jobsResultsJobSchema.parse({
      ...JOB, id: 93, title: "Staff Engineer", locations: ["United States", "United Kingdom", "Canada"], workMode: "remote",
    });
    const { ctx } = context("93-staff-engineer", { api: new Response(JSON.stringify({ job: remote })) });
    const html = await (await run(ctx)).text();
    const ld = /<script type="application\/ld\+json" data-skipwait-jsonld="job-posting">(.*?)<\/script>/.exec(html);
    const posting = JSON.parse(ld?.[1] ?? "null") as Record<string, unknown>;
    expect(posting.jobLocation).toEqual([
      { "@type": "Place", address: { "@type": "PostalAddress", addressCountry: "US" } },
      { "@type": "Place", address: { "@type": "PostalAddress", addressCountry: "GB" } },
      { "@type": "Place", address: { "@type": "PostalAddress", addressCountry: "CA" } },
    ]);
    expect(posting.jobLocationType).toBe("TELECOMMUTE");
    expect(posting.applicantLocationRequirements).toEqual([
      { "@type": "Country", name: "United States" },
      { "@type": "Country", name: "United Kingdom" },
      { "@type": "Country", name: "Canada" },
    ]);
    expect(posting.directApply).toBe(false);
  });

  it("emits no JobPosting block and no TELECOMMUTE claim when a remote role resolves no country", async () => {
    const remote = jobsResultsJobSchema.parse({ ...JOB, id: 94, title: "Remote Role", locations: ["Remote"], workMode: "remote" });
    const { ctx } = context("94-remote-role", { api: new Response(JSON.stringify({ job: remote })) });
    const html = await (await run(ctx)).text();
    expect(html).toContain("<h1>Remote Role</h1>");
    expect(html).toContain("Remote");
    expect(html).not.toContain('data-skipwait-jsonld="job-posting"');
    expect(html).not.toContain("TELECOMMUTE");
  });

  it("emits no JobPosting block for a remote role with no location", async () => {
    const remote = jobsResultsJobSchema.parse({ ...JOB, id: 95, title: "Anywhere Role", locations: [], workMode: "remote" });
    const { ctx } = context("95-anywhere-role", { api: new Response(JSON.stringify({ job: remote })) });
    const html = await (await run(ctx)).text();
    expect(html).toContain("<h1>Anywhere Role</h1>");
    expect(html).not.toContain('data-skipwait-jsonld="job-posting"');
    expect(html).not.toContain("TELECOMMUTE");
  });

  it("cuts a 400-character snippet on a word boundary in both the page and the markup", async () => {
    const midWord = ("Build reliable systems. ".repeat(14) + "Build " + "You will own how these agents are built, evaluated, and mon").slice(0, 400);
    expect(midWord).toHaveLength(400);
    expect(midWord.endsWith("mo")).toBe(true);
    const job = jobsResultsJobSchema.parse({ ...JOB, id: 96, title: "Snippet Role", snippet: midWord });
    const { ctx } = context("96-snippet-role", { api: new Response(JSON.stringify({ job })) });
    const html = await (await run(ctx)).text();
    const ld = /<script type="application\/ld\+json" data-skipwait-jsonld="job-posting">(.*?)<\/script>/.exec(html);
    const posting = JSON.parse(ld?.[1] ?? "null") as Record<string, unknown>;
    const expected = `${midWord.slice(0, midWord.lastIndexOf(" "))} Read the full description on Acme’s careers site.`;
    expect(posting.description).toBe(expected);
    expect(String(posting.description).endsWith("Read the full description on Acme’s careers site.")).toBe(true);
    expect(String(posting.description)).not.toContain("mon");
    expect(html).toContain(expected);
  });

  it("gives two roles their own title, description and canonical", async () => {
    const first = await (await run(context("91-senior-software-engineer").ctx)).text();
    vi.unstubAllGlobals();
    const { ctx } = context("92-product-designer", { api: new Response(JSON.stringify({ job: OTHER_JOB })) });
    const second = await (await run(ctx)).text();
    expect(first).toContain("<title>Senior Software Engineer at Acme — skipwait.me</title>");
    expect(second).toContain("<title>Product Designer at Acme — skipwait.me</title>");
    expect(first).not.toBe(second);
    expect(second).toContain('rel="canonical" href="https://skipwait.me/jobs/92-product-designer"');
  });

  it("301s a stale or missing slug to the canonical path and keeps unrelated query parameters", async () => {
    for (const segment of ["91-old-title", "91"]) {
      vi.unstubAllGlobals();
      const { ctx, next } = context(segment);
      const response = await run(ctx);
      expect(response.status).toBe(301);
      expect(response.headers.get("location")).toBe("/jobs/91-senior-software-engineer");
      expect(next).not.toHaveBeenCalled();
    }
    vi.unstubAllGlobals();
    const original = context("91-old-title");
    original.ctx.request = new Request("https://skipwait.me/jobs/91-old-title?utm_source=x", { method: "GET" });
    const response = await run(original.ctx);
    expect(response.headers.get("location")).toBe("/jobs/91-senior-software-engineer?utm_source=x");
  });

  it("404s an unknown or closed role without inventing one, and a malformed segment before any API read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const missing = context("404-role", { api: new Response(JSON.stringify({ error: "Unknown job" }), { status: 404 }) });
    const response = await run(missing.ctx);
    expect(response.status).toBe(404);
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    const html = await response.text();
    expect(html).toContain("Job not found");
    expect(html).not.toContain('rel="canonical"');
    // STATUS-job-page-read: a job that is genuinely gone stays a 404; a failure that may pass is the 503 above.
    expect(response.headers.get("retry-after")).toBeNull();
    expect(response.headers.get("x-skipwait-job-page-failure")).toBeNull();
    expect(missing.next).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    const malformed = context("not-a-job");
    const bad = await run(malformed.ctx);
    expect(bad.status).toBe(404);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  // STATUS-job-page-read (29 Dec 2026): a role that could not be read is not a role that is gone. Every branch that
  // used to answer the SPA shell with 200 now answers a 503 with Retry-After and the product's own retry page.
  it("answers a failed read with a 503 retry page, never a 200 app shell", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: Array<[string, Partial<Parameters<typeof context>[1]>]> = [
      ["a 503 twice", { api: [new Response("down", { status: 503 }), new Response("down", { status: 503 })] }],
      ["a network failure twice", { api: ["throw", "throw"] }],
      ["a wrong job id", { api: [new Response(JSON.stringify({ job: { ...JOB, id: 92 } }), { status: 200 })] }],
      ["a 400 answer", { api: [new Response("bad", { status: 400 })] }],
      ["an unreadable payload", { api: [new Response(JSON.stringify({ job: { id: 91 } }), { status: 200 })] }],
      ["an unreadable shell", { api: [new Response(JSON.stringify({ job: JOB }), { status: 200 })], shell: new Response(LANDING) }],
      ["a shell fetch failure", { api: [new Response(JSON.stringify({ job: JOB }), { status: 200 })], shell: "throw" }],
    ];
    for (const [label, options] of cases) {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { ctx, next } = context("91-senior-software-engineer", { ...options, landing: HOME_LANDING });
      const response = await run(ctx);
      const html = await response.text();
      expect(response.status, label).toBe(503);
      expect(response.headers.get("retry-after"), label).toBe("60");
      expect(response.headers.get("cache-control"), label).toBe("no-store");
      expect(response.headers.get("x-skipwait-snapshot"), label).toBeNull();
      expect(response.headers.get("x-skipwait-snapshot-fallback"), label).toBe("1");
      expect(response.headers.get("x-robots-tag"), label).toBeNull();
      expect(next, label).not.toHaveBeenCalled();
      expect(html, label).toContain("<h1>We could not load this role</h1>");
      expect(html, label).toContain("It may still be open. This is our side, not your link.");
      expect(html, label).toContain('href="/jobs/91-senior-software-engineer"');
      expect(html, label).not.toContain('rel="canonical"');
      expect(html, label).not.toContain("landing");
    }
    vi.unstubAllGlobals();
    const post = context("91-senior-software-engineer", { method: "POST" });
    await run(post.ctx);
    expect(post.next).toHaveBeenCalledTimes(1);
  });

  // STATUS-job-page-read: the failure that matters most in the report - the same URL that served the generic app
  // shell at 200 now names what happened, inside the page's own shell, and offers the same retry the app does.
  it("renders the retry page inside the job shell and never leaves the home canonical on a job URL", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx } = context("91-senior-software-engineer", {
      api: [new Response("down", { status: 503 }), new Response("down", { status: 503 })],
      landing: HOME_LANDING,
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(503);
    expect(html).toContain("<title>We could not load this role — skipwait.me</title>");
    expect(html).toContain('<meta name="description" content="This role did not load just now. It may still be open on skipwait.me." />');
    expect(html).toContain("<h1>We could not load this role</h1>");
    expect(html).toContain('<a href="/jobs/91-senior-software-engineer" class="underline text-g-ink-2">Try again</a>');
    expect(html).toContain('<a href="/jobs" class="underline text-g-ink-2">Browse jobs</a>');
    expect(html).toContain('<a href="/explore" class="underline text-g-ink-2">Browse companies</a>');
    // The shell's own canonical and robots claim are removed: this URL is not the job and is not the home page.
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('<meta name="robots"');
    expect(html).toContain('<div id="root">');
    expect(html).not.toContain("Search jobs and ask a verified employee");
  });

  // STYLE-job-failure-page: the shell-less branch paints with the product's own classes and rules, never bare HTML.
  it("paints the shell-less retry page with the product's own rules", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx } = context("91-senior-software-engineer", { api: ["throw", "throw"], shell: "throw" });
    const response = await run(ctx);
    expect(response.status).toBe(503);
    const html = await response.text();
    const style = /<style data-skipwait-job-critical>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
    expect(style).toContain("--g-font-sans");
    expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1"');
    expect(html).toContain('class="mx-auto max-w-[696px] px-4 py-6 text-g-body text-g-ink"');
    const tokens = [...html.matchAll(/class="([^"]*)"/g)].flatMap(match => match[1].split(/\s+/)).filter(Boolean);
    const selectorFor = (token: string) => "." + token.replace(/[:[\]()/.,%#]/g, character => `\\${character}`);
    expect([...new Set(tokens)].filter(token => !style.includes(selectorFor(token)))).toEqual([]);
  });

  it("reads the API through the service binding with the canonical URL, never a same-zone fetch", async () => {
    const globalFetch = vi.fn(async () => new Response("not found", { status: 404 }));
    vi.stubGlobal("fetch", globalFetch);
    const binding = vi.fn(async () => new Response(JSON.stringify({ job: JOB }), { status: 200 }));
    const { ctx } = context("91-senior-software-engineer");
    const response = await run({ ...ctx, env: { ...ctx.env, API: { fetch: binding }, API_ORIGIN: "https://elsewhere.example" } });
    expect(response.status).toBe(200);
    expect(binding.mock.calls.map(call => String(call[0]))).toEqual(["https://skipwait.me/api/jobs/91", "https://skipwait.me/api/jobs/91/description"]);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("retries a timed-out first read once with a longer bound and answers the role from the retry", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { ctx, next, jobCalls } = context("91-senior-software-engineer", {
      api: [Object.assign(new Error("timeout"), { name: "TimeoutError" }), new Response(JSON.stringify({ job: JOB }), { status: 200 })],
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("x-skipwait-snapshot")).toBe("job");
    expect(response.headers.get("x-skipwait-snapshot-fallback")).toBeNull();
    // A page that really is the job is indexable: no noindex leaks onto the happy path.
    expect(response.headers.get("x-robots-tag")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(next).not.toHaveBeenCalled();
    expect(jobCalls).toHaveLength(2);
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([2500, 2000, 6000]);
    expect(html).toContain("<title>Senior Software Engineer at Acme — skipwait.me</title>");
    expect(html).toContain('rel="canonical" href="https://skipwait.me/jobs/91-senior-software-engineer"');
  });

  it("retries a 503 first answer once and answers the role from the 200", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { ctx, next, jobCalls } = context("91-senior-software-engineer", {
      api: [new Response("busy", { status: 503 }), new Response(JSON.stringify({ job: JOB }), { status: 200 })],
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("x-skipwait-snapshot")).toBe("job");
    expect(response.headers.get("x-skipwait-snapshot-fallback")).toBeNull();
    expect(next).not.toHaveBeenCalled();
    expect(jobCalls).toHaveLength(2);
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([2500, 2000, 6000]);
    expect(html).toContain("<h1>Senior Software Engineer</h1>");
  });

  it("never retries a real 404: one read and the job-not-found page", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const missing = context("404-role", {
      api: [new Response(JSON.stringify({ error: "Unknown job" }), { status: 404 }), new Response(JSON.stringify({ job: JOB }), { status: 200 })],
    });
    const response = await run(missing.ctx);
    expect(response.status).toBe(404);
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(missing.next).not.toHaveBeenCalled();
    expect(missing.jobCalls).toHaveLength(1);
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([2500, 2000]);
    expect(await response.text()).toContain("Job not found");
  });

  // STYLE-job-failure-page (main's operator, 29 Dec 2026): the branch that answers a 404 when the shell could not be read
  // used to be a bare document - no stylesheet, no classes - so it painted as black serif text with blue
  // underlined links, the same defect reported on /explore/<slug> on 28 Dec.
  it("paints the shell-less not-found page with the product's own rules", async () => {
    const missing = context("404-role", { shell: "throw", api: [new Response(JSON.stringify({ error: "Unknown job" }), { status: 404 })] });
    const response = await run(missing.ctx);
    expect(response.status).toBe(404);
    const html = await response.text();
    const style = /<style data-skipwait-job-critical>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
    expect(style).toContain("--g-font-sans");
    expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1"');
    const classes = /class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(classes).toContain("mx-auto max-w-[696px] px-4 py-6 text-g-body text-g-ink");
    // Every class the document paints with has its rule in the inlined copy, so nothing is left to the browser.
    const tokens = [...html.matchAll(/class="([^"]*)"/g)].flatMap(match => match[1].split(/\s+/)).filter(Boolean);
    const selectorFor = (token: string) => "." + token.replace(/[:[\]()/.,%#]/g, character => `\\${character}`);
    expect([...new Set(tokens)].filter(token => !style.includes(selectorFor(token)))).toEqual([]);
    expect(html).toContain('href="/jobs"');
    expect(html).toContain('href="/explore"');
  });

  // SEO-tolerant-boundary (#5580): the API adding a field must never take the page down. On 25 Dec 2026
  // `lastSeenAt` reached the payload while this function was still built without it, .strict() rejected
  // the answer and every job URL served the fallback until the web caught up.
  it("answers the role when the API sends a field this build does not know", async () => {
    const { ctx, next } = context("91-senior-software-engineer", {
      api: new Response(JSON.stringify({ job: { ...JOB, aFieldFromTheFuture: "later" } }), { status: 200 }),
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("x-skipwait-snapshot")).toBe("job");
    expect(response.headers.get("x-skipwait-snapshot-fallback")).toBeNull();
    expect(next).not.toHaveBeenCalled();
    expect(html).toContain("<h1>Senior Software Engineer</h1>");
  });

  it("never retries a schema-invalid 200: one read and a 503 retry page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, next, jobCalls } = context("91-senior-software-engineer", {
      api: [new Response(JSON.stringify({ job: { id: 91 } }), { status: 200 }), new Response(JSON.stringify({ job: JOB }), { status: 200 })],
      landing: HOME_LANDING,
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(jobCalls).toHaveLength(1);
    expect(next).not.toHaveBeenCalled();
    // STATUS-job-page-read: an answer this build cannot parse is a failure to read the role, not proof the role is gone.
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(response.headers.get("x-skipwait-job-page-failure")).toBe("read");
    expect(response.headers.get("x-skipwait-snapshot-fallback")).toBe("1");
    expect(response.headers.get("x-robots-tag")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(html).toContain("<h1>We could not load this role</h1>");
    expect(html).not.toContain('rel="canonical" href="https://skipwait.me/"');
  });

  it("renders the full description blocks into the served job page HTML and preloads them for first paint", async () => {
    const description = {
      state: "available", jobId: 91, companyName: "Acme", sourceUrl: "https://careers.example.test/jobs/91",
      readAt: "2026-12-10T08:00:00.000Z", expiresAt: "2026-12-10T08:15:00.000Z",
      blocks: [
        { type: "heading", level: 2, text: "About the role" },
        { type: "paragraph", text: "Build reliable systems </script><script>alert(1)</script> and keep them right." },
        { type: "list", ordered: false, items: ["Own a service", "Mentor two engineers"] },
      ],
    };
    const { ctx } = context("91-senior-software-engineer", { description: new Response(JSON.stringify(description), { status: 200 }) });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("x-skipwait-snapshot")).toBe("job");
    expect(html).toContain("About the role");
    expect(html).toContain("Build reliable systems &lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt; and keep them right.");
    expect(html).toContain("Own a service");
    expect(html).toContain("Mentor two engineers");
    expect(html).not.toContain("<script>alert(1)</script>");
    const preloaded = /<script type="application\/json" data-skipwait-job-description>(.*?)<\/script>/.exec(html);
    expect(preloaded).not.toBeNull();
    expect(JSON.parse(preloaded?.[1] ?? "null")).toEqual(description);
    const preloadedJob = /<script type="application\/json" data-skipwait-job-page>(.*?)<\/script>/.exec(html);
    expect(preloadedJob).not.toBeNull();
    expect(JSON.parse(preloadedJob?.[1] ?? "null")).toMatchObject({ id: 91, title: "Senior Software Engineer" });
  });

  // PERF-jobs-description-ssr (D-1243, #5050): a job page mounts JobPathRedirect -> JobExplorer -> JobsResultsPage, the
  // graph the /jobs shell preloads, and the reveal waits for the four Instrument Sans weights that shell starts with the
  // HTML. The generic /app-shell carried the company-page graph and no font preloads (A/B in docs/qa/jobs-description-ssr.md).
  it("serves the job page inside the jobs shell and keeps that shell's font and route preloads", async () => {
    const preloads = '<link rel="modulepreload" crossorigin href="/assets/JobsResultsPage-abc.js" />'
      + '<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/instrument-sans-latin-400-normal-abc.woff2" />';
    const { ctx, assets } = context("91-senior-software-engineer", {
      shell: new Response(SHELL.replace("</head>", `${preloads}</head>`), { status: 200 }),
      description: new Response(JSON.stringify({
        state: "available", jobId: 91, companyName: "Acme", sourceUrl: "https://careers.example.test/jobs/91",
        readAt: "2026-12-10T08:00:00.000Z", expiresAt: "2026-12-10T08:15:00.000Z",
        blocks: [{ type: "paragraph", text: "Own the payments ledger end to end." }],
      }), { status: 200 }),
    });
    const response = await run(ctx);
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(assets).toHaveBeenCalledTimes(1);
    expect(new URL(String(assets.mock.calls[0]?.[0])).pathname).toBe("/jobs-shell");
    expect(html).toContain(preloads);
    expect(html.indexOf(preloads)).toBeLessThan(html.indexOf("</head>"));
    expect(html).toContain("<h1>Senior Software Engineer</h1>");
    expect(html).toContain("Own the payments ledger end to end.");
  });

  // PERF-jobs-description-cache: the read is bounded at 2s, and one load in twenty used to be served with no
  // description at all (19 of 20 carried it, 1 did not). The last good answer for the URL is served instead.
  it("serves the last good description when this read fails, instead of a page without one", async () => {
    const copies = new Map<string, Response>();
    vi.stubGlobal("caches", { default: {
      match: async (request: Request) => copies.get(String(request.url))?.clone(),
      put: async (request: Request, response: Response) => { copies.set(String(request.url), response); },
    } });
    const payload = {
      state: "available", jobId: 91, companyName: "Acme", sourceUrl: "https://careers.example.test/jobs/91",
      readAt: "2026-12-10T08:00:00.000Z", expiresAt: "2026-12-10T08:15:00.000Z",
      blocks: [
        { type: "heading", level: 2, text: "About the role" },
        { type: "paragraph", text: "Build reliable systems and keep them right." },
      ],
    };
    const first = await run(context("91-senior-software-engineer", { description: new Response(JSON.stringify(payload), { status: 200 }) }).ctx);
    expect(await first.text()).toContain("About the role");
    const second = await run(context("91-senior-software-engineer", { description: "throw" }).ctx);
    const html = await second.text();
    expect(html).toContain("About the role");
    expect(html).toContain("data-skipwait-job-description");
  });

  // PERF-jobs-description-read-counter: the page reports where its own description came from, and forwards the
  // API's cache outcome and read time, so a load that had to wait can be told from a load that did not.
  it("reports where this page's description came from, and forwards the API's cache outcome and read time", async () => {
    const payload = {
      state: "available", jobId: 91, companyName: "Acme", sourceUrl: "https://careers.example.test/jobs/91",
      readAt: "2026-12-10T08:00:00.000Z", expiresAt: "2026-12-10T08:15:00.000Z",
      blocks: [{ type: "paragraph", text: "Build reliable systems." }],
    };
    const { ctx } = context("91-senior-software-engineer", {
      description: new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "x-skipwait-description-cache": "miss", "x-skipwait-description-ms": "2140" },
      }),
    });
    const response = await run(ctx);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-skipwait-description-source")).toBe("api");
    expect(response.headers.get("x-skipwait-description-cache")).toBe("miss");
    expect(response.headers.get("x-skipwait-description-ms")).toBe("2140");

    const failed = await run(context("91-senior-software-engineer", { description: "throw" }).ctx);
    expect(failed.headers.get("x-skipwait-description-source")).toBe("none");
    expect(failed.headers.get("x-skipwait-description-cache")).toBeNull();
    expect(failed.headers.get("x-skipwait-description-ms")).toBeNull();
  });

  it("keeps the snippet and no invented text when the description is unavailable, wrong or unreadable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const unavailable = { state: "unavailable", jobId: 91, reason: "no_description" };
    const unavailableHtml = await (await run(context("91-senior-software-engineer", { description: new Response(JSON.stringify(unavailable), { status: 200 }) }).ctx)).text();
    expect(unavailableHtml).toContain("Build reliable systems &lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(unavailableHtml).not.toContain("About the role");
    const unavailablePreload = /<script type="application\/json" data-skipwait-job-description>(.*?)<\/script>/.exec(unavailableHtml);
    expect(JSON.parse(unavailablePreload?.[1] ?? "null")).toEqual(unavailable);

    const failed = await run(context("91-senior-software-engineer", { description: "throw" }).ctx);
    const failedHtml = await failed.text();
    expect(failed.status).toBe(200);
    expect(failed.headers.get("x-skipwait-snapshot")).toBe("job");
    expect(failedHtml).toContain("Build reliable systems &lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(failedHtml).not.toContain("About the role");
    expect(failedHtml).not.toContain("data-skipwait-job-description");

    const wrong = await run(context("91-senior-software-engineer", {
      description: new Response(JSON.stringify({ state: "available", jobId: 92, companyName: "Acme", sourceUrl: "https://careers.example.test/jobs/92", readAt: "2026-12-10T08:00:00.000Z", expiresAt: "2026-12-10T08:15:00.000Z", blocks: [{ type: "paragraph", text: "Another job's text" }] }), { status: 200 }),
    }).ctx);
    const wrongHtml = await wrong.text();
    expect(wrongHtml).not.toContain("Another job's text");
    expect(wrongHtml).not.toContain("data-skipwait-job-description");
  });

});
