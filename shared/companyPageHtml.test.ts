// AGENT-READ-company-pages (D-443): what a plain fetch of /explore/<slug> reads.
import { describe, expect, it } from "vitest";
import { COMPANY_PAGE_JOB_LIMIT, companyPageCompanySchema, companyPageJobsSchema, companyPageOpeningsSchema, renderCompanyPage } from "./companyPageHtml";
import { REFERRAL_BONUS_HONESTY } from "./moneyCopy";
import { publicBonusSchema } from "./referralBonus";

const SHELL = `<!doctype html><html><head><title>Request a job referral — skipwait.me</title><meta name="description" content="home" /><link rel="canonical" href="https://skipwait.me/" /><meta property="og:title" content="home" /><meta property="og:description" content="home" /><meta property="og:url" content="https://skipwait.me/" /><meta name="twitter:title" content="home" /><meta name="twitter:description" content="home" /></head><body><div id="root"></div></body></html>`;
const company = (over: Record<string, unknown> = {}) => companyPageCompanySchema.parse({ slug: "openai", name: "OpenAI", industry: "AI research", location: "Global", blurb: "Find a warmer path into OpenAI.", domains: ["openai.com"], referrerPresence: "none", ...over });
const job = (i: number, over: Record<string, unknown> = {}) => ({ title: `Engineer ${i}`, locations: ["San Francisco"], applyUrl: `https://jobs.ashbyhq.com/openai/${i}`, publishedAt: "2026-12-01T10:00:00.000Z", ...over });
const ldOf = (html: string) => JSON.parse(/<script type="application\/ld\+json" data-skipwait-jsonld="prerender">(.*?)<\/script>/.exec(html)![1]) as Array<Record<string, unknown>>;

