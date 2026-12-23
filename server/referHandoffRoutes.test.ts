import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, jobs, notifications, profiles, referralAvailabilitySlots, referralRequestPasses,
  referralRequestSaves, referralRequests, referralTransitionEvents, referrerReviewEmailLinks, tokenTransactions,
  userBlocks, users, verifiedLoginAliases,
} from "../drizzle/schema";
import { REFER_HANDOFF_PATH, handoffOperationKey, referHandoffRequestSchema, renderHandoffNotice } from "../shared/referHandoff";
import { createMemoryStepUpStore } from "./referrerStepUp";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { loadReferHandoffStore, registerReferHandoffRoutes, type ReferHandoffRouteDeps } from "./referHandoffRoutes";
import { captureServerError } from "./sentry";

const state = vi.hoisted(() => ({ employment: {} as Record<number, "legacy" | "same" | "other" | "refuse"> }));

vi.mock("./db", () => ({
  getDb: async () => data.db,
  readReferrerCallerEmploymentTx: async (_tx: unknown, input: { userId: number }) => {
    const mode = state.employment[input.userId] ?? "legacy";
    if (mode === "refuse") {
      const { ContinuityRefusalError } = await import("./referrerContinuityState");
      throw new ContinuityRefusalError("identity_review_required");
    }
    if (mode === "same") return { managed: true, companyDomain: "lumen.example", employmentVersion: 1 };
    if (mode === "other") return { managed: true, companyDomain: "other.example", employmentVersion: 1 };
    return { managed: false };
  },
}));
vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const data = createInMemoryDrizzle();
const SEEKER = 11;
const SENDER = 22;
const COLLEAGUE = 44;
const REQUEST = 601;
const NOTE = "Priya owns this team; she can judge the fit in a minute.";
const OPERATION_ID = "0b9c3a1e-7f52-4f8e-9a4d-1c2d3e4f5a6b";
const input = (over: Record<string, unknown> = {}) => referHandoffRequestSchema.parse({
  requestId: REQUEST,
  colleagueWorkEmail: "priya@lumen.example",
  note: NOTE,
  operationId: OPERATION_ID,
  ...over,
});
const OLD = new Date("2026-12-17T00:00:00Z");
const ask = (extra: Row = {}): Row => ({
  id: REQUEST, jobId: 1, jobSeekerId: SEEKER, referrerId: SENDER, status: "pending", revision: 4,
  waitingForCoverage: false, referrerMessage: null, firstLookReferrerId: null, firstLookUntil: null,
  personalPitch: "I shipped the approvals redesign this team owns.", createdAt: OLD, updatedAt: OLD, ...extra,
});
const account = (id: number, email: string, extra: Row = {}): Row => ({ id, email, role: "user", suspended: false, canonicalPersonId: null, ...extra });
const profile = (userId: number, extra: Row = {}): Row => ({
  id: userId, userId, accountType: "referrer", workEmailDomain: "lumen.example",
  workEmailVerifiedAt: new Date("2026-12-01T00:00:00Z"), ...extra,
});
const alias = (userId: number, email: string, extra: Row = {}): Row => ({
  id: userId, provider: "workos", subject: `subject-${userId}`, openId: `open-${userId}`,
  canonicalUserId: userId, normalizedVerifiedEmail: email, retiredAt: null, ...extra,
});

