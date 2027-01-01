// AGENT-READ-public-profile-drive-html (D-443, D-153, D-437, D-434): what a plain fetch of /drive/<slug> reads.
import { describe, expect, it } from "vitest";
import { publicReferralDriveSchema } from "./referralDrives";
import {
  formatDriveDate,
  referralDriveDescription,
  referralDriveJsonLd,
  referralDriveMarkup,
  referralDriveTitle,
  renderReferralDrivePage,
} from "./referralDriveHtml";

const SHELL = `<!doctype html><html><head><title>Request a job referral — skipwait.me</title><meta name="description" content="home" /><link rel="canonical" href="https://skipwait.me/" /><meta property="og:title" content="home" /><meta property="og:description" content="home" /><meta property="og:url" content="https://skipwait.me/" /><meta name="twitter:title" content="home" /><meta name="twitter:description" content="home" /></head><body><div id="root"></div></body></html>`;

const SLUG = "Drive_Slug-1234567890abc";
const PUBLISHED = "2027-01-01T00:00:00.000Z";
const EXPIRES = "2027-01-31T00:00:00.000Z";

const drive = (over: Record<string, unknown> = {}) => publicReferralDriveSchema.parse({
  slug: SLUG,
  companyDomain: "acme.com",
  companyName: "Acme",
  companyInitials: "A",
  employeeVerified: true,
  title: "Design and engineering roles at Acme",
  teamSummary: "We are hiring across product and platform teams.",
  roles: [
    { id: 1, position: 1, title: "Senior Product Designer", provenance: "career_portal_confirmed", roleUrl: "https://jobs.ashbyhq.com/acme/123" },
    { id: 2, position: 2, title: "Platform Engineer", provenance: "employee_shared", roleUrl: null },
  ],
  createdAt: PUBLISHED,
  publishedAt: PUBLISHED,
  expiresAt: EXPIRES,
  ...over,
});

function ldOf(html: string): Array<Record<string, unknown>> {
  const match = html.match(/<script type="application\/ld\+json" data-skipwait-jsonld="prerender">([\s\S]*?)<\/script>/);
  if (!match) throw new Error("JSON-LD block missing");
  return JSON.parse(match[1] ?? "null") as Array<Record<string, unknown>>;
}

