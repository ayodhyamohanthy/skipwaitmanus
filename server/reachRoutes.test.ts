// REACH-backend (D-429): admission and the admin report, as a client and the founder see them.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reachReportSchema, REACH_TELEMETRY_ENABLED } from "../shared/reach";
import type { CompanyDirectorySource, CompanyDomainRecord, CompanyRecord, ReferrerCandidate } from "./companyDirectorySource";
import { ReachInviteStoreError, type ReachInviteStore, type ReachInviteWeekRows } from "./reachInviteStore";
import { buildReachReport, registerReachRoutes, type ReachFailureCode, type ReachRouteDeps } from "./reachRoutes";
import { ReachStoreError, type ReachAdmission, type ReachStore, type ReachWeekRows } from "./reachStore";
import { createReachSigner } from "./reachTelemetry";

const ROOT = "route-test-root";
const NOW = Date.parse("2026-12-03T10:15:30.000Z"); // a Thursday; its UTC week starts Monday 2026-11-30
const CANARIES = ["canary-subject@example.com", "Canary Person", "canary-session-token", "canary-query-text", "SELECT canary", "canary-agent/1.0"];
const signer = createReachSigner(ROOT);

const record = (id: number, slug: string, name: string, status: "listed" | "hidden" = "listed"): CompanyRecord => ({
  id, slug, name, initials: name.slice(0, 2), industry: "Technology", location: "Global", functions: "[]", blurb: "", status, sortOrder: id, updatedAt: new Date("2026-11-01T00:00:00.000Z"),
});
const records = [record(1, "acme", "Acme"), record(2, "skipwait", "SkipWait"), record(3, "hidden", "Hidden", "hidden"), record(4, "globex", "Globex")];
const domains: CompanyDomainRecord[] = [
  { companyId: 1, domain: "acme.com", isPrimary: true }, { companyId: 1, domain: "acme.io", isPrimary: false },
  { companyId: 2, domain: "skipwait.me", isPrimary: true }, { companyId: 3, domain: "hidden.example", isPrimary: true },
  { companyId: 4, domain: "globex.com", isPrimary: true },
];
const openReferrer: ReferrerCandidate = { userId: 10, accountType: "referrer", workEmailDomain: "acme.com", workEmailVerifiedAt: new Date("2026-11-01T00:00:00.000Z"), paused: false, referralCapacity: 3, userSuspended: false, personSuspended: false };

const person = { account: { id: 7, role: "user", email: "canary-subject@example.com", name: "Canary Person", canonicalPersonId: 42 }, primaryEmail: { emailAddress: "canary-subject@example.com" }, emailAddresses: [{ emailAddress: "canary-subject@example.com" }] };
const identities: Record<string, object> = {
  person,
  personNoCanonical: { account: { id: 8, role: "user", email: "other@example.com", canonicalPersonId: null } },
  admin: { account: { id: 1, role: "admin", email: "founder@example.com", canonicalPersonId: 1 } },
  sandbox: { account: { id: 9, role: "user", email: "seeker@reviewer.skipwait.me", canonicalPersonId: 9 } },
  operator: { account: { id: 11, role: "user", email: "ops@skipwait.me", canonicalPersonId: 11 } },
  broken: { account: { id: "not-a-number" } },
};

