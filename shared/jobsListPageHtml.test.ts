// JOBS-numbered-pages (D-612, D-443): the server-rendered /jobs HTML carries the same 50-role page, total and
// numbered page links the app renders, so crawlers and agents without JavaScript can read and follow them.
import { describe, expect, it } from "vitest";
import { EMPTY_JOBS_RESULTS_FACETS, readJobsResultsUrl, type JobsResultsResponse } from "./jobsResults";
import { JOBS_FIRST_SCREEN_ID, JOBS_FIRST_SCREEN_MARKUP, jobsListCanonicalUrl, jobsListMarkup, renderJobsListPage, renderJobsListStream, splitJobsListShell, withDeferredEntryScript, withJobsFirstScreen } from "./jobsListPageHtml";
import { jobPath } from "./jobPath";

const job = {
  id: 91, companySlug: "acme", companyName: "Acme", title: "Senior <Engineer>", locations: ["London", "Remote"],
  workMode: "hybrid" as const, department: "Platform", jobFunction: "Engineering" as const, level: 5,
  applyUrl: "https://careers.acme.example/jobs/91", snippet: "Build reliable systems.", publishedAt: "2026-12-10T08:00:00.000Z",
  referrerPresence: "none" as const, employmentType: "full_time" as const, postedSalary: null,
};
const page = (changes: Partial<JobsResultsResponse> = {}): JobsResultsResponse => ({
  jobs: [job], total: 5000, facets: EMPTY_JOBS_RESULTS_FACETS, nextOffset: null, ...changes,
});
const SHELL = `<!doctype html><html><head><title>Generic</title><meta name="description" content="generic" /><meta name="robots" content="index" /><link rel="canonical" href="https://skipwait.me/jobs" /><meta property="og:title" content="generic" /><meta property="og:description" content="generic" /><meta property="og:url" content="https://skipwait.me/jobs" /><meta name="twitter:title" content="generic" /><meta name="twitter:description" content="generic" /></head><body><div id="root"></div></body></html>`;

describe("jobsListMarkup", () => {
  it("renders the total, the current page's roles as links to their role pages and the same numbered page links", () => {
    const html = jobsListMarkup(page(), { q: "Engineer", location: "London" }, 7, 5);
    expect(html).toContain('<main data-skipwait-snapshot="jobs">');
    expect(html).toContain("<h1>Browse roles worth a referral.</h1>");
    expect(html).toContain("<strong>5,000</strong> jobs match this search.");
    expect(html).toContain(`<a href="${jobPath(job)}">Senior &lt;Engineer&gt;</a>`);
    expect(html).toContain("Acme");
    expect(html).toContain("London · Remote · Hybrid · Full-time");
    expect(html).toContain('<time datetime="2026-12-10">2026-12-10</time>');
    expect(html).not.toContain("<Engineer>");
    const nav = /<nav aria-label="Job results pages">(.*?)<\/nav>/.exec(html)?.[1] ?? "";
    expect(nav).toContain('<a href="/jobs?q=Engineer&amp;location=London&amp;page=4&amp;job=7" rel="prev" aria-label="Previous page">Previous</a>');
    expect(nav).toContain('<a href="/jobs?q=Engineer&amp;location=London&amp;job=7" aria-label="Page 1">1</a>');
    expect(nav).toContain('<a href="/jobs?q=Engineer&amp;location=London&amp;page=5&amp;job=7" aria-label="Page 5" aria-current="page">5</a>');
    expect(nav).toContain('<a href="/jobs?q=Engineer&amp;location=London&amp;page=100&amp;job=7" aria-label="Page 100">100</a>');
    expect(nav).toContain('<a href="/jobs?q=Engineer&amp;location=London&amp;page=6&amp;job=7" rel="next" aria-label="Next page">Next</a>');
    expect(nav).toContain("…");
    expect(nav.match(/<a /g)?.length).toBe(9);
  });

  it("D-755/D-452 (8): shows when the list was last updated beside the count, with the absolute time in <time datetime>", () => {
    const now = new Date("2026-12-19T14:52:00.000Z");
    const timed = (updatedAt: string) => jobsListMarkup(page({ updatedAt }), { q: "" }, null, 1, now);
    expect(timed("2026-12-19T14:40:00.000Z")).toContain('<strong>5,000</strong> jobs match this search. <time datetime="2026-12-19T14:40:00.000Z">Updated 12 min ago</time>');
    expect(timed("2026-12-19T11:40:00.000Z")).toContain('<time datetime="2026-12-19T11:40:00.000Z">Updated 3 hours ago</time>');
    expect(timed("2026-12-17T14:40:00.000Z")).toContain('<time datetime="2026-12-17T14:40:00.000Z">Updated 2 days ago</time>');
    expect(timed("2026-12-19T14:51:30.000Z")).toContain("Updated just now");
    // Omitted state: no time and no "Updated" line when the API gives no freshness time.
    const untimed = jobsListMarkup(page(), { q: "" }, null, 1, now);
    expect(untimed).not.toContain("Updated ");
    expect(untimed).not.toContain("2026-12-19T14:40:00.000Z");
  });

  it("states an honest empty page and lists every page for small totals", () => {
    const empty = jobsListMarkup(page({ jobs: [], total: 0 }), { q: "" }, null, 1);
    expect(empty).toContain("No jobs match this search.");
    expect(empty).not.toContain("Job results pages");
    const small = jobsListMarkup(page({ total: 120 }), { q: "" }, null, 2);
    expect(small).toContain('aria-label="Page 1"');
    expect(small).toContain('aria-label="Page 2" aria-current="page"');
    expect(small).toContain('aria-label="Page 3"');
    expect(small).not.toContain("…");
    expect(small).toContain('aria-label="Next page"');
    expect(small).not.toContain('aria-label="Page 4"');
    const last = jobsListMarkup(page({ total: 120 }), { q: "" }, null, 3);
    expect(last).toContain('aria-label="Previous page"');
    expect(last).not.toContain('rel="next"');
  });
});