function seed(options: {
  request?: Row; colleagueProfile?: Row; senderProfile?: Row; colleagueAccount?: Row; senderAccount?: Row; seekerAccount?: Row;
  aliases?: Row[]; passes?: Row[]; blocks?: Row[]; events?: Row[]; noticeRows?: Row[]; claimEvents?: Row[];
  saves?: Row[]; links?: Row[]; slots?: Row[];
} = {}) {
  data.reset([
    [jobs, [{ id: 1, company: "lumen.example" }]],
    [referralRequests, [options.request ?? ask()]],
    [users, [
      account(SEEKER, "seeker@lumen.example", options.seekerAccount ?? {}), account(SENDER, "sender@lumen.example", options.senderAccount ?? {}),
      account(COLLEAGUE, "priya@lumen.example", options.colleagueAccount ?? {}),
    ]],
    [profiles, [profile(SENDER, options.senderProfile ?? {}), profile(COLLEAGUE, options.colleagueProfile ?? {})]],
    [verifiedLoginAliases, options.aliases ?? [alias(COLLEAGUE, "priya@lumen.example")]],
    [referralTransitionEvents, options.events ?? [{ id: 900, referralRequestId: REQUEST, actorUserId: SENDER, action: "claim", operationKey: `claim:${SENDER}`, fromStatus: "pending", resultingStatus: "pending", resultingRevision: 4, createdAt: new Date(OLD.getTime() - 60_000) }]],
    [referralRequestPasses, options.passes ?? []], [userBlocks, options.blocks ?? []],
    [notifications, options.noticeRows ?? []], [canonicalPeople, []],
    [referralRequestSaves, options.saves ?? [{ id: 1, referralRequestId: REQUEST, referrerId: SENDER, createdAt: OLD }]],
    [referrerReviewEmailLinks, options.links ?? [{ id: 1, referralRequestId: REQUEST, referrerId: SENDER, linkToken: "token-1", expiresAt: new Date(OLD.getTime() + 86_400_000), consumedAt: null }]],
    [referralAvailabilitySlots, options.slots ?? [{ id: 1, referrerId: SENDER, companyDomain: "lumen.example", referralRequestId: REQUEST, status: "allocated", openedAt: OLD }]],
    [tokenTransactions, [{ id: 1, userId: SEEKER, amount: -1 }]],
  ]);
}

function appFor(overrides: Partial<ReferHandoffRouteDeps> = {}) {
  const app = express();
  app.use(express.json());
  const resolveIdentity = vi.fn<ReferHandoffRouteDeps["resolveIdentity"]>(async () => ({ account: { id: SENDER, openId: `employee-${SENDER}` }, sessionAmr: "work_email_otp" }));
  const store = vi.fn(loadReferHandoffStore);
  const gate = { store: createMemoryStepUpStore(), verifySessionCookie: async () => null, getAccountByOpenId: async () => undefined, getProfile: async () => undefined };
  registerReferHandoffRoutes(app, { resolveIdentity, store, gate, enabled: () => true, ...overrides });
  return { app, resolveIdentity, store };
}

const post = (app: express.Express, body: object = input()) => request(app).post(REFER_HANDOFF_PATH).set("Sec-Fetch-Site", "same-origin").send(body);

