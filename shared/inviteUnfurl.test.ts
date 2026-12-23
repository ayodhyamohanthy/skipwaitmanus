import { describe, expect, it } from "vitest";
import {
  INVITE_UNFURL_ENABLED,
  inviteUnfurlRequestSchema,
  inviteUnfurlResponseSchema,
  renderInviteUnfurlHtml,
} from "./inviteUnfurl";

const token = "a".repeat(43);
const company = { slug: "example", name: "Example & Co" };
const shell = `<!doctype html><html><head><title>Home</title>
<meta name="description" content="Old description"><meta property="og:title" content="Home">
<meta property="og:description" content="Old description"><meta property="og:url" content="https://skipwait.me/">
<meta name="twitter:title" content="Home"><meta name="twitter:description" content="Old description">
<link rel="canonical" href="https://skipwait.me/"><meta name="robots" content="index, follow">
</head><body><div id="root"></div><script src="/app.js"></script></body></html>`;

describe("invite unfurl contract", () => {
  it("is enabled after the D-475 release (false is the rollback)", () => expect(INVITE_UNFURL_ENABLED).toBe(true));

  it.each([
    { kind: "refer", companySlug: "example", vanityAlias: "helpful-person" },
    { kind: "fast", linkCode: "a".repeat(32) },
    { kind: "invite", token },
    { kind: "share", token: "b".repeat(32) },
  ])("accepts a bounded public link descriptor", input => {
    expect(inviteUnfurlRequestSchema.parse(input)).toEqual(input);
  });

  it.each([
    { kind: "refer", companySlug: "../example", vanityAlias: "helper" },
    { kind: "refer", companySlug: "example", vanityAlias: "admin" },
    { kind: "fast", linkCode: "https://example.test/secret" },
    { kind: "fast", linkCode: "a".repeat(65) },
    { kind: "invite", token: "short" },
    { kind: "share", token: "short" },
    { kind: "share", token: "b".repeat(65) },
    { kind: "invite", token, viewerUserId: 1 },
    { kind: "refer", companySlug: "example", vanityAlias: "helper", email: "private@example.test" },
  ])("refuses malformed descriptors or private fields", input => {
    expect(inviteUnfurlRequestSchema.safeParse(input).success).toBe(false);
  });

  it("permits only a public company or a neutral unavailable answer", () => {
    expect(inviteUnfurlResponseSchema.parse({ available: true, company })).toEqual({ available: true, company });
    expect(inviteUnfurlResponseSchema.parse({ available: false, company: null })).toEqual({ available: false, company: null });
    for (const input of [
      { available: true, company: null },
      { available: false, company },
      { available: true, company: { ...company, domain: "private.example" } },
      { available: true, company, screenName: "private-name" },
      { available: true, company, token },
    ]) expect(inviteUnfurlResponseSchema.safeParse(input).success).toBe(false);
  });
});

describe("invite preview HTML", () => {
  it("replaces stale metadata, escapes names, and preserves the app", () => {
    const html = renderInviteUnfurlHtml(shell, { kind: "refer", companySlug: "example", vanityAlias: "helper" }, { available: true, company });
    expect(html).toContain("Request a referral at Example &amp; Co");
    expect(html).toContain('content="noindex, nofollow, noarchive"');
    expect(html).toContain('content="https://skipwait.me/refer/example/helper"');
    expect(html).not.toContain("Old description");
    expect(html?.match(/<title>/g)).toHaveLength(1);
    expect(html?.match(/property="og:title"/g)).toHaveLength(1);
    expect(html).toContain('<div id="root"></div><script src="/app.js"></script>');
  });

  it("has company-specific invite copy without private request details", () => {
    const html = renderInviteUnfurlHtml(shell, { kind: "invite", token }, { available: true, company });
    expect(html).toContain("Review a referral request at Example &amp; Co");
    expect(html).not.toContain("Old description");
    expect(html).not.toContain("accepted this request");
  });

  it("names the company a share card was accepted at, without a person, role or note (#97)", () => {
    const html = renderInviteUnfurlHtml(shell, { kind: "share", token: "b".repeat(32) }, { available: true, company: { name: "Example & Co" } });
    expect(html).toContain("<title>Referral accepted at Example &amp; Co — skipwait.me</title>");
    expect(html).toContain('property="og:title" content="Referral accepted at Example &amp; Co — skipwait.me"');
    expect(html).toContain('content="https://skipwait.me/share-card/' + "b".repeat(32) + '"');
    expect(html).toContain("Shared voluntarily. No hiring outcome is implied.");
    expect(html).not.toContain("Old description");
  });

  it("uses the same neutral preview for every unavailable link", () => {
    for (const input of [{ kind: "invite" as const, token }, { kind: "fast" as const, linkCode: "missing" }]) {
      const html = renderInviteUnfurlHtml(shell, input, { available: false, company: null });
      expect(html).toContain("Private referral link");
      expect(html).not.toContain("expired");
      expect(html).not.toContain("revoked");
    }
  });

  it("cannot inject markup through a stored company name", () => {
    const html = renderInviteUnfurlHtml(shell, { kind: "fast", linkCode: "code" }, {
      available: true, company: { slug: "example", name: '\"><script>alert(1)</script>' },
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("refuses an unexpected shell or an overbroad response", () => {
    expect(renderInviteUnfurlHtml("<html>not a shell</html>", { kind: "fast", linkCode: "code" }, { available: true, company })).toBeNull();
    const overbroad = { available: true as const, company, secret: "never-render-this" };
    expect(renderInviteUnfurlHtml(shell, { kind: "fast", linkCode: "code" }, overbroad)).toBeNull();
  });
});
