// SEARCH-careers-site-release: regressions reproduced from real-site detection blockers.
// Fictional HTML and guarded-read replies only; no network or source-permission changes.
import { beforeEach, describe, expect, it } from "vitest";
import type { BoardIo } from "./discoveredJobBoards";
import { CAREERS_SITE_HOST_BACKOFF_MS, cachedCareersSite, careersSiteFor, detectCareersSite, resetCareersSiteCache } from "./careersSite";

const example = { name: "Example", domain: "example.com" };
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const careersPage = "<title>Careers at Example</title><h1>Join our team</h1>";

function world(pages: Record<string, string>, redirects: Record<string, string> = {}, calls: string[] = []): BoardIo {
  return {
    text: async url => {
      calls.push(url);
      const location = redirects[url];
      if (location) return { ok: false, reason: "redirect_refused", location };
      const text = pages[url];
      return text === undefined
        ? { ok: false, reason: "http_error", status: 404 }
        : { ok: true, text, bytes: text.length };
    },
    json: async () => ({ ok: false, reason: "http_error", status: 404 }),
    leverPace: async () => undefined,
  };
}

beforeEach(() => { resetCareersSiteCache(); });

describe("SEARCH-careers-site-release real-site blockers", () => {
  it.each<{
    name: string;
    pages: Record<string, string>;
    redirects: Record<string, string>;
    careersUrl: string;
    provider: string;
    reads: string[];
    wrong: string[];
  }>([
    {
      name: "homepage locale redirect with a relative Careers link",
      pages: {
        "https://example.com/en/": '<a href="careers">Careers</a>',
        "https://example.com/en/careers/": '<a href="https://boards.greenhouse.io/example">Open roles</a>',
      },
      redirects: { "https://example.com/": "https://example.com/en/", "https://example.com/en/careers": "https://example.com/en/careers/" },
      careersUrl: "https://example.com/en/careers/", provider: "greenhouse",
      reads: ["https://example.com/en/", "https://example.com/en/careers", "https://example.com/en/careers/"],
      wrong: ["https://example.com/careers"],
    },
    {
      name: "careers trailing-slash redirect with a relative deeper open-roles page",
      pages: {
        "https://example.com/": '<a href="/careers">Careers</a>',
        "https://example.com/careers/": `${careersPage}<a href="open-roles">Open roles</a>`,
        "https://example.com/careers/open-roles/": '<a href="https://jobs.lever.co/example">Apply</a>',
      },
      redirects: { "https://example.com/careers": "https://example.com/careers/", "https://example.com/careers/open-roles": "https://example.com/careers/open-roles/" },
      careersUrl: "https://example.com/careers/", provider: "lever",
      reads: ["https://example.com/careers/", "https://example.com/careers/open-roles", "https://example.com/careers/open-roles/"],
      wrong: ["https://example.com/open-roles"],
    },
    {
      name: "sitemap-discovered careers redirect",
      pages: {
        "https://example.com/": "<title>Example</title>",
        "https://example.com/sitemap.xml": "<urlset><url><loc>https://example.com/en/careers</loc></url></urlset>",
        "https://example.com/en/careers/": '<a href="https://jobs.ashbyhq.com/example">Open roles</a>',
      },
      redirects: { "https://example.com/en/careers": "https://example.com/en/careers/" },
      careersUrl: "https://example.com/en/careers/", provider: "ashby",
      reads: ["https://example.com/sitemap.xml", "https://example.com/en/careers", "https://example.com/en/careers/"],
      wrong: ["https://example.com/en/open-roles"],
    },
  ])("uses the final URL after $name", async ({ pages, redirects, careersUrl, provider, reads, wrong }) => {
    const calls: string[] = [];
    const site = await detectCareersSite(example, { io: world(pages, redirects, calls), now: () => T0 });
    expect.soft(site).toMatchObject({ state: "found", careersUrl, board: { provider, slug: "example", readable: true } });
    for (const url of reads) expect.soft(calls).toContain(url);
    for (const url of wrong) expect.soft(calls).not.toContain(url);
  });

  it.each(["cross-site", "robots"] as const)("never reads a redirect destination refused by %s", async refusal => {
    const target = refusal === "cross-site" ? "https://elsewhere.example.org/careers/" : "https://hiring.example.com/careers/";
    const calls: string[] = [];
    const io = world({
      "https://example.com/": '<a href="/careers">Careers</a>',
      "https://hiring.example.com/robots.txt": "User-agent: *\nDisallow: /careers/",
      [target]: '<a href="https://boards.greenhouse.io/example">Open roles</a>',
    }, { "https://example.com/careers": target }, calls);
    const site = await detectCareersSite(example, { io, now: () => T0 });
    expect(site).toMatchObject({ careersUrl: null, board: null });
    expect(calls).toContain("https://example.com/careers");
    expect(calls).not.toContain(target);
    if (refusal === "cross-site") expect(calls.some(url => new URL(url).hostname === "elsewhere.example.org")).toBe(false);
    else expect(calls).toContain("https://hiring.example.com/robots.txt");
  });

  it("does not present a career-page-builder product as the employer's careers page", async () => {
    const io = world({
      "https://example.com/": '<a href="/career-page-multiposting">Career page builder</a>',
      "https://example.com/career-page-multiposting": "<title>Career page builder & multiposting tool</title><h1>Streamline hiring with a career page builder</h1>",
      "https://example.com/careers": careersPage,
    });
    expect(await detectCareersSite(example, { io, now: () => T0 })).toMatchObject({
      state: "found", careersUrl: "https://example.com/careers",
    });
  });

  it("does not interpret an ATS marketing landing host as an employer's board", async () => {
    const io = world({
      "https://example.com/": '<a href="https://landing.recruitee.com/career-page-builder">Career page builder</a>',
      "https://example.com/careers": careersPage,
    });
    expect(await detectCareersSite(example, { io, now: () => T0 })).toMatchObject({
      state: "found", careersUrl: "https://example.com/careers", board: null,
    });
  });

  it("does not interpret an ATS tracking script as an employer's board", async () => {
    const io = world({
      "https://example.com/": '<script src="https://tagging-server.recruitee.com/analytics.js"></script>',
      "https://example.com/careers": careersPage,
    });
    expect(await detectCareersSite(example, { io, now: () => T0 })).toMatchObject({
      state: "found", careersUrl: "https://example.com/careers", board: null,
    });
  });

  it("keeps an unread over_cap uncertain and uncached instead of saying no careers page exists", async () => {
    const fixture = world({});
    const io: BoardIo = {
      ...fixture,
      text: async (url, host) => new URL(url).pathname === "/" && host === example.domain
        ? { ok: false, reason: "over_cap" }
        : fixture.text(url, host),
    };
    const site = await careersSiteFor(example, { io, now: () => T0 });
    expect.soft(site).toMatchObject({ state: "degraded", careersUrl: null });
    expect.soft(cachedCareersSite(example, T0)).toBeNull();
  });

  it("treats a redirect to another domain as nothing to read here, not a failed read (D-834)", async () => {
    const fixture = world({});
    const io: BoardIo = {
      ...fixture,
      text: async (url, host) => new URL(url).pathname === "/" && host === example.domain
        ? { ok: false, reason: "redirect_refused", location: "https://www.eternal.com/careers" }
        : fixture.text(url, host),
    };
    const site = await careersSiteFor(example, { io, now: () => T0 });
    expect.soft(site).toMatchObject({ state: "none", careersUrl: null });
    expect.soft(cachedCareersSite(example, T0)).toMatchObject({ state: "none" });
  });

  it("settles HTTP 403 as none and remembers it (D-991)", async () => {
    const calls: string[] = [];
    const fixture = world({
      "https://example.com/": '<a href="/careers">Careers</a>',
      "https://example.com/careers": careersPage,
    });
    const io: BoardIo = {
      ...fixture,
      text: async (url, host) => {
        calls.push(url);
        if (url === "https://example.com/") return { ok: false, reason: "http_error", status: 403 };
        return fixture.text(url, host);
      },
    };
    const site = await careersSiteFor(example, { io, now: () => T0 });
    expect.soft(site).toMatchObject({ state: "none", careersUrl: null });
    expect.soft(cachedCareersSite(example, T0)).toMatchObject({ state: "none" });
    expect(calls).toContain("https://example.com/");
  });

  it("keeps HTTP 429 degraded and uncached through the one-hour host backoff", async () => {
    let now = T0;
    const calls: string[] = [];
    const fixture = world({
      "https://example.com/": '<a href="/careers">Careers</a>',
      "https://example.com/careers": careersPage,
    });
    const io: BoardIo = {
      ...fixture,
      text: async (url, host) => {
        calls.push(url);
        if (url === "https://example.com/" && now < T0 + CAREERS_SITE_HOST_BACKOFF_MS) return { ok: false, reason: "http_error", status: 429 };
        return fixture.text(url, host);
      },
    };
    const deps = { io, now: () => now };
    expect.soft(await careersSiteFor(example, deps)).toMatchObject({ state: "degraded", careersUrl: null });
    expect.soft(cachedCareersSite(example, now)).toBeNull();
    expect(calls).toContain("https://example.com/");
    for (const elapsed of [60_000, CAREERS_SITE_HOST_BACKOFF_MS - 1]) {
      now = T0 + elapsed;
      calls.length = 0;
      expect.soft(await careersSiteFor(example, deps)).toMatchObject({ state: "degraded", careersUrl: null });
      expect.soft(cachedCareersSite(example, now)).toBeNull();
      expect(calls.filter(url => new URL(url).hostname === example.domain)).toEqual([]);
    }
    now = T0 + CAREERS_SITE_HOST_BACKOFF_MS + 1;
    calls.length = 0;
    expect.soft(await careersSiteFor(example, deps)).toMatchObject({ state: "found", careersUrl: "https://example.com/careers" });
    expect(calls).toContain("https://example.com/");
  });

  it("still caches none when every candidate really answers 404", async () => {
    const site = await careersSiteFor(example, { io: world({}), now: () => T0 });
    expect(site).toMatchObject({ state: "none", careersUrl: null, board: null });
    expect(cachedCareersSite(example, T0)).toBe(site);
  });
});
