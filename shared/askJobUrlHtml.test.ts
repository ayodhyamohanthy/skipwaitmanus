import { describe, expect, it } from "vitest";
import { askJobUrlAnswerMarkup, askJobUrlHead, injectAskJobUrlAnswer, type AskJobUrlPreview } from "./askJobUrlHtml";

const LINK = "https://stripe.com/jobs/search?gh_jid=8486682";
const fresh: AskJobUrlPreview = {
  canonicalUrl: LINK,
  status: "fresh",
  employerConfidence: "verified",
  companyDomain: "stripe.com",
  companyName: "Stripe",
  roleTitle: "Program Manager, Strategic Support",
  fetched: false,
  catalogListed: true,
  reason: "This role is listed in our job catalog.",
  recoveryAction: "Continue to your resume.",
};
const PAGE = `<!doctype html><html><head><title>Ask for a referral — skipwait.me</title>
    <meta name="description" content="Ask a verified employee for a referral. Your name and resume stay private until one accepts." />
    <link rel="canonical" href="https://skipwait.me/ask" />
    <meta name="robots" content="noindex, follow" /></head><body><main data-skipwait-snapshot="ask"><h1>Get referred.</h1><p>Ask a verified employee for a referral. Your name and resume stay private until one accepts.</p></main></body></html>`;

describe("askJobUrlAnswerMarkup (AGENT-READ-ask-joburl-html)", () => {
  it("renders a fresh preview with the role, company, posting link, reason and sign-in next step", () => {
    const markup = askJobUrlAnswerMarkup(fresh, LINK);
    expect(markup).not.toBeNull();
    expect(markup).toContain('<section data-testid="ask-job-url-answer" aria-label="Job link">');
    expect(markup).toContain("<h2>From the posting: Program Manager, Strategic Support at Stripe</h2>");
    expect(markup).toContain(`<a href="${LINK}" rel="nofollow noopener">`);
    expect(markup).toContain("This role is listed in our job catalog.");
    expect(markup).toContain('<a href="/sign-in">');
  });

  it("renders a role at the company when the preview has no role title", () => {
    const markup = askJobUrlAnswerMarkup({ ...fresh, roleTitle: undefined }, LINK);
    expect(markup).not.toBeNull();
    expect(markup).toContain("<h2>From the posting: a role at Stripe</h2>");
  });

  it("escapes every preview and link value before it reaches the page", () => {
    const evil: AskJobUrlPreview = {
      ...fresh,
      roleTitle: `<script>alert("role")</script>`,
      companyName: "Ben & Jerry's <b>",
      canonicalUrl: `https://example.com/jobs?x=1&y="2"`,
      reason: `<img src=x onerror='x'> & more`,
    };
    const markup = askJobUrlAnswerMarkup(evil, `https://example.com/jobs?x=1&y="2"`);
    expect(markup).not.toBeNull();
    expect(markup).not.toContain("<script>");
    expect(markup).not.toContain("<img");
    expect(markup).toContain("&lt;script&gt;alert(&quot;role&quot;)&lt;/script&gt;");
    expect(markup).toContain("Ben &amp; Jerry&#39;s &lt;b&gt;");
    expect(markup).toContain("https://example.com/jobs?x=1&amp;y=&quot;2&quot;");
    expect(markup).toContain("&lt;img src=x onerror=&#39;x&#39;&gt; &amp; more");
  });

  it("renders a catalog-listed unreachable preview with the catalog note, its own reason and the still-send sentence", () => {
    const closed: AskJobUrlPreview = { ...fresh, status: "unreachable", reason: "This role is no longer listed." };
    const markup = askJobUrlAnswerMarkup(closed, LINK);
    expect(markup).not.toBeNull();
    expect(markup).toContain("<h2>From the posting: Program Manager, Strategic Support at Stripe</h2>");
    expect(markup).toContain("SkipWait job catalog");
    expect(markup).toContain("This role is no longer listed.");
    expect(markup).toMatch(/still send/i);
    expect(markup).toContain('<a href="/sign-in">');
  });

  it.each([
    ["unreachable and not catalog-listed", { ...fresh, status: "unreachable", catalogListed: false }],
    ["ambiguous employer confidence", { ...fresh, employerConfidence: "ambiguous" }],
    ["unreachable employer confidence", { ...fresh, employerConfidence: "unreachable" }],
    ["no company domain", { ...fresh, companyDomain: undefined }],
    ["a direct-domain preview without a company domain", { ...fresh, employerConfidence: "direct-domain", companyDomain: undefined }],
    ["an unknown shape", { unexpected: true }],
  ])("returns null for %s", (_label, preview) => {
    expect(askJobUrlAnswerMarkup(preview as never, LINK)).toBeNull();
    expect(askJobUrlHead(preview as never, LINK)).toBeNull();
  });

  it("accepts a direct-domain preview with a company domain", () => {
    const markup = askJobUrlAnswerMarkup({ ...fresh, employerConfidence: "direct-domain", companyDomain: "careers.stripe.com" }, LINK);
    expect(markup).not.toBeNull();
    expect(markup).toContain("<h2>From the posting: Program Manager, Strategic Support at Stripe</h2>");
  });

  it("builds the title and description naming the role and company", () => {
    const head = askJobUrlHead(fresh, LINK);
    expect(head).not.toBeNull();
    expect(head?.title).toBe("Program Manager, Strategic Support at Stripe — ask for a referral — skipwait.me");
    expect(head?.description).toContain("Program Manager, Strategic Support");
    expect(head?.description).toContain("Stripe");
    const noRole = askJobUrlHead({ ...fresh, roleTitle: undefined }, LINK);
    expect(noRole?.title).toBe("a role at Stripe — ask for a referral — skipwait.me");
    expect(noRole?.description).toContain("Stripe");
  });
});

describe("injectAskJobUrlAnswer (AGENT-READ-ask-joburl-html)", () => {
  it("replaces the ask snapshot inner markup and head, keeping canonical and robots", () => {
    const html = injectAskJobUrlAnswer(PAGE, fresh, LINK);
    expect(html).not.toBeNull();
    expect(html).toContain('<main data-skipwait-snapshot="ask"><section data-testid="ask-job-url-answer"');
    expect(html).not.toContain("<h1>Get referred.</h1>");
    expect(html).toContain("<title>Program Manager, Strategic Support at Stripe — ask for a referral — skipwait.me</title>");
    expect(html).toMatch(/<meta name="description" content="[^"]*Program Manager, Strategic Support[^"]*Stripe[^"]*"/);
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/ask" />');
    expect(html).toContain('<meta name="robots" content="noindex, follow" />');
  });

  it("returns null when the ask snapshot anchor is missing", () => {
    const noAnchor = PAGE.replace('<main data-skipwait-snapshot="ask">', '<main data-skipwait-snapshot="other">');
    expect(injectAskJobUrlAnswer(noAnchor, fresh, LINK)).toBeNull();
  });

  it("returns null for an unusable preview", () => {
    expect(injectAskJobUrlAnswer(PAGE, { ...fresh, status: "unreachable", catalogListed: false }, LINK)).toBeNull();
  });
});
