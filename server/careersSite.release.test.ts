// SEARCH-careers-site-release: regressions reproduced from real-site detection blockers.
// Fictional HTML and guarded-read replies only; no network or source-permission changes.
import { beforeEach, describe, expect, it } from "vitest";
import type { BoardIo } from "./discoveredJobBoards";
import { CAREERS_SITE_HOST_BACKOFF_MS, cachedCareersSite, careersSiteFor, detectCareersSite, resetCareersSiteCache } from "./careersSite";

const example = { name: "Example", domain: "example.com" };
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const careersPage = "<title>Careers at Example</title><h1>Join our team</h1>";

function world(pages: Record<string, string>): BoardIo {
  return {
    text: async url => {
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

  it.each(["redirect_refused", "over_cap"] as const)("keeps an unread %s uncertain and uncached instead of saying no careers page exists", async reason => {
    const fixture = world({});
    const io: BoardIo = {
      ...fixture,
      text: async (url, host) => new URL(url).pathname === "/" && host === example.domain
        ? { ok: false, reason }
        : fixture.text(url, host),
    };
    const site = await careersSiteFor(example, { io, now: () => T0 });
    expect.soft(site).toMatchObject({ state: "degraded", careersUrl: null });
    expect.soft(cachedCareersSite(example, T0)).toBeNull();
  });

  it.each([403, 429])("keeps HTTP %i degraded and uncached through the one-hour host backoff", async status => {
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
        if (url === "https://example.com/" && now < T0 + CAREERS_SITE_HOST_BACKOFF_MS) return { ok: false, reason: "http_error", status };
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
