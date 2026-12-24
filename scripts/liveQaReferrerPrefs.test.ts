// @vitest-environment node
// QA-referrer-prefs-fixture (D-1181, D-492 proof item 7): the pure checks and the runner core of the manual
// referrer-prefs Live QA mode, against fictional in-memory accounts. Nothing here reaches a network.
import { describe, expect, it } from "vitest";
import { REFERRER_AREAS } from "../shared/jobFunctions";
import {
  FIXTURE_AREAS, HOME_SAVED_REASON, MODE, NEW_LIMIT, PREFS_ROUTES, PREFS_WIDTHS, QUIET_MS, SETUP_READY_HEADING, allowedCall, captureName,
  exitCodeOf, expectedNotificationLine, expectedSetupSummary, finalProblems, homeProblems, inboxOf, journalOf, markdownOf, ownApiRequest,
  pageQuiet, pageRequestAllowed, pageSettled, preferencesOf, preflight, recheckProblems, releaseProblems, runVerdict, settleProgress, setupProblems, undoDecision,
} from "./liveQaReferrerPrefs.mjs";
import { IdentityDrift, makeAccountApi, recoverFromJournal, runHoldGate, runPrefsFixture, runReferrerPrefs } from "./live-qa-referrer-prefs.mjs";

type Prefs = { referralCapacity: number; preferAreas: string[]; preferLevels: string[]; referrerVisibility: "anon" | "named"; notifyNewAsk: boolean; notifyDigest: boolean; paused: boolean };
type Reply = { status: number; body: unknown };
type Visit = Record<string, unknown>;

const WEB = "a".repeat(40);
const API = "b".repeat(40);
// Fictional request ids, distinctive so the tests can prove no summary ever carries one.
const [R1, R2, R3, PRIOR] = [91017, 91023, 91031, 90559];
// D-1191: ten more, so the limit of ten can be met and passed.
const MANY = Array.from({ length: 11 }, (_, index) => 92003 + index * 7);
const prefs = (over: Partial<Prefs> = {}): Prefs => ({ referralCapacity: 3, preferAreas: [], preferLevels: [], referrerVisibility: "anon", notifyNewAsk: true, notifyDigest: false, paused: false, ...over });

type Options = {
  newIds?: number[]; savedIds?: number[]; prefs?: Partial<Prefs>; mineExtra?: Record<number, string>; mineMissing?: number[];
  codeRequired?: boolean | undefined; routing?: string; left?: number;
};

/** One fictional demo referrer and seeker with the server's inbox rules: New = pending and not saved by you. */
function world(options: Options = {}) {
  const state = {
    prefs: prefs(options.prefs),
    requests: new Map<number, { saved: boolean; status: string }>(),
    mine: new Map<number, string>(),
    identity: { seeker: true, referrer: true },
    codeRequired: "codeRequired" in options ? options.codeRequired : false,
    routing: options.routing ?? "active",
    left: options.left ?? 3,
  };
  for (const id of options.newIds ?? [R1, R2]) { state.requests.set(id, { saved: false, status: "pending" }); state.mine.set(id, "pending"); }
  for (const id of options.savedIds ?? []) state.requests.set(id, { saved: true, status: "pending" });
  for (const [id, status] of Object.entries(options.mineExtra ?? {})) state.mine.set(Number(id), status);
  for (const id of options.mineMissing ?? []) state.mine.delete(id);
  const rows = (saved: boolean) => [...state.requests].filter(([, row]) => row.saved === saved && row.status === "pending").map(([id, row]) => ({ id, status: row.status }));
  const writes: string[] = [];
  const reads: string[] = [];
  const faults = {
    deny: new Set<string>(),
    malformed: new Set<string>(),
    /** Runs before a write reaches the fake server: "lose" applies it and loses the answer, "drop" loses it unapplied, "fail" answers 500 unapplied. */
    write: (_method: string, _target: string, _body: unknown): "lose" | "drop" | "fail" | void => undefined,
    afterWrite: (_method: string, _target: string, _body: unknown): void => undefined,
  };
  const answer = (target: string): Reply => {
    if (faults.deny.has(target)) return { status: 403, body: { error: "no" } };
    if (faults.malformed.has(target)) return { status: 200, body: { unexpected: true } };
    switch (target) {
      case "/api/company-referrals/access": return { status: 200, body: { verifiedCompanyAccess: true, workEmailDomain: "fictional.example", companyName: null, companyInitials: null, ...(state.codeRequired === undefined ? {} : { codeRequired: state.codeRequired }) } };
      case "/api/referrer-preferences": return { status: 200, body: { preferences: { ...state.prefs } } };
      case "/api/company-referrals/inbox?scope=new": return { status: 200, body: { requests: rows(false), scope: "new", hasEverReviewed: true } };
      case "/api/company-referrals/inbox?scope=saved": return { status: 200, body: { requests: rows(true), scope: "saved", hasEverReviewed: true } };
      case "/api/referrer/home-bundle": return { status: 200, body: {
        access: { verifiedCompanyAccess: true, workEmailDomain: "fictional.example" }, preferences: { ...state.prefs },
        inboxNew: { requests: rows(false), scope: "new", hasEverReviewed: true }, inboxCompleted: { requests: [], scope: "completed" },
        home: { capacity: { total: 3, allocated: 3 - state.left, usedThisMonth: 0, left: state.left }, routing: { state: state.routing }, waiting: rows(false).length, expiringSoon: 0 },
        failed: [], unavailable: [],
      } };
      case "/api/company-referrals/mine": return { status: 200, body: { requests: [...state.mine].map(([id, status]) => ({ id, status })), expiredRequestIds: [] } };
      default: throw new Error(`the fake server has no ${target}`);
    }
  };
  const apply = (method: string, target: string, body: unknown): Reply => {
    if (method === "PUT" && target === "/api/referrer-preferences") {
      state.prefs = { ...state.prefs, preferAreas: [...(body as { preferAreas: string[] }).preferAreas] };
      return { status: 200, body: { preferences: { ...state.prefs } } };
    }
    const id = Number(/\/(\d+)\/save$/.exec(target)?.[1]);
    const row = state.requests.get(id);
    if (!row || row.status !== "pending") return { status: 409, body: { error: "This private referral request is no longer available to save" } };
    row.saved = (body as { saved: boolean }).saved;
    return { status: 200, body: { requestId: id, saved: row.saved } };
  };
  const api = (role: "seeker" | "referrer") => ({
    identity: async () => (state.identity[role] ? null : `${role} is not the expected demo account`),
    read: async (target: string) => { reads.push(`${role} ${target}`); return answer(target); },
    write: async (method: string, target: string, body: unknown) => {
      if (!state.identity[role]) throw new IdentityDrift();
      writes.push(`${method} ${target} ${JSON.stringify(body)}`);
      const fault = faults.write(method, target, body);
      if (fault === "fail") return { status: 500, body: { error: "unavailable" } };
      if (fault === "drop") throw new Error("socket hang up");
      const reply = apply(method, target, body);
      faults.afterWrite(method, target, body);
      if (fault === "lose") throw new Error("socket hang up");
      return reply;
    },
  });
  const visits: { route: string; width: number; file: string }[] = [];
  const discarded: string[] = [];
  const pageHook = { before: (_route: string, _width: number): void => undefined };
  const pages = {
    visit: async (route: string, viewport: { width: number }, file: string): Promise<Visit> => {
      pageHook.before(route, viewport.width);
      visits.push({ route, width: viewport.width, file });
      const ready = state.prefs.preferAreas.length > 0 && rows(false).length === 0;
      if (route === "/referrer-home") return {
        path: route, status: 200, redirected: false, captured: true, loading: false, alerts: 0,
        reason: ready ? HOME_SAVED_REASON : "Review the referral requests waiting for you.", primary: ready ? [] : ["Open referral queue"],
        editLinks: ready ? [{ text: "Edit referral settings", href: "/referrer-setup" }] : [], waitingCount: rows(false).length, waitingRows: rows(false).length,
      };
      return {
        path: route, status: 200, redirected: false, captured: true, loading: false, alerts: 0,
        currentStep: ready ? "Ready" : "Roles", rolesWizard: !ready, saved: ready, heading: ready ? SETUP_READY_HEADING : null,
        summary: ready ? expectedSetupSummary(state.prefs) : null, notifications: ready ? expectedNotificationLine(state.prefs) : null,
        editButtons: ready ? 1 : 0, homeLinks: ready ? [{ text: "Go to referrer home", href: "/referrer-home" }] : [],
      };
    },
    discard: async (files: string[]) => { discarded.push(...files); },
  };
  const releases: { web: string; api: string }[] = [];
  const releaseHook = { next: (): { web: string; api: string } => ({ web: WEB, api: API }) };
  const release = async () => { const value = releaseHook.next(); releases.push(value); return value; };
  let stored: unknown = null;
  const journalHook = { fail: false };
  const journal = {
    load: async () => (stored === null ? null : JSON.parse(JSON.stringify(stored))),
    save: async (value: unknown) => { if (journalHook.fail) throw new Error("disk full"); stored = JSON.parse(JSON.stringify(value)); },
    peek: () => stored as { restored: boolean; changes: { kind: string; state: string }[] } | null,
  };
  const initial = { prefs: { ...state.prefs }, fresh: rows(false).map(row => row.id), saved: rows(true).map(row => row.id) };
  return {
    state, writes, reads, faults, pages, visits, discarded, pageHook, release, releases, releaseHook, journal, journalHook, initial,
    seeker: api("seeker"), referrer: api("referrer"),
    fresh: () => rows(false).map(row => row.id).sort((a, b) => a - b),
    saved: () => rows(true).map(row => row.id).sort((a, b) => a - b),
  };
}

