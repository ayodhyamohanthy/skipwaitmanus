// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchReferrerHome } from "./referrerData";

const row = { id: 1, companyDomain: "acme.com", jobFunction: null, status: "pending", createdAt: "2026-10-16T00:00:00.000Z" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const bundle = (over: Record<string, unknown> = {}) => ({
  access: { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" },
  preferences: { referralCapacity: 4, paused: false },
  inboxNew: { requests: [row] }, inboxSaved: { requests: [] }, inboxCompleted: { requests: [] },
  profile: { profile: { referralCapacity: 4 } }, impact: null, failed: [], ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe("fetchReferrerHome", () => {
  it("uses a single request when the bundle answers", async () => {
    const fetchMock = vi.fn(async () => json(bundle()));
    vi.stubGlobal("fetch", fetchMock);
    const data = await fetchReferrerHome(async () => null);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(data.access.verified).toBe(true);
    expect(data.fresh).toHaveLength(1);
    expect(data.preferences?.referralCapacity).toBe(4);
  });

  it("returns the verify gate without inbox data for an unverified account", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(bundle({ access: { verifiedCompanyAccess: false }, preferences: null, inboxNew: null, inboxCompleted: null, profile: null }))));
    const data = await fetchReferrerHome(async () => null);
    expect(data.access.verified).toBe(false);
    expect(data.fresh).toEqual([]);
  });

  it("carries the private wall from the bundle, and reads a missing section as no data", async () => {
    const note = { id: 5, message: "You opened the door.", seekerName: "Kavya Menon", roleTitle: "Data Analyst", createdAt: "2026-10-10T09:00:00.000Z" };
    vi.stubGlobal("fetch", vi.fn(async () => json(bundle({ thankYous: { thankYous: [note], total: 4 } }))));
    const withWall = await fetchReferrerHome(async () => null);
    expect(withWall.thankYous).toEqual({ thankYous: [note], total: 4 });
    // A server that has not shipped the wall yet leaves the count unloaded, never zeroed.
    vi.stubGlobal("fetch", vi.fn(async () => json(bundle({ thankYous: null }))));
    expect((await fetchReferrerHome(async () => null)).thankYous).toBeNull();
  });

  // FIRSTVISIT-referrer-settings-truth (§2.27): the server's read model (allocated slots + monthly history) rides in the page's one request.
  it("takes the capacity read model from the bundle without a second request", async () => {
    const fetchMock = vi.fn(async () => json(bundle({ home: { capacity: { total: 3, allocated: 0, usedThisMonth: 28, left: 3 }, routing: { state: "active" }, waiting: 0, expiringSoon: 0 } })));
    vi.stubGlobal("fetch", fetchMock);
    const data = await fetchReferrerHome(async () => null);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(data.monthlyCapacity).toEqual({ total: 3, allocated: 0, usedThisMonth: 28, left: 3, atCapacity: false });
  });

  it("treats a response without allocated slots as not loaded rather than failing the page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(bundle())));
    expect((await fetchReferrerHome(async () => null)).monthlyCapacity).toBeNull();
    const legacy = vi.fn(async () => json(bundle({ home: { capacity: { total: 3, usedThisMonth: 28, left: 0 }, routing: { state: "at_capacity" } } })));
    vi.stubGlobal("fetch", legacy);
    const legacyData = await fetchReferrerHome(async () => null);
    expect(legacy).toHaveBeenCalledTimes(1);
    expect(legacyData.monthlyCapacity).toBeNull();
    expect(legacyData.fresh).toHaveLength(1);
    const fetchMock = vi.fn(async () => json(bundle({ home: { capacity: "broken" } })));
    vi.stubGlobal("fetch", fetchMock);
    const data = await fetchReferrerHome(async () => null);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(data.monthlyCapacity).toBeNull();
    expect(data.fresh).toHaveLength(1);
  });

  it("falls back to the separate endpoints when the bundle is missing", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("home-bundle")) return json({ error: "Not found" }, 404);
      if (url.includes("company-referrals/access")) return json({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" });
      if (url.includes("referrer-preferences")) return json({ preferences: { referralCapacity: 3 } });
      if (url.includes("inbox")) return json({ requests: [] });
      return json({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const data = await fetchReferrerHome(async () => null);
    expect(data.access.verified).toBe(true);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
  });

  it("falls back when a required section failed server-side", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("home-bundle")) return json(bundle({ inboxNew: null, failed: ["inboxNew"] }));
      if (url.includes("company-referrals/access")) return json({ verifiedCompanyAccess: true, workEmailDomain: "acme.com" });
      if (url.includes("referrer-preferences")) return json({ preferences: {} });
      if (url.includes("inbox")) return json({ requests: [row] });
      return json({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const data = await fetchReferrerHome(async () => null);
    expect(data.fresh).toHaveLength(1);
  });

  // BUG-3154: the home learns whether Open to referrals is available for this referrer from the same single request.
  it("carries the Open to referrals verdict from the bundle and asks for it on the separate fallback", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(bundle({ access: { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", openReferralsAvailable: true } }))));
    expect((await fetchReferrerHome(async () => null)).access.openReferralsAvailable).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => json(bundle({ access: { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", openReferralsAvailable: false } }))));
    expect((await fetchReferrerHome(async () => null)).access.openReferralsAvailable).toBe(false);
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("home-bundle")) return json({ error: "Not found" }, 404);
      if (url.includes("company-referrals/access")) return json({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", openReferralsAvailable: false });
      if (url.includes("referrer-preferences")) return json({ preferences: { referralCapacity: 3 } });
      if (url.includes("inbox")) return json({ requests: [] });
      return json({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const fallback = await fetchReferrerHome(async () => null);
    expect(fallback.access.openReferralsAvailable).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/company-referrals/access?openReferrals=1"))).toBe(true);
  });

  // BUG-3347: the same bundle/fallback answer carries whether candidate search can be requested at all.
  it("carries the candidate-search verdict from the bundle and asks for it on the separate fallback", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(bundle({ access: { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", referrerSearchAvailable: true } }))));
    expect((await fetchReferrerHome(async () => null)).access.referrerSearchAvailable).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => json(bundle({ access: { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", referrerSearchAvailable: false } }))));
    expect((await fetchReferrerHome(async () => null)).access.referrerSearchAvailable).toBe(false);
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("home-bundle")) return json({ error: "Not found" }, 404);
      if (url.includes("company-referrals/access")) return json({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", referrerSearchAvailable: false });
      if (url.includes("referrer-preferences")) return json({ preferences: { referralCapacity: 3 } });
      if (url.includes("inbox")) return json({ requests: [] });
      return json({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    const fallback = await fetchReferrerHome(async () => null);
    expect(fallback.access.referrerSearchAvailable).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/company-referrals/access?openReferrals=1&referrerSearch=1"))).toBe(true);
  });

  // D-057 (D-901): a personal-login session needs the in-session work-email step-up before the gated reads; the
  // home data carries that verdict instead of rejecting on them, so the home page can show the step-up in place.
  it("carries codeRequired from the bundle", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(bundle({ access: { verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: true } }))));
    expect((await fetchReferrerHome(async () => null)).access.codeRequired).toBe(true);
  });

  it("returns codeRequired without touching the gated inbox reads when the bundle is refused", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("home-bundle")) return json({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, 403);
      if (url.includes("company-referrals/access")) return json({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A", codeRequired: true });
      return json({ requests: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const data = await fetchReferrerHome(async () => null);
    expect(data.access.verified).toBe(true);
    expect(data.access.codeRequired).toBe(true);
    expect(data.fresh).toEqual([]);
    expect(data.completed).toEqual([]);
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.some(url => url.includes("/api/company-referrals/inbox") || url.includes("/api/referrer-preferences"))).toBe(false);
  });
});

// REFERRER-home-waiting-truth: the saved asks ride in the same bundle, so the page stays one request and the home
// can count what /queue lists. An older server that has not shipped the section is unknown, never an empty list.
describe("fetchReferrerHome saved asks", () => {
  const savedRow = { id: 9, companyDomain: "acme.com", jobFunction: null, status: "pending", createdAt: "2026-10-16T00:00:00.000Z" };
  it("carries the saved asks from the bundle without a second request", async () => {
    const fetchMock = vi.fn(async () => json(bundle({ inboxSaved: { requests: [savedRow] } })));
    vi.stubGlobal("fetch", fetchMock);
    const data = await fetchReferrerHome(async () => null);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(data.saved?.map(item => item.id)).toEqual([9]);
  });
  it("reads a missing saved section as unknown, never as an empty list", async () => {
    const legacy = { ...bundle() } as Record<string, unknown>;
    delete legacy.inboxSaved;
    vi.stubGlobal("fetch", vi.fn(async () => json(legacy)));
    const data = await fetchReferrerHome(async () => null);
    expect(data.saved).toBeNull();
  });
});

describe("fetchReferrerHome with a prefetched bundle", () => {
  it("uses the page-load request once, without asking again", async () => {
    const fetchMock = vi.fn(async () => json(bundle()));
    vi.stubGlobal("fetch", fetchMock);
    (globalThis as unknown as { __swHomeBundle?: unknown }).__swHomeBundle = { at: Date.now(), response: Promise.resolve(json(bundle())) };
    const data = await fetchReferrerHome(async () => null);
    expect(data.fresh).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
    await fetchReferrerHome(async () => null);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ignores a stale or failed prefetch and asks again", async () => {
    const fetchMock = vi.fn(async () => json(bundle()));
    vi.stubGlobal("fetch", fetchMock);
    (globalThis as unknown as { __swHomeBundle?: unknown }).__swHomeBundle = { at: Date.now() - 60_000, response: Promise.resolve(json(bundle())) };
    await fetchReferrerHome(async () => null);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    (globalThis as unknown as { __swHomeBundle?: unknown }).__swHomeBundle = { at: Date.now(), response: Promise.resolve(json({ error: "Sign in" }, 401)) };
    await fetchReferrerHome(async () => null);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("remembers a good bundle load so the page-load prefetch starts next time, and forgets it after a 401", async () => {
    localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async () => json(bundle())));
    await fetchReferrerHome(async () => null);
    expect(localStorage.getItem("sw-home-prefetch-ok")).toBe("1");
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "Sign in" }, 401)));
    (globalThis as unknown as { __swHomeBundle?: unknown }).__swHomeBundle = { at: Date.now(), response: Promise.resolve(json({ error: "Sign in" }, 401)) };
    await fetchReferrerHome(async () => null).catch(() => undefined);
    expect(localStorage.getItem("sw-home-prefetch-ok")).toBeNull();
  });
});

// COPY-ask-words-live-pages (D-180, D-5830): a failed new-request read names referral requests, not asks.
describe("fetchReferrerHome failures use referral-request wording", () => {
  it("names a failed new-request read with referral-request wording", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("home-bundle")) return json({ error: "Not found" }, 404);
      if (url.includes("company-referrals/access")) return json({ verifiedCompanyAccess: true, workEmailDomain: "acme.com", companyName: "Acme", companyInitials: "A" });
      if (url.includes("referrer-preferences")) return json({ preferences: { referralCapacity: 3 } });
      if (url.includes("scope=new")) return json({}, 200);
      if (url.includes("inbox")) return json({ requests: [] });
      return json({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchReferrerHome(async () => null)).rejects.toThrow("We could not load new referral requests.");
  });
});
