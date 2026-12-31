// @vitest-environment jsdom
// PERF-requests-usable / BUG #2665: on slow 4G /requests' LCP (the Skippy paragraph) and its next step waited for the
// shell, the app, auth.me, then /api/company-referrals/mine and its open referrals and only then /api/skippie/access.
// index.html now starts those three reads at page load in a browser where someone signed in, and the fetchers take
// each early answer once instead of asking again.
import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchMyRequests, fetchOpenReferralInbox } from "./requestsApi";
import { fetchSkippyAvailable } from "@/lib/skippyAccess";
import { AUTH_ME_PREFETCH_MAX_AGE_MS, REQUESTS_PREFETCH_MAX_AGE_MS, takePrefetchedAuthMe } from "@/lib/requestsPrefetch";

const RAW_TEMPLATE = readFileSync(path.resolve(__dirname, "../../../index.html"), "utf8");
// PERF-phone-budget-2500-next: the prefetch is an external same-origin script (CSP-safe in the container); inline it for JSDOM.
const PREFETCH = readFileSync(path.resolve(__dirname, "../../../public/sw-prefetch.js"), "utf8");
const TEMPLATE = RAW_TEMPLATE.replace(/<script src="\/sw-prefetch\.js"[^>]*><\/script>/, `<script>${PREFETCH}</script>`);
const SIGNED_IN = "sw-signed-in";
const MINE = "/api/company-referrals/mine";
const INTERESTS = "/api/open-referrals/seeker/interests";
const SKIPPY = "/api/skippie/access";
const AUTH_ME = `/api/trpc/auth.me?batch=1&input=${encodeURIComponent('{"0":{"json":null,"meta":{"values":["undefined"]}}}')}`;
const HINT = "sw-home-prefetch-ok";
const HOLDER = "__swRequests";
const AUTH_HOLDER = "__swAuthMe";

type Answer = { status: number; body?: unknown } | "network-error";
type Started = { at: number; mine?: Promise<{ status: number }>; interests?: Promise<{ status: number }>; skippy?: Promise<{ status: number }>; response?: Promise<{ status: number }> };
const opened: JSDOM[] = [];
afterEach(() => { while (opened.length) opened.pop()?.window.close(); });

function boot(url: string, marks: { hint?: boolean; signedIn?: boolean } = {}, answer: (target: string) => Answer | undefined = () => undefined) {
  const calls: Array<{ url: string; credentials: unknown }> = [];
  const dom = new JSDOM(TEMPLATE.replace(/<script type="module"[\s\S]*?<\/script>/g, ""), {
    url,
    runScripts: "dangerously",
    beforeParse(window) {
      if (marks.hint) window.localStorage.setItem(HINT, "1");
      if (marks.signedIn) window.localStorage.setItem(SIGNED_IN, "1");
      Object.assign(window, { fetch: (target: string, init?: { credentials?: unknown }) => {
        // PERF-phone-budget-2500-next: credits and trust are started on every signed-in route; the route reads are asserted here.
        if (!target.startsWith("/api/credits/summary") && !target.startsWith("/api/trust/score-summary")) calls.push({ url: target, credentials: init?.credentials });
        const reply = answer(target);
        if (reply === undefined) return new Promise(() => {});
        if (reply === "network-error") return Promise.reject(new TypeError("Failed to fetch"));
        return Promise.resolve({ ok: reply.status >= 200 && reply.status < 300, status: reply.status, json: async () => reply.body });
      } });
    },
  });
  opened.push(dom);
  const started = dom.window as unknown as Record<string, Started | undefined>;
  return { calls, started };
}