describe("renderJobsListPage", () => {
  it("rewrites the shell title, description, self-canonical, social tags, body and ItemList JSON-LD", () => {
    const html = renderJobsListPage(SHELL, page(), { q: "Engineer" }, null, 2);
    expect(html).not.toBeNull();
    expect(html).toContain("<title>Browse roles worth a referral — skipwait.me</title>");
    expect(html).toContain('<meta name="description" content="Search published roles, save the ones you like, and request a private referral from a verified employee at the company." />');
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/jobs?page=2" />');
    expect(html).toContain('<meta property="og:url" content="https://skipwait.me/jobs?page=2" />');
    expect(html).toContain('<div id="root"><main data-skipwait-snapshot="jobs">');
    expect(html).toContain('<script type="application/ld+json" data-skipwait-jsonld="jobs-list">');
    const ld = /<script type="application\/ld\+json" data-skipwait-jsonld="jobs-list">(.*?)<\/script>/.exec(html ?? "");
    expect(ld?.[1]).not.toContain("<");
    const parsed = JSON.parse(ld?.[1] ?? "null") as { "@type": string; numberOfItems: number; itemListElement: Array<Record<string, unknown>> };
    expect(parsed["@type"]).toBe("ItemList");
    expect(parsed.numberOfItems).toBe(5000);
    expect(parsed.itemListElement[0]).toMatchObject({ "@type": "ListItem", position: 51, url: `https://skipwait.me${jobPath(job)}`, name: "Senior <Engineer> at Acme" });
  });

  it("keeps page 1 canonical at /jobs and refuses a shell without the empty root", () => {
    expect(jobsListCanonicalUrl(1)).toBe("https://skipwait.me/jobs");
    expect(jobsListCanonicalUrl(3)).toBe("https://skipwait.me/jobs?page=3");
    expect(renderJobsListPage(SHELL, page(), { q: "" }, null, 1)).toContain('<link rel="canonical" href="https://skipwait.me/jobs" />');
    expect(renderJobsListPage(SHELL.replace('<div id="root"></div>', '<div id="root"><main>x</main></div>'), page(), { q: "" }, null, 1)).toBeNull();
  });
});

