// @vitest-environment jsdom
// BUG-2178: on slow 4G the inbox waited for the app, then sign-in, then the access check, then the referring bundle, one
// after another (commit usable 5305 ms, budget 5000). index.html now starts the inbox bundle at page load in a browser
// that loaded a referrer bundle before, and the inbox reads it once instead of asking again.
import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const RAW_TEMPLATE = readFileSync(path.resolve(__dirname, "../../../index.html"), "utf8");
// PERF-phone-budget-2500-next: the prefetch is an external same-origin script (CSP-safe in the container); inline it for JSDOM.
const PREFETCH = readFileSync(path.resolve(__dirname, "../../../public/sw-prefetch.js"), "utf8");
const PREFETCH_TAG = '<script src="/sw-prefetch.js" async fetchpriority="high"></script>';
const TEMPLATE = RAW_TEMPLATE.replace(PREFETCH_TAG, `<script>${PREFETCH}</script>`);
const HINT = "sw-home-prefetch-ok";
const SIGNED_IN = "sw-signed-in";
const INBOX_ACCESS = "/api/company-referrals/access?inbox=1";
const INBOX_BUNDLE = "/api/referrer/home-bundle?parts=inbox";

type Answer = { status: number; body?: unknown } | "network-error";
type Started = { at: number; response: Promise<{ status: number } | null> };
const WARM = "/api/health";
/**
 * PERF-first-api-cold-start (D-1024): a route with no prefetch of its own starts the API container with one session-free
 * read. The guard these cases protect is about what a page may send, not how many requests it makes: an idle or
 * signed-out page may not send a request that carries the session, and may not start the gated bundle. It is a filter
 * over the calls rather than an exact array, so a new session-free warm read cannot fail a unit shard while a
 * session-bearing one still does.
 */
const sessionBearing = (calls: Array<{ url: string; credentials: unknown }>) => calls.filter(call => call.credentials !== "omit");
const opened: JSDOM[] = [];
afterEach(() => { while (opened.length) opened.pop()?.window.close(); });

/**
 * Runs index.html's inline boot script at `url` with the device's marks (the home hint, the signed-in mark) and records
 * every request it starts. `answer` replies to a request; with no reply the request never settles.
 */
function boot(url: string, marks: { hint?: boolean; signedIn?: boolean } = {}, answer: (target: string) => Answer | undefined = () => undefined) {
  const calls: Array<{ url: string; credentials: unknown }> = [];
  const dom = new JSDOM(TEMPLATE.replace(/<script type="module"[\s\S]*?<\/script>/g, ""), {
    url,
    runScripts: "dangerously",
    beforeParse(window) {
      if (marks.hint) window.localStorage.setItem(HINT, "1");
      if (marks.signedIn) window.localStorage.setItem(SIGNED_IN, "1");
      Object.assign(window, { fetch: (target: string, init?: { credentials?: unknown }) => {
        // PERF-phone-budget-2500-next: auth.me is started on every route; the route-specific reads are asserted here.
        if (!target.startsWith("/api/trpc/auth.me") && !target.startsWith("/api/credits/summary") && !target.startsWith("/api/trust/score-summary")) calls.push({ url: target, credentials: init?.credentials });
        const reply = answer(target);
        if (reply === undefined) return new Promise(() => {});
        if (reply === "network-error") return Promise.reject(new TypeError("Failed to fetch"));
        return Promise.resolve({ ok: reply.status >= 200 && reply.status < 300, status: reply.status, json: async () => reply.body });
      } });
    },
  });
  opened.push(dom);
  const started = dom.window as unknown as { __swInboxBundle?: Started; __swHomeBundle?: { at: number } };
  return { calls, started };
}

