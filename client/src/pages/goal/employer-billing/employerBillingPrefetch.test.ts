// @vitest-environment jsdom
// PERF-employer-routes-lcp: on slow 4G /employer/billing's LCP was the spend/empty-state text painted after two API
// reads that only started once the route chunk mounted (+700 ms). index.html now starts both reads at page load in a
// browser where someone signed in, and fetchBillingState takes those answers once instead of asking again.
import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchBillingState } from "./employerBillingData";

const RAW_TEMPLATE = readFileSync(path.resolve(__dirname, "../../../../index.html"), "utf8");
// PERF-phone-budget-2500-next: the prefetch is an external same-origin script (CSP-safe in the container); inline it for JSDOM.
const PREFETCH = readFileSync(path.resolve(__dirname, "../../../../public/sw-prefetch.js"), "utf8");
const TEMPLATE = RAW_TEMPLATE.replace(/<script src="\/sw-prefetch\.js"[^>]*><\/script>/, `<script>${PREFETCH}</script>`);
const SIGNED_IN = "sw-signed-in";
const ACCOUNT = "/api/employer/account";
const SPEND = "/api/employer/spend-history";
const HINT = "sw-home-prefetch-ok";
const HOLDER = "__swEmployerBilling";

type Answer = { status: number; body?: unknown } | "network-error";
/**
 * PERF-first-api-cold-start (D-1024): a route with no prefetch of its own starts the API container with one session-free
 * read. What these cases protect is that an idle or signed-out page sends nothing that carries the session, so the
 * assertions filter the recorded calls instead of pinning an exact array: a new session-free warm read cannot fail the
 * shard, and a session-bearing one still does.
 */
const sessionBearing = (calls: Array<{ url: string; credentials: unknown }>) => calls.filter(call => call.credentials !== "omit");
type Started = { at: number; account: Promise<{ status: number }>; spend: Promise<{ status: number }> };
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
  const started = dom.window as unknown as Record<string, Started | undefined>;
  return { calls, started };
}

describe("index.html starts the billing read early (PERF-employer-routes-lcp)", () => {
  it("starts both billing reads with the session cookie on /employer/billing when this browser signed someone in", () => {
    const { calls, started } = boot("https://skipwait.me/employer/billing", { signedIn: true });
    expect(calls).toEqual([
      { url: ACCOUNT, credentials: "include" },
      { url: SPEND, credentials: "include" },
    ]);
    expect(typeof started[HOLDER]?.at).toBe("number");
    expect(started.__swInboxBundle).toBeUndefined();
    expect(started.__swHomeBundle).toBeUndefined();
  });

  it("starts nothing session-bearing on /employer/billing on a device where nobody signed in", () => {
    const { calls, started } = boot("https://skipwait.me/employer/billing");
    expect(sessionBearing(calls)).toEqual([]);
    expect(started[HOLDER]).toBeUndefined();
  });

  it("starts nothing session-bearing on other routes even when this browser signed someone in", () => {
    for (const url of ["https://skipwait.me/", "https://skipwait.me/employer", "https://skipwait.me/employer/talent", "https://skipwait.me/post-opportunity"]) {
      const { calls, started } = boot(url, { signedIn: true });
      expect(sessionBearing(calls), url).toEqual([]);
      expect(started[HOLDER], url).toBeUndefined();
    }
  });

  it("leaves the referrer-home start unchanged and starts the inbox's one access verdict-and-lists call", () => {
    const home = boot("https://skipwait.me/referrer-home", { hint: true, signedIn: true });
    expect(home.calls.map(call => call.url)).toEqual(["/api/referrer/home-bundle"]);
    expect(home.started.__swHomeBundle).toBeDefined();
    expect(home.started[HOLDER]).toBeUndefined();
    // PERF-phone-budget-2500-next (BUG-5926): /inbox starts one ungated verdict-and-lists call instead of the
    // gated home-bundle; the inbox bundle holder is fed from that same answer.
    const inbox = boot("https://skipwait.me/inbox", { hint: true, signedIn: true });
    expect(inbox.calls.map(call => call.url)).toEqual(["/api/company-referrals/access?inbox=1"]);
    expect(inbox.started.__swInboxBundle).toBeDefined();
    expect(inbox.started[HOLDER]).toBeUndefined();
  });
});

const account = { id: 7, companyName: "Northwind Robotics", billingEmail: "hire@northwind.example", credits: 8, budgetMonthlyUsdCents: 5000, approvalStatus: "approved" };
const reply = (status: number, body?: unknown) => Promise.resolve({ ok: status >= 200 && status < 300, status, url: "", json: async () => body } as unknown as Response);
const holder = globalThis as unknown as Record<string, { at: number; account: Promise<Response>; spend: Promise<Response> } | undefined>;

describe("fetchBillingState takes the early billing answers once", () => {
  beforeEach(() => { delete holder[HOLDER]; });
  afterEach(() => { delete holder[HOLDER]; vi.unstubAllGlobals(); });

  it("reads the prefetched account and spend answers without sending a second request, then asks normally", async () => {
    holder[HOLDER] = { at: Date.now(), account: reply(200, { account }), spend: reply(200, { spend: [] }) };
    const fetchSpy = vi.fn(() => Promise.reject(new Error("unexpected fetch")));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(fetchBillingState()).resolves.toEqual({ account, spend: { access: "open", rows: [], capped: false } });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(holder[HOLDER]).toBeUndefined();
    // One-shot: a later call (e.g. after checkout capture) asks the server for fresh answers.
    fetchSpy.mockImplementationOnce(() => reply(200, { account }) as unknown as Promise<Response>);
    fetchSpy.mockImplementationOnce(() => reply(200, { spend: [] }) as unknown as Promise<Response>);
    await fetchBillingState();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("ignores a stale early answer and asks the server afresh", async () => {
    holder[HOLDER] = { at: Date.now() - 31_000, account: reply(500, {}), spend: reply(500, {}) };
    const fetchSpy = vi.fn()
      .mockImplementationOnce(() => reply(200, { account }) as unknown as Promise<Response>)
      .mockImplementationOnce(() => reply(200, { spend: [] }) as unknown as Promise<Response>);
    vi.stubGlobal("fetch", fetchSpy);
    await expect(fetchBillingState()).resolves.toEqual({ account, spend: { access: "open", rows: [], capped: false } });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("falls back to a fresh request when an early answer failed at the network level", async () => {
    holder[HOLDER] = { at: Date.now(), account: Promise.reject(new TypeError("Failed to fetch")), spend: reply(200, { spend: [] }) };
    const fetchSpy = vi.fn()
      .mockImplementationOnce(() => reply(200, { account }) as unknown as Promise<Response>)
      .mockImplementationOnce(() => reply(200, { spend: [] }) as unknown as Promise<Response>);
    vi.stubGlobal("fetch", fetchSpy);
    await expect(fetchBillingState()).resolves.toEqual({ account, spend: { access: "open", rows: [], capped: false } });
    expect(fetchSpy.mock.calls.map(call => call[0])).toEqual([ACCOUNT]);
  });

  it("keeps the server's 403 spend refusal as the restricted state on an early answer", async () => {
    holder[HOLDER] = { at: Date.now(), account: reply(200, { account }), spend: reply(403, { error: "Employer access is restricted" }) };
    const fetchSpy = vi.fn(() => Promise.reject(new Error("unexpected fetch")));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(fetchBillingState()).resolves.toEqual({ account, spend: { access: "restricted" } });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
