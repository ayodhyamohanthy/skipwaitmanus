// AGENT-READ-public-profile-drive-html (D-443, D-153, D-437, D-434): what a plain fetch of /p/<handle> reads.
import { describe, expect, it } from "vitest";
import {
  PUBLIC_PROFILE_HANDLE,
  publicProfileJsonLd,
  publicProfileMarkup,
  publicProfilePageDescription,
  publicProfilePageProfileSchema,
  publicProfilePageTitle,
  renderPublicProfilePage,
} from "./publicProfileHtml";

const SHELL = `<!doctype html><html><head><title>Request a job referral — skipwait.me</title><meta name="description" content="home" /><link rel="canonical" href="https://skipwait.me/" /><meta property="og:title" content="home" /><meta property="og:description" content="home" /><meta property="og:url" content="https://skipwait.me/" /><meta name="twitter:title" content="home" /><meta name="twitter:description" content="home" /></head><body><div id="root"></div></body></html>`;

const profile = (over: Record<string, unknown> = {}) => publicProfilePageProfileSchema.parse({
  visible: true,
  visibility: "public",
  isOwner: false,
  displayName: "Asha R.",
  headline: "Product designer",
  location: "Bengaluru",
  openTo: ["Product roles"],
  company: "Acme",
  verifiedWork: { domain: "acme.com", verifiedAt: "2026-12-01T10:00:00.000Z" },
  handle: "asha-r",
  workItems: [
    { id: 1, title: "Portfolio", kind: "project", source: "GitHub", url: "https://github.com/asha/portfolio", pinned: true, visibleOnProfile: true },
  ],
  ...over,
});

function ldOf(html: string): Array<Record<string, unknown>> {
  const match = html.match(/<script type="application\/ld\+json" data-skipwait-jsonld="prerender">([\s\S]*?)<\/script>/);
  if (!match) throw new Error("JSON-LD block missing");
  return JSON.parse(match[1] ?? "null") as Array<Record<string, unknown>>;
}