type Harness = ReturnType<typeof harness>;
type HarnessOptions = Partial<ReachRouteDeps> & {
  candidates?: ReferrerCandidate[]; failCandidates?: boolean; failDirectory?: boolean; rows?: ReachWeekRows; failRead?: boolean; failWrite?: boolean;
  inviteRows?: ReachInviteWeekRows; inviteStoreError?: "reach_invite_store_corrupt" | "reach_invite_store_read_failed";
  missingInviteStore?: boolean; failInviteFactory?: boolean; omitInviteStore?: boolean;
};
function harness(over: HarnessOptions = {}) {
  const {
    candidates, failCandidates, failDirectory, rows: weekRows, failRead, failWrite,
    inviteRows, inviteStoreError, missingInviteStore, failInviteFactory, omitInviteStore, ...deps
  } = over;
  const receipts = new Set<string>();
  const admitted: ReachAdmission[] = [];
  const windows: Array<{ firstDay: string; lastDay: string }> = [];
  const inviteWindows: Array<{ weekStart: string; weekEndExclusive: string }> = [];
  const captured: Array<{ code: ReachFailureCode; route: string }> = [];
  const directoryReads = vi.fn();
  const store: ReachStore = {
    hasReceipt: vi.fn(async (actionId: string) => receipts.has(actionId)),
    admit: vi.fn(async (admission: ReachAdmission) => {
      if (failWrite) throw new Error("SELECT canary FROM secret");
      if (receipts.has(admission.receipt.actionId)) return "replayed" as const;
      receipts.add(admission.receipt.actionId);
      admitted.push(admission);
      return "recorded" as const;
    }),
    readWeek: vi.fn(async window => {
      windows.push(window);
      if (failRead) throw new ReachStoreError("reach_store_corrupt");
      return weekRows ?? { companies: [], collectionDays: [], earliestStartedAt: null, searchers: [] };
    }),
  };
  const inviteStore: ReachInviteStore = {
    readWeek: vi.fn(async window => {
      inviteWindows.push(window);
      if (inviteStoreError) throw new ReachInviteStoreError(inviteStoreError);
      return inviteRows ?? { coverage: [], counts: [] };
    }),
  };
  const inviteStoreFactory = vi.fn(async () => {
    if (failInviteFactory) throw new Error("invite factory canary");
    return missingInviteStore ? undefined : inviteStore;
  });
  const source: CompanyDirectorySource = {
    loadCompanies: async () => { directoryReads(); if (failDirectory) throw new Error("SELECT canary"); return records; },
    loadDomains: async () => domains,
    loadReferrerCandidates: async wanted => { if (failCandidates) throw new Error("SELECT canary"); return (candidates ?? []).filter(candidate => wanted.includes(candidate.workEmailDomain ?? "")); },
    loadAllocatedSlotCounts: async ids => new Map(ids.map(id => [id, 0])),
  };
  const resolveIdentity = vi.fn(async (req: express.Request) => {
    const user = String(req.header("x-test-user") ?? "");
    if (user === "throws") throw new Error("identity canary-session-token failure");
    return identities[user];
  });
  const storeFactory = vi.fn(async () => store);
  const app = express();
  app.use(express.json({ limit: "256kb" }));
  registerReachRoutes(app, {
    resolveIdentity, enabled: () => true, signingRoot: () => ROOT, store: storeFactory, directorySource: async () => source,
    operatorDomains: () => ["skipwait.me"], now: () => NOW, capture: (code, route) => { captured.push({ code, route }); },
    ...(omitInviteStore ? {} : { inviteStore: inviteStoreFactory }), ...deps,
  });
  return { app, store, storeFactory, inviteStore, inviteStoreFactory, admitted, windows, inviteWindows, captured, resolveIdentity, directoryReads, receipts };
}

let ids = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;
const directoryBody = (over: Record<string, unknown> = {}) => ({ version: 1, actionId: uuid(), actionAt: new Date(NOW - 2_000).toISOString(), company: { kind: "directory", slug: "acme" }, distinctAllowed: false, ...over });
const discoveredBody = (domain: string, witness = signer.witness(domain, new Date(NOW - 60_000)) ?? "", over: Record<string, unknown> = {}) =>
  directoryBody({ company: { kind: "discovered", domain, witness }, ...over });

function post(h: Harness, body: object, user?: string, extra: Record<string, string> = {}) {
  let call = request(h.app).post("/api/search/company-resolution").set("sec-fetch-site", "same-origin").set("user-agent", "canary-agent/1.0");
  if (user) call = call.set("x-test-user", user).set("cookie", "app_session_id=canary-session-token");
  for (const [name, value] of Object.entries(extra)) call = call.set(name, value);
  return call.send(body);
}

let consoleSpies: Array<ReturnType<typeof vi.spyOn>> = [];
beforeEach(() => { consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map(method => vi.spyOn(console, method).mockImplementation(() => undefined)); });
afterEach(() => {
  for (const spy of consoleSpies) { expect(spy).not.toHaveBeenCalled(); spy.mockRestore(); }
});

describe("collection switch", () => {
  it("ships on: the shipped default admits a pick and serves the administrator's report", async () => {
    expect(REACH_TELEMETRY_ENABLED).toBe(true);
    const h = harness({ enabled: undefined, candidates: [openReferrer] });
    const posted = await post(h, directoryBody(), "person");
    expect(posted.status).toBe(202);
    expect(h.admitted).toHaveLength(1);
    const report = await request(h.app).get("/api/admin/reach").set("x-test-user", "admin");
    expect(report.status).toBe(200);
    expect(report.headers["cache-control"]).toBe("private, no-store");
    expect(reachReportSchema.safeParse(report.body).success).toBe(true);
  });

  it("off, the rollback, answers 404 before identity, store or directory work", async () => {
    const h = harness({ enabled: () => false });
    const posted = await post(h, directoryBody(), "person");
    const report = await request(h.app).get("/api/admin/reach").set("x-test-user", "admin");
    for (const response of [posted, report]) {
      expect(response.status).toBe(404);
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.storeFactory).not.toHaveBeenCalled();
    expect(h.directoryReads).not.toHaveBeenCalled();
  });
});