const run = (w: ReturnType<typeof world>, extra: Record<string, unknown> = {}) => runPrefsFixture({ seeker: w.seeker, referrer: w.referrer, pages: w.pages, release: w.release, journal: w.journal, ...extra });
const noIds = (value: unknown) => { const text = JSON.stringify(value); for (const id of [R1, R2, R3, PRIOR, ...MANY]) expect(text).not.toContain(String(id)); };

describe("the mode's fixed shape", () => {
  it("captures the two real routes at 1280 and 390 only", () => {
    expect(MODE).toBe("referrer-prefs");
    expect(PREFS_ROUTES).toEqual(["/referrer-home", "/referrer-setup"]);
    expect(PREFS_WIDTHS.map(viewport => viewport.width)).toEqual([1280, 390]);
    // D-1191 raised D-1181's limit of two to ten.
    expect(NEW_LIMIT).toBe(10);
  });

  it("sets only the first shared referrer area, Engineering", () => {
    expect(FIXTURE_AREAS).toEqual(["Engineering"]);
    expect(FIXTURE_AREAS[0]).toBe(REFERRER_AREAS[0]);
  });

  it("names captures by route and width only", () => {
    expect(captureName("/referrer-home", 1280)).toBe("referrer-home-1280.png");
    expect(captureName("/referrer-setup", 390)).toBe("referrer-setup-390.png");
    expect(() => captureName("/inbox", 390)).toThrow();
    expect(() => captureName("/referrer-home", 320)).toThrow();
  });

  it("waits past the sign-in screen before auth resolves, and for loading markers to clear", () => {
    // D-1181: the sign-in screen renders before auth resolves and has neither loading marker, so the capture raced.
    expect(pageSettled({ hasMain: true, screen: "referrer-home-sign-in", busy: false, checking: false })).toBe(false);
    expect(pageSettled({ hasMain: true, screen: "referrer-setup-sign-in", busy: false, checking: false })).toBe(false);
    expect(pageSettled({ hasMain: true, screen: "referrer-home", busy: true, checking: false })).toBe(false);
    expect(pageSettled({ hasMain: true, screen: "referrer-home", busy: false, checking: true })).toBe(false);
    expect(pageSettled({ hasMain: false, screen: null, busy: false, checking: false })).toBe(false);
    expect(pageSettled({ hasMain: true, screen: "referrer-home", busy: false, checking: false })).toBe(true);
    expect(pageSettled({ hasMain: true, screen: "referrer-setup", busy: false, checking: false })).toBe(true);
  });

  it("waits for the lazy below-the-fold panels: quiet needs the settled page and no API request in flight", () => {
    // D-1181, BUG-5290: the home's lazy panels mount after the main content and fetch their own reads; the capture must wait.
    expect(pageQuiet({ hasMain: true, busy: false, inFlight: 0 })).toBe(true);
    expect(pageQuiet({ hasMain: true, busy: true, inFlight: 0 })).toBe(false);
    expect(pageQuiet({ hasMain: true, busy: false, inFlight: 1 })).toBe(false);
    expect(pageQuiet({ hasMain: false, busy: false, inFlight: 0 })).toBe(false);
    expect(pageQuiet({ hasMain: true, screen: "referrer-home-sign-in", busy: false, checking: false, inFlight: 0 })).toBe(false);
    expect(pageQuiet({ hasMain: true, screen: "referrer-home", busy: false, checking: true, inFlight: 0 })).toBe(false);
    expect(pageQuiet({ hasMain: true, screen: "referrer-home", busy: false, checking: false, inFlight: 0 })).toBe(true);
  });

  it("counts only same-origin /api/ requests as in flight", () => {
    // BUG-5290: the quiet window waits on our own API calls, not assets or other origins.
    const origin = "https://fixture.example";
    expect(ownApiRequest(`${origin}/api/referrer/home-bundle?x=1`, origin)).toBe(true);
    expect(ownApiRequest(`${origin}/assets/index.js`, origin)).toBe(false);
    expect(ownApiRequest("https://cloudflareinsights.com/api/x", origin)).toBe(false);
    expect(ownApiRequest("not a url", origin)).toBe(false);
  });
});

describe("the settle window holds until the page stays quiet (BUG-5290)", () => {
  const settled = { hasMain: true, screen: "referrer-home", busy: false, checking: false };
  const poll = (nowMs: number, quietSinceMs: number | null, over: Record<string, unknown> = {}) =>
    settleProgress({ state: settled, apiInFlight: 0, nowMs, quietSinceMs, ...over });

  it("settles only after the quiet state has held for about a second", () => {
    expect(QUIET_MS).toBe(1000);
    const first = poll(1000, null);
    expect(first).toEqual({ settled: false, quietSinceMs: 1000 });
    expect(poll(1999, first.quietSinceMs).settled).toBe(false);
    expect(poll(2000, first.quietSinceMs).settled).toBe(true);
  });

  it("restarts the window when a second wave of panel API calls starts inside it", () => {
    const first = poll(1000, null);
    // 600 ms in, the lazy panels fire their API calls: the page is not quiet any more.
    const wave = poll(1600, first.quietSinceMs, { apiInFlight: 1 });
    expect(wave).toEqual({ settled: false, quietSinceMs: null });
    // The calls finish, and the full window must run again from the first quiet poll afterwards.
    const after = poll(1850, wave.quietSinceMs);
    expect(after).toEqual({ settled: false, quietSinceMs: 1850 });
    expect(poll(2849, after.quietSinceMs).settled).toBe(false);
    expect(poll(2850, after.quietSinceMs).settled).toBe(true);
  });

  it("restarts the window on a busy section, a checking step, the sign-in screen or a missing main", () => {
    const first = poll(1000, null);
    for (const state of [
      { ...settled, busy: true },
      { ...settled, checking: true },
      { ...settled, screen: "referrer-home-sign-in" },
      { ...settled, hasMain: false },
    ]) {
      expect(settleProgress({ state, apiInFlight: 0, nowMs: 1500, quietSinceMs: first.quietSinceMs }), JSON.stringify(state)).toEqual({ settled: false, quietSinceMs: null });
    }
  });
});