describe("index.html starts the /requests reads early (PERF-requests-usable, Refs #2665)", () => {
  it("starts the mine, open-referral, Skippy access and auth.me reads with the session cookie on /requests when this browser signed someone in", () => {
    const { calls, started } = boot("https://skipwait.me/requests", { signedIn: true });
    expect(calls).toEqual([
      { url: AUTH_ME, credentials: "include" },
      { url: MINE, credentials: "include" },
      { url: INTERESTS, credentials: "include" },
      { url: SKIPPY, credentials: "include" },
    ]);
    expect(typeof started[HOLDER]?.at).toBe("number");
    expect(typeof started[AUTH_HOLDER]?.at).toBe("number");
    expect(started[AUTH_HOLDER]?.response).toBeDefined();
    expect(started.__swInboxBundle).toBeUndefined();
    expect(started.__swHomeBundle).toBeUndefined();
    expect(started.__swEmployerBilling).toBeUndefined();
  });

  it("starts the reads and auth.me on /requests without the signed-in localStorage hint, as a cookie-only session (live QA) has", () => {
    const { calls, started } = boot("https://skipwait.me/requests");
    expect(calls).toEqual([
      { url: AUTH_ME, credentials: "include" },
      { url: MINE, credentials: "include" },
      { url: INTERESTS, credentials: "include" },
      { url: SKIPPY, credentials: "include" },
    ]);
    expect(typeof started[HOLDER]?.at).toBe("number");
    expect(typeof started[AUTH_HOLDER]?.at).toBe("number");
  });

  it("starts only auth.me on other routes even when this browser signed someone in", () => {
    // PERF-phone-budget-2500-next: auth.me is a public GET (null when signed out) and starts on every route, which
    // also starts the API container (PERF-first-api-cold-start, D-1024). No route prefetch and no other early read.
    for (const url of ["https://skipwait.me/", "https://skipwait.me/requests/12", "https://skipwait.me/conversation/4201"]) {
      const { calls, started } = boot(url, { signedIn: true });
      expect(calls.map(call => call.url), url).toEqual([AUTH_ME]);
      expect(started[HOLDER], url).toBeUndefined();
      expect(started[AUTH_HOLDER], url).toBeDefined();
    }
    // /explore starts its own directory and default-location reads (PERF-phone-budget-2500, issue 2239).
    const explore = boot("https://skipwait.me/explore", { signedIn: true });
    expect(explore.calls.map(call => call.url)).toEqual([AUTH_ME, "/api/companies", "/api/locations/default"]);
    expect(explore.started[HOLDER]).toBeUndefined();
  });

  it("leaves the existing employer billing and referrer-home starts unchanged, and starts the inbox's one verdict-and-lists call", () => {
    const billing = boot("https://skipwait.me/employer/billing", { signedIn: true });
    expect(billing.calls.map(call => call.url)).toEqual([AUTH_ME, "/api/employer/account", "/api/employer/spend-history"]);
    expect(billing.started.__swEmployerBilling).toBeDefined();
    expect(billing.started[HOLDER]).toBeUndefined();
    const home = boot("https://skipwait.me/referrer-home", { hint: true, signedIn: true });
    expect(home.calls.map(call => call.url)).toEqual([AUTH_ME, "/api/referrer/home-bundle"]);
    expect(home.started[HOLDER]).toBeUndefined();
    // PERF-phone-budget-2500-next (BUG-5926, BUG-2089): /inbox's one ungated call carries the access verdict
    // and, for a verified referrer whose session passed the gate, both employee inbox lists.
    const inbox = boot("https://skipwait.me/inbox", { hint: true, signedIn: true });
    expect(inbox.calls.map(call => call.url)).toEqual([AUTH_ME, "/api/company-referrals/access?inbox=1"]);
    expect(inbox.started[HOLDER]).toBeUndefined();
  });

  it("starts the API container on every route with the early auth.me read (PERF-first-api-cold-start)", () => {
    // Every /api request goes to one Cloudflare Container that stops when idle; the first request after a quiet
    // spell pays the start (measured at up to 8.7 s on /ask). auth.me is a public GET that answers null when signed
    // out, so starting it at HTML parse time wakes the container while the page's own reads are still downloading.
    const ask = boot("https://skipwait.me/ask");
    expect(ask.calls).toEqual([{ url: AUTH_ME, credentials: "include" }]);
    expect(boot("https://skipwait.me/explore").calls.map(call => call.url)).toEqual([AUTH_ME, "/api/companies", "/api/locations/default"]);
    expect(boot("https://skipwait.me/requests").calls.map(call => call.url)).toContain(AUTH_ME);
  });
});

const row = { id: 4201, companyDomain: "acme.com", status: "pending", referrerId: null, queueStatus: null, createdAt: "2026-12-16T12:00:00.000Z", updatedAt: "2026-12-16T12:00:00.000Z" };
const getToken = async () => "test-token";
const reply = (status: number, body?: unknown) => Promise.resolve({ ok: status >= 200 && status < 300, status, url: "", json: async () => body } as unknown as Response);
const holder = globalThis as unknown as Record<string, { at: number; mine?: Promise<Response>; interests?: Promise<Response>; skippy?: Promise<Response> } | undefined>;

