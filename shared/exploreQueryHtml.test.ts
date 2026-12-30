// AGENT-READ-explore-query (D-443, D-1392): the /explore?q= answer as escaped plain HTML for crawlers, agents
// and LLMs that do not run JavaScript. The facts come only from the public /api/search answer.
import { describe, expect, it } from "vitest";
import type { SearchResponse } from "./search";
import { exploreQueryAnswerMarkup, exploreQueryText, injectExploreQueryAnswer } from "./exploreQueryHtml";

const PAGE = `<!doctype html><html><head><title>Find a referral — skipwait.me</title><meta name="description" content="Ask a verified employee for a referral. Search a job title, a company or paste a job link; your name and resume stay private until they accept." /><link rel="canonical" href="https://skipwait.me/explore" /></head><body><div id="root"><main data-skipwait-snapshot="explore"><h1>Get referred.</h1><p>Ask a verified employee. Your name and resume stay private until they accept.</p><ul><li><a href="/explore/sigmoid">Sigmoid</a> — A company.</li></ul><h2>Work at one of these companies?</h2><p>Open another door.</p></main></div></body></html>`;

const stripeAnswer: SearchResponse = {
  kind: "company-name",
  query: "stripe",
  companies: [{
    slug: "stripe",
    name: "Stripe",
    initials: "S",
    industry: "Financial infrastructure",
    location: "Global",
    functions: ["Engineering", "Product"],
    blurb: "Find a warmer path into Stripe through verified employees.",
    domains: ["stripe.com"],
    referrerPresence: "none",
  }],
  discovered: [],
  jobLink: null,
  jobs: [],
  catalogState: "ok",
} as SearchResponse;

const designerAnswer: SearchResponse = {
  kind: "job-title",
  query: "designer",
  companies: [],
  discovered: [],
  jobLink: null,
  catalogState: "ok",
  jobs: [
    { id: 1, companySlug: "chariot", companyName: "Chariot", title: "Designer", locations: ["Remote"], applyUrl: "https://jobs.ashbyhq.com/chariot/1", publishedAt: null, level: 4, referrerPresence: "none" },
    { id: 2, companySlug: "deliveroo", companyName: "Deliveroo", title: "Product Designer", locations: ["London"], applyUrl: "https://job-boards.greenhouse.io/deliveroo/jobs/2", publishedAt: null, level: 5, referrerPresence: "none" },
  ],
} as SearchResponse;

describe("exploreQueryText (D-1392)", () => {
  it("trims a query and refuses empty or over-long text", () => {
    expect(exploreQueryText("  stripe  ")).toBe("stripe");
    expect(exploreQueryText("")).toBeNull();
    expect(exploreQueryText("   ")).toBeNull();
    expect(exploreQueryText(null)).toBeNull();
    expect(exploreQueryText("x".repeat(200))).toBe("x".repeat(200));
    expect(exploreQueryText("x".repeat(201))).toBeNull();
  });
});

describe("exploreQueryAnswerMarkup (D-443, D-1392)", () => {
  it("renders the company answer with its facts and /explore/<slug> link", () => {
    const markup = exploreQueryAnswerMarkup(stripeAnswer);
    expect(markup).not.toBeNull();
    expect(markup).toContain('<a href="/explore/stripe">Stripe</a>');
    expect(markup).toContain("Find a warmer path into Stripe through verified employees.");
    expect(markup).toContain("Financial infrastructure");
    expect(markup).toContain("Global");
    expect(markup).toContain("Engineering");
    expect(markup).toContain("Product");
    expect(markup).toContain('data-testid="explore-query-answer"');
  });

  it("renders top role results with their company links and a /jobs?q= link", () => {
    const markup = exploreQueryAnswerMarkup(designerAnswer);
    expect(markup).not.toBeNull();
    expect(markup).toContain('<a href="/explore/chariot">Designer at Chariot</a>');
    expect(markup).toContain('<a href="/explore/deliveroo">Product Designer at Deliveroo</a>');
    expect(markup).toContain('href="/jobs?q=designer"');
  });

  it("escapes query and API text before it reaches the page", () => {
    const evil: SearchResponse = {
      ...stripeAnswer,
      query: '<script>alert("x")</script>',
      companies: [{ ...stripeAnswer.companies[0]!, name: "R&D <Labs> \"Q\"", blurb: "a & b", industry: "<b>", location: "x'y", functions: ["Eng & <Ops>"] }],
    } as SearchResponse;
    const markup = exploreQueryAnswerMarkup(evil);
    expect(markup).not.toBeNull();
    expect(markup).not.toContain("<script>");
    expect(markup).not.toContain("<Labs>");
    expect(markup).toContain("&lt;script&gt;");
    expect(markup).toContain("R&amp;D &lt;Labs&gt; &quot;Q&quot;");
    expect(markup).toContain("Eng &amp; &lt;Ops&gt;");
    expect(markup).toContain("x&#39;y");
  });

  it("returns null for an answer shape it does not render", () => {
    expect(exploreQueryAnswerMarkup({ ...stripeAnswer, companies: [] } as SearchResponse)).toBeNull();
    expect(exploreQueryAnswerMarkup({ ...designerAnswer, jobs: [] } as SearchResponse)).toBeNull();
    expect(exploreQueryAnswerMarkup({ kind: "job-link", query: "https://x.test/jobs/1", companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" } as SearchResponse)).toBeNull();
  });
});

describe("injectExploreQueryAnswer (D-443, D-1392)", () => {
  it("injects the answer into the explore snapshot and names the title and description", () => {
    const html = injectExploreQueryAnswer(PAGE, stripeAnswer, "stripe");
    expect(html).not.toBeNull();
    const injected = html ?? "";
    expect(injected).toContain("Stripe");
    expect(injected).toContain('href="/explore/stripe"');
    expect(injected).toContain("<title>Stripe referrals — skipwait.me</title>");
    expect(injected).toMatch(/<meta name="description" content="[^"]*stripe[^"]*"/i);
    expect(injected).toContain('<link rel="canonical" href="https://skipwait.me/explore" />');
    expect(injected.indexOf('data-testid="explore-query-answer"')).toBeGreaterThan(injected.indexOf("</ul>"));
    expect(injected.indexOf('data-testid="explore-query-answer"')).toBeLessThan(injected.indexOf("</main>"));
  });

  it("names a job-title query in the title and links to /jobs?q=", () => {
    const injected = injectExploreQueryAnswer(PAGE, designerAnswer, "designer");
    expect(injected).not.toBeNull();
    expect(injected).toContain("<title>designer jobs — skipwait.me</title>");
    expect(injected).toContain('href="/jobs?q=designer"');
    expect(injected).toContain('href="/explore/chariot"');
  });

  it("escapes the query in the title and description", () => {
    const evilQuery = 'designer <script>&"';
    const injected = injectExploreQueryAnswer(PAGE, { ...designerAnswer, query: evilQuery } as SearchResponse, evilQuery);
    expect(injected).not.toBeNull();
    expect(injected).not.toContain("<script>");
    expect(injected).toContain("&lt;script&gt;");
    expect(injected).toContain("&amp;");
  });

  it("returns null when the snapshot anchor is missing or the answer is unrecognised", () => {
    expect(injectExploreQueryAnswer("<main><h1>Not explore</h1></main>", stripeAnswer, "stripe")).toBeNull();
    expect(injectExploreQueryAnswer(PAGE, { ...stripeAnswer, companies: [] } as SearchResponse, "stripe")).toBeNull();
  });
});