describe("guards: exact methods, paths, queries and bodies", () => {
  it("lets each demo account read only its own fixed list", () => {
    for (const target of ["/api/trpc/auth.me", "/api/company-referrals/access", "/api/referrer-preferences", "/api/company-referrals/inbox?scope=new", "/api/company-referrals/inbox?scope=saved", "/api/referrer/home-bundle"]) {
      expect(allowedCall({ role: "referrer", method: "GET", target }), target).toBe(true);
    }
    expect(allowedCall({ role: "seeker", method: "GET", target: "/api/company-referrals/mine" })).toBe(true);
    expect(allowedCall({ role: "seeker", method: "GET", target: "/api/trpc/auth.me" })).toBe(true);
    for (const [role, target] of [
      ["seeker", "/api/referrer-preferences"], ["referrer", "/api/company-referrals/mine"], ["referrer", "/api/company-referrals/inbox"],
      ["referrer", "/api/company-referrals/inbox?scope=completed"], ["referrer", "/api/company-referrals/inbox?scope=new&x=1"],
      ["referrer", "/api/referrer-preferences/../admin"], ["referrer", "/api/admin/activity"], ["referrer", "https://elsewhere.example/api/referrer-preferences"],
      ["employer", "/api/trpc/auth.me"],
    ]) expect(allowedCall({ role, method: "GET", target }), `${role} ${target}`).toBe(false);
    expect(allowedCall({ role: "referrer", method: "GET", target: "/api/referrer-preferences", body: {} })).toBe(false);
  });

  it("allows only the two reversible referrer writes, with exact bodies", () => {
    expect(allowedCall({ role: "referrer", method: "PUT", target: "/api/referrer-preferences", body: { preferAreas: ["Engineering"] } })).toBe(true);
    expect(allowedCall({ role: "referrer", method: "PUT", target: "/api/referrer-preferences", body: { preferAreas: [] } })).toBe(true);
    expect(allowedCall({ role: "referrer", method: "POST", target: `/api/company-referrals/${R1}/save`, body: { saved: true } })).toBe(true);
    expect(allowedCall({ role: "referrer", method: "POST", target: `/api/company-referrals/${R1}/save`, body: { saved: false } })).toBe(true);
    for (const [method, target, body] of [
      ["PUT", "/api/referrer-preferences", { preferAreas: ["Engineering"], paused: false }],
      ["PUT", "/api/referrer-preferences", { preferAreas: ["Design"] }],
      ["PUT", "/api/referrer-preferences", { preferAreas: ["Engineering", "Data"] }],
      ["PUT", "/api/referrer-preferences", { paused: true }],
      ["PUT", "/api/referrer-preferences", { referralCapacity: 15 }],
      ["POST", `/api/company-referrals/${R1}/save`, { saved: "true" }],
      ["POST", `/api/company-referrals/${R1}/save`, { saved: true, note: "x" }],
      ["POST", `/api/company-referrals/${R1}/save`, undefined],
      ["POST", "/api/company-referrals/0/save", { saved: true }],
      ["POST", `/api/company-referrals/${R1}/claim`, {}],
      ["POST", `/api/company-referrals/${R1}/one-click-review`, { decision: "pass" }],
      ["POST", `/api/company-referrals/${R1}/withdraw`, {}],
      ["POST", "/api/company-referrals", {}],
      ["DELETE", "/api/referrer-preferences", undefined],
      ["PATCH", "/api/referrer-preferences", { preferAreas: [] }],
    ] as const) expect(allowedCall({ role: "referrer", method, target, body }), `${method} ${target} ${JSON.stringify(body)}`).toBe(false);
    expect(allowedCall({ role: "seeker", method: "POST", target: `/api/company-referrals/${R1}/save`, body: { saved: true } })).toBe(false);
  });

  it("keeps browser pages read-only and on the two routes of the given origin", () => {
    const origin = "https://fixture.example";
    const ok = (method: string, url: string, isNavigation = false) => pageRequestAllowed({ method, url, isNavigation, origin });
    expect(ok("GET", `${origin}/referrer-home`, true)).toBe(true);
    expect(ok("GET", `${origin}/referrer-setup`, true)).toBe(true);
    expect(ok("GET", `${origin}/api/referrer/home-bundle`)).toBe(true);
    expect(ok("GET", "https://cdn.fixture-assets.example/app.js")).toBe(true);
    expect(ok("POST", `${origin}/api/referrer-preferences`)).toBe(false);
    expect(ok("PUT", `${origin}/api/referrer-preferences`)).toBe(false);
    expect(ok("POST", `${origin}/api/company-referrals/${R1}/save`)).toBe(false);
    expect(ok("GET", `${origin}/admin`, true)).toBe(false);
    expect(ok("GET", `${origin}/api/admin/activity`)).toBe(false);
    expect(ok("GET", `${origin}/inbox`, true)).toBe(false);
    expect(ok("GET", "https://elsewhere.example/referrer-home", true)).toBe(false);
    expect(ok("GET", "https://user:secret@fixture.example/referrer-home", true)).toBe(false);
    expect(ok("GET", "javascript:alert(1)")).toBe(false);
    expect(ok("GET", "not a url")).toBe(false);
  });
});

describe("account adapter", () => {
  const fakeRequest = (answers: Record<string, { status: number; body?: unknown }>) => {
    const sent: { method: string; url: string; data: unknown; maxRedirects: unknown }[] = [];
    return {
      sent,
      request: {
        fetch: async (url: string, options: { method: string; data?: unknown; maxRedirects?: number }) => {
          sent.push({ method: options.method, url, data: options.data, maxRedirects: options.maxRedirects });
          const key = `${options.method} ${new URL(url).pathname}${new URL(url).search}`;
          const reply = answers[key] ?? { status: 404, body: null };
          return { status: () => reply.status, json: async () => reply.body ?? null };
        },
      },
    };
  };
  const me = (email: string) => ({ status: 200, body: { result: { data: { json: { email } } } } });

  it("refuses anything outside the allow-list before sending", async () => {
    const fake = fakeRequest({});
    const api = makeAccountApi({ request: fake.request, origin: "https://fixture.example", audience: "referrer", expectedEmail: "fixture.referrer@fictional.example" });
    await expect(api.read("/api/admin/activity")).rejects.toThrow("outside the allow-list");
    await expect(api.write("PUT", "/api/referrer-preferences", { paused: true })).rejects.toThrow("outside the allow-list");
    expect(fake.sent).toEqual([]);
  });

  it("refuses redirects and never follows one", async () => {
    const fake = fakeRequest({ "GET /api/referrer-preferences": { status: 302, body: null } });
    const api = makeAccountApi({ request: fake.request, origin: "https://fixture.example", audience: "referrer", expectedEmail: "fixture.referrer@fictional.example" });
    await expect(api.read("/api/referrer-preferences")).rejects.toThrow("redirect");
    expect(fake.sent.every(item => item.maxRedirects === 0)).toBe(true);
  });

  it("re-verifies the identity before every write and sends nothing when it drifted", async () => {
    const fake = fakeRequest({ "GET /api/trpc/auth.me": me("someone.else@fictional.example") });
    const api = makeAccountApi({ request: fake.request, origin: "https://fixture.example", audience: "referrer", expectedEmail: "fixture.referrer@fictional.example" });
    expect(await api.identity()).toMatch(/not the expected/);
    await expect(api.write("PUT", "/api/referrer-preferences", { preferAreas: ["Engineering"] })).rejects.toBeInstanceOf(IdentityDrift);
    expect(fake.sent.filter(item => item.method !== "GET")).toEqual([]);
  });

  it("sends an allowed write with its exact body once the identity matches", async () => {
    const fake = fakeRequest({ "GET /api/trpc/auth.me": me("Fixture.Referrer@fictional.example"), "POST /api/company-referrals/91017/save": { status: 200, body: { requestId: R1, saved: true } } });
    const api = makeAccountApi({ request: fake.request, origin: "https://fixture.example", audience: "referrer", expectedEmail: "fixture.referrer@fictional.example" });
    expect(await api.write("POST", `/api/company-referrals/${R1}/save`, { saved: true })).toEqual({ status: 200, body: { requestId: R1, saved: true } });
    expect(fake.sent.at(-1)).toMatchObject({ method: "POST", url: `https://fixture.example/api/company-referrals/${R1}/save`, data: { saved: true }, maxRedirects: 0 });
  });
});

