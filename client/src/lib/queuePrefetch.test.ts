// @vitest-environment jsdom
// PERF-phone-budget-2500-next: sw-prefetch.js starts /queue's access verdict and its inbox reads at page load,
// in parallel with the route shell and the app download, so the queue does not wait for auth.me, then the
// access check, then the inbox reads, one round trip after another.
import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QUEUE_PREFETCH_MAX_AGE_MS, takePrefetchedQueue } from "./queuePrefetch";

const PREFETCH = readFileSync(path.resolve(__dirname, "../../public/sw-prefetch.js"), "utf8");
const ACCESS = "/api/company-referrals/access";
const FRESH = "/api/company-referrals/inbox?scope=new";
const SAVED = "/api/company-referrals/inbox?scope=saved";
const HOME = "/api/referrer/home";
const PREFS = "/api/referrer-preferences";

type Started = { at: number; access?: Promise<Response>; fresh?: Promise<Response>; saved?: Promise<Response>; home?: Promise<Response>; prefs?: Promise<Response> };
const opened: JSDOM[] = [];
afterEach(() => { while (opened.length) opened.pop()?.window.close(); });

function boot(url: string, marks: { signedIn?: boolean; cookie?: string; homeHint?: boolean } = {}) {
  const calls: Array<{ url: string; credentials: unknown }> = [];
  const dom = new JSDOM(`<!doctype html><html><head><script>${PREFETCH}</script></head><body></body></html>`, {
    url,
    runScripts: "dangerously",
    beforeParse(window) {
      if (marks.signedIn) window.localStorage.setItem("sw-signed-in", "1");
      if (marks.homeHint) window.localStorage.setItem("sw-home-prefetch-ok", "1");
      if (marks.cookie) window.document.cookie = marks.cookie;
      Object.assign(window, { fetch: (target: string, init?: { credentials?: unknown }) => {
        // PERF-phone-budget-2500-next: auth.me is started on every route; the route-specific reads are asserted here.
        if (!target.startsWith("/api/trpc/auth.me") && !target.startsWith("/api/credits/summary") && !target.startsWith("/api/trust/score-summary")) calls.push({ url: target, credentials: init?.credentials });
        return new Promise(() => {});
      } });
    },
  });
  opened.push(dom);
  return { calls, started: dom.window as unknown as Record<string, Started | undefined> };
}