describe("POST /api/search/company-resolution", () => {
  it("records an anonymous directory pick with real supply and answers a neutral 202", async () => {
    const h = harness({ candidates: [openReferrer] });
    const response = await post(h, directoryBody({ distinctAllowed: true }));
    expect(response.status).toBe(202);
    expect(response.body).toEqual({ ok: true });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.admitted).toHaveLength(1);
    expect(h.admitted[0]).toEqual({
      receipt: { actionId: expect.any(String), dayUtc: "2026-12-03", companyKey: "directory:acme", evidence: "reachable", expiresAt: "2026-12-03T10:25:28.000Z" },
      startedAt: "2026-12-03T10:15:28.000Z",
    });
  });

  it("hashes a signed-in person only with analytics permission, by canonical person else account", async () => {
    const h = harness();
    await post(h, directoryBody({ distinctAllowed: true }), "person");
    await post(h, directoryBody({ distinctAllowed: false }), "person");
    await post(h, directoryBody({ distinctAllowed: true }), "personNoCanonical");
    expect(h.admitted.map(entry => entry.searcher)).toEqual([
      { searcherHash: signer.searcherHash("2026-12-03", "42"), hashKeyEpoch: signer.keyEpoch },
      undefined,
      { searcherHash: signer.searcherHash("2026-12-03", "account:8"), hashKeyEpoch: signer.keyEpoch },
    ]);
    expect(h.admitted.every(entry => entry.receipt.evidence === "none")).toBe(true);
  });

  it.each(["admin", "sandbox", "operator"])("admits nothing for the %s actor, with the same neutral answer", async user => {
    const h = harness();
    const response = await post(h, directoryBody({ distinctAllowed: true }), user);
    expect([response.status, response.body]).toEqual([202, { ok: true }]);
    expect(h.admitted).toEqual([]);
    expect(h.storeFactory).not.toHaveBeenCalled();
  });

  it("never downgrades a supplied but unresolved session to anonymous", async () => {
    const h = harness();
    const response = await post(h, directoryBody(), "expired-session");
    expect([response.status, response.body]).toEqual([202, { ok: true }]);
    expect(h.admitted).toEqual([]);
  });

  it("admits nothing when identity resolution fails, and captures only a closed code", async () => {
    for (const user of ["throws", "broken"]) {
      const h = harness();
      const response = await post(h, directoryBody(), user);
      expect(response.status).toBe(503);
      expect(h.admitted).toEqual([]);
      expect(h.captured).toEqual([{ code: "reach_identity_failed", route: "/api/search/company-resolution" }]);
    }
  });

  it("counts a replayed action once and does not re-read supply for it", async () => {
    const h = harness({ candidates: [openReferrer] });
    const body = directoryBody();
    expect((await post(h, body)).status).toBe(202);
    expect(h.directoryReads).toHaveBeenCalledTimes(1);
    const replay = await post(h, { ...body, company: { kind: "directory", slug: "globex" } });
    expect([replay.status, replay.body]).toEqual([202, { ok: true }]);
    expect(h.directoryReads).toHaveBeenCalledTimes(1);
    expect(h.admitted.map(entry => entry.receipt.companyKey)).toEqual(["directory:acme"]);
  });

  it("records a discovered pick only with a valid witness for that exact domain", async () => {
    const h = harness();
    expect((await post(h, discoveredBody("umbrella.com"))).status).toBe(202);
    expect(h.admitted.map(entry => [entry.receipt.companyKey, entry.receipt.evidence])).toEqual([["discovered:umbrella.com", "none"]]);
    const other = signer.witness("initech.com", new Date(NOW)) ?? "";
    const forged = createReachSigner("another-root").witness("umbrella.com", new Date(NOW)) ?? "";
    for (const body of [discoveredBody("umbrella.com", other), discoveredBody("umbrella.com", forged)]) {
      const response = await post(h, body);
      expect(response.status).toBe(400);
    }
    expect(h.admitted).toHaveLength(1);
  });

  it("skips an expired witness from a cached result without blocking or rediscovering", async () => {
    const h = harness();
    const stale = signer.witness("umbrella.com", new Date(NOW - 61 * 60_000)) ?? "";
    const response = await post(h, discoveredBody("umbrella.com", stale));
    expect([response.status, response.body]).toEqual([202, { ok: true }]);
    expect(h.admitted).toEqual([]);
    expect(h.directoryReads).not.toHaveBeenCalled();
  });

  it("counts a discovered domain promoted since under its current directory company", async () => {
    const h = harness({ candidates: [openReferrer] });
    await post(h, discoveredBody("acme.io"));
    expect(h.admitted.map(entry => [entry.receipt.companyKey, entry.receipt.evidence])).toEqual([["directory:acme", "reachable"]]);
  });

  it.each([
    ["a hidden company", { kind: "directory", slug: "hidden" }],
    ["an unknown slug", { kind: "directory", slug: "nobody" }],
    ["the operator's own company", { kind: "directory", slug: "skipwait" }],
  ])("skips %s without a count", async (_label, company) => {
    const h = harness();
    expect((await post(h, directoryBody({ company }))).status).toBe(202);
    expect(h.admitted).toEqual([]);
  });

  it("records unknown, never none, when supply cannot be read", async () => {
    const h = harness({ failCandidates: true });
    expect((await post(h, directoryBody())).status).toBe(202);
    expect(h.admitted.map(entry => entry.receipt.evidence)).toEqual(["unknown"]);
    expect(h.captured.map(entry => entry.code)).toEqual(["reach_evidence_unknown"]);
  });

  it("records nothing when the directory itself cannot be read", async () => {
    const h = harness({ failDirectory: true });
    expect((await post(h, directoryBody())).status).toBe(503);
    expect(h.admitted).toEqual([]);
    expect(h.captured.map(entry => entry.code)).toEqual(["reach_directory_unavailable"]);
  });

  it.each([
    ["an extra query field", directoryBody({ query: "canary-query-text" })],
    ["an extra user id", directoryBody({ userId: 7 })],
    ["an extra ip", directoryBody({ ip: "203.0.113.9" })],
    ["a client availability claim", directoryBody({ availability: "reachable" })],
    ["a malformed action id", directoryBody({ actionId: "not-a-uuid" })],
    ["an uppercase action id", directoryBody({ actionId: "00000000-0000-4000-8000-00000000000A" })],
    ["a non-UTC time", directoryBody({ actionAt: "2026-12-03T10:15:28+00:00" })],
    ["an action more than 30 s ahead", directoryBody({ actionAt: new Date(NOW + 30_001).toISOString() })],
    ["a discovered pick without a witness", directoryBody({ company: { kind: "discovered", domain: "umbrella.com" } })],
    ["version 2", directoryBody({ version: 2 })],
  ])("refuses %s with 400 before any store work", async (_label, body) => {
    const h = harness();
    const response = await post(h, body, "person");
    expect(response.status).toBe(400);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.storeFactory).not.toHaveBeenCalled();
  });

  it("refuses an action older than ten minutes with 410 before any receipt lookup, even if its receipt was purged", async () => {
    const h = harness();
    const response = await post(h, directoryBody({ actionAt: new Date(NOW - 10 * 60_000 - 1).toISOString() }));
    expect(response.status).toBe(410);
    expect(h.storeFactory).not.toHaveBeenCalled();
    expect(h.store.hasReceipt).not.toHaveBeenCalled();
  });

  it("dates an action by the app clock: a slightly-future action counts now, an earlier one keeps its own day", async () => {
    const h = harness({ now: () => Date.parse("2026-12-03T00:04:00.000Z") });
    await post(h, directoryBody({ actionAt: "2026-12-03T00:04:20.000Z" }));
    await post(h, directoryBody({ actionAt: "2026-12-02T23:58:00.000Z" }));
    expect(h.admitted.map(entry => [entry.receipt.dayUtc, entry.startedAt, entry.receipt.expiresAt])).toEqual([
      ["2026-12-03", "2026-12-03T00:04:00.000Z", "2026-12-03T00:14:00.000Z"],
      ["2026-12-02", "2026-12-02T23:58:00.000Z", "2026-12-03T00:08:00.000Z"],
    ]);
  });

  it("refuses a cross-site or form post, and a large body, before parsing", async () => {
    const h = harness();
    const cross = await request(h.app).post("/api/search/company-resolution").set("origin", "https://evil.example").send(directoryBody());
    const form = await request(h.app).post("/api/search/company-resolution").set("sec-fetch-site", "same-origin").type("form").send("version=1");
    const large = await post(h, directoryBody({ padding: "x".repeat(5_000) }));
    expect([cross.status, form.status, large.status]).toEqual([403, 403, 413]);
    for (const response of [cross, form, large]) expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.storeFactory).not.toHaveBeenCalled();
  });

  it("rate limits one client to 60 a minute and says when to retry", async () => {
    let clock = NOW;
    const h = harness({ now: () => clock });
    let last = 0;
    for (let index = 0; index < 61; index += 1) last = (await post(h, directoryBody({ actionAt: new Date(clock).toISOString() }))).status;
    expect(last).toBe(429);
    const limited = await post(h, directoryBody({ actionAt: new Date(clock).toISOString() }));
    expect(limited.headers["retry-after"]).toBe("60");
    clock += 60_000;
    expect((await post(h, directoryBody({ actionAt: new Date(clock).toISOString() }))).status).toBe(202);
  });

  it("never lets a forged cross-site post spend a visitor's budget", async () => {
    const h = harness();
    for (let index = 0; index < 61; index += 1) {
      expect((await request(h.app).post("/api/search/company-resolution").set("origin", "https://evil.example").send(directoryBody())).status).toBe(403);
    }
    expect((await post(h, directoryBody())).status).toBe(202);
    expect(h.admitted).toHaveLength(1);
  });

  it("answers 503 without a signing root, a database or a successful write, and leaks nothing", async () => {
    const noRoot = harness({ signingRoot: () => "" });
    const noDb = harness({ store: async () => undefined });
    const failing = harness({ failWrite: true });
    const responses = [await post(noRoot, directoryBody(), "person"), await post(noDb, directoryBody(), "person"), await post(failing, directoryBody({ distinctAllowed: true }), "person")];
    expect(responses.map(response => response.status)).toEqual([503, 503, 503]);
    expect([noRoot, noDb, failing].map(h => h.captured.map(entry => entry.code))).toEqual([["reach_signing_unavailable"], ["reach_store_unavailable"], ["reach_unexpected"]]);
    for (const response of responses) {
      expect(response.body).toEqual({ error: "We could not record this right now." });
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(noRoot.storeFactory).not.toHaveBeenCalled();
  });

  it("keeps the query, identity, session, agent and driver text out of every stored value, answer and capture", async () => {
    const h = harness({ candidates: [openReferrer] });
    const answers = [
      await post(h, directoryBody({ distinctAllowed: true }), "person"),
      await post(h, discoveredBody("umbrella.com", undefined, { distinctAllowed: true }), "person"),
      await post(harness({ failWrite: true }), directoryBody(), "person"),
      await post(h, directoryBody({ query: "canary-query-text" }), "person"),
    ];
    const visible = JSON.stringify({ stored: h.admitted, answers: answers.map(answer => answer.body), captured: h.captured });
    for (const canary of [...CANARIES, ROOT, '"42"', "account:7"]) expect(visible).not.toContain(canary);
    expect(Object.keys(h.admitted[0] ?? {}).sort()).toEqual(["receipt", "searcher", "startedAt"]);
  });
});