describe("PERF-jobs-lighthouse first screen", () => {
  it("inserts the styled first screen right after <body>, once, with the same heading and subtitle React renders", () => {
    const html = withJobsFirstScreen(SHELL);
    expect(html.indexOf(`id="${JOBS_FIRST_SCREEN_ID}"`)).toBeGreaterThan(html.indexOf("<body>"));
    expect(html.indexOf(`id="${JOBS_FIRST_SCREEN_ID}"`)).toBeLessThan(html.indexOf('<div id="root">'));
    expect(html).toContain('<h1 class="text-g-display text-g-ink">Browse roles worth a referral.</h1>');
    expect(html).toContain('<p class="mt-2 text-g-body text-g-ink-2">Compare jobs and referral options.</p>');
    expect(html).toContain(`<noscript><style>#${JOBS_FIRST_SCREEN_ID}{display:none}</style></noscript>`);
    expect(withJobsFirstScreen(html)).toBe(html);
    expect(withJobsFirstScreen("<html><head></head></html>")).toBe("<html><head></head></html>");
    expect(JOBS_FIRST_SCREEN_MARKUP).toContain(`id="${JOBS_FIRST_SCREEN_ID}"`);
  });

  it("moves the built entry module script to the end of the body, after the first screen", () => {
    const tag = '<script type="module" crossorigin src="/assets/index-AbC123.js"></script>';
    const shell = SHELL.replace("</head>", `${tag}</head>`);
    const html = withDeferredEntryScript(shell);
    expect(html.split("</head>")[0]).not.toContain(tag);
    expect(html.indexOf(tag)).toBeGreaterThan(html.indexOf('<div id="root">'));
    expect(html.endsWith(`${tag}</body></html>`)).toBe(true);
    expect(withDeferredEntryScript(html)).toBe(html);
    expect(withDeferredEntryScript(SHELL)).toBe(SHELL);
  });
});