describe("sw-prefetch.js starts the /queue reads early (PERF-phone-budget-2500-next)", () => {
  it("starts the access verdict and the four queue reads with the session cookie on /queue when the server marked the browser signed in", () => {
    const { calls, started } = boot("https://skipwait.me/queue", { cookie: "sw_signed_in=1" });
    expect(calls).toEqual([
      { url: ACCESS, credentials: "include" },
      { url: FRESH, credentials: "include" },
      { url: SAVED, credentials: "include" },
      { url: HOME, credentials: "include" },
      { url: PREFS, credentials: "include" },
    ]);
    expect(typeof started.__swQueue?.at).toBe("number");
    expect(started.__swInboxBundle).toBeUndefined();
    expect(started.__swHomeBundle).toBeUndefined();
  });

  it("starts nothing on /queue on a device where nobody signed in, so signed-out visitors send no request", () => {
    const { calls, started } = boot("https://skipwait.me/queue");
    expect(calls).toEqual([]);
    expect(started.__swQueue).toBeUndefined();
  });

  it("starts nothing on other routes even with the signed-in cookie", () => {
    for (const url of ["https://skipwait.me/", "https://skipwait.me/queue/12", "https://skipwait.me/explore/queue"]) {
      const { calls } = boot(url, { cookie: "sw_signed_in=1" });
      expect(calls, url).toEqual([]);
    }
  });

  it("starts the referrer home bundle and the access verdict on a signed-in first visit marked by the server cookie", () => {
    const { calls, started } = boot("https://skipwait.me/referrer-home", { cookie: "sw_signed_in=1" });
    expect(calls).toEqual([
      { url: "/api/referrer/home-bundle", credentials: "include" },
      { url: ACCESS, credentials: "include" },
    ]);
    expect(started.__swHomeBundle).toBeDefined();
    expect(started.__swQueue?.access).toBeDefined();
  });

  // BUG-5926: a signed-in session on /inbox may be a seeker, and GET /api/company-referrals/inbox is
  // referrer-only (the referrer session gate answers 403 for a seeker). The signed-in cookie alone cannot
  // say the account is a referrer, so only the seeker's own list and the ungated access check start here.
  it("starts only the seeker list and the access check on /inbox when the server marked the browser signed in, leaving the referrer-only lists for the verdict", () => {
    const { calls, started } = boot("https://skipwait.me/inbox", { cookie: "sw_signed_in=1" });
    expect(calls).toEqual([
      { url: "/api/company-referrals/mine", credentials: "include" },
      { url: ACCESS, credentials: "include" },
    ]);
    expect(calls.some(call => call.url.includes("/api/company-referrals/inbox"))).toBe(false);
    expect(started.__swInboxMine).toBeDefined();
    expect(started.__swInboxBundle).toBeDefined();
    expect(started.__swQueue).toBeUndefined();
  });

  it("starts the inbox lists directly beside the seeker list and the access verdict in a browser that already loaded a verified referrer bundle", () => {
    const { calls, started } = boot("https://skipwait.me/inbox", { cookie: "sw_signed_in=1", homeHint: true });
    expect(calls).toEqual([
      { url: "/api/company-referrals/mine", credentials: "include" },
      { url: ACCESS, credentials: "include" },
      { url: "/api/company-referrals/inbox?scope=new", credentials: "include" },
      { url: "/api/company-referrals/inbox?scope=completed", credentials: "include" },
    ]);
    expect(started.__swInboxBundle).toBeUndefined();
    expect(started.__swInboxMine).toBeDefined();
    expect(started.__swQueue?.access).toBeDefined();
    expect(started.__swQueue?.fresh).toBeDefined();
    expect(started.__swQueue?.completed).toBeDefined();
  });

  it("starts auth.me with the HTML on every route, signed in or not, so the session check overlaps the entry download", () => {
    for (const url of ["https://skipwait.me/", "https://skipwait.me/queue", "https://skipwait.me/explore", "https://skipwait.me/requests"]) {
      const calls: string[] = [];
      const dom = new JSDOM(`<!doctype html><html><head><script>${PREFETCH}</script></head><body></body></html>`, {
        url,
        runScripts: "dangerously",
        beforeParse(window) {
          Object.assign(window, { fetch: (target: string) => { calls.push(target); return new Promise(() => {}); } });
        },
      });
      opened.push(dom);
      expect(calls[0], url).toBe("/api/trpc/auth.me?batch=1&input=%7B%220%22%3A%7B%22json%22%3Anull%2C%22meta%22%3A%7B%22values%22%3A%5B%22undefined%22%5D%7D%7D%7D");
      expect((dom.window as unknown as { __swAuthMe?: { at: number } }).__swAuthMe).toBeDefined();
    }
  });

  it("starts one credit-summary read on a signed-in browser so the aria-busy credits pill resolves with the page", () => {
    const calls: string[] = [];
    const dom = new JSDOM(`<!doctype html><html><head><script>${PREFETCH}</script></head><body></body></html>`, {
      url: "https://skipwait.me/requests",
      runScripts: "dangerously",
      beforeParse(window) {
        window.localStorage.setItem("sw-signed-in", "1");
        Object.assign(window, { fetch: (target: string) => { calls.push(target); return new Promise(() => {}); } });
      },
    });
    opened.push(dom);
    expect(calls.filter(url => url === "/api/credits/summary?role=job_seeker")).toHaveLength(1);
    expect((dom.window as unknown as { __swCredits?: { at: number; responses: unknown[] } }).__swCredits?.responses).toHaveLength(1);
  });

  it("starts the trust-score read only on the routes that render its card", () => {
    const trustCalls = (url: string) => {
      const dom = new JSDOM(`<!doctype html><html><head><script>${PREFETCH}</script></head><body></body></html>`, {
        url,
        runScripts: "dangerously",
        beforeParse(window) {
          window.localStorage.setItem("sw-signed-in", "1");
          Object.assign(window, { fetch: () => new Promise(() => {}) });
        },
      });
      opened.push(dom);
      return Boolean((dom.window as unknown as { __swTrust?: { at: number } }).__swTrust);
    };
    expect(trustCalls("https://skipwait.me/requests")).toBe(true);
    expect(trustCalls("https://skipwait.me/ask")).toBe(true);
    expect(trustCalls("https://skipwait.me/referrer-home")).toBe(false);
    expect(trustCalls("https://skipwait.me/inbox")).toBe(false);
    expect(trustCalls("https://skipwait.me/queue")).toBe(false);
    expect(trustCalls("https://skipwait.me/explore")).toBe(false);
    expect(trustCalls("https://skipwait.me/")).toBe(false);
  });

  it("starts no credit-summary read on a signed-out browser", () => {
    const calls: string[] = [];
    const dom = new JSDOM(`<!doctype html><html><head><script>${PREFETCH}</script></head><body></body></html>`, {
      url: "https://skipwait.me/requests",
      runScripts: "dangerously",
      beforeParse(window) {
        Object.assign(window, { fetch: (target: string) => { calls.push(target); return new Promise(() => {}); } });
      },
    });
    opened.push(dom);
    expect(calls.filter(url => url.startsWith("/api/credits/summary"))).toEqual([]);
  });
});

const reply = (status: number, body?: unknown) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response);
const holder = globalThis as unknown as { __swQueue?: { at: number } & Partial<Record<"access" | "fresh" | "saved" | "home" | "prefs", Promise<Response>>> };

describe("takePrefetchedQueue", () => {
  beforeEach(() => { delete holder.__swQueue; });
  afterEach(() => { delete holder.__swQueue; });

  it("takes each early answer once and clears the holder after the last one", async () => {
    holder.__swQueue = { at: Date.now(), access: reply(200, { verifiedCompanyAccess: true }), fresh: reply(200, { requests: [] }) };
    const access = takePrefetchedQueue("access");
    expect(access).not.toBeNull();
    await expect(access).resolves.toMatchObject({ status: 200 });
    expect(takePrefetchedQueue("access")).toBeNull();
    expect(holder.__swQueue).toBeDefined();
    await expect(takePrefetchedQueue("fresh")).resolves.toMatchObject({ status: 200 });
    expect(holder.__swQueue).toBeUndefined();
  });

  it("ignores an early answer older than the window", () => {
    holder.__swQueue = { at: Date.now() - QUEUE_PREFETCH_MAX_AGE_MS - 1, access: reply(200, {}) };
    expect(takePrefetchedQueue("access")).toBeNull();
    expect(holder.__swQueue).toBeUndefined();
  });

  it("turns a failed early answer into null so the page asks the server normally", async () => {
    holder.__swQueue = { at: Date.now(), access: Promise.reject(new TypeError("Failed to fetch")) };
    await expect(takePrefetchedQueue("access")).resolves.toBeNull();
  });
});
