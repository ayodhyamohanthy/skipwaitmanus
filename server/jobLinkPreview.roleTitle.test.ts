// D-094 item 2 (D-264 (2), packet §4.1): the preview reads a role title only
// from a body it already fetched, and marks every preview whose body was never
// requested with `fetched: false`, so the composer can stay silent instead of
// claiming "We could not reach this job link." for a link it never asked for.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractRoleTitle, isJobPostingUrl, previewJobLink, resetJobLinkPreviewCache } from "./jobLinkPreview";

const page = (head: string) => `<!doctype html><html><head>${head}</head><body><main>role</main></body></html>`;
const ld = (value: unknown) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const og = (content: string) => `<meta property="og:title" content="${content}">`;
const title = (content: string) => `<title>${content}</title>`;
const body = (canonicalUrl: string, content: string) => ({ canonicalUrl, body: content });

beforeEach(() => resetJobLinkPreviewCache());

describe("extractRoleTitle (D-094 packet T1)", () => {
  it("prefers a JSON-LD JobPosting title over og:title and <title>", () => {
    const html = page(ld({ "@context": "https://schema.org", "@type": "JobPosting", title: "Senior Designer" }) + og("Senior Designer (remote)") + title("Careers at Acme"));
    expect(extractRoleTitle(html)).toBe("Senior Designer");
  });

  it("finds a JobPosting inside an @graph and an array", () => {
    expect(extractRoleTitle(page(ld({ "@graph": [{ "@type": "Organization", name: "Acme" }, { "@type": "JobPosting", title: "Data Analyst" }] })))).toBe("Data Analyst");
    expect(extractRoleTitle(page(ld([{ "@type": "JobPosting", title: "Staff Engineer" }])))).toBe("Staff Engineer");
  });

  it("falls back to og:title", () => {
    expect(extractRoleTitle(page(og("Staff Engineer at Acme") + title("Careers")))).toBe("Staff Engineer at Acme");
  });

  it("falls back to <title>", () => {
    expect(extractRoleTitle(page(title("Product Manager - Acme")))).toBe("Product Manager - Acme");
  });

  it("decodes HTML entities, strips tags and collapses whitespace", () => {
    expect(extractRoleTitle(page(title("Design &amp; Research")))).toBe("Design & Research");
    expect(extractRoleTitle(page(title("Design <b>Research</b> Lead")))).toBe("Design Research Lead");
    expect(extractRoleTitle(page(title("  Regional   Sales\n Manager  ")))).toBe("Regional Sales Manager");
  });

  it("cuts a long title to 120 characters", () => {
    const long = "A".repeat(300);
    const roleTitle = extractRoleTitle(page(title(long)));
    expect(roleTitle).toHaveLength(120);
  });

  it("drops an empty title and a title that is only the company name", () => {
    expect(extractRoleTitle(page(""))).toBeUndefined();
    expect(extractRoleTitle(page(title("   ")))).toBeUndefined();
    expect(extractRoleTitle(page(title("Wipro")), "Wipro")).toBeUndefined();
  });

  it("keeps a role that merely contains the company name", () => {
    expect(extractRoleTitle(page(title("Senior Designer at Wipro")), "Wipro")).toBe("Senior Designer at Wipro");
  });

  it("returns promptly for deeply nested JSON-LD without throwing", () => {
    // Build the JSON text directly: JSON.stringify can itself overflow at this depth.
    const nested = '{"@graph":['.repeat(5_000) + '{"@type":"JobPosting","title":"Too deep"}' + ']}'.repeat(5_000);
    const start = performance.now();
    expect(extractRoleTitle(page(`<script type="application/ld+json">${nested}</script>`))).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it.each(["title", "og:title", "JSON-LD"])("cleans only a bounded raw %s title", source => {
    const oversized = "<".repeat(512_000);
    const html = source === "title" ? title(oversized) : source === "og:title" ? og(oversized) : ld({ "@type": "JobPosting", title: oversized });
    const start = performance.now();
    expect(extractRoleTitle(page(html))).toBe("<".repeat(120));
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it("falls back after the JSON-LD node budget without inspecting a late posting", () => {
    const entries = [...Array.from({ length: 2_000 }, () => ({ "@type": "Organization" })), { "@type": "JobPosting", title: "Beyond budget" }];
    expect(extractRoleTitle(page(ld(entries) + og("Fallback role")))).toBe("Fallback role");
  });

  it("keeps depth-first JSON-LD precedence through supported containers", () => {
    const posting = (name: string) => ({ "@type": "JobPosting", title: name });
    expect(extractRoleTitle(page(ld({
      "@graph": [{ mainEntity: posting("First posting") }, posting("Second posting")],
      itemListElement: posting("Third posting"),
    })))).toBe("First posting");
    expect(extractRoleTitle(page(ld({ itemListElement: { mainEntity: posting("Nested posting") } })))).toBe("Nested posting");
  });
});

describe("previewJobLink roleTitle and fetched (D-094 packet T1/T2/T6b)", () => {
  it("adds roleTitle from a body it already fetched, once", async () => {
    const url = "https://careers.roletitle.test/jobs/1";
    const fetcher = vi.fn(async () => body(url, page(ld({ "@type": "JobPosting", title: "Senior Designer" }))));
    const result = await previewJobLink(url, async () => "roletitle.test", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ roleTitle: "Senior Designer", fetched: true, employerConfidence: "direct-domain" });
  });

  it("never fetches a reviewed listing, so it has no roleTitle and is marked fetched: false", async () => {
    const fetcher = vi.fn(async () => body("https://linkedin.com/jobs/view/4446365088", page(ld({ "@type": "JobPosting", title: "Should not be read" }))));
    const result = await previewJobLink("https://linkedin.com/jobs/view/4446365088", async () => "ethos.com", fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.roleTitle).toBeUndefined();
    expect(result).toMatchObject({ fetched: false, employerConfidence: "verified", companyDomain: "ethos.com" });
  });

  it("marks a hosted link it never fetches with fetched: false (packet T6b)", async () => {
    const fetcher = vi.fn(async () => body("https://jobs.lever.co/wipro/abc", page(title("Any role"))));
    const result = await previewJobLink("https://jobs.lever.co/wipro/abc", async () => "wipro.com", fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(result).toMatchObject({ fetched: false, employerConfidence: "unreachable" });
    expect(result.roleTitle).toBeUndefined();
  });

  it.each([
    ["https://jobs.ashbyhq.com/openai/7200090e-a3fe-49f4-8e02-f2df58d46d1a/application", "openai.com", "OpenAI"],
    ["https://jobs.lever.co/palantir/abc/apply", "palantir.com", "Palantir"],
  ])("keeps verified-source company evidence without fetching %s", async (url, domain, companyName) => {
    const fetcher = vi.fn(async () => body(url, page(title("Should not be read"))));
    const resolve = vi.fn(async (_url: string, _options?: { withEvidence: true }) => ({ domain, companyName, evidence: "verified-job-source" as const }));
    const result = await previewJobLink(url, resolve, fetcher);
    expect(resolve).toHaveBeenCalledWith(url, { withEvidence: true });
    expect(fetcher).not.toHaveBeenCalled();
    expect(result).toMatchObject({ canonicalUrl: url, employerConfidence: "verified", companyDomain: domain, companyName, fetched: false });
    expect(result.roleTitle).toBeUndefined();
    expect(result.reason).toBe("Company identified from its verified job board. We have not checked this posting.");
    expect(result.recoveryAction).toBe("Check that the job is still open, then continue.");
  });

  it("asks for employer evidence before fetching the optional Greenhouse body and preserves it on failure", async () => {
    const url = "https://job-boards.greenhouse.io/stripe/jobs/1";
    const order: string[] = [];
    const fetcher = vi.fn(async () => { order.push("fetch"); throw new Error("page unavailable"); });
    const resolve = async (_url: string, _options?: { withEvidence: true }) => { order.push("resolve"); return { domain: "stripe.com", evidence: "verified-job-source" as const }; };
    const result = await previewJobLink(url, resolve, fetcher);
    expect(order).toEqual(["resolve", "fetch"]);
    expect(result).toMatchObject({ status: "unreachable", employerConfidence: "verified", companyDomain: "stripe.com", fetched: true });
  });

  // FIRSTVISIT-job-link-company: the preview names whatever company the send would route the link to,
  // so the composer can refuse a link before the resume step instead of at send.
  it("names the company the send routes a hosted board link to, without fetching it", async () => {
    const url = "https://jobs.lever.co/stripe/abc";
    const fetcher = vi.fn(async () => body(url, page(title("Should not be read"))));
    const resolve = async (_url: string, _options?: { withEvidence: true }) => ({ domain: "stripe.com", evidence: "legacy" as const });
    const result = await previewJobLink(url, resolve, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(result).toMatchObject({ employerConfidence: "direct-domain", companyDomain: "stripe.com", fetched: false });
    expect(result.reason).toBe("Company identified from the job link. We have not checked this posting.");
  });

  it("asks which company by name, never by domain, when a hosted link names no one company", async () => {
    const url = "https://job-boards.greenhouse.io/unknownco/jobs/9";
    const result = await previewJobLink(url, async () => undefined, async () => body(url, page(title("Engineer"))));
    expect(result).toMatchObject({ employerConfidence: "ambiguous" });
    expect(result.companyDomain).toBeUndefined();
    expect(result.recoveryAction).toBe("Choose the company that posted it.");
    expect(result.recoveryAction).not.toMatch(/domain/i);
  });

  it("keeps typed direct-domain evidence untrusted after a failed page or DNS read", async () => {
    const resolve = async (_url: string, _options?: { withEvidence: true }) => ({ domain: "unreachable.test", evidence: "direct-domain" as const });
    const result = await previewJobLink("https://careers.unreachable.test/jobs/1", resolve, async () => { throw new Error("dns"); });
    expect(result.employerConfidence).toBe("unreachable");
    expect(result.companyDomain).toBeUndefined();
  });

  it("keeps the existing preview fields and cache key unchanged", async () => {
    const url = "https://careers.roletitle.test/jobs/2";
    const fetcher = vi.fn(async () => body(url, page(title("Analyst"))));
    const first = await previewJobLink(url, async () => "roletitle.test", fetcher);
    const cached = await previewJobLink(url, async () => "roletitle.test", fetcher);
    expect(cached).toBe(first);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(Object.keys(first).sort()).toEqual(["canonicalUrl", "companyDomain", "employerConfidence", "fetched", "reason", "recoveryAction", "roleTitle", "status"].sort());
  });
});

// F1 (PR #1172 review): the body comes from whatever link a visitor pastes
// (any public domain, no sign-in, 12 previews/min/IP, cached per URL so a query
// string defeats the cache), and this runs on the public route whatever
// JOB_LINK_PREFILL_ENABLED says. Three regexes scanned to the end of the body
// from every unclosed tag, so a 512 KB body of repeated opening tags blocked the
// event loop for ~16-17 seconds per request. These cases pin a linear read.
describe("extractRoleTitle is linear on hostile bodies (F1)", () => {
  const LIMIT = 512_000;
  const hostile = (fragment: string) => fragment.repeat(Math.ceil(LIMIT / fragment.length)).slice(0, LIMIT);
  const elapsed = (html: string) => {
    const start = performance.now();
    const result = extractRoleTitle(html);
    return { ms: performance.now() - start, result };
  };
  // 1,000 ms is far above a linear scan of 512 KB (single-digit ms) and far
  // below the 16,175 ms / 17,076 ms measured on the reviewed head.
  const BOUND = 1_000;

  it("returns promptly when every <title> is unclosed", () => {
    const { ms } = elapsed(hostile("<title>"));
    expect(ms).toBeLessThan(BOUND);
  });

  it("returns promptly when every <meta is unclosed", () => {
    const { ms } = elapsed(hostile("<meta "));
    expect(ms).toBeLessThan(BOUND);
  });

  it("returns promptly when every JSON-LD <script> is unclosed", () => {
    const { ms } = elapsed(hostile('<script type="application/ld+json">'));
    expect(ms).toBeLessThan(BOUND);
  });

  it("still finds a JSON-LD JobPosting that sits after a large body, not only in the head", () => {
    const padding = `<div>${"x".repeat(200)}</div>`.repeat(2_000);
    const html = `<!doctype html><html><head>${og("Staff Engineer at Acme")}</head><body>${padding}<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Late Posting" })}</script></body></html>`;
    // Documented precedence is JSON-LD > og:title > <title>, so the late posting wins.
    expect(extractRoleTitle(html)).toBe("Late Posting");
  });
});

describe("extractRoleTitle metadata scanner regressions", () => {
  it("bounds metadata attribute work before falling back to the document title", () => {
    const html = page(`<meta ${"x".repeat(64_000)}>${title("Fallback role")}`);
    const start = performance.now();
    expect(extractRoleTitle(html)).toBe("Fallback role");
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it.each([
    ["title", "meta", "script"],
    ["TITLE", "META", "SCRIPT"],
    ["TiTlE", "MeTa", "ScRiPt"],
  ])("preserves %s/%s/%s tag case and title precedence", (titleTag, metaTag, scriptTag) => {
    const documentTitle = `<${titleTag}>Document Engineer</${titleTag}>`;
    const metadata = `<${metaTag} PROPERTY='og:title' CONTENT='Metadata Engineer'>`;
    const posting = `<${scriptTag} TYPE="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Posting Engineer" })}</${scriptTag}>`;
    expect(extractRoleTitle(page(documentTitle))).toBe("Document Engineer");
    expect(extractRoleTitle(page(metadata + documentTitle))).toBe("Metadata Engineer");
    expect(extractRoleTitle(page(posting + metadata + documentTitle))).toBe("Posting Engineer");
  });

  it("reads quoted and unquoted metadata values after attributes without values", () => {
    expect(extractRoleTitle(page('<meta disabled property=og:title content="Design &amp; Research">'))).toBe("Design & Research");
    expect(extractRoleTitle(page("<meta disabled name='og:title' content=Engineer>"))).toBe("Engineer");
  });
});

describe("ASK-careers-page-role-title: a page title is a role title only from a job posting", () => {
  const careerTitle = "Stripe Careers | Shape the Future of the Global Economy";
  const boardTitle = "Robinhood is hiring! Join our team and help us democratize finance for all.";

  it("names one job posting only for a job id path segment or a job id query parameter", () => {
    expect(isJobPostingUrl("https://boards.greenhouse.io/robinhood/jobs/999999999")).toBe(true);
    expect(isJobPostingUrl("https://boards.greenhouse.io/robinhood")).toBe(false);
    expect(isJobPostingUrl("https://stripe.com/careers")).toBe(false);
    expect(isJobPostingUrl("https://stripe.com/jobs/2")).toBe(true);
    expect(isJobPostingUrl("https://stripe.com/jobs/search?gh_jid=8447237")).toBe(true);
    expect(isJobPostingUrl("https://stripe.com/careers/7200090e-a3fe-49f4-8e02-f2df58d46d1a")).toBe(true);
    expect(isJobPostingUrl("https://careers.microsoft.com/v2/global/en/home.html")).toBe(false);
    expect(isJobPostingUrl("not a url")).toBe(false);
  });

  it("rejects a careers page or board page title and keeps a JSON-LD JobPosting title", () => {
    expect(extractRoleTitle(page(title(careerTitle)), undefined, { jobPostingUrl: false })).toBeUndefined();
    expect(extractRoleTitle(page(og(boardTitle)), undefined, { jobPostingUrl: false })).toBeUndefined();
    const posting = page(ld({ "@context": "https://schema.org", "@type": "JobPosting", title: "Senior Designer" }) + title(careerTitle));
    expect(extractRoleTitle(posting, undefined, { jobPostingUrl: false })).toBe("Senior Designer");
    expect(extractRoleTitle(page(title("Analyst")), undefined, { jobPostingUrl: true })).toBe("Analyst");
  });

  it("rejects a careers/board page phrase even when the URL carries a job id", () => {
    expect(extractRoleTitle(page(title(boardTitle)), undefined, { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("Acme Careers")), undefined, { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("Open roles at Acme")), undefined, { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("Microsoft Careers Stage")), undefined, { jobPostingUrl: true })).toBeUndefined();
  });

  it("previews a careers page without calling its slogan the role title", async () => {
    const url = "https://stripe.com/careers";
    const fetcher = vi.fn(async () => body(url, page(og(careerTitle) + title(careerTitle))));
    const result = await previewJobLink(url, async () => "stripe.com", fetcher);
    expect(result.roleTitle).toBeUndefined();
    expect(result).toMatchObject({ status: "fresh", fetched: true, canonicalUrl: url, employerConfidence: "ambiguous" });
    expect(result.companyDomain).toBeUndefined();
    expect(result.reason).toBe("This link is a jobs list, not one job posting.");
  });

  it("previews a board page and a dead job link redirected to the board without a slogan title", async () => {
    const board = "https://boards.greenhouse.io/robinhood";
    const boardResult = await previewJobLink(board, async () => "robinhood.com", async () => body(board, page(og(boardTitle) + title(boardTitle))));
    expect(boardResult.roleTitle).toBeUndefined();
    expect(boardResult).toMatchObject({ fetched: true, status: "fresh" });
    const dead = "https://boards.greenhouse.io/robinhood/jobs/999999999";
    const deadResult = await previewJobLink(dead, async () => "robinhood.com", async () => body("https://careers.robinhood.com/", page(og(boardTitle) + title("Home"))));
    expect(deadResult.roleTitle).toBeUndefined();
    expect(deadResult.canonicalUrl).toBe(dead);
  });

  it("still takes a job title from a JSON-LD posting, a /jobs/2 URL and a gh_jid URL", async () => {
    const ldResult = await previewJobLink("https://stripe.com/careers", async () => "stripe.com", async () => body("https://stripe.com/careers",
      page(ld({ "@type": "JobPosting", title: "Senior Designer" }) + title(careerTitle))));
    expect(ldResult.roleTitle).toBe("Senior Designer");
    const direct = await previewJobLink("https://careers.roletitle.test/jobs/2", async () => "roletitle.test", async () => body("https://careers.roletitle.test/jobs/2", page(title("Analyst"))));
    expect(direct.roleTitle).toBe("Analyst");
    const gh = "https://stripe.com/jobs/search?gh_jid=8447237";
    const ghResult = await previewJobLink(gh, async () => "stripe.com", async () => body(gh, page(title("People Support Associate"))));
    expect(ghResult.roleTitle).toBe("People Support Associate");
  });
});

describe("ASK-role-title-slogan: a job posting's page title is never a slogan or a generic word", () => {
  it("rejects a slogan page title even from a job-posting URL", () => {
    expect(extractRoleTitle(page(title("We're hiring | Harness")), "Harness", { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(og("We're hiring | Harness")), "Harness", { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("We’re hiring | Harness")), "Harness", { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("We are hiring | Harness")), "Harness", { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("Now hiring | Acme")), "Acme", { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("Hiring now | Acme")), "Acme", { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("Start your career at Acme")), "Acme", { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("Find your next role at Acme")), "Acme", { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("Job opportunities at Acme")), "Acme", { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(title("Apply now | Acme")), "Acme", { jobPostingUrl: true })).toBeUndefined();
  });

  it("rejects a generic page title even from a job-posting URL", () => {
    expect(extractRoleTitle(page(title("Positions")), "JFrog", { jobPostingUrl: true })).toBeUndefined();
    expect(extractRoleTitle(page(og("Positions")), "JFrog", { jobPostingUrl: true })).toBeUndefined();
    for (const generic of ["Openings", "Vacancies", "Jobs", "Careers", "Home", "Stage", "Search", "Results", "Job search", "Job board", "Apply", "Application"]) {
      expect(extractRoleTitle(page(title(generic)), undefined, { jobPostingUrl: true })).toBeUndefined();
    }
  });

  it("trims a site-name or slogan suffix after a real role title", () => {
    expect(extractRoleTitle(page(title("Junior Manager Operational Planning (m/f/d) | Lead Your Journey - with Flix.")), undefined, { jobPostingUrl: true }))
      .toBe("Junior Manager Operational Planning (m/f/d)");
    expect(extractRoleTitle(page(title("Staff Product Manager | Harness")), "Harness", { jobPostingUrl: true })).toBe("Staff Product Manager");
  });

  it("keeps a JSON-LD JobPosting title even when the page title is a slogan", () => {
    const html = page(ld({ "@type": "JobPosting", title: "Staff Product Manager – Runtime Protection" }) + title("We're hiring | Harness"));
    expect(extractRoleTitle(html, "Harness", { jobPostingUrl: true })).toBe("Staff Product Manager – Runtime Protection");
  });

  it("keeps the existing accepted role titles", () => {
    for (const role of ["Analyst", "People Support Associate", "Staff Engineer at Acme", "Product Manager - Acme", "Senior Designer"]) {
      expect(extractRoleTitle(page(title(role)), undefined, { jobPostingUrl: true })).toBe(role);
    }
  });

  it("previews the three live job links without a slogan roleTitle", async () => {
    const harness = "https://www.harness.io/company/jobs/apply?gh_jid=5324184007&gh_jid=5324184007";
    const harnessResult = await previewJobLink(harness, async () => "harness.io", async () => body(harness, page(title("We're hiring | Harness"))));
    expect(harnessResult.roleTitle).toBeUndefined();
    expect(harnessResult).toMatchObject({ status: "fresh", fetched: true, companyDomain: "harness.io" });

    const jfrog = "https://join.jfrog.com/job/?job=8506015&gh_jid=8506015";
    const jfrogResult = await previewJobLink(jfrog, async () => "jfrog.com", async () => body(jfrog, page(title("Positions"))));
    expect(jfrogResult.roleTitle).toBeUndefined();
    expect(jfrogResult).toMatchObject({ status: "fresh", fetched: true, companyDomain: "jfrog.com" });

    const flix = "https://flix.careers/job/8970602002?gh_jid=8970602002";
    const flixResult = await previewJobLink(flix, async () => "flix.careers", async () => body(flix, page(title("Junior Manager Operational Planning (m/f/d) | Lead Your Journey - with Flix."))));
    expect(flixResult.roleTitle).toBe("Junior Manager Operational Planning (m/f/d)");
    expect(flixResult).toMatchObject({ status: "fresh", fetched: true, companyDomain: "flix.careers" });
  });
});