const rows = (over: Partial<ReachWeekRows> = {}): ReachWeekRows => ({
  companies: [
    { companyKey: "directory:acme", resolvedSearches: 6, reachableSearches: 3, presentUnavailableSearches: 1, noReferrerSearches: 2, unknownSearches: 0 },
    { companyKey: "directory:globex", resolvedSearches: 3, reachableSearches: 0, presentUnavailableSearches: 0, noReferrerSearches: 3, unknownSearches: 0 },
    { companyKey: "discovered:umbrella.com", resolvedSearches: 1, reachableSearches: 0, presentUnavailableSearches: 0, noReferrerSearches: 1, unknownSearches: 0 },
  ],
  collectionDays: [
    { dayUtc: "2026-11-30", hashKeyEpoch: signer.keyEpoch, distinctState: "ok", startedAt: "2026-11-30T09:00:00.000Z" },
    { dayUtc: "2026-12-01", hashKeyEpoch: signer.keyEpoch, distinctState: "unavailable", startedAt: "2026-12-01T00:00:01.000Z" },
    { dayUtc: "2026-12-03", hashKeyEpoch: null, distinctState: "ok", startedAt: "2026-12-03T08:00:00.000Z" },
  ],
  earliestStartedAt: "2026-11-30T09:00:00.000Z",
  searchers: [
    { dayUtc: "2026-11-30", hashKeyEpoch: signer.keyEpoch, count: 2 },
    { dayUtc: "2026-12-01", hashKeyEpoch: signer.keyEpoch, count: 1 },
  ],
  ...over,
});

