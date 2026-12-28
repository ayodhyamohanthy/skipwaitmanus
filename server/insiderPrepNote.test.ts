import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { companies, companyDomains, jobs, messages, notifications, profiles, referralRequests, referralTransitionEvents, tokenTransactions, userBlocks, users } from "../drizzle/schema";
import { SANDBOX_DOMAIN, SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests";
import { INSIDER_PREP_NOTE_PATH, insiderPrepNoteRequestSchema, renderInsiderPrepNote } from "../shared/insiderPrepNote";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { loadInsiderPrepNoteStore, registerInsiderPrepNoteRoutes, type InsiderPrepNoteRouteDeps } from "./insiderPrepNote";
import { createMemoryStepUpStore } from "./referrerStepUp";
import { captureServerError } from "./sentry";

vi.mock("./db", () => ({ getDb: async () => data.db }));
vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));
const data = createInMemoryDrizzle();
const REFERRER = 22;
const SEEKER = 11;
const REQUEST = 601;
const PATH = INSIDER_PREP_NOTE_PATH.replace(":requestId", String(REQUEST));
const input = insiderPrepNoteRequestSchema.parse({
  firstScreenFocus: "Discuss a public system design example.",
  highlight: "Highlight the reliability work in your request.",
  publicResourceUrl: "https://engineering.example.com/preparation",
  confidentialityConfirmed: true,
});
const ask = (extra: Row = {}): Row => ({ id: REQUEST, jobId: 1, jobSeekerId: SEEKER, referrerId: REFERRER, status: "intro_made", ...extra });
const profile = (extra: Row = {}): Row => ({ id: 1, userId: REFERRER, accountType: "referrer", workEmailDomain: "lumen.example", workEmailVerifiedAt: new Date("2026-12-01T00:00:00Z"), ...extra });
function seed(options: { request?: Row; profile?: Row; events?: Row[]; blocks?: Row[]; messageRows?: Row[]; noticeRows?: Row[]; userRows?: Row[]; companyRows?: Row[]; domainRows?: Row[] } = {}) {
  data.reset([
    [jobs, [{ id: 1, company: "lumen.example" }]], [referralRequests, [options.request ?? ask()]],
    [users, options.userRows ?? []], [companies, options.companyRows ?? []], [companyDomains, options.domainRows ?? []],
    [profiles, [options.profile ?? profile()]],
    [referralTransitionEvents, options.events ?? [{ id: 901, referralRequestId: REQUEST, actorUserId: REFERRER, resultingStatus: "approved" }]],
    [userBlocks, options.blocks ?? []], [messages, options.messageRows ?? []], [notifications, options.noticeRows ?? []],
    [tokenTransactions, [{ id: 1, userId: SEEKER, amount: -1 }]],
  ]);
}
function appFor(overrides: Partial<InsiderPrepNoteRouteDeps> = {}) {
  const app = express();
  app.use(express.json());
  const resolveIdentity = vi.fn<InsiderPrepNoteRouteDeps["resolveIdentity"]>(async () => ({ account: { id: REFERRER, openId: "employee-22" }, sessionAmr: "work_email_otp" }));
  const store = vi.fn(loadInsiderPrepNoteStore);
  const gate = { store: createMemoryStepUpStore(), verifySessionCookie: async () => null, getAccountByOpenId: async () => undefined, getProfile: async () => undefined };
  registerInsiderPrepNoteRoutes(app, { resolveIdentity, store, gate, enabled: () => true, ...overrides });
  return { app, resolveIdentity, store };
}
const post = (app: express.Express, body: object = input) => request(app).post(PATH).set("Sec-Fetch-Site", "same-origin").send(body);
beforeEach(() => { seed(); vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

describe("private prep note routes and durable message delivery", () => {
  it("stays off before identity, session and store reads, including a malformed post", async () => {
    const { app, resolveIdentity, store } = appFor({ enabled: () => false });
    await request(app).get(PATH).expect(404);
    const off = await post(app, { bad: true }).expect(404);
    expect(off.headers["cache-control"]).toBe("private, no-store");
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
  });
  it("refuses signed-out or non-work-email sessions before accessing the store", async () => {
    const signedOut = appFor({ resolveIdentity: async () => undefined });
    await post(signedOut.app).expect(401);
    expect(signedOut.store).not.toHaveBeenCalled();
    const personal = appFor({ resolveIdentity: async () => ({ account: { id: REFERRER, openId: "employee-22" } }) });
    expect((await post(personal.app).expect(403)).body.code).toBe("work_email_code_required");
    expect(personal.store).not.toHaveBeenCalled();
  });
  it("refuses cross-origin, form, malformed ids and caller-selected authority", async () => {
    const { app, store } = appFor();
    await request(app).post(PATH).set("Origin", "https://other.example").send(input).expect(403);
    await request(app).post(PATH).type("form").send({ firstScreenFocus: "test" }).expect(403);
    await request(app).get(PATH.replace("601", "1e2")).expect(400);
    await request(app).get(`${PATH}?userId=22`).expect(400);
    await post(app, { ...input, recipientId: 77 }).expect(400);
    await post(app, { ...input, confidentialityConfirmed: false }).expect(400);
    expect(store).not.toHaveBeenCalled();
  });
  it("sends one readable conversation message and notice to the seeker, then replays the same reference", async () => {
    const { app } = appFor();
    const before = data.rows(tokenTransactions);
    expect((await request(app).get(PATH).expect(200)).body).toEqual({ note: null });
    const first = await post(app).expect(201);
    const replay = await post(app).expect(200);
    expect(first.body).toEqual({ note: { messageId: 1, body: renderInsiderPrepNote(input) }, replayed: false });
    expect(replay.body).toEqual({ ...first.body, replayed: true });
    expect((await request(app).get(PATH).expect(200)).body).toEqual({ note: first.body.note });
    expect(data.rows(messages)).toEqual([expect.objectContaining({ senderId: REFERRER, recipientId: SEEKER, referralRequestId: REQUEST, body: first.body.note.body })]);
    expect(data.rows(notifications)).toEqual([expect.objectContaining({ userId: SEEKER, kind: "message_new", eventKey: "insider-prep:601:901" })]);
    expect(data.rows(referralRequests)).toEqual([ask()]);
    expect(data.rows(tokenTransactions)).toEqual(before);
    expect(first.headers["cache-control"]).toBe("private, no-store");
  });
  it("refuses editing a delivered note without writing another message or notice", async () => {
    const { app } = appFor();
    await post(app).expect(201);
    const conflict = await post(app, { ...input, highlight: "Different advice" }).expect(409);
    expect(conflict.body.code).toBe("already_sent");
    expect(data.rows(messages)).toHaveLength(1);
    expect(data.rows(notifications)).toHaveLength(1);
  });
  it.each([SEEKER, 33])("does not expose or deliver the note for another actor (%s)", async userId => {
    const { app } = appFor({ resolveIdentity: async () => ({ account: { id: userId, openId: `employee-${userId}` }, sessionAmr: "work_email_otp" }) });
    await request(app).get(PATH).expect(404);
    await post(app).expect(404);
    expect(data.rows(messages)).toEqual([]);
  });
  it.each(["pending", "declined", "withdrawn", "closed"])("denies the %s state even when an old acceptance exists", async status => {
    seed({ request: ask({ status }) });
    const { app } = appFor();
    await post(app).expect(404);
    expect(data.rows(messages)).toEqual([]);
  });
  it.each(["approved", "intro_made", "interview", "offer"])("supports an active self-accepted %s request", async status => {
    seed({ request: ask({ status }) });
    await post(appFor().app).expect(201);
    expect(data.rows(messages)[0]?.recipientId).toBe(SEEKER);
  });
  it("refuses an administrator-only approval and a replaced accepting referrer", async () => {
    seed({ events: [{ id: 901, referralRequestId: REQUEST, actorUserId: 99, resultingStatus: "approved" }] });
    await post(appFor().app).expect(404);
    seed({ request: ask({ referrerId: 44 }) });
    await post(appFor().app).expect(404);
    expect(data.rows(messages)).toEqual([]);
  });
  it("never reuses an old self-acceptance after a later administrator approval", async () => {
    seed({ events: [
      { id: 902, referralRequestId: REQUEST, actorUserId: 99, resultingStatus: "approved" },
      { id: 901, referralRequestId: REQUEST, actorUserId: REFERRER, resultingStatus: "approved" },
    ] });
    const { app } = appFor();
    await request(app).get(PATH).expect(404);
    await post(app).expect(404);
    expect(data.rows(messages)).toEqual([]);
    expect(data.rows(notifications)).toEqual([]);
  });
  it.each([
    { workEmailDomain: "other.example" }, { workEmailVerifiedAt: null }, { accountType: "job_seeker" },
  ])("rechecks company proof in the transaction: %j", change => {
    seed({ profile: profile(change) });
    return post(appFor().app).expect(404);
  });
  it.each([[SEEKER, REFERRER], [REFERRER, SEEKER]])("honors a block in either direction (%s -> %s), including replay", async (blockerUserId, blockedUserId) => {
    const { app } = appFor();
    await post(app).expect(201);
    await data.db.insert(userBlocks).values({ blockerUserId, blockedUserId });
    await request(app).get(PATH).expect(404);
    await post(app).expect(404);
    expect(data.rows(messages)).toHaveLength(1);
    expect(data.rows(notifications)).toHaveLength(1);
  });
  it("fails closed and scrubs the response and telemetry if a block lookup fails", async () => {
    data.failReads(userBlocks);
    const response = await post(appFor().app).expect(503);
    expect(response.body.code).toBe("unavailable");
    expect(data.rows(messages)).toEqual([]);
    expect(captureServerError).toHaveBeenCalledWith(new Error("Insider prep note unavailable"), { area: "insider_prep_note", reason: "operation_failed" });
    expect(JSON.stringify(response.body)).not.toMatch(/SELECT|userBlocks|engineering\.example/);
  });
  it("rolls back a message when its notification insert fails, then delivers once on retry", async () => {
    seed({ noticeRows: [{ id: 9, eventKey: "insider-prep:601:901", userId: SEEKER }] });
    const { app } = appFor();
    await post(app).expect(503);
    expect(data.rows(messages)).toEqual([]);
    await data.db.delete(notifications).where(undefined);
    await post(app).expect(201);
    await post(app).expect(200);
    expect(data.rows(messages)).toHaveLength(1);
    expect(data.rows(notifications)).toHaveLength(1);
  });
  it("shares the conversation message cap while allowing an already-committed replay at the cap", async () => {
    const { app } = appFor();
    await post(app).expect(201);
    for (let i = 0; i < 29; i++) await data.db.insert(messages).values({ senderId: REFERRER, recipientId: SEEKER, body: "Earlier message", createdAt: new Date() });
    await post(app).expect(200);
    seed({ messageRows: Array.from({ length: 30 }, (_, index) => ({ id: index + 1, senderId: REFERRER, recipientId: SEEKER, body: "Earlier message", createdAt: new Date() })) });
    const limited = await post(app).expect(429);
    expect(limited.headers["retry-after"]).toBe("3600");
    expect(data.rows(messages)).toHaveLength(30);
    expect(data.rows(notifications)).toEqual([]);
  });
  it("does not disclose unexpected driver data and handles unavailable storage honestly", async () => {
    const { app } = appFor({ store: async () => { throw new Error("SELECT private_data WHERE token='secret'"); } });
    const response = await post(app).expect(503);
    expect(JSON.stringify(response.body)).not.toMatch(/SELECT|private_data|secret/);
    await post(appFor({ store: async () => null }).app).expect(503);
  });

  // PREP-note-referrer-404 (D-1239): the route asks the same authority question as accepting the request and opening
  // its conversation (D-393 sandbox rule, the company's listed domain family), so the referrer who accepted is never
  // refused the prep note that sits on that accepted page.
  const people = (seekerEmail: string, referrerEmail: string): Row[] => [
    { id: SEEKER, email: seekerEmail }, { id: REFERRER, email: referrerEmail },
  ];
  it("lets the demo referrer read and send a prep note on a sandbox request it accepted (D-393)", async () => {
    seed({ userRows: people(SANDBOX_SEEKER_EMAIL, SANDBOX_REFERRER_EMAIL), profile: profile({ workEmailDomain: SANDBOX_DOMAIN }) });
    const { app } = appFor();
    expect((await request(app).get(PATH).expect(200)).body).toEqual({ note: null });
    const sent = await post(app).expect(201);
    expect((await request(app).get(PATH).expect(200)).body).toEqual({ note: sent.body.note });
    expect(data.rows(notifications)).toEqual([expect.objectContaining({ userId: SEEKER, eventKey: "insider-prep:601:901" })]);
  });
  it("keeps a real referrer off a sandbox request and the demo referrer off a real one", async () => {
    seed({ userRows: people(SANDBOX_SEEKER_EMAIL, "dana@lumen.example") });
    await request(appFor().app).get(PATH).expect(404);
    await post(appFor().app).expect(404);
    // The demo referrer's profile matches the company here, so only the sandbox rule refuses it.
    seed({ userRows: people("seeker@mail.example", SANDBOX_REFERRER_EMAIL) });
    await request(appFor().app).get(PATH).expect(404);
    expect(data.rows(messages)).toEqual([]);
  });
  it("accepts a referrer verified at another listed domain of the request's company, as review does", async () => {
    const family = { companyRows: [{ id: 7, status: "listed" }], domainRows: [
      { id: 1, companyId: 7, domain: "lumen.example", isPrimary: true }, { id: 2, companyId: 7, domain: "lumenlabs.example", isPrimary: false },
    ] };
    seed({ ...family, profile: profile({ workEmailDomain: "lumenlabs.example" }) });
    expect((await request(appFor().app).get(PATH).expect(200)).body).toEqual({ note: null });
    seed({ ...family, companyRows: [{ id: 7, status: "unlisted" }], profile: profile({ workEmailDomain: "lumenlabs.example" }) });
    await request(appFor().app).get(PATH).expect(404);
    seed({ ...family, profile: profile({ workEmailDomain: "other.example" }) });
    await request(appFor().app).get(PATH).expect(404);
  });
});