describe("preflight", () => {
  const reads = (w: ReturnType<typeof world>) => ({
    access: { verifiedCompanyAccess: true, workEmailDomain: "fictional.example", codeRequired: w.state.codeRequired },
    preferences: preferencesOf({ status: 200, body: { preferences: w.state.prefs } }),
    fresh: inboxOf({ status: 200, body: { scope: "new", requests: w.fresh().map(id => ({ id, status: "pending" })) } }, "new"),
    saved: inboxOf({ status: 200, body: { scope: "saved", requests: w.saved().map(id => ({ id, status: "pending" })) } }, "saved"),
  });

  it("reads preferences and inbox scopes strictly, failing closed", () => {
    expect(preferencesOf({ status: 200, body: { preferences: prefs() } })).toEqual(prefs());
    expect(preferencesOf({ status: 403, body: { preferences: prefs() } })).toBeNull();
    expect(preferencesOf({ status: 200, body: { preferences: { ...prefs(), paused: undefined } } })).toBeNull();
    expect(inboxOf({ status: 200, body: { scope: "new", requests: [{ id: R1, status: "pending" }] } }, "new")?.ids).toEqual([R1]);
    expect(inboxOf({ status: 200, body: { scope: "saved", requests: [] } }, "new")).toBeNull();
    expect(inboxOf({ status: 200, body: { scope: "new", requests: [{ id: R1, status: "pending" }, { id: R1, status: "pending" }] } }, "new")).toBeNull();
    expect(inboxOf({ status: 200, body: { scope: "new", requests: [{ id: -4, status: "pending" }] } }, "new")).toBeNull();
  });

  it("plans the area change only for an empty list, and a save for each confirmed New request", () => {
    const w = world({ newIds: [R1, R2], savedIds: [PRIOR] });
    const bundle = { access: { verifiedCompanyAccess: true, workEmailDomain: "fictional.example" }, preferences: w.state.prefs, inboxNew: { ids: [R1, R2] }, home: { routing: { state: "active" }, capacity: { left: 3 }, waiting: 2 }, failed: [], unavailable: [] };
    const mine = [{ id: R1, status: "pending" }, { id: R2, status: "pending" }];
    const result = preflight({ ...reads(w), bundle, mine });
    expect(result.ok).toBe(true);
    expect(result.plan).toEqual({ setAreas: true, save: [R1, R2] });
    expect(result.snapshot).toEqual({ preferences: w.state.prefs, newIds: [R1, R2], savedIds: [PRIOR] });
    const kept = world({ newIds: [], prefs: { preferAreas: ["Data"] } });
    const keptResult = preflight({ ...reads(kept), bundle: { ...bundle, preferences: kept.state.prefs, inboxNew: { ids: [] } }, mine: [] });
    expect(keptResult.plan).toEqual({ setAreas: false, save: [] });
  });

  it("stops on overlapping or non-pending scopes", () => {
    const w = world({ newIds: [R1], savedIds: [] });
    const base = reads(w);
    const bundle = { access: { verifiedCompanyAccess: true, workEmailDomain: "fictional.example" }, preferences: w.state.prefs, inboxNew: { ids: [R1] }, home: { routing: { state: "active" }, capacity: { left: 3 }, waiting: 1 }, failed: [], unavailable: [] };
    const overlap = preflight({ ...base, saved: { ids: [R1], rows: [{ id: R1, status: "pending" }] }, bundle, mine: [{ id: R1, status: "pending" }] });
    expect(overlap.ok).toBe(false);
    expect(overlap.problems.join(" ")).toMatch(/overlap/);
    const closed = preflight({ ...base, fresh: { ids: [R1], rows: [{ id: R1, status: "approved" }] }, bundle, mine: [{ id: R1, status: "approved" }] });
    expect(closed.ok).toBe(false);
    expect(closed.problems.join(" ")).toMatch(/not pending/);
  });
});