describe("GET /api/admin/reach", () => {
  it("limits one client to 60 report reads a minute before identity, on its own budget, always no-store", async () => {
    let clock = NOW;
    const h = harness({ rows: rows(), now: () => clock });
    for (let index = 0; index < 60; index += 1) expect((await request(h.app).get("/api/admin/reach")).status).toBe(401);
    const limited = await request(h.app).get("/api/admin/reach").set("x-test-user", "admin");
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBe("60");
    expect(limited.headers["cache-control"]).toBe("private, no-store");
    expect(h.resolveIdentity).toHaveBeenCalledTimes(60);
    expect(h.storeFactory).not.toHaveBeenCalled();
    expect((await post(h, directoryBody({ actionAt: new Date(clock).toISOString() }))).status).toBe(202);
    clock += 60_000;
    expect((await request(h.app).get("/api/admin/reach").set("x-test-user", "admin")).status).toBe(200);
  });

  it("denies signed-out and non-admin callers before any read, always no-store", async () => {
    const h = harness({ rows: rows() });
    const signedOut = await request(h.app).get("/api/admin/reach");
    const seeker = await request(h.app).get("/api/admin/reach").set("x-test-user", "person");
    const failing = await request(h.app).get("/api/admin/reach").set("x-test-user", "throws");
    expect([signedOut.status, seeker.status, failing.status]).toEqual([401, 403, 503]);
    for (const response of [signedOut, seeker, failing]) expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.storeFactory).not.toHaveBeenCalled();
    expect(h.directoryReads).not.toHaveBeenCalled();
  });

  it("reports the current UTC week to now with exact counts, daily distinct availability and the outreach list", async () => {
    const h = harness({ rows: rows(), candidates: [{ ...openReferrer, workEmailDomain: "acme.com" }] });
    const response = await request(h.app).get("/api/admin/reach").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.windows).toEqual([{ firstDay: "2026-11-30", lastDay: "2026-12-03" }]);
    const report = reachReportSchema.parse(response.body);
    expect(report).toMatchObject({
      generatedAt: "2026-12-03T10:15:30.000Z", weekStart: "2026-11-30", weekEndExclusive: "2026-12-03T10:15:30.000Z",
      collectionStartedAt: "2026-11-30T09:00:00.000Z", resolvedSearches: 10, reachableSearches: 3, presentUnavailableSearches: 1,
      noReferrerSearches: 6, unknownSearches: 0, reach: 0.3, reachLowerBound: 0.3, reachUpperBound: 0.3, outreachState: "ok",
    });
    expect(report.dailySignedInSearchers).toEqual([
      { dayUtc: "2026-11-30", count: 2 }, { dayUtc: "2026-12-01", count: null }, { dayUtc: "2026-12-02", count: null }, { dayUtc: "2026-12-03", count: 0 },
    ]);
    expect(report.invitationArrivals).toEqual({
      weekStart: "2026-11-30", weekEndExclusive: "2026-12-03T10:15:30.000Z", state: "unavailable",
      channels: [
        { channel: "company_coverage_invite", covered: false, coveredFrom: null },
        { channel: "personal_referral_invite", covered: false, coveredFrom: null },
      ],
      verifiedReferrersArrivedThroughInvite: null, seekersArrivedThroughInvite: null,
    });
    expect(report.topCompaniesWithoutReferrers.map(company => [company.companyKey, company.resolvedSearches])).toEqual([["directory:globex", 3], ["discovered:umbrella.com", 1]]);
    expect(JSON.stringify(report)).not.toMatch(/searcherHash|hashKeyEpoch|[a-f0-9]{64}/);
  });

  it("gives bounds and no exact reach when some evidence was unknown", async () => {
    const h = harness({ rows: rows({ companies: [{ companyKey: "directory:acme", resolvedSearches: 4, reachableSearches: 1, presentUnavailableSearches: 0, noReferrerSearches: 1, unknownSearches: 2 }] }), candidates: [openReferrer] });
    const report = reachReportSchema.parse((await request(h.app).get("/api/admin/reach").set("x-test-user", "admin")).body);
    expect([report.reach, report.reachLowerBound, report.reachUpperBound, report.unknownSearches]).toEqual([null, 0.25, 0.75, 2]);
  });

  it("reads a whole past week and refuses a week outside retained history", async () => {
    const h = harness();
    const past = await request(h.app).get("/api/admin/reach?weekStart=2026-11-23").set("x-test-user", "admin");
    expect(past.status).toBe(200);
    expect(h.windows).toEqual([{ firstDay: "2026-11-23", lastDay: "2026-11-29" }]);
    expect(reachReportSchema.parse(past.body).weekEndExclusive).toBe("2026-11-30T00:00:00.000Z");
    for (const query of ["weekStart=2026-11-24", "weekStart=2026-12-07", "weekStart=2026-08-31", "weekStart=2026-11-30&extra=1", "weekStart=bad"]) {
      const response = await request(h.app).get(`/api/admin/reach?${query}`).set("x-test-user", "admin");
      expect(response.status).toBe(400);
    }
    expect(h.windows).toHaveLength(1);
  });

  it("says a truly empty week is empty, without reading the directory", async () => {
    const h = harness();
    const report = reachReportSchema.parse((await request(h.app).get("/api/admin/reach").set("x-test-user", "admin")).body);
    expect(report).toMatchObject({ resolvedSearches: 0, reach: null, reachLowerBound: null, reachUpperBound: null, collectionStartedAt: null, outreachState: "ok", topCompaniesWithoutReferrers: [] });
    expect(report.dailySignedInSearchers.every(day => day.count === null)).toBe(true);
    // Incomplete invitation attribution is unavailable with stated coverage, never an invented zero.
    expect(report.invitationArrivals).toMatchObject({
      weekStart: "2026-11-30", weekEndExclusive: "2026-12-03T10:15:30.000Z", state: "unavailable",
      verifiedReferrersArrivedThroughInvite: null, seekersArrivedThroughInvite: null,
    });
    expect(report.invitationArrivals?.channels.every(channel => !channel.covered && channel.coveredFrom === null)).toBe(true);
    expect(h.directoryReads).not.toHaveBeenCalled();
  });

  it("marks outreach unavailable, never empty, when current supply cannot be read", async () => {
    for (const fault of [{ failDirectory: true }, { failCandidates: true }]) {
      const h = harness({ rows: rows(), ...fault });
      const response = await request(h.app).get("/api/admin/reach").set("x-test-user", "admin");
      expect(response.status).toBe(200);
      expect(reachReportSchema.parse(response.body)).toMatchObject({ resolvedSearches: 10, outreachState: "unavailable", topCompaniesWithoutReferrers: [] });
      expect(h.captured.map(entry => entry.code)).toEqual(["reach_directory_unavailable"]);
    }
  });

  it("answers 503 in plain words for a missing database, a failed read or an impossible report", async () => {
    const impossible = rows({ searchers: [{ dayUtc: "2026-11-30", hashKeyEpoch: signer.keyEpoch, count: 50 }] });
    const cases = [harness({ store: async () => undefined }), harness({ failRead: true }), harness({ rows: impossible })];
    for (const h of cases) {
      const response = await request(h.app).get("/api/admin/reach").set("x-test-user", "admin");
      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: "The reach report is unavailable right now. Try again in a minute." });
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(cases.map(h => h.captured.map(entry => entry.code))).toEqual([["reach_store_unavailable"], ["reach_store_corrupt"], ["reach_report_invalid"]]);
  });

  it("reads no counters at the very first instant of a week", async () => {
    const h = harness({ now: () => Date.parse("2026-11-30T00:00:00.000Z") });
    const report = reachReportSchema.parse((await request(h.app).get("/api/admin/reach").set("x-test-user", "admin")).body);
    expect(h.windows).toEqual([{ firstDay: "2026-11-30", lastDay: "2026-11-29" }]);
    expect(report.dailySignedInSearchers).toEqual([]);
  });

  it("reports both weekly invitation counts from stored coverage on the exact reported week, aggregate only", async () => {
    const h = harness({
      rows: rows(),
      inviteRows: {
        coverage: [
          { channel: "company_coverage_invite", coveredFrom: "2026-11-30T09:00:00.000Z" },
          { channel: "personal_referral_invite", coveredFrom: "2026-12-01T00:00:00.000Z" },
        ],
        counts: [{ channel: "company_coverage_invite", count: 2 }, { channel: "personal_referral_invite", count: 0 }],
      },
    });
    const response = await request(h.app).get("/api/admin/reach").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.inviteWindows).toEqual([{ weekStart: "2026-11-30", weekEndExclusive: "2026-12-03T10:15:30.000Z" }]);
    const report = reachReportSchema.parse(response.body);
    expect(report.invitationArrivals).toEqual({
      weekStart: "2026-11-30", weekEndExclusive: "2026-12-03T10:15:30.000Z", state: "ok",
      channels: [
        { channel: "company_coverage_invite", covered: true, coveredFrom: "2026-11-30T09:00:00.000Z" },
        { channel: "personal_referral_invite", covered: true, coveredFrom: "2026-12-01T00:00:00.000Z" },
      ],
      verifiedReferrersArrivedThroughInvite: 2, seekersArrivedThroughInvite: 0,
    });
    expect(JSON.stringify(report)).not.toMatch(/canonicalPerson|searcherHash|hashKeyEpoch|@example\.com|canary/i);
  });

  it("states partial invitation coverage with the uncovered channel null, never zero", async () => {
    const h = harness({
      inviteRows: {
        coverage: [{ channel: "company_coverage_invite", coveredFrom: "2026-11-30T09:00:00.000Z" }],
        counts: [{ channel: "company_coverage_invite", count: 1 }],
      },
    });
    const report = reachReportSchema.parse((await request(h.app).get("/api/admin/reach").set("x-test-user", "admin")).body);
    expect(report.invitationArrivals).toEqual({
      weekStart: "2026-11-30", weekEndExclusive: "2026-12-03T10:15:30.000Z", state: "partial",
      channels: [
        { channel: "company_coverage_invite", covered: true, coveredFrom: "2026-11-30T09:00:00.000Z" },
        { channel: "personal_referral_invite", covered: false, coveredFrom: null },
      ],
      verifiedReferrersArrivedThroughInvite: 1, seekersArrivedThroughInvite: null,
    });
  });

  it("keeps the honest unavailable placeholder when no invitation store is wired", async () => {
    const h = harness({ rows: rows(), omitInviteStore: true });
    const response = await request(h.app).get("/api/admin/reach").set("x-test-user", "admin");
    expect(response.status).toBe(200);
    expect(h.inviteStoreFactory).not.toHaveBeenCalled();
    expect(reachReportSchema.parse(response.body).invitationArrivals).toMatchObject({
      weekStart: "2026-11-30", weekEndExclusive: "2026-12-03T10:15:30.000Z", state: "unavailable",
      verifiedReferrersArrivedThroughInvite: null, seekersArrivedThroughInvite: null,
    });
  });

  it.each([
    ["a missing store", { missingInviteStore: true }, "reach_invite_store_unavailable"],
    ["a failing store factory", { failInviteFactory: true }, "reach_invite_store_unavailable"],
    ["a failed invitation read", { inviteStoreError: "reach_invite_store_read_failed" as const }, "reach_invite_store_read_failed"],
    ["a corrupt invitation row", { inviteStoreError: "reach_invite_store_corrupt" as const }, "reach_invite_store_corrupt"],
  ])("answers 503 in plain words for %s and never reads supply", async (_label, option, code) => {
    const h = harness({ rows: rows(), ...option });
    const response = await request(h.app).get("/api/admin/reach").set("x-test-user", "admin");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "The reach report is unavailable right now. Try again in a minute." });
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.captured).toEqual([{ code, route: "/api/admin/reach" }]);
    expect(h.directoryReads).not.toHaveBeenCalled();
  });
});