describe("renderReferralDrivePage", () => {
  it("puts the drive's own facts, roles and own head in the HTML", () => {
    const html = renderReferralDrivePage(SHELL, drive());
    expect(html).not.toBeNull();
    const page = html ?? "";
    expect(page).toContain("<title>Referral drive at Acme — skipwait.me</title>");
    expect(page).toContain('<meta name="description" content="');
    expect(page).toContain(`<link rel="canonical" href="https://skipwait.me/drive/${SLUG}" />`);
    expect(page).toContain(`<meta property="og:url" content="https://skipwait.me/drive/${SLUG}" />`);
    expect(page).toContain("Acme");
    expect(page).toContain("Verified employee at Acme");
    expect(page).toContain("Design and engineering roles at Acme");
    expect(page).toContain("We are hiring across product and platform teams.");
    expect(page).toContain("Published Jan 1, 2027");
    expect(page).toContain("Open for referrals until Jan 31, 2027");
    expect(page).toContain("2 open roles");
    expect(page).toContain("Senior Product Designer");
    expect(page).toContain("Career page");
    expect(page).toContain("Platform Engineer");
    expect(page).toContain("Shared by an employee");
    expect(page).toContain('href="/ask?jobUrl=https%3A%2F%2Fjobs.ashbyhq.com%2Facme%2F123"');
    expect(page).toContain("not an employer endorsement");
    expect(page).not.toContain('content="home"');
    expect(page).toContain('data-skipwait-snapshot="referral-drive"');
  });

  it("links only the roles that carry a public role link", () => {
    const html = renderReferralDrivePage(SHELL, drive({
      roles: [{ id: 1, position: 1, title: "Platform Engineer", provenance: "employee_shared", roleUrl: null }],
    }));
    expect(html).not.toBeNull();
    const page = html ?? "";
    expect(page).toContain("1 open role");
    expect(page).toContain("Platform Engineer");
    expect(page).not.toContain("/ask?jobUrl=");
  });

  it("emits matching WebPage/Organization/ItemList JSON-LD and only the public facts", () => {
    const html = renderReferralDrivePage(SHELL, drive());
    expect(html).not.toBeNull();
    const page = html ?? "";
    expect(page).not.toContain("never@example.test");
    expect(page).not.toContain("actorId");
    const ld = ldOf(page);
    expect(ld.map(node => node["@type"])).toEqual(["WebPage", "Organization", "ItemList"]);
    expect(ld[0]).toMatchObject({
      url: `https://skipwait.me/drive/${SLUG}`,
      name: referralDriveTitle(drive()),
      description: referralDriveDescription(drive()),
      datePublished: PUBLISHED,
      expires: EXPIRES,
    });
    expect(ld[1]).toMatchObject({ name: "Acme", url: "https://acme.com" });
    expect(ld[2]).toMatchObject({
      numberOfItems: 2,
      itemListElement: [
        { position: 1, name: "Senior Product Designer", url: "https://jobs.ashbyhq.com/acme/123" },
        { position: 2, name: "Platform Engineer" },
      ],
    });
  });

  it("escapes every printed value and cannot be broken out of, including $ patterns and </script>", () => {
    const hostile = `A<b>"&'$&$1</script>`;
    const html = renderReferralDrivePage(SHELL, drive({
      companyName: hostile,
      title: "<img src=x onerror=alert(1)>",
      teamSummary: `Line <script>alert(1)</script> & more`,
      roles: [{ id: 1, position: 1, title: `R&D <role>`, provenance: "employee_shared", roleUrl: null }],
    }));
    expect(html).not.toBeNull();
    const page = html ?? "";
    expect(page).not.toContain("<img src=x");
    expect(page).not.toContain("<script>alert(1)");
    expect(page).not.toContain("<role>");
    expect(page).toContain("A&lt;b&gt;&quot;&amp;&#39;$&amp;$1&lt;/script&gt;");
    expect(page).toContain("R&amp;D &lt;role&gt;");
    expect(page.match(/<\/script>/g)).toHaveLength(1);
    expect(ldOf(page)[0]).toBeTruthy();
  });

  it("returns null for a shell that is not the empty template or an invalid drive", () => {
    expect(renderReferralDrivePage(SHELL.replace('<div id="root"></div>', '<div id="root"><main>landing</main></div>'), drive())).toBeNull();
    expect(renderReferralDrivePage("<html></html>", drive())).toBeNull();
    expect(renderReferralDrivePage(SHELL, { slug: SLUG, title: "Missing facts" })).toBeNull();
    expect(renderReferralDrivePage(SHELL, { ...drive(), roles: [] })).toBeNull();
    expect(renderReferralDrivePage(SHELL, { ...drive(), actorId: 42, email: "never@example.test" })).toBeNull();
  });

  it("formats dates in UTC like the page does", () => {
    expect(formatDriveDate(PUBLISHED)).toBe("Jan 1, 2027");
    expect(formatDriveDate(EXPIRES)).toBe("Jan 31, 2027");
    expect(formatDriveDate("not-a-date")).toBe("");
  });

  it("exposes pure markup and JSON-LD helpers consistent with the renderer", () => {
    const parsed = drive();
    expect(referralDriveMarkup(parsed)).toContain("Verified employee at Acme");
    expect(referralDriveTitle(parsed)).toBe("Referral drive at Acme");
    expect(referralDriveDescription(parsed)).toContain("Acme");
    expect(referralDriveJsonLd(parsed)).toHaveLength(3);
  });
});