describe("the runner prepares, captures and restores", () => {
  it("saves each New request and sets the empty area list, captures four screens, then restores exactly", async () => {
    const w = world({ newIds: [R1, R2], savedIds: [PRIOR] });
    const { code, summary } = await run(w);
    expect(summary.problems).toEqual([]);
    expect(code).toBe(0);
    expect(w.writes).toEqual([
      'PUT /api/referrer-preferences {"preferAreas":["Engineering"]}',
      `POST /api/company-referrals/${R1}/save {"saved":true}`,
      `POST /api/company-referrals/${R2}/save {"saved":true}`,
      `POST /api/company-referrals/${R2}/save {"saved":false}`,
      `POST /api/company-referrals/${R1}/save {"saved":false}`,
      'PUT /api/referrer-preferences {"preferAreas":[]}',
    ]);
    expect(w.visits.map(visit => visit.file)).toEqual(["referrer-home-1280.png", "referrer-home-390.png", "referrer-setup-1280.png", "referrer-setup-390.png"]);
    expect(summary.captures.every((entry: { ok: boolean }) => entry.ok)).toBe(true);
    expect(summary.restoration).toBe("verified");
    expect(summary.changes).toEqual({ areas: 1, saves: 2 });
    expect(summary.preflight).toMatchObject({ newCount: 2, savedCount: 1, areasWereEmpty: true, stop: null });
    expect(summary.release).toEqual({ web: WEB, api: API });
    expect(w.state.prefs).toEqual(w.initial.prefs);
    expect(w.fresh()).toEqual([R1, R2]);
    expect(w.saved()).toEqual([PRIOR]);
    expect(w.journal.peek()?.restored).toBe(true);
    noIds(summary);
    noIds(markdownOf(summary));
  });

  it("journals each intent before it sends it", async () => {
    const w = world({ newIds: [R1] });
    const seen: string[] = [];
    w.faults.write = (method, target) => { seen.push(`${method} ${target} after journal state ${w.journal.peek()?.changes.at(-1)?.state}`); };
    await run(w);
    expect(seen.slice(0, 2)).toEqual([
      "PUT /api/referrer-preferences after journal state intent",
      `POST /api/company-referrals/${R1}/save after journal state intent`,
    ]);
  });

  it("prepares and restores exactly ten New requests, the limit (D-1191)", async () => {
    const ten = MANY.slice(0, 10);
    const w = world({ newIds: ten });
    const { code, summary } = await run(w);
    expect(summary.problems).toEqual([]);
    expect(code).toBe(0);
    const sorted = [...ten].sort((a, b) => a - b);
    expect(w.writes).toEqual([
      'PUT /api/referrer-preferences {"preferAreas":["Engineering"]}',
      ...sorted.map(id => `POST /api/company-referrals/${id}/save {"saved":true}`),
      ...[...sorted].reverse().map(id => `POST /api/company-referrals/${id}/save {"saved":false}`),
      'PUT /api/referrer-preferences {"preferAreas":[]}',
    ]);
    expect(summary.changes).toEqual({ areas: 1, saves: 10 });
    expect(summary.preflight).toMatchObject({ newCount: 10, stop: null });
    expect(summary.restoration).toBe("verified");
    expect(w.fresh()).toEqual(sorted);
    noIds(summary);
  });

  it("stops before any write, preference changes included, when more than ten requests are New", async () => {
    const w = world({ newIds: MANY });
    const { code, summary } = await run(w);
    expect(code).toBe(1);
    expect(w.writes).toEqual([]);
    expect(w.visits).toEqual([]);
    expect(w.journal.peek()).toBeNull();
    expect(summary.preflight).toMatchObject({ newCount: 11, stop: "cap" });
    expect(summary.problems.join(" ")).toContain("11 New requests are waiting, more than 10");
    expect(summary.restoration).toBe("not-needed");
    noIds(summary);
  });

  it("stops before any write when a read is denied, malformed or the session needs a code", async () => {
    for (const setup of [
      (w: ReturnType<typeof world>) => w.faults.deny.add("/api/referrer-preferences"),
      (w: ReturnType<typeof world>) => w.faults.deny.add("/api/company-referrals/mine"),
      (w: ReturnType<typeof world>) => w.faults.malformed.add("/api/company-referrals/inbox?scope=saved"),
      (w: ReturnType<typeof world>) => w.faults.malformed.add("/api/referrer/home-bundle"),
    ]) {
      const w = world();
      setup(w);
      const { code } = await run(w);
      expect(code).toBe(1);
      expect(w.writes).toEqual([]);
    }
    for (const options of [{ codeRequired: true }, { codeRequired: undefined }, { prefs: { paused: true } }, { routing: "at_capacity", left: 0 }] as Options[]) {
      const w = world(options);
      const { code, summary } = await run(w);
      expect(code, JSON.stringify(options)).toBe(1);
      expect(w.writes).toEqual([]);
      expect(summary.preflight.stop).toBe("precondition");
    }
  });

  it("refuses mixed, unknown or changed records before any write", async () => {
    for (const options of [
      { newIds: [R1, R2], mineMissing: [R2] },
      { newIds: [R1], mineExtra: { [R1]: "withdrawn" } },
    ] as Options[]) {
      const w = world(options);
      const { code, summary } = await run(w);
      expect(code).toBe(1);
      expect(w.writes).toEqual([]);
      expect(summary.problems.join(" ")).toMatch(/demo seeker/);
      noIds(summary);
    }
  });

  it("stops before any write when the identity drifted", async () => {
    const w = world();
    w.state.identity.seeker = false;
    expect((await run(w)).code).toBe(1);
    expect(w.writes).toEqual([]);
  });

  it("leaves existing areas and prior saves alone", async () => {
    const w = world({ newIds: [R1], savedIds: [PRIOR], prefs: { preferAreas: ["Data"], preferLevels: ["Senior"], referralCapacity: 5 } });
    const { code, summary } = await run(w);
    expect(code).toBe(0);
    expect(w.writes.some(write => write.startsWith("PUT"))).toBe(false);
    expect(w.writes.some(write => write.includes(`/${PRIOR}/`))).toBe(false);
    expect(summary.changes).toEqual({ areas: 0, saves: 1 });
    expect(w.state.prefs.preferAreas).toEqual(["Data"]);
    expect(w.saved()).toEqual([PRIOR]);
  });

  it("makes no write when the state already qualifies", async () => {
    const w = world({ newIds: [], savedIds: [PRIOR], prefs: { preferAreas: ["Engineering"] } });
    const { code, summary } = await run(w);
    expect(code).toBe(0);
    expect(w.writes).toEqual([]);
    expect(w.visits).toHaveLength(4);
    expect(summary.changes).toEqual({ areas: 0, saves: 0 });
    expect(summary.restoration).toBe("not-needed");
  });

  it("stops on a new arrival, never expands the initial set, and restores its own changes", async () => {
    const w = world({ newIds: [R1, R2] });
    w.faults.afterWrite = (method, target) => {
      if (method === "POST" && target.includes(`/${R1}/`) && !w.state.requests.has(R3)) { w.state.requests.set(R3, { saved: false, status: "pending" }); w.state.mine.set(R3, "pending"); }
    };
    const { code, summary } = await run(w);
    expect(code).toBe(1);
    expect(w.writes.some(write => write.includes(`/${R2}/save {"saved":true}`))).toBe(false);
    expect(w.writes.some(write => write.includes(`/${R3}/`))).toBe(false);
    expect(w.visits).toEqual([]);
    expect(summary.problems.join(" ")).toMatch(/1 new request arrived/);
    expect(summary.restoration).toBe("verified");
    expect(w.state.prefs.preferAreas).toEqual([]);
    expect(w.saved()).toEqual([]);
    noIds(summary);
  });

  it("verifies a lost response by reading back, without retrying the write", async () => {
    const w = world({ newIds: [R1] });
    w.faults.write = (method, target, body) => (method === "POST" && target.includes(`/${R1}/`) && (body as { saved: boolean }).saved ? "lose" : undefined);
    const { code, summary } = await run(w);
    expect(code).toBe(0);
    expect(w.writes.filter(write => write.includes(`/${R1}/save {"saved":true}`))).toHaveLength(1);
    expect(summary.restoration).toBe("verified");
    expect(w.saved()).toEqual([]);
  });

  it("stops when a lost write did not apply, and restores what did", async () => {
    const w = world({ newIds: [R1, R2] });
    w.faults.write = (method, target) => (method === "POST" && target.includes(`/${R2}/`) ? "drop" : undefined);
    const { code, summary } = await run(w);
    expect(code).toBe(1);
    expect(summary.problems.join(" ")).toMatch(/one saved request did not apply/);
    expect(w.writes.filter(write => write.includes(`/${R2}/`))).toHaveLength(1);
    expect(summary.restoration).toBe("verified");
    expect(w.fresh()).toEqual([R1, R2]);
    expect(w.state.prefs.preferAreas).toEqual([]);
  });

  it("verifies a lost undo response by reading back", async () => {
    const w = world({ newIds: [R1] });
    w.faults.write = (method, target, body) => (method === "POST" && target.includes(`/${R1}/`) && !(body as { saved: boolean }).saved ? "lose" : undefined);
    const { code, summary } = await run(w);
    expect(code).toBe(0);
    expect(summary.restoration).toBe("verified");
  });

  it("stops on cancellation before the next write and still restores", async () => {
    const w = world({ newIds: [R1, R2] });
    const controller = new AbortController();
    w.faults.afterWrite = method => { if (method === "PUT") controller.abort(); };
    const { code, summary } = await run(w, { signal: controller.signal });
    expect(code).toBe(1);
    expect(w.writes.filter(write => write.endsWith('{"saved":true}'))).toEqual([]);
    expect(summary.problems.join(" ")).toMatch(/cancelled/);
    expect(summary.restoration).toBe("verified");
    expect(w.state.prefs.preferAreas).toEqual([]);
  });

  it("keeps cleanup time in reserve", async () => {
    const w = world({ newIds: [R1, R2] });
    let clock = 0;
    w.faults.afterWrite = method => { if (method === "PUT") clock = 10_000; };
    const { code, summary } = await run(w, { now: () => clock, deadline: 12_000, reserveMs: 5_000 });
    expect(code).toBe(1);
    expect(summary.problems.join(" ")).toMatch(/cleanup reserve/);
    expect(summary.restoration).toBe("verified");
  });

  it("never overwrites a concurrent edit; the conflict fails the run and stays in the journal", async () => {
    const w = world({ newIds: [R1] });
    w.pageHook.before = () => { w.state.prefs = { ...w.state.prefs, preferAreas: ["Design"] }; };
    const { code, summary } = await run(w);
    expect(code).toBe(1);
    expect(w.writes.some(write => write === 'PUT /api/referrer-preferences {"preferAreas":[]}')).toBe(false);
    expect(w.state.prefs.preferAreas).toEqual(["Design"]);
    expect(summary.restoration).toBe("failed");
    expect(w.journal.peek()?.restored).toBe(false);
  });

  it("fails on a cleanup failure, and the journal lets the recovery step finish the restoration", async () => {
    const w = world({ newIds: [R1] });
    w.faults.write = (method, _target, body) => (method === "POST" && !(body as { saved: boolean }).saved ? "fail" : undefined);
    const first = await run(w);
    expect(first.code).toBe(1);
    expect(first.summary.restoration).toBe("failed");
    expect(w.journal.peek()?.restored).toBe(false);
    expect(w.saved()).toEqual([R1]);
    w.faults.write = () => undefined;
    const recovered = await recoverFromJournal({ seeker: w.seeker, referrer: w.referrer, journal: w.journal });
    expect(recovered.code).toBe(0);
    expect(recovered.summary.restoration).toBe("verified");
    expect(w.saved()).toEqual([]);
    expect(w.state.prefs.preferAreas).toEqual([]);
    expect(w.journal.peek()?.restored).toBe(true);
  });

  it("writes nothing under a drifted identity during cleanup and leaves the change for recovery", async () => {
    const w = world({ newIds: [R1] });
    w.pageHook.before = () => { w.state.identity.referrer = false; };
    const { code, summary } = await run(w);
    expect(code).toBe(1);
    expect(w.writes.filter(write => write.endsWith('{"saved":false}'))).toEqual([]);
    expect(summary.restoration).toBe("failed");
    w.state.identity.referrer = true;
    expect((await recoverFromJournal({ seeker: w.seeker, referrer: w.referrer, journal: w.journal })).code).toBe(0);
    expect(w.saved()).toEqual([]);
  });

  it("discards every capture when a release changes during the run", async () => {
    const w = world({ newIds: [R1] });
    let calls = 0;
    w.releaseHook.next = () => { calls += 1; return calls > 3 ? { web: WEB, api: "c".repeat(40) } : { web: WEB, api: API }; };
    const { code, summary } = await run(w);
    expect(code).toBe(1);
    expect(w.discarded.length).toBeGreaterThan(0);
    expect(summary.captures.every((entry: { ok: boolean }) => !entry.ok)).toBe(true);
    expect(summary.problems.join(" ")).toMatch(/release changed/);
    expect(summary.restoration).toBe("verified");
  });

  it("does not start without a ready release, and writes nothing", async () => {
    const w = world();
    w.releaseHook.next = () => ({ web: WEB, api: "" });
    expect((await run(w)).code).toBe(1);
    expect(w.writes).toEqual([]);
  });

  it("does not write when the journal cannot be kept", async () => {
    const w = world();
    w.journalHook.fail = true;
    const { code } = await run(w);
    expect(code).toBe(1);
    expect(w.writes).toEqual([]);
  });

  it("fails the run on a misleading screen even when restoration is clean", async () => {
    const w = world({ newIds: [R1] });
    const visit = w.pages.visit;
    w.pages.visit = async (route, viewport, file) => ({ ...(await visit(route, viewport, file)), ...(route === "/referrer-setup" ? { currentStep: "Roles", rolesWizard: true } : {}) });
    const { code, summary } = await run(w);
    expect(code).toBe(1);
    expect(summary.captures.filter((entry: { ok: boolean }) => !entry.ok)).toHaveLength(2);
    expect(summary.restoration).toBe("verified");
  });
});

