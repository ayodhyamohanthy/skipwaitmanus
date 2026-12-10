// @vitest-environment jsdom
// BUG-2178: on slow 4G the inbox waited for the app, then sign-in, then the access check, then the referring bundle, one
// after another (commit usable 5305 ms, budget 5000). index.html now starts the inbox bundle at page load in a browser
// that loaded a referrer bundle before, and the inbox reads it once instead of asking again.
import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TEMPLATE = readFileSync(path.resolve(__dirname, "../../../index.html"), "utf8");
const HINT = "sw-home-prefetch-ok";
const INBOX_BUNDLE = "/api/referrer/home-bundle?parts=inbox";

/** Runs index.html's inline boot script at `url`, with or without the hint, and records every request it starts. */
function boot(url: string, hint: boolean) {
  const calls: Array<{ url: string; credentials: unknown }> = [];
  const dom = new JSDOM(TEMPLATE.replace(/<script type="module"[\s\S]*?<\/script>/g, ""), {
    url,
    runScripts: "dangerously",
    beforeParse(window) {
      if (hint) window.localStorage.setItem(HINT, "1");
      Object.assign(window, { fetch: (target: string, init?: { credentials?: unknown }) => { calls.push({ url: target, credentials: init?.credentials }); return new Promise(() => {}); } });
    },
  });
  const started = dom.window as unknown as { __swInboxBundle?: { at: number }; __swHomeBundle?: { at: number } };
  dom.window.close();
  return { calls, started };
}

describe("index.html starts the inbox bundle early (BUG-2178)", () => {
  it("starts the inbox-only bundle with the session cookie on /inbox when this browser loaded a referrer bundle before", () => {
    const { calls, started } = boot("https://skipwait.me/inbox", true);
    expect(calls).toEqual([{ url: INBOX_BUNDLE, credentials: "include" }]);
    expect(typeof started.__swInboxBundle?.at).toBe("number");
    expect(started.__swHomeBundle).toBeUndefined();
  });

  it("starts nothing on /inbox in a browser without the hint, so a seeker or a signed-out visitor never sends it", () => {
    const { calls, started } = boot("https://skipwait.me/inbox", false);
    expect(calls).toEqual([]);
    expect(started.__swInboxBundle).toBeUndefined();
  });

  it("keeps the referrer home's own early request unchanged", () => {
    const { calls, started } = boot("https://skipwait.me/referrer-home", true);
    expect(calls).toEqual([{ url: "/api/referrer/home-bundle", credentials: "include" }]);
    expect(started.__swInboxBundle).toBeUndefined();
  });

  it("starts nothing on any other page", () => {
    expect(boot("https://skipwait.me/requests", true).calls).toEqual([]);
  });
});

const row = (id: number) => ({ id, companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", status: "pending", unreadMessageCount: 0, updatedAt: "2026-12-04T03:30:00.000Z" });
const verified = { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" };
const bundle = (ids: number[]) => ({ access: verified, inboxNew: { requests: ids.map(row) }, inboxCompleted: { requests: [] }, failed: [] });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const cookieOnly = async () => null;
const holder = globalThis as unknown as { __swInboxBundle?: { at: number; response: Promise<Response> } };

function stubFetch(answer: (url: string) => Response) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(url); return answer(url); }));
  return calls;
}

async function load() {
  vi.resetModules();
  return import("./inboxThreads");
}