describe("renderPublicProfilePage", () => {
  it("puts the profile's own facts, work and own head in the HTML", () => {
    const html = renderPublicProfilePage(SHELL, profile());
    expect(html).not.toBeNull();
    const page = html ?? "";
    expect(page).toContain("<title>See Asha R.&#39;s work. — skipwait.me</title>");
    expect(page).toContain('<meta name="description" content="');
    expect(page).toContain('<link rel="canonical" href="https://skipwait.me/p/asha-r" />');
    expect(page).toContain('<meta property="og:url" content="https://skipwait.me/p/asha-r" />');
    expect(page).toContain('<meta property="og:title" content="See Asha R.&#39;s work. — skipwait.me" />');
    expect(page).toContain("See Asha R.&#39;s work.");
    expect(page).toContain("Product designer");
    expect(page).toContain("Acme");
    expect(page).toContain("Bengaluru");
    expect(page).toContain("Verified at acme.com via work email");
    expect(page).toContain("Open to: Product roles");
    expect(page).toContain("<h2>Work</h2>");
    expect(page).toContain("Project · from GitHub · Pinned");
    expect(page).toContain('<a href="https://github.com/asha/portfolio" rel="nofollow noopener">Portfolio</a>');
    expect(page).not.toContain('content="home"');
    expect(page).toContain('data-skipwait-snapshot="public-profile"');
  });

  it("emits matching ProfilePage/Person JSON-LD and never leaks private fields", () => {
    const html = renderPublicProfilePage(SHELL, {
      ...profile(),
      email: "never@example.test",
      privateNote: "never-shown",
      workItems: [
        { id: 1, title: "Portfolio", kind: "project", source: "GitHub", url: "https://github.com/asha/portfolio", pinned: true, visibleOnProfile: true },
        { id: 2, title: "Hidden piece", kind: "article", source: null, url: "https://example.com/hidden", pinned: false, visibleOnProfile: false },
        { id: 3, title: "Script link", kind: "code", source: null, url: "javascript:alert(1)", pinned: false, visibleOnProfile: true },
      ],
    });
    expect(html).not.toBeNull();
    const page = html ?? "";
    expect(page).not.toContain("never@example.test");
    expect(page).not.toContain("never-shown");
    expect(page).not.toContain("Hidden piece");
    expect(page).not.toContain("javascript:alert");
    expect(page).toContain("Script link");
    const ld = ldOf(page);
    expect(ld.map(node => node["@type"])).toEqual(["ProfilePage", "Person"]);
    expect(ld[0]).toMatchObject({ url: "https://skipwait.me/p/asha-r", name: publicProfilePageTitle(profile()) });
    expect(ld[0]?.description).toBe(publicProfilePageDescription(profile()));
    expect(ld[1]).toMatchObject({
      name: "Asha R.",
      description: "Product designer",
      homeLocation: { "@type": "Place", name: "Bengaluru" },
      worksFor: { "@type": "Organization", name: "Acme" },
      sameAs: ["https://github.com/asha/portfolio"],
    });
  });

  it("escapes every printed value and cannot be broken out of, including $ patterns and </script>", () => {
    const hostile = `A<b>"&'$&$1</script>`;
    const html = renderPublicProfilePage(SHELL, profile({
      displayName: hostile,
      headline: "<img src=x onerror=alert(1)>",
      location: `L'<b>`,
      company: "C & Co",
      openTo: ["R&D <lead>"],
      workItems: [{ id: 1, title: `<svg onload=alert(1)>`, kind: "other", source: `x"y`, url: "https://example.com/a?x=1&y=2", pinned: false, visibleOnProfile: true }],
    }));
    expect(html).not.toBeNull();
    const page = html ?? "";
    expect(page).not.toContain("<img src=x");
    expect(page).not.toContain("<svg onload");
    expect(page).not.toContain("<b>");
    expect(page).toContain("A&lt;b&gt;&quot;&amp;&#39;$&amp;$1&lt;/script&gt;");
    expect(page).toContain("R&amp;D &lt;lead&gt;");
    expect(page.match(/<\/script>/g)).toHaveLength(1);
    expect(ldOf(page)[0]).toBeTruthy();
  });

  it("renders a link-visibility profile the same way with no claim of being private", () => {
    const html = renderPublicProfilePage(SHELL, profile({ visibility: "link" }));
    expect(html).not.toBeNull();
    expect(html ?? "").toContain("See Asha R.&#39;s work.");
    expect(html ?? "").toContain('<link rel="canonical" href="https://skipwait.me/p/asha-r" />');
  });

  it("renders an empty profile without crashing and states when no work is shared", () => {
    const html = renderPublicProfilePage(SHELL, { visible: true, visibility: "public", handle: "no-name", displayName: null, headline: null, location: null, openTo: null, company: null, verifiedWork: null, workItems: [] });
    expect(html).not.toBeNull();
    const page = html ?? "";
    expect(page).toContain("See this person&#39;s work.");
    expect(page).toContain("No work shared yet.");
    expect(ldOf(page).map(node => node["@type"])).toEqual(["ProfilePage", "Person"]);
  });

  it.each([
    ["a private profile", { visible: false, visibility: "private" }],
    ["a private visibility on a visible payload", { ...profile(), visibility: "private" }],
    ["a malformed profile", { visible: true }],
    ["a missing handle", { ...profile(), handle: undefined }],
    ["an invalid handle", { ...profile(), handle: "Bad_Handle" }],
  ])("returns null for %s, so the caller serves today's page", (_label, payload) => {
    expect(renderPublicProfilePage(SHELL, payload)).toBeNull();
  });

  it("returns null for a shell that is not the empty template", () => {
    expect(renderPublicProfilePage(SHELL.replace('<div id="root"></div>', '<div id="root"><main>landing</main></div>'), profile())).toBeNull();
    expect(renderPublicProfilePage("<html></html>", profile())).toBeNull();
  });

  it("exposes pure markup and JSON-LD helpers consistent with the renderer", () => {
    const parsed = profile();
    expect(PUBLIC_PROFILE_HANDLE.test("asha-r")).toBe(true);
    expect(PUBLIC_PROFILE_HANDLE.test("Asha-R")).toBe(false);
    expect(publicProfileMarkup(parsed)).toContain("See Asha R.&#39;s work.");
    expect(publicProfilePageTitle(parsed)).toBe("See Asha R.'s work.");
    expect(publicProfilePageDescription(parsed)).toContain("Asha R.");
    expect(publicProfileJsonLd(parsed)[1]).toMatchObject({ "@type": "Person", name: "Asha R." });
  });
});