describe("recovery from the journal", () => {
  it("has nothing to do without a journal or after verified restoration", async () => {
    const w = world();
    expect((await recoverFromJournal({ seeker: w.seeker, referrer: w.referrer, journal: w.journal })).code).toBe(0);
    await run(w);
    const reads = w.reads.length;
    expect((await recoverFromJournal({ seeker: w.seeker, referrer: w.referrer, journal: w.journal })).code).toBe(0);
    expect(w.reads.length).toBe(reads);
  });

  it("escalates an unreadable journal without writing", async () => {
    const w = world();
    await w.journal.save({ version: 9 });
    const { code, summary } = await recoverFromJournal({ seeker: w.seeker, referrer: w.referrer, journal: w.journal });
    expect(code).toBe(1);
    expect(summary.problems.join(" ")).toMatch(/QA recovery/);
    expect(w.writes).toEqual([]);
  });
});

describe("undo decisions after a fresh read", () => {
  const snapshot = { preferences: prefs(), newIds: [R1], savedIds: [PRIOR] };
  const scope = (ids: number[]) => ({ ids, rows: ids.map(id => ({ id, status: "pending" })) });
  const reads = (over: Record<string, unknown> = {}) => ({ preferences: prefs({ preferAreas: ["Engineering"] }), fresh: scope([]), saved: scope([PRIOR, R1]), mine: [{ id: R1, status: "pending" }], ...over });

  it("undoes only a proven run change still in its expected state", () => {
    expect(undoDecision({ kind: "areas", state: "applied" }, { snapshot, ...reads() })).toBe("undo");
    expect(undoDecision({ kind: "save", requestId: R1, state: "applied" }, { snapshot, ...reads() })).toBe("undo");
  });

  it("skips values already restored, including after a lost response", () => {
    expect(undoDecision({ kind: "areas", state: "uncertain" }, { snapshot, ...reads({ preferences: prefs() }) })).toBe("skip");
    expect(undoDecision({ kind: "save", requestId: R1, state: "uncertain" }, { snapshot, ...reads({ fresh: scope([R1]), saved: scope([PRIOR]) }) })).toBe("skip");
  });

  it("treats a concurrent edit as a conflict and a vanished request as uncertain", () => {
    expect(undoDecision({ kind: "areas", state: "applied" }, { snapshot, ...reads({ preferences: prefs({ preferAreas: ["Design"] }) }) })).toBe("conflict");
    expect(undoDecision({ kind: "save", requestId: R1, state: "applied" }, { snapshot, ...reads({ saved: scope([PRIOR]) }) })).toBe("uncertain");
    expect(undoDecision({ kind: "save", requestId: R1, state: "applied" }, { snapshot, ...reads({ mine: [{ id: R1, status: "withdrawn" }] }) })).toBe("uncertain");
    expect(undoDecision({ kind: "areas", state: "applied" }, { snapshot, ...reads({ preferences: null }) })).toBe("uncertain");
  });

  it("never unsaves a request that was saved before the run", () => {
    expect(undoDecision({ kind: "save", requestId: PRIOR, state: "applied" }, { snapshot, ...reads() })).toBe("skip");
  });
});