beforeEach(() => { state.employment = {}; seed(); vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("REFER-handoff: a holder hands one pending request to a verified colleague", () => {
  it("stays off before identity or store reads, including a malformed post", async () => {
    const { app, resolveIdentity, store } = appFor({ enabled: () => false });
    await post(app, { bad: true }).expect(404);
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
  });

  it("refuses signed-out and personal-login sessions before any store work", async () => {
    const store = vi.fn(async () => null);
    await post(appFor({ resolveIdentity: async () => undefined, store }).app).expect(401);
    await post(appFor({ resolveIdentity: async () => ({ account: { id: SENDER, openId: "employee-22" } }), store }).app).expect(403);
    expect(store).not.toHaveBeenCalled();
  });

  it("refuses cross-origin, form and caller-chosen authority input", async () => {
    const store = vi.fn(async () => null);
    const { app } = appFor({ store });
    await request(app).post(REFER_HANDOFF_PATH).set("Origin", "https://other.example").send(input()).expect(403);
    await request(app).post(REFER_HANDOFF_PATH).type("form").send({ note: NOTE }).expect(403);
    await post(app, { ...input(), recipientId: 77 }).expect(400);
    await post(app, { ...input(), colleagueWorkEmail: "not-an-email" }).expect(400);
    await post(app, { ...input(), note: "two\nlines" }).expect(400);
    expect(store).not.toHaveBeenCalled();
  });

  it("hands off under the request lock and leaves the lifecycle, money and seeker untouched", async () => {
    const { app } = appFor();
    const moneyBefore = data.rows(tokenTransactions);
    const response = await post(app).expect(201);
    expect(response.body).toEqual({ requestId: REQUEST, note: NOTE, handedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), replayed: false });
    expect(response.headers["cache-control"]).toBe("private, no-store");

    expect(data.rows(referralRequests)).toEqual([expect.objectContaining({ id: REQUEST, status: "pending", referrerId: COLLEAGUE, revision: 5, firstLookReferrerId: null, firstLookUntil: null })]);
    const events = data.rows(referralTransitionEvents);
    const claim = events.find(event => event.operationKey === handoffOperationKey(REQUEST, OPERATION_ID));
    expect(claim).toMatchObject({ actorUserId: COLLEAGUE, action: "claim", fromStatus: "pending", resultingStatus: "pending", resultingRevision: 5, referenceId: String(SENDER) });
    // The recipient's pickup is the latest claim event, so the D-038 clock measures from the hand-off.
    const claims = events.filter(event => event.action === "claim");
    expect(Number(claims[claims.length - 1].id)).toBeGreaterThan(Number(events[0].id));

    expect(data.rows(notifications)).toEqual([expect.objectContaining({ userId: COLLEAGUE, category: "referral", kind: "referrer_handoff", refId: REQUEST, ...renderHandoffNotice(NOTE) })]);
    expect(data.rows(notifications).some(row => row.userId === SEEKER)).toBe(false);
    expect(data.rows(tokenTransactions)).toEqual(moneyBefore);
    // The sender's own hold artifacts end with the hold, exactly as a pass or lapse ends them.
    expect(data.rows(referralRequestSaves)).toEqual([]);
    expect(data.rows(referrerReviewEmailLinks)).toEqual([expect.objectContaining({ id: 1, consumedAt: expect.any(Date) })]);
    expect(data.rows(referralAvailabilitySlots)).toEqual([expect.objectContaining({ id: 1, status: "released", releasedAt: expect.any(Date) })]);
  });

  it("replays the same operation once and refuses a changed note", async () => {
    const { app } = appFor();
    await post(app).expect(201);
    const replay = await post(app).expect(200);
    expect(replay.body).toMatchObject({ requestId: REQUEST, note: NOTE, replayed: true });
    expect(data.rows(referralTransitionEvents).filter(event => event.operationKey === handoffOperationKey(REQUEST, OPERATION_ID))).toHaveLength(1);
    expect(data.rows(notifications)).toHaveLength(1);
    const conflict = await post(app, input({ note: "A different line." })).expect(409);
    expect(conflict.body.code).toBe("already_handed");
    expect(data.rows(referralTransitionEvents).filter(event => event.operationKey === handoffOperationKey(REQUEST, OPERATION_ID))).toHaveLength(1);
  });

  it.each([SEEKER, 33])("never lets another account hand this request off (%s)", async userId => {
    const { app } = appFor({ resolveIdentity: async () => ({ account: { id: userId, openId: `employee-${userId}` }, sessionAmr: "work_email_otp" }) });
    await post(app).expect(404);
    expect(data.rows(referralRequests)).toEqual([ask()]);
    expect(data.rows(notifications)).toEqual([]);
  });

  it.each([["approved"], ["declined"], ["withdrawn"], ["closed"]])("denies the %s state", async status => {
    seed({ request: ask({ status }) });
    await post(appFor().app).expect(404);
    expect(data.rows(notifications)).toEqual([]);
  });

  it("denies a request still waiting for coverage", async () => {
    seed({ request: ask({ waitingForCoverage: true }) });
    await post(appFor().app).expect(404);
  });

  it("names only a colleague with an exact verified work-email alias", async () => {
    const unknown = await post(appFor().app, input({ colleagueWorkEmail: "nobody@lumen.example" })).expect(404);
    expect(unknown.body.code).toBe("colleague_not_found");
    seed({ aliases: [alias(COLLEAGUE, "priya@lumen.example"), alias(77, "priya@lumen.example", { openId: "open-77", subject: "subject-77" })] });
    const ambiguous = await post(appFor().app).expect(404);
    expect(ambiguous.body.code).toBe("not_available");
    seed({ aliases: [] });
    await post(appFor().app, input({ colleagueWorkEmail: "sender@lumen.example" })).expect(404);
    expect(data.rows(notifications)).toEqual([]);
  });

  it.each([
    ["an administrator", { colleagueAccount: { role: "admin" } }],
    ["a suspended account", { colleagueAccount: { suspended: true } }],
    ["a non-referrer profile", { colleagueProfile: { accountType: "job_seeker" } }],
    ["an unverified work email", { colleagueProfile: { workEmailVerifiedAt: null } }],
    ["another company's employee", { colleagueProfile: { workEmailDomain: "other.example" } }],
  ])("refuses %s", async (_label, options) => {
    seed(options);
    const response = await post(appFor().app).expect(409);
    expect(response.body.code).toBe("colleague_unavailable");
    expect(data.rows(referralRequests)).toEqual([ask()]);
    expect(data.rows(notifications)).toEqual([]);
  });

  it("refuses a suspended canonical person", async () => {
    seed({ colleagueAccount: { canonicalPersonId: 7 } });
    await data.db.insert(canonicalPeople).values({ id: 7, suspended: true });
    await post(appFor().app).expect(409);
  });

  it("refuses a colleague who already passed this request", async () => {
    seed({ passes: [{ id: 1, referralRequestId: REQUEST, referrerId: COLLEAGUE, reason: "timing", reasonCode: null }] });
    await post(appFor().app).expect(409);
    expect(data.rows(referralRequests)).toEqual([ask()]);
  });

  it.each([[SENDER, COLLEAGUE], [COLLEAGUE, SENDER]])("honors a block in either direction (%s -> %s)", async (blocker, blocked) => {
    seed({ blocks: [{ id: 1, blockerUserId: blocker, blockedUserId: blocked }] });
    await post(appFor().app).expect(409);
  });

  it("respects the recipient's D-038-A cap of five open claims", async () => {
    seed();
    const open = Array.from({ length: 5 }, (_, index) => ({ id: 500 + index, jobId: 1, jobSeekerId: SEEKER, referrerId: COLLEAGUE, status: "pending", revision: 1, waitingForCoverage: false, createdAt: OLD, updatedAt: OLD }));
    for (const row of open) await data.db.insert(referralRequests).values(row);
    for (const [index, row] of open.entries()) {
      await data.db.insert(referralTransitionEvents).values({ id: 800 + index, referralRequestId: row.id, actorUserId: COLLEAGUE, action: "claim", operationKey: `claim:${COLLEAGUE}`, fromStatus: "pending", resultingStatus: "pending", resultingRevision: 2, createdAt: OLD });
    }
    const response = await post(appFor().app).expect(409);
    expect(response.body.code).toBe("colleague_at_capacity");
  });

  it("honours both employment authorities (D-057)", async () => {
    state.employment = { [SENDER]: "other" };
    await post(appFor().app).expect(404);
    seed();
    state.employment = { [COLLEAGUE]: "other" };
    await post(appFor().app).expect(409);
    seed();
    state.employment = { [COLLEAGUE]: "refuse" };
    await post(appFor().app).expect(409);
    seed();
    state.employment = { [SENDER]: "refuse" };
    await post(appFor().app).expect(404);
    expect(data.rows(notifications)).toEqual([]);
  });

  it("keeps sandbox and real identities apart (D-393)", async () => {
    seed({ seekerAccount: { email: "seeker@reviewer.skipwait.me" } });
    await post(appFor().app).expect(404);
    seed({ colleagueAccount: { email: "referrer@reviewer.skipwait.me" } });
    await post(appFor().app).expect(404);
  });

  it("rolls the whole hand-off back when its notice cannot be written, then hands off once on retry", async () => {
    seed({ noticeRows: [{ id: 9, userId: COLLEAGUE, eventKey: `handoff:${REQUEST}:${COLLEAGUE}:v5`, title: "existing", body: "existing" }] });
    const { app } = appFor();
    await post(app).expect(503);
    expect(data.rows(referralRequests)).toEqual([ask()]);
    expect(data.rows(referralTransitionEvents).filter(event => String(event.operationKey).startsWith("handoff-claim:"))).toEqual([]);
    expect(data.rows(referralRequestSaves)).toHaveLength(1);
    await data.db.delete(notifications).where(undefined);
    await post(app).expect(201);
    expect(data.rows(referralRequests)).toEqual([expect.objectContaining({ referrerId: COLLEAGUE, revision: 5 })]);
  });

  it("does not disclose unexpected driver data and fails as unavailable", async () => {
    const { app } = appFor({ store: async () => { throw new Error("SELECT private_data WHERE token='secret'"); } });
    const response = await post(app).expect(503);
    expect(JSON.stringify(response.body)).not.toMatch(/SELECT|private_data|secret|lumen\.example/);
    expect(captureServerError).toHaveBeenCalledWith(new Error("Referral hand-off unavailable"), { area: "refer_handoff", reason: "operation_failed" });
    await post(appFor({ store: async () => null }).app).expect(503);
  });
});