const verifiedAccess = { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" };

describe("index.html starts the inbox bundle early (BUG-2178)", () => {
  it("starts the one verdict-and-lists call on /inbox when this browser loaded a referrer bundle before", () => {
    const { calls, started } = boot("https://skipwait.me/inbox", { hint: true, signedIn: true });
    expect(calls).toEqual([{ url: INBOX_ACCESS, credentials: "include" }]);
    expect(typeof started.__swInboxBundle?.at).toBe("number");
    expect(started.__swHomeBundle).toBeUndefined();
  });

  it("starts nothing session-bearing on /inbox on a device where nobody signed in", () => {
    const { calls, started } = boot("https://skipwait.me/inbox");
    expect(sessionBearing(calls)).toEqual([]);
    expect(started.__swInboxBundle).toBeUndefined();
  });

  // PERF-phone-budget-2500-next (BUG-5926, BUG-2089): one ungated call carries the verdict and, for a verified
  // referrer whose session needs no work-email code, both lists, so the inbox never waits for a verdict and
  // then a second gated request.
  it("on a signed-in device with no referrer bundle yet, reads the verdict and lists in one call", async () => {
    const lists = { inboxNew: { requests: [] }, inboxCompleted: { requests: [] } };
    const { calls, started } = boot("https://skipwait.me/inbox", { signedIn: true }, target => target === INBOX_ACCESS ? { status: 200, body: { ...verifiedAccess, ...lists } } : { status: 200, body: { from: "bundle" } });
    expect(calls).toEqual([{ url: INBOX_ACCESS, credentials: "include" }]);
    const answer = await started.__swInboxBundle?.response;
    expect(answer?.status).toBe(200);
    expect(calls).toEqual([{ url: INBOX_ACCESS, credentials: "include" }]);
  });

  it.each([
    ["a seeker (not verified)", (body: object) => ({ status: 200, body: { ...body, verifiedCompanyAccess: false, workEmailDomain: null } })],
    ["a verified referrer whose session needs the work-email code (D-057)", (body: object) => ({ status: 200, body: { ...body, codeRequired: true } })],
    ["a session that ended (401)", () => ({ status: 401, body: { error: "unauthorized" } })],
    ["a failed access check (500)", () => ({ status: 500, body: {} })],
    ["a network failure", () => "network-error" as const],
  ])("never asks for the gated bundle for %s (BUG-2089)", async (_label, reply) => {
    const body = { ...verifiedAccess, inboxNew: { requests: [] }, inboxCompleted: { requests: [] } };
    const { calls, started } = boot("https://skipwait.me/inbox", { signedIn: true }, target => target === INBOX_ACCESS ? reply(body) as Answer : { status: 200, body: {} });
    await expect(started.__swInboxBundle?.response).resolves.toBeNull();
    expect(calls).toEqual([{ url: INBOX_ACCESS, credentials: "include" }]);
  });

  it("keeps the referrer home's own early request unchanged", () => {
    const { calls, started } = boot("https://skipwait.me/referrer-home", { hint: true, signedIn: true });
    expect(calls).toEqual([{ url: "/api/referrer/home-bundle", credentials: "include" }]);
    expect(started.__swInboxBundle).toBeUndefined();
  });

  it("starts nothing session-bearing on any other page", () => {
    // /requests starts its own three reads (PERF-requests-usable, Refs #2665); /explore starts its own
    // directory and default-location reads (PERF-phone-budget-2500, issue 2239); /referrer-home starts its
    // own home bundle on a signed-in device (PERF-phone-budget-2500-next), never the inbox bundle.
    const explore = boot("https://skipwait.me/explore", { hint: true, signedIn: true });
    expect(explore.calls.map(call => call.url)).toEqual(["/api/companies", "/api/locations/default"]);
    expect(explore.started.__swInboxBundle).toBeUndefined();
    const home = boot("https://skipwait.me/referrer-home", { signedIn: true });
    expect(home.calls.map(call => call.url)).toEqual(["/api/referrer/home-bundle"]);
    expect(home.started.__swInboxBundle).toBeUndefined();
  });

  it("keeps the session filter honest, so a session-bearing read still fails these cases", () => {
    // PERF-first-api-cold-start (D-1024): the container is woken by the route's own reads, and the filter the two
    // cases above rest on must still catch a read that carries the cookie, or they would pass on nothing.
    expect(sessionBearing([{ url: WARM, credentials: "include" }])).toHaveLength(1);
    expect(sessionBearing([{ url: INBOX_BUNDLE, credentials: "include" }])).toHaveLength(1);
    expect(sessionBearing([{ url: WARM, credentials: "omit" }])).toHaveLength(0);
  });
});

const row = (id: number) => ({ id, companyDomain: "wipro.com", companyName: "Wipro", companyInitials: "W", status: "pending", unreadMessageCount: 0, updatedAt: "2026-12-04T03:30:00.000Z" });
const verified = { verifiedCompanyAccess: true, workEmailDomain: "wipro.com", companyName: "Wipro", companyInitials: "W" };
const bundle = (ids: number[]) => ({ access: verified, inboxNew: { requests: ids.map(row) }, inboxSaved: { requests: [] }, inboxCompleted: { requests: [] }, failed: [] });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const cookieOnly = async () => null;
const holder = globalThis as unknown as { __swInboxBundle?: { at: number; response: Promise<Response | null> } };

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

  it("asks normally, with the hint untouched, when the early access check stopped before the bundle", async () => {
    const { fetchReferringRowsWithVerdict, peekStartedInboxBundle } = await load();
    holder.__swInboxBundle = { at: Date.now(), response: Promise.resolve(null) };
    const calls = stubFetch(() => json(bundle([5])));
    expect(await peekStartedInboxBundle(cookieOnly)).toBeNull();
    expect((await fetchReferringRowsWithVerdict(cookieOnly)).fresh.map(r => r.id)).toEqual([5]);
    expect(calls).toEqual([INBOX_BUNDLE]);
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

// BUG-2975: /inbox commit usable measured 7864 ms at 390 slow 4G. The prefetch waited for the blocking stylesheet
// before it started, and a stalled page-load request held the inbox instead of letting it ask normally.
describe("the inbox starts its prefetch before the stylesheet and never waits on a stalled one (BUG-2975)", () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { vi.unstubAllGlobals(); holder.__swInboxBundle = undefined; });

  it("loads the prefetch script in <head>, before the blocking stylesheet and entry script", () => {
    const tagAt = RAW_TEMPLATE.indexOf(PREFETCH_TAG);
    expect(tagAt).toBeGreaterThan(0);
    expect(tagAt).toBeLessThan(RAW_TEMPLATE.indexOf("</head>"));
    expect(RAW_TEMPLATE.slice(RAW_TEMPLATE.indexOf("<body>"))).not.toContain(HINT);
    expect(PREFETCH).toContain('localStorage.getItem("sw-home-prefetch-ok")');
  });

  it("asks the server directly when the early bundle never answers, instead of holding the inbox", async () => {
    const { fetchReferringRowsWithVerdict } = await load();
    holder.__swInboxBundle = { at: Date.now(), response: new Promise(() => {}) };
    const calls = stubFetch(() => json(bundle([5])));
    const rows = await Promise.race([
      fetchReferringRowsWithVerdict(cookieOnly),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("stalled early bundle held the inbox")), 2500)),
    ]);
    expect(rows.fresh.map(r => r.id)).toEqual([5]);
    expect(calls).toEqual([INBOX_BUNDLE]);
  });

  it("lets the verdict check move on when the early bundle never answers", async () => {
    const { peekStartedInboxBundle } = await load();
    holder.__swInboxBundle = { at: Date.now(), response: new Promise(() => {}) };
    const verdict = await Promise.race([
      peekStartedInboxBundle(cookieOnly),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("stalled early bundle held the verdict")), 2500)),
    ]);
    expect(verdict).toBeNull();
  });
});