describe("checks between steps", () => {
  const snapshot = { preferences: prefs(), newIds: [R1, R2], savedIds: [PRIOR] };
  const scope = (ids: number[]) => ({ ids, rows: ids.map(id => ({ id, status: "pending" })) });
  const mine = [{ id: R1, status: "pending" }, { id: R2, status: "pending" }];

  it("accepts the expected progress and names arrivals, departures and unexpected saves by count", () => {
    expect(recheckProblems({ snapshot, done: { areas: true, saved: [R1] }, preferences: prefs({ preferAreas: ["Engineering"] }), fresh: scope([R2]), saved: scope([PRIOR, R1]), mine })).toEqual([]);
    expect(recheckProblems({ snapshot, done: { areas: false, saved: [] }, preferences: prefs(), fresh: scope([R1, R2, R3]), saved: scope([PRIOR]), mine }).join(" ")).toMatch(/1 new request arrived/);
    expect(recheckProblems({ snapshot, done: { areas: false, saved: [] }, preferences: prefs(), fresh: scope([R1]), saved: scope([PRIOR]), mine }).join(" ")).toMatch(/left the New list/);
    expect(recheckProblems({ snapshot, done: { areas: false, saved: [] }, preferences: prefs(), fresh: scope([R1, R2]), saved: scope([PRIOR, R3]), mine }).join(" ")).toMatch(/Saved/);
    expect(recheckProblems({ snapshot, done: { areas: false, saved: [] }, preferences: prefs({ referralCapacity: 9 }), fresh: scope([R1, R2]), saved: scope([PRIOR]), mine }).join(" ")).toMatch(/preferences changed/);
  });

  it("compares the final state with the snapshot", () => {
    expect(finalProblems(snapshot, { preferences: prefs(), fresh: scope([R1, R2]), saved: scope([PRIOR]) })).toEqual([]);
    expect(finalProblems(snapshot, { preferences: prefs({ preferAreas: ["Engineering"] }), fresh: scope([R1, R2]), saved: scope([PRIOR]) }).join(" ")).toMatch(/preferences/);
    expect(finalProblems(snapshot, { preferences: prefs(), fresh: scope([R2]), saved: scope([PRIOR, R1]) }).join(" ")).toMatch(/Saved/);
    expect(finalProblems(snapshot, { preferences: null, fresh: null, saved: null }).join(" ")).toMatch(/could not be read/);
  });

  it("requires both releases ready and unchanged", () => {
    expect(releaseProblems({ web: WEB, api: API }, { web: WEB, api: API })).toEqual([]);
    expect(releaseProblems({ web: null, api: API }, { web: null, api: API }).join(" ")).toMatch(/not ready/);
    expect(releaseProblems({ web: WEB, api: API }, { web: WEB, api: "c".repeat(40) }).join(" ")).toMatch(/release changed/);
  });
});

describe("screen checks reject misleading states", () => {
  const home = (over: Record<string, unknown> = {}) => ({
    path: "/referrer-home", status: 200, redirected: false, loading: false, alerts: 0, reason: HOME_SAVED_REASON, primary: [],
    editLinks: [{ text: "Edit referral settings", href: "/referrer-setup" }], waitingCount: 0, waitingRows: 0, ...over,
  });
  const saved = prefs({ preferAreas: ["Engineering"], preferLevels: ["Senior", "Lead+"], referralCapacity: 4 });
  const setup = (over: Record<string, unknown> = {}) => ({
    path: "/referrer-setup", status: 200, redirected: false, loading: false, alerts: 0, currentStep: "Ready", rolesWizard: false, saved: true,
    heading: SETUP_READY_HEADING, summary: "Engineering · Senior, Lead+ · 4 per month", notifications: "New referral-request emails are on.",
    editButtons: 1, homeLinks: [{ text: "Go to referrer home", href: "/referrer-home" }], ...over,
  });

  it("passes the saved-preferences home and the Ready setup", () => {
    expect(homeProblems(home())).toEqual([]);
    expect(setupProblems(setup(), saved)).toEqual([]);
    expect(expectedSetupSummary(saved)).toBe("Engineering · Senior, Lead+ · 4 per month");
    expect(expectedSetupSummary(prefs({ preferAreas: ["Data"] }))).toBe("Data · All levels · 3 per month");
    expect(expectedNotificationLine(prefs({ notifyNewAsk: false }))).toBe("New referral-request emails are off.");
  });

  it("rejects a home that shows waiting requests, the setup prompt, loading, an error, or a wrong link", () => {
    expect(homeProblems(home({ waitingCount: 2, waitingRows: 2 })).join(" ")).toMatch(/waiting count is 2/);
    expect(homeProblems(home({ reason: "Set your roles and monthly capacity so people can find the right referrer.", primary: ["Set referral preferences"], editLinks: [] })).length).toBeGreaterThanOrEqual(2);
    expect(homeProblems(home({ loading: true })).join(" ")).toMatch(/still loading/);
    expect(homeProblems(home({ alerts: 1 })).join(" ")).toMatch(/error/);
    expect(homeProblems(home({ editLinks: [{ text: "Edit referral settings", href: "/settings" }] })).join(" ")).toMatch(/\/referrer-setup/);
    expect(homeProblems(home({ waitingCount: null })).join(" ")).toMatch(/not shown/);
    expect(homeProblems(home({ path: "/sign-in" })).join(" ")).toMatch(/\/referrer-home/);
    expect(homeProblems(home({ status: 500 })).join(" ")).toMatch(/500/);
    expect(homeProblems(home({ redirected: true })).join(" ")).toMatch(/redirect/);
  });

  it("rejects the Roles wizard even though its progress bar also lists Ready", () => {
    expect(setupProblems(setup({ currentStep: "Roles", rolesWizard: true, saved: false, heading: null, summary: null, notifications: null, editButtons: 0, homeLinks: [] }), saved).join(" ")).toMatch(/Roles wizard/);
    expect(setupProblems(setup({ currentStep: "Roles" }), saved).join(" ")).toMatch(/Roles wizard/);
    expect(setupProblems(setup({ currentStep: null }), saved).join(" ")).toMatch(/Ready step/);
  });

  it("rejects a Ready step whose summary, notifications or controls do not match", () => {
    expect(setupProblems(setup({ summary: "Engineering · All levels · 3 per month" }), saved).join(" ")).toMatch(/areas, levels or capacity/);
    expect(setupProblems(setup({ notifications: "New referral-request emails are off." }), saved).join(" ")).toMatch(/notification/);
    expect(setupProblems(setup({ heading: "Your setup is saved. New referral requests are paused." }), saved).join(" ")).toMatch(/ready/);
    expect(setupProblems(setup({ saved: false }), saved).join(" ")).toMatch(/Saved/);
    expect(setupProblems(setup({ editButtons: 0 }), saved).join(" ")).toMatch(/Edit/);
    expect(setupProblems(setup({ homeLinks: [{ text: "Go to referrer home", href: "/queue" }] }), saved).join(" ")).toMatch(/\/referrer-home/);
  });
});

describe("journal and evidence", () => {
  it("reads only a complete journal of this mode", () => {
    const journal = { version: 1, mode: "referrer-prefs", snapshot: { preferences: prefs(), newIds: [R1], savedIds: [] }, changes: [{ kind: "areas", state: "applied" }, { kind: "save", requestId: R1, state: "intent" }], restored: false };
    expect(journalOf(journal)).toEqual(journal);
    expect(journalOf({ ...journal, mode: "referrer-journey" })).toBeNull();
    expect(journalOf({ ...journal, changes: [{ kind: "claim", requestId: R1, state: "applied" }] })).toBeNull();
    expect(journalOf(null)).toBeNull();
  });

  it("passes only with four clean captures and verified or unneeded restoration", () => {
    const capture = (ok: boolean) => ({ route: "/referrer-home", width: 1280, file: "referrer-home-1280.png", ok, problems: ok ? [] : ["x"] });
    const summary = { problems: [], captures: [capture(true), capture(true), capture(true), capture(true)], restoration: "verified" };
    expect(exitCodeOf(summary)).toBe(0);
    expect(exitCodeOf({ ...summary, restoration: "not-needed" })).toBe(0);
    expect(exitCodeOf({ ...summary, restoration: "failed" })).toBe(1);
    expect(exitCodeOf({ ...summary, captures: summary.captures.slice(1) })).toBe(1);
    expect(exitCodeOf({ ...summary, captures: [capture(false), ...summary.captures.slice(1)] })).toBe(1);
    expect(exitCodeOf({ ...summary, problems: ["x"] })).toBe(1);
  });
});