describe("buildReachReport", () => {
  it("places the unavailable invitation-arrival placeholder on the exact reported week, even with no collection", () => {
    const now = new Date("2026-12-10T12:00:00.000Z");
    const report = buildReachReport({ now, weekStart: "2026-11-30", outreach: { state: "ok", companies: [] }, rows: rows() });
    expect(report.invitationArrivals).toEqual({
      weekStart: "2026-11-30", weekEndExclusive: "2026-12-07T00:00:00.000Z", state: "unavailable",
      channels: [
        { channel: "company_coverage_invite", covered: false, coveredFrom: null },
        { channel: "personal_referral_invite", covered: false, coveredFrom: null },
      ],
      verifiedReferrersArrivedThroughInvite: null, seekersArrivedThroughInvite: null,
    });
    expect(reachReportSchema.safeParse(report).success).toBe(true);
  });
  it("never counts distinct searchers on a day older than the eight-day witness window", () => {
    const now = new Date("2026-12-10T12:00:00.000Z");
    const report = buildReachReport({ now, weekStart: "2026-11-30", outreach: { state: "ok", companies: [] }, rows: rows() });
    expect(report.dailySignedInSearchers.find(day => day.dayUtc === "2026-11-30")?.count).toBeNull();
    expect(reachReportSchema.safeParse(report).success).toBe(true);
  });
  it("treats a day whose witnesses carry another key as unavailable", () => {
    const report = buildReachReport({ now: new Date(NOW), weekStart: "2026-11-30", outreach: { state: "ok", companies: [] }, rows: rows({ searchers: [{ dayUtc: "2026-11-30", hashKeyEpoch: "f".repeat(64), count: 1 }] }) });
    expect(report.dailySignedInSearchers[0]).toEqual({ dayUtc: "2026-11-30", count: null });
  });
});