describe("renderCompanyPage", () => {
  it("puts the company's own facts, jobs and request link in the HTML and head", () => {
    const html = renderCompanyPage(SHELL, company(), companyPageJobsSchema.parse({ jobs: [job(1), job(2, { locations: ["London, UK", "Remote"] })] }))!;
    expect(html).toContain("<title>How to get a referral at OpenAI — skipwait.me</title>");
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/explore/openai" />');
    expect(html).toContain('<meta property="og:url" content="https://skipwait.me/explore/openai" />');
    expect(html).toContain("<h1>How to get a referral at OpenAI.</h1>");
    expect(html).toContain("Find a warmer path into OpenAI.");
    expect(html).toContain("AI research · Global");
    expect(html).toContain("Request now · goes to OpenAI employees as they join.");
    expect(html).toContain('<a href="/explore?company=openai">Request a referral at OpenAI</a>');
    expect(html).toContain('<a href="https://jobs.ashbyhq.com/openai/2" rel="nofollow noopener">Engineer 2</a> — London, UK · Remote · posted 2026-12-01');
    expect(html).toContain("not affiliated with OpenAI");
    expect(html).not.toContain('content="home"');
    const ld = ldOf(html);
    expect(ld.map(node => node["@type"])).toEqual(["WebPage", "Organization", "BreadcrumbList", "ItemList"]);
    expect(ld[1]).toMatchObject({ name: "OpenAI", url: "https://openai.com" });
    // A single domain is already `url`; repeating it as sameAs would say nothing.
    expect(ld[1]).not.toHaveProperty("sameAs");
  });

  // SEO-org-sameas (owner, 27 Dec 2026): the extra domains the catalog holds for one company are the entity signal
  // that tells a crawler these are one organisation, and they are only ever domains the catalog already records.
  it("carries the company's other domains as sameAs, and never a logo we do not hold", () => {
    const html = renderCompanyPage(SHELL, company({ domains: ["openai.com", "openai.io", "openai.org"] }), [])!;
    const org = ldOf(html)[1];
    expect(org.url).toBe("https://openai.com");
    expect(org.sameAs).toEqual(["https://openai.io", "https://openai.org"]);
    expect(org).not.toHaveProperty("logo");
  });

  it("says when verified employees have joined, and states nothing about presence when the API omits it", () => {
    expect(renderCompanyPage(SHELL, company({ referrerPresence: "present" }), [])).toContain("Verified employees of OpenAI have joined skipwait.me");
    const unknown = renderCompanyPage(SHELL, company({ referrerPresence: undefined }), [])!;
    expect(unknown).not.toContain("Verified employees of OpenAI have joined");
    expect(unknown).not.toContain("as they join");
  });

  it("is honest when jobs are unavailable or empty, and caps the list", () => {
    expect(renderCompanyPage(SHELL, company(), null)).toContain("Open jobs load from OpenAI’s careers site on this page.");
    expect(renderCompanyPage(SHELL, company(), [])).toContain("No open jobs are listed from OpenAI’s careers site right now.");
    const many = companyPageJobsSchema.parse({ jobs: Array.from({ length: 30 }, (_, i) => job(i + 1)) });
    const html = renderCompanyPage(SHELL, company(), many)!;
    expect(html.match(/rel="nofollow noopener"/g)).toHaveLength(COMPANY_PAGE_JOB_LIMIT);
    expect(html).toContain("More jobs are listed on this page.");
    expect((ldOf(html)[3].itemListElement as unknown[]).length).toBe(COMPANY_PAGE_JOB_LIMIT);
  });

  it("escapes everything it prints and cannot be broken out of, including $ patterns and </script>", () => {
    const html = renderCompanyPage(SHELL, company({ name: `A<b>"&'$&$1</script>`, blurb: "<img src=x onerror=alert(1)>" }), [])!;
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>");
    expect(html).toContain("A&lt;b&gt;&quot;&amp;&#39;$&amp;$1&lt;/script&gt;");
    expect(html.match(/<\/script>/g)).toHaveLength(1);
  });

  it("drops job links that are not https and job rows that do not parse", () => {
    const jobs = companyPageJobsSchema.parse({ jobs: [job(1, { applyUrl: "javascript:alert(1)" }), job(2, { applyUrl: "http://example.com/2" }), { title: "" }, job(3)] });
    expect(jobs.map(entry => entry.title)).toEqual(["Engineer 3"]);
  });

  it("returns null for a shell that is not the empty template, so the caller serves the page unchanged", () => {
    expect(renderCompanyPage(SHELL.replace('<div id="root"></div>', '<div id="root"><main>landing</main></div>'), company(), [])).toBeNull();
    expect(renderCompanyPage("<html></html>", company(), [])).toBeNull();
  });

  it("refuses a company without a valid slug or name", () => {
    expect(companyPageCompanySchema.safeParse({ slug: "../etc", name: "X" }).success).toBe(false);
    expect(companyPageCompanySchema.safeParse({ slug: "openai", name: "" }).success).toBe(false);
  });

  it("renders employee-posted roles and their rules for readers without JavaScript", () => {
    const openings = companyPageOpeningsSchema.parse({ opportunities: [
      { id: 7, roleTitle: "Backend Engineer", rules: [
        { kind: "check", text: "Meet every must-have in the job post" },
        { kind: "ask", text: "Tell me in one line why this role" },
      ] },
      { id: 8, roleTitle: "Designer", rules: null },
    ] });
    const html = renderCompanyPage(SHELL, company(), [], undefined, openings)!;
    expect(html).toContain("<h2>Roles shared by verified employees</h2>");
    expect(html).toContain("<p>Backend Engineer</p>");
    expect(html).toContain("2 rules before you ask");
    expect(html).toContain("Meet every must-have in the job post (confirm)");
    expect(html).toContain("Tell me in one line why this role (answer)");
    expect(html).toContain("<p>Designer</p>");
    const noRules = renderCompanyPage(SHELL, company(), [], undefined, companyPageOpeningsSchema.parse({ opportunities: [{ id: 9, roleTitle: "Analyst" }] }))!;
    expect(noRules).not.toContain("rules before you ask");
    expect(renderCompanyPage(SHELL, company(), [], undefined, null)).not.toContain("Roles shared by verified employees");
  });

  it("escapes rule text and drops openings that fail the contract", () => {
    const openings = companyPageOpeningsSchema.parse({ opportunities: [
      { id: 7, roleTitle: "Engineer <b>", rules: [{ kind: "check", text: "Resume in English & <2 pages" }] },
      { id: 0, roleTitle: "Bad id" },
      { id: 8, roleTitle: "Too many rules", rules: Array.from({ length: 6 }, (_, i) => ({ kind: "check", text: `Rule ${i} ok text` })) },
    ] });
    expect(openings.map(opening => opening.id)).toEqual([7]);
    const html = renderCompanyPage(SHELL, company(), [], undefined, openings)!;
    expect(html).toContain("Engineer &lt;b&gt;");
    expect(html).toContain("Resume in English &amp; &lt;2 pages");
    expect(html).not.toContain("Engineer <b>");
  });

  // AGENT-READ-company-bonus (D-443, D-374): the employer referral-programme fact a person sees is also in the
  // plain HTML an agent or LLM reads, with its source, checked date and honesty sentence.
  const bonus = (over: Record<string, unknown> = {}) => publicBonusSchema.parse({
    amountMinor: 500000, currency: "USD", upTo: true, scopeNote: "for engineering roles",
    sourceUrl: "https://openai.com/careers/referrals", sourceHost: "openai.com", checkedAt: "2026-12-01T10:00:00.000Z", ...over,
  });

  it("renders a published referral-bonus fact in the plain HTML with its source, checked date and honesty sentence", () => {
    const html = renderCompanyPage(SHELL, company(), [], undefined, null, bonus())!;
    expect(html).toContain("OpenAI&#39;s own referral programme: Up to $5,000 (for engineering roles)");
    expect(html).toContain('source <a href="https://openai.com/careers/referrals" rel="nofollow noopener">openai.com</a>');
    expect(html).toContain("checked 1 Dec 2026");
    expect(html).toContain(REFERRAL_BONUS_HONESTY.replace(/'/g, "&#39;"));
    // Head facts stay matched and no bonus claim is added to JSON-LD.
    expect(html).toContain("<title>How to get a referral at OpenAI — skipwait.me</title>");
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/explore/openai" />');
    expect(ldOf(html).map(node => node["@type"])).toEqual(["WebPage", "Organization", "BreadcrumbList"]);
  });

  it("renders the page exactly as today when no bonus is given", () => {
    const without = renderCompanyPage(SHELL, company(), [])!;
    expect(renderCompanyPage(SHELL, company(), [], undefined, null, null)).toBe(without);
    expect(without).not.toContain("referral programme");
    expect(without).not.toContain(REFERRAL_BONUS_HONESTY);
  });

  it("escapes bonus text and ignores a malformed bonus shape", () => {
    const html = renderCompanyPage(SHELL, company(), [], undefined, null, bonus({
      scopeNote: "<script>alert(1)</script> $& $1",
      sourceHost: "evil<script>.example",
      sourceUrl: "https://openai.com/careers?a=1&b=2",
    }))!;
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; $&amp; $1");
    expect(html).toContain("evil&lt;script&gt;.example");
    expect(html).toContain('href="https://openai.com/careers?a=1&amp;b=2"');
    const bad = renderCompanyPage(SHELL, company(), [], undefined, null, { amountMinor: -1, currency: "usd" } as never)!;
    expect(bad).toBe(renderCompanyPage(SHELL, company(), [])!);
  });
});