describe("the inbox reads the early bundle (BUG-2178)", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { vi.unstubAllGlobals(); holder.__swInboxBundle = undefined; });

  it("uses the bundle index.html started for a cookie-only session, then asks the server on the next read", async () => {
    const { fetchReferringRowsWithVerdict } = await load();
    holder.__swInboxBundle = { at: Date.now(), response: Promise.resolve(json(bundle([1, 2]))) };
    const calls = stubFetch(() => json(bundle([9])));
    expect((await fetchReferringRowsWithVerdict(cookieOnly)).fresh.map(r => r.id)).toEqual([1, 2]);
    expect(calls).toEqual([]);
    // A later read (a refetch after accepting a request) never sees the page-load answer again.
    expect((await fetchReferringRowsWithVerdict(cookieOnly)).fresh.map(r => r.id)).toEqual([9]);
    expect(calls).toEqual([INBOX_BUNDLE]);
  });

  it("ignores the early bundle when the session carries a WorkOS token, whose account the cookie may not be", async () => {
    const { fetchReferringRowsWithVerdict } = await load();
    holder.__swInboxBundle = { at: Date.now(), response: Promise.resolve(json(bundle([1]))) };
    const calls = stubFetch(() => json(bundle([7])));
    expect((await fetchReferringRowsWithVerdict(async () => "t")).fresh.map(r => r.id)).toEqual([7]);
    expect(calls).toEqual([INBOX_BUNDLE]);
  });

  it("ignores an early bundle older than 15 seconds", async () => {
    const { fetchReferringRowsWithVerdict, INBOX_PREFETCH_MAX_AGE_MS } = await load();
    expect(INBOX_PREFETCH_MAX_AGE_MS).toBe(15_000);
    holder.__swInboxBundle = { at: Date.now() - 16_000, response: Promise.resolve(json(bundle([1]))) };
    const calls = stubFetch(() => json(bundle([7])));
    expect((await fetchReferringRowsWithVerdict(cookieOnly)).fresh.map(r => r.id)).toEqual([7]);
    expect(calls).toEqual([INBOX_BUNDLE]);
  });

  it("forgets the hint when the early bundle is refused, and asks normally so the page shows the server's words", async () => {
    const { fetchReferringRowsWithVerdict } = await load();
    localStorage.setItem(HINT, "1");
    holder.__swInboxBundle = { at: Date.now(), response: Promise.resolve(json({ error: "Enter the code" }, 403)) };
    const calls = stubFetch(() => json({ error: "Enter the code we sent to your work email to continue" }, 403));
    await expect(fetchReferringRowsWithVerdict(cookieOnly)).rejects.toThrow("Enter the code we sent to your work email to continue");
    expect(calls).toEqual([INBOX_BUNDLE]);
    expect(localStorage.getItem(HINT)).toBeNull();
  });

  it("shares the early bundle's verdict with the access check without using up the rows", async () => {
    const { peekStartedInboxBundle, fetchReferringRowsWithVerdict } = await load();
    holder.__swInboxBundle = { at: Date.now(), response: Promise.resolve(json(bundle([3]))) };
    const calls = stubFetch(() => json(bundle([9])));
    expect((await peekStartedInboxBundle(cookieOnly))?.access).toEqual(verified);
    expect((await fetchReferringRowsWithVerdict(cookieOnly)).fresh.map(r => r.id)).toEqual([3]);
    expect(calls).toEqual([]);
  });

  it("gives no verdict for a WorkOS-token session or when nothing was started", async () => {
    const { peekStartedInboxBundle } = await load();
    expect(await peekStartedInboxBundle(cookieOnly)).toBeNull();
    holder.__swInboxBundle = { at: Date.now(), response: Promise.resolve(json(bundle([3]))) };
    expect(await peekStartedInboxBundle(async () => "t")).toBeNull();
  });

  it("sets the hint after a verified inbox bundle, so the next visit to /inbox starts it early", async () => {
    const { fetchReferringRowsWithVerdict } = await load();
    stubFetch(() => json(bundle([1])));
    await fetchReferringRowsWithVerdict(cookieOnly);
    expect(localStorage.getItem(HINT)).toBe("1");
  });

  it("never sets the hint for an account that is not a verified referrer", async () => {
    const { fetchReferringRowsWithVerdict } = await load();
    stubFetch(() => json({ access: { verifiedCompanyAccess: false, workEmailDomain: null }, inboxNew: null, inboxCompleted: null, failed: [] }));
    await fetchReferringRowsWithVerdict(cookieOnly);
    expect(localStorage.getItem(HINT)).toBeNull();
  });
});