describe("streamed /jobs page (D-744)", () => {
  const MODULE_SHELL = SHELL.replace("<head>", '<head><script type="module" crossorigin src="/assets/index-AbC123.js"></script>');

  it("splits the rewritten shell at the opening root so the head can be sent before the API answers", () => {
    const parts = splitJobsListShell(SHELL, 1);
    expect(parts).not.toBeNull();
    expect(parts?.head).toContain("<title>Browse roles worth a referral — skipwait.me</title>");
    expect(parts?.head).toContain('<link rel="canonical" href="https://skipwait.me/jobs" />');
    expect(parts?.head.endsWith('<div id="root">')).toBe(true);
    expect(parts?.head).not.toContain("Platform Engineer");
    expect(parts?.tail).toBe("</body></html>");
    expect(splitJobsListShell(SHELL.replace('<div id="root"></div>', '<div id="root"><main>x</main></div>'), 1)).toBeNull();
  });

  it("injects the whole no-JS list, page links and ItemList JSON-LD in the second chunk", () => {
    const streamed = renderJobsListStream(SHELL, page(), { q: "Engineer" }, null, 1);
    expect(streamed).not.toBeNull();
    const html = `${streamed?.head ?? ""}${streamed?.body ?? ""}`;
    expect(html).toContain("<title>Browse roles worth a referral — skipwait.me</title>");
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/jobs" />');
    expect(html).toContain(`<a href="${jobPath(job)}">Senior &lt;Engineer&gt;</a>`);
    expect(html).toContain("<strong>5,000</strong> jobs match this search.");
    expect(html).toContain('aria-label="Page 1" aria-current="page"');
    expect(html).toContain('aria-label="Page 100"');
    expect(html).toContain('data-skipwait-jsonld="jobs-list"');
    expect(html).toContain("</div>");
    expect(html).toContain("</body></html>");
    expect(streamed?.body).toContain("childNodes.length>1");
    expect(streamed?.body).not.toContain("<title>");
    expect(renderJobsListStream(SHELL.replace('<div id="root"></div>', '<div id="root"><main>x</main></div>'), page(), { q: "" }, null, 1)).toBeNull();
  });

  it("Refs #4987: puts the page seed after the early-reveal script so the snapshot is not held behind the seed JSON", () => {
    const shell = SHELL.replace("</body>", '<script>window.__swSnapshotEarly = true;</script></body>');
    const streamed = renderJobsListStream(shell, page(), { q: "Engineer" }, null, 1);
    const html = `${streamed?.head ?? ""}${streamed?.body ?? ""}`;
    const reveal = html.indexOf("__swSnapshotEarly");
    const seed = html.indexOf('data-skipwait-jobs-seed="1"');
    expect(reveal).toBeGreaterThan(-1);
    expect(seed).toBeGreaterThan(reveal);
    expect(html.indexOf("</body>")).toBeGreaterThan(seed);
  });

  it("Refs #4987: keeps the static snapshot when the API answer is missing so the page paints before React mounts", () => {
    const streamed = renderJobsListStream(SHELL, null, { q: "" }, null, 1);
    expect(streamed).not.toBeNull();
    const html = `${streamed?.head ?? ""}${streamed?.body ?? ""}`;
    expect(html).toContain('data-skipwait-snapshot="jobs"');
    expect(html).toContain("<h1>Browse roles worth a referral.</h1>");
    expect(html).toContain("Search published roles, save the ones you like, and request a private referral from a verified employee at the company.");
    expect(html).toContain("childNodes.length>1");
    expect(html).toContain("</div>");
    expect(html).toContain("</body></html>");
  });

  it("Refs #4987: keeps the static snapshot in the full render when the API answer is missing", () => {
    const html = renderJobsListPage(SHELL, null, { q: "" }, null, 1);
    expect(html).toContain('data-skipwait-snapshot="jobs"');
    expect(html).toContain("<h1>Browse roles worth a referral.</h1>");
    expect(html).not.toContain('data-skipwait-jsonld="jobs-list"');
  });

  it("Refs #4987: puts a ranked-only seed after the early-reveal script when the plain answer is missing", () => {
    const shell = SHELL.replace("</body>", '<script>window.__swSnapshotEarly = true;</script></body>');
    const ranked = { key: "/api/jobs/results?loc=India&locDefault=1&offset=0", response: page() };
    const streamed = renderJobsListStream(shell, null, { q: "" }, null, 1, new Date(), ranked);
    const html = `${streamed?.head ?? ""}${streamed?.body ?? ""}`;
    const reveal = html.indexOf("__swSnapshotEarly");
    const seed = html.indexOf('data-skipwait-jobs-seed="1"');
    expect(html).toContain('data-skipwait-snapshot="jobs"');
    expect(reveal).toBeGreaterThan(-1);
    expect(seed).toBeGreaterThan(reveal);
  });

  it("D-925: starts the app entry module in the first chunk before the root so a slow API cannot hold module execution", () => {
    const parts = splitJobsListShell(MODULE_SHELL, 1);
    expect(parts).not.toBeNull();
    const start = '<script>import("/assets/index-AbC123.js");</script>';
    expect(parts?.head).toContain(start);
    expect(parts?.head.indexOf(start)).toBeLessThan(parts?.head.indexOf('<div id="root">') ?? -1);
    expect(parts?.head.endsWith('<div id="root">')).toBe(true);
    // The no-JS list still arrives whole in the second chunk, and the shell without an entry is unchanged.
    const streamed = renderJobsListStream(MODULE_SHELL, page(), { q: "Engineer" }, null, 1);
    expect(streamed?.head).toContain(start);
    expect(streamed?.body).toContain("data-skipwait-snapshot=\"jobs\"");
    expect(splitJobsListShell(SHELL, 1)?.head).not.toContain("import(");
    // A foreign or repeated module script is not started.
    expect(splitJobsListShell(SHELL.replace("<head>", '<head><script type="module" src="https://cdn.example/x.js"></script>'), 1)?.head).not.toContain("import(");
    expect(splitJobsListShell(SHELL.replace("<head>", '<head><script type="module" src="/assets/a.js"></script><script type="module" src="/assets/b.js"></script>'), 1)?.head).not.toContain("import(");
  });
});