describe("the /requests fetchers take the early answers once", () => {
  beforeEach(() => { delete holder[HOLDER]; });
  afterEach(() => { delete holder[HOLDER]; vi.unstubAllGlobals(); });

  it("reads the prefetched requests answer without sending a second request, then asks normally", async () => {
    holder[HOLDER] = { at: Date.now(), mine: reply(200, { requests: [row] }), interests: reply(200, { interests: [], resumes: [] }), skippy: reply(200, { available: true }) };
    const fetchSpy = vi.fn(() => Promise.reject(new Error("unexpected fetch")));
    vi.stubGlobal("fetch", fetchSpy);
    const mine = await fetchMyRequests(getToken);
    expect(mine.requests.map(request => request.id)).toEqual([4201]);
    expect(fetchSpy).not.toHaveBeenCalled();
    // The other two answers are still waiting for their own readers.
    expect(holder[HOLDER]?.interests).toBeDefined();
    expect(holder[HOLDER]?.skippy).toBeDefined();
    // One-shot: a later call asks the server for a fresh answer.
    fetchSpy.mockImplementationOnce(() => reply(200, { requests: [row] }) as unknown as Promise<Response>);
    await expect(fetchMyRequests(getToken)).resolves.toMatchObject({ requests: [{ id: 4201 }] });
    expect(fetchSpy).toHaveBeenCalledWith(MINE, expect.objectContaining({ credentials: "include" }));
  });

  it("reads the prefetched open-referral and Skippy answers without sending a second request", async () => {
    holder[HOLDER] = { at: Date.now(), interests: reply(200, { interests: [], resumes: [] }), skippy: reply(200, { available: true }) };
    const fetchSpy = vi.fn(() => Promise.reject(new Error("unexpected fetch")));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(fetchOpenReferralInbox(getToken)).resolves.toMatchObject({ interests: [] });
    await expect(fetchSkippyAvailable(getToken)).resolves.toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(holder[HOLDER]).toBeUndefined();
  });

  it("asks the server normally when the early answer is stale, failed or absent", async () => {
    // Stale: older than the window is not used.
    holder[HOLDER] = { at: Date.now() - REQUESTS_PREFETCH_MAX_AGE_MS - 1, mine: reply(200, { requests: [row] }) };
    const fetchSpy = vi.fn(async (url: string) => url === SKIPPY
      ? { ok: true, status: 200, json: async () => ({ available: true }) }
      : url === INTERESTS ? { ok: true, status: 200, json: async () => ({ interests: [], resumes: [] }) } : { ok: true, status: 200, json: async () => ({ requests: [row] }) });
    vi.stubGlobal("fetch", fetchSpy);
    await expect(fetchMyRequests(getToken)).resolves.toMatchObject({ requests: [{ id: 4201 }] });
    expect(fetchSpy).toHaveBeenCalledWith(MINE, expect.objectContaining({ credentials: "include" }));
    expect(holder[HOLDER]).toBeUndefined();
    // Network-failed prefetch: the fetcher asks again.
    holder[HOLDER] = { at: Date.now(), skippy: Promise.reject(new TypeError("Failed to fetch")) };
    await expect(fetchSkippyAvailable(getToken)).resolves.toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(SKIPPY, expect.objectContaining({ credentials: "include" }));
    // Absent: no prefetch at all, the request is sent at once.
    fetchSpy.mockClear();
    await expect(fetchOpenReferralInbox(getToken)).resolves.toMatchObject({ interests: [] });
    expect(fetchSpy).toHaveBeenCalledWith(INTERESTS, expect.objectContaining({ credentials: "include" }));
  });

  it("keeps a malformed or refused early answer as the fetchers' own error, never as an empty list", async () => {
    holder[HOLDER] = { at: Date.now(), mine: reply(500, { error: "Server is busy" }), skippy: reply(200, { available: "yes" }) };
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("unexpected fetch"))));
    await expect(fetchMyRequests(getToken)).rejects.toThrow("Server is busy");
    await expect(fetchSkippyAvailable(getToken)).resolves.toBe(false);
  });
});

describe("the /requests auth.me prefetch is taken once for the matching cookie batch (BUG-2665)", () => {
  const authHolder = globalThis as unknown as { __swAuthMe?: { at: number; response?: Promise<Response> } };
  beforeEach(() => { delete authHolder.__swAuthMe; });
  afterEach(() => { delete authHolder.__swAuthMe; vi.unstubAllGlobals(); });

  it("returns the early auth.me answer once for the exact cookie-authenticated batch", async () => {
    const early = reply(200, { "0": { result: { data: { json: { id: 404 } } } } });
    authHolder.__swAuthMe = { at: Date.now(), response: early };
    await expect(takePrefetchedAuthMe(AUTH_ME)).resolves.toBe(await early);
    expect(authHolder.__swAuthMe).toBeUndefined();
    expect(takePrefetchedAuthMe(AUTH_ME)).toBeNull();
  });

  it("ignores a stale, absent or failed early answer so the app asks normally", async () => {
    authHolder.__swAuthMe = { at: Date.now() - AUTH_ME_PREFETCH_MAX_AGE_MS - 1, response: reply(200, {}) };
    expect(takePrefetchedAuthMe(AUTH_ME)).toBeNull();
    expect(authHolder.__swAuthMe).toBeUndefined();
    expect(takePrefetchedAuthMe(AUTH_ME)).toBeNull();
    authHolder.__swAuthMe = { at: Date.now(), response: Promise.reject(new TypeError("Failed to fetch")) };
    await expect(takePrefetchedAuthMe(AUTH_ME)).resolves.toBeNull();
  });

  it("does not take the early answer for another request or a bearer-token request", () => {
    authHolder.__swAuthMe = { at: Date.now(), response: reply(200, {}) };
    expect(takePrefetchedAuthMe("/api/trpc/auth.me?batch=1&input=%7B%7D")).toBeNull();
    expect(takePrefetchedAuthMe("/api/trpc/auth.me?batch=1&input=other")).toBeNull();
    expect(takePrefetchedAuthMe(AUTH_ME, { headers: { Authorization: "Bearer abc" } })).toBeNull();
    expect(takePrefetchedAuthMe(AUTH_ME, { headers: new Headers({ authorization: "Bearer abc" }) })).toBeNull();
    expect(authHolder.__swAuthMe).toBeDefined();
    expect(takePrefetchedAuthMe(AUTH_ME)).not.toBeNull();
  });
});