describe("the live entry point fails closed", () => {
  it("writes counts-only evidence and sends nothing when the demo passwords are missing", async () => {
    const files = new Map<string, string>();
    let launched = false;
    const { code, summary } = await runReferrerPrefs({
      passwords: {}, launch: async () => { launched = true; throw new Error("no browser"); }, newRequestContext: async () => { throw new Error("no requests"); },
      fetchText: async () => { throw new Error("offline"); }, journalFile: "/nonexistent/journal.json",
      mkdir: async () => undefined, writeFile: async (file: string, text: string) => { files.set(file, text); }, outDir: "out",
    });
    expect(code).toBe(1);
    expect(launched).toBe(false);
    expect(summary.problems.join(" ")).toMatch(/REVIEWER_SEEKER_PASSWORD/);
    expect(JSON.parse(files.get("out/referrer-prefs/summary.json") ?? "{}").mode).toBe("referrer-prefs");
  });

  it("recovers nothing and signs in nowhere when no journal exists", async () => {
    const files = new Map<string, string>();
    const { code } = await runReferrerPrefs({
      recover: true, passwords: {}, launch: async () => { throw new Error("no browser"); }, newRequestContext: async () => { throw new Error("no requests"); },
      fetchText: async () => { throw new Error("offline"); }, journalFile: "/nonexistent/journal.json",
      mkdir: async () => undefined, writeFile: async (file: string, text: string) => { files.set(file, text); }, outDir: "out",
    });
    expect(code).toBe(0);
    expect(JSON.parse(files.get("out/referrer-prefs/recovery.json") ?? "{}").restoration).toBe("not-needed");
  });
});

describe("hold after an unrecovered run (packet step 5: stop further fixture runs until restoration is verified)", () => {
  const step = (name: string, conclusion: string | null) => ({ name, conclusion });
  const job = (conclusion: string | null, steps: { name: string; conclusion: string | null }[] | undefined) => ({ jobs: [{ name: "live-qa", conclusion: "skipped", steps: [] }, { name: "referrer-prefs", conclusion, ...(steps ? { steps } : {}) }] });
  const ran = (prep: string | null, recover: string | null) => job(prep === "success" && recover === "success" ? "success" : "failure", [step("Hold after an unrecovered run", "success"), step("Prepare, capture and restore", prep), step("Recover from the journal", recover)]);
  const held = job("failure", [step("Hold after an unrecovered run", "failure"), step("Prepare, capture and restore", "skipped"), step("Recover from the journal", "skipped")]);
  const otherMode = { jobs: [{ name: "live-qa", conclusion: "success", steps: [] }, { name: "referrer-prefs", conclusion: "skipped", steps: [] }] };

  it("reads each earlier run's referrer-prefs job", () => {
    expect(runVerdict(otherMode)).toBe("none");
    expect(runVerdict({ jobs: [{ name: "live-qa", conclusion: "success", steps: [] }] })).toBe("none");
    expect(runVerdict(held)).toBe("none");
    expect(runVerdict(ran("success", "success"))).toBe("recovered");
    expect(runVerdict(ran("failure", "success"))).toBe("recovered");
    expect(runVerdict(ran("cancelled", "success"))).toBe("recovered");
    expect(runVerdict(ran("failure", "failure"))).toBe("unrecovered");
    expect(runVerdict(ran("cancelled", "cancelled"))).toBe("unrecovered");
    expect(runVerdict(ran(null, null))).toBe("unrecovered");
    expect(runVerdict(job("failure", undefined))).toBe("unrecovered");
    expect(runVerdict({ jobs: "nope" })).toBe("unreadable");
    expect(runVerdict(null)).toBe("unreadable");
  });

  const API = "https://api.github.com/repos/fixture-owner/fixture-repo/actions";
  const gate = (pages: Record<string, unknown>, restoredRun = "") => {
    const asked: string[] = [];
    const lines: string[] = [];
    return {
      asked, lines,
      result: runHoldGate({
        repository: "fixture-owner/fixture-repo", currentRunId: "900", restoredRun,
        fetchJson: async (url: string) => { asked.push(url); if (!(url in pages)) throw new Error("not found"); return pages[url]; },
        appendSummary: async (text: string) => { lines.push(text); }, log: () => {},
      }),
    };
  };
  const RUNS = `${API}/workflows/live-qa.yml/runs?branch=main&event=workflow_dispatch&status=completed&per_page=100`;
  const jobsOf = (id: number) => `${API}/runs/${id}/jobs?per_page=100`;

  it("lets a run start when the newest earlier referrer-prefs run proved its recovery", async () => {
    const { result, asked } = gate({ [RUNS]: { workflow_runs: [{ id: 900 }, { id: 880 }, { id: 870 }, { id: 860 }] }, [jobsOf(880)]: otherMode, [jobsOf(870)]: ran("failure", "success"), [jobsOf(860)]: ran("failure", "failure") });
    expect((await result).code).toBe(0);
    expect(asked).toEqual([RUNS, jobsOf(880), jobsOf(870)]);
  });

  it("holds after a run that wrote and did not prove recovery, including behind runs the hold itself stopped", async () => {
    const { result, lines } = gate({ [RUNS]: { workflow_runs: [{ id: 890 }, { id: 870 }] }, [jobsOf(890)]: held, [jobsOf(870)]: ran("cancelled", null) });
    const { code, hold } = await result;
    expect(code).toBe(1);
    expect(hold).toBe(870);
    expect(lines.join("")).toContain("https://github.com/fixture-owner/fixture-repo/actions/runs/870");
    expect(lines.join("")).toContain("REFERRER_PREFS_RESTORED_RUN");
  });

  it("resumes only for the exact run whose restoration was verified by hand", async () => {
    const pages = { [RUNS]: { workflow_runs: [{ id: 870 }] }, [jobsOf(870)]: ran("failure", "failure") };
    expect((await gate(pages, "870").result).code).toBe(0);
    expect((await gate(pages, "869").result).code).toBe(1);
    expect((await gate(pages, " 870").result).code).toBe(1);
  });

  it("fails closed when earlier runs or their jobs cannot be read", async () => {
    expect((await gate({}).result).code).toBe(1);
    expect((await gate({ [RUNS]: { workflow_runs: [{ id: 870 }] } }).result).code).toBe(1);
    expect((await gate({ [RUNS]: { workflow_runs: [{ id: 870 }] }, [jobsOf(870)]: { jobs: 3 } }).result).code).toBe(1);
    expect((await gate({ [RUNS]: { runs: [] } }).result).code).toBe(1);
  });

  it("starts when no earlier run of this mode exists", async () => {
    expect((await gate({ [RUNS]: { workflow_runs: [] } }).result).code).toBe(0);
  });

  it("refuses malformed repository or run identity before any request", async () => {
    for (const [repository, currentRunId] of [["fixture-owner/fixture-repo/../x", "900"], ["fixture-owner", "900"], ["fixture-owner/fixture-repo", "9x"]]) {
      const asked: string[] = [];
      const { code } = await runHoldGate({ repository, currentRunId, restoredRun: "", fetchJson: async (url: string) => { asked.push(url); return {}; }, appendSummary: async () => {}, log: () => {} });
      expect(code).toBe(1);
      expect(asked).toEqual([]);
    }
  });
});