describe("D-1029: a ranked loc page", () => {
  const inPlace = { ...job, id: 92, title: "Bengaluru Engineer", locations: ["Bengaluru"], locationMatch: true };
  const elsewhere = { ...job, id: 93, title: "London Engineer", locations: ["London"], locationMatch: false };
  const ranked = (changes: Partial<JobsResultsResponse> = {}) => page({ jobs: [inPlace, elsewhere], total: 11800, locationTotal: 324, ...changes });
  const filters = { q: "dev", location: undefined, loc: "Bengaluru" };

  it("renders the paged list's count line, split headings and page links carrying loc", () => {
    const html = jobsListMarkup(ranked(), filters, null, 1);
    expect(html).toContain('<p role="status"><strong>324</strong> in Bengaluru · <strong>11,800</strong> across all locations</p>');
    expect(html).toContain("<h2>Matching jobs in Bengaluru</h2>");
    expect(html).toContain("<h2>Matching jobs in other locations</h2>");
    expect(html.indexOf("Matching jobs in Bengaluru")).toBeLessThan(html.indexOf("Bengaluru Engineer"));
    expect(html.indexOf("Bengaluru Engineer")).toBeLessThan(html.indexOf("Matching jobs in other locations"));
    expect(html.indexOf("Matching jobs in other locations")).toBeLessThan(html.indexOf("London Engineer"));
    expect(html).toContain('href="/jobs?q=dev&amp;loc=Bengaluru&amp;page=2" rel="next" aria-label="Next page"');
    expect(html).toContain('href="/jobs?q=dev&amp;loc=Bengaluru&amp;page=236" aria-label="Page 236"');
  });

  it("says truthfully when no in-place job is on this page", () => {
    const noHere = jobsListMarkup(ranked({ jobs: [elsewhere] }), filters, null, 1);
    expect(noHere).toContain("No more jobs in Bengaluru on this page. Here are jobs in other locations.");
    expect(noHere).not.toContain("<h2>Matching jobs in Bengaluru</h2>");
    expect(noHere).toContain("<h2>Matching jobs in other locations</h2>");
    const emptyPlace = jobsListMarkup(ranked({ jobs: [elsewhere], locationTotal: 0 }), filters, null, 1);
    expect(emptyPlace).toContain("No matching jobs in Bengaluru right now. Here are jobs in other locations.");
  });

  it("keeps the total line and flat list for an older API without locationTotal", () => {
    const flat = jobsListMarkup(page({ jobs: [inPlace, elsewhere], total: 11800 }), filters, null, 1);
    expect(flat).toContain("<strong>11,800</strong> jobs match this search.");
    expect(flat).not.toContain("<h2>Matching jobs in ");
    expect(flat).not.toContain("in Bengaluru ·");
    expect(flat.match(/<ul aria-label="Job results">/g)?.length).toBe(1);
  });

  it("never ranks over a strict location filter and escapes the place text", () => {
    const strict = jobsListMarkup(ranked(), { q: "dev", location: "Bengaluru" }, null, 1);
    expect(strict).toContain("<strong>11,800</strong> jobs match this search.");
    expect(strict).not.toContain("<h2>Matching jobs in ");
    const escaped = jobsListMarkup(ranked(), { q: "dev", location: undefined, loc: "<Bengaluru>" }, null, 1);
    expect(escaped).toContain("&lt;Bengaluru&gt;");
    expect(escaped).not.toContain("<Bengaluru>");
  });

  it("keeps the ranked total in the ItemList JSON-LD", () => {
    const html = renderJobsListPage(SHELL, ranked(), filters, null, 1);
    const ld = /<script type="application\/ld\+json" data-skipwait-jsonld="jobs-list">(.*?)<\/script>/.exec(html ?? "");
    const parsed = JSON.parse(ld?.[1] ?? "null") as { numberOfItems: number };
    expect(parsed.numberOfItems).toBe(11800);
  });
});

describe("JOBS-country-default-ranked (D-1122): the guessed country ranks on the server-rendered page too", () => {
  const inPlace = { ...job, id: 92, title: "India Engineer", locations: ["Bengaluru"], locationMatch: true };
  const elsewhere = { ...job, id: 93, title: "London Engineer", locations: ["London"], locationMatch: false };
  const response = page({ jobs: [inPlace, elsewhere], total: 716, locationTotal: 44 });

  it("states the same ranked counts, split and page links for ?company=stripe&loc=India, and 716 for ?company=stripe", () => {
    const ranked = jobsListMarkup(response, readJobsResultsUrl("?company=stripe&loc=India").filters, null, 1);
    expect(ranked).toContain('<p role="status"><strong>44</strong> in India · <strong>716</strong> across all locations</p>');
    expect(ranked).toContain("<h2>Matching jobs in India</h2>");
    expect(ranked).toContain("<h2>Matching jobs in other locations</h2>");
    expect(ranked.indexOf("India Engineer")).toBeLessThan(ranked.indexOf("Matching jobs in other locations"));
    expect(ranked.indexOf("Matching jobs in other locations")).toBeLessThan(ranked.indexOf("London Engineer"));
    expect(ranked).toContain('href="/jobs?company=stripe&amp;loc=India&amp;page=2"');
    const all = jobsListMarkup(response, readJobsResultsUrl("?company=stripe").filters, null, 1);
    expect(all).toContain('<p role="status"><strong>716</strong> jobs match this search.</p>');
    expect(all).not.toContain("<h2>Matching jobs in ");
    expect(all).toContain("London Engineer");
  });
});
