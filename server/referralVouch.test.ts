import request from "supertest";
import type express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { referralRequests, referralTransitionEvents, referrerReviewEmailLinks } from "../drizzle/schema";
import { COLLEAGUE, OUTSIDER, REFERRER, REQUEST_ID, REVIEW_LINK_TOKEN, SEEKER, documentAccessApp, resetStore, store } from "./documentAccess.testkit";
import { VOUCH_REQUIRED_ERROR } from "../shared/referralVouch";

/*
 * REFER-honest-vouch (D-511): every new acceptance carries the referrer's honest answer to "How do you know this
 * person?", stored once on its pending -> approved event. A replay returns the stored answer, a different answer is a
 * 409 that changes nothing, a legacy acceptance stays unanswered, and only the accepting referrer's own view reads it.
 */

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  resetStore();
});
afterEach(() => { vi.unstubAllEnvs(); });

const as = (user: number) => String(user);
const oneClick = (server: express.Express, user: number, body: object) => request(server).post(`/api/company-referrals/${REQUEST_ID}/one-click-review`).set("x-test-user", as(user)).send(body);
const review = (server: express.Express, user: number, body: object) => request(server).post(`/api/company-referrals/${REQUEST_ID}/review`).set("x-test-user", as(user)).send(body);
const emailDecision = (server: express.Express, user: number, body: object) => request(server).post(`/api/referrer-review-links/${REVIEW_LINK_TOKEN}/decision`).set("x-test-user", as(user)).send(body);
const detail = (server: express.Express, user: number) => request(server).get(`/api/company-referrals/${REQUEST_ID}`).set("x-test-user", as(user));
const events = () => store.rows(referralTransitionEvents);
const acceptances = () => events().filter(event => event.fromStatus === "pending" && event.resultingStatus === "approved");
const askStatus = () => store.rows(referralRequests).find(row => row.id === REQUEST_ID)?.status;

describe("a new acceptance must carry exactly one honest answer", () => {
  for (const [name, body] of [
    ["no answer", { decision: "approved", ethicsConfirmed: true }],
    ["an empty answer", { decision: "approved", ethicsConfirmed: true, vouchBasis: "" }],
    ["an invented answer", { decision: "approved", ethicsConfirmed: true, vouchBasis: "friend" }],
    ["a differently cased answer", { decision: "approved", ethicsConfirmed: true, vouchBasis: "KNOWN_WORK" }],
  ] as const) {
    it(`refuses one-click acceptance with ${name} before any state change`, async () => {
      const response = await oneClick(documentAccessApp(), REFERRER, body);
      expect(response.status).toBe(400);
      expect(response.body.error).toBe(VOUCH_REQUIRED_ERROR);
      expect(events()).toHaveLength(0);
      expect(askStatus()).toBe("pending");
    });
  }

  it("refuses the claimed review's acceptance without an answer, and still declines without one", async () => {
    resetStore({ ask: { referrerId: REFERRER } });
    const server = documentAccessApp();
    expect((await review(server, REFERRER, { decision: "approved", ethicsConfirmed: true })).status).toBe(400);
    expect(events()).toHaveLength(0);
    const declined = await review(server, REFERRER, { decision: "declined" });
    expect(declined.status).toBe(200);
    expect(events().every(event => event.vouchBasis === null)).toBe(true);
  });

  it("refuses an email-link acceptance without an answer and leaves the link usable", async () => {
    resetStore({ reviewLinkFor: REFERRER });
    const response = await emailDecision(documentAccessApp(), REFERRER, { decision: "approved", ethicsConfirmed: true });
    expect(response.status).toBe(400);
    expect(events()).toHaveLength(0);
    expect(store.rows(referrerReviewEmailLinks)[0]?.consumedAt).toBeNull();
  });

  it("lets a referrer pass with no answer", async () => {
    const response = await oneClick(documentAccessApp(), REFERRER, { decision: "declined", declineReason: "timing" });
    expect(response.status).toBe(200);
    expect(events().map(event => [event.action, event.vouchBasis])).toEqual([["pass", null]]);
  });
});

describe("the answer is stored once on the acceptance it belongs to", () => {
  it("one-click: stores 'I know their work' and reports a new acceptance", async () => {
    const response = await oneClick(documentAccessApp(), REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "approved", vouchBasis: "known_work", replayed: false });
    expect(acceptances().map(event => [event.action, event.actorUserId, event.vouchBasis])).toEqual([["approve", REFERRER, "known_work"]]);
  });

  it("claimed review: stores 'Profile match' on the review event", async () => {
    resetStore({ ask: { referrerId: REFERRER } });
    const response = await review(documentAccessApp(), REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" });
    expect(response.status).toBe(200);
    expect(acceptances().map(event => [event.action, event.vouchBasis])).toEqual([["review", "profile_match"]]);
  });

  it("email link: stores the answer and consumes the link in the same acceptance", async () => {
    resetStore({ reviewLinkFor: REFERRER });
    const response = await emailDecision(documentAccessApp(), REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "approved", vouchBasis: "profile_match", replayed: false });
    expect(acceptances().map(event => event.vouchBasis)).toEqual(["profile_match"]);
    expect(store.rows(referrerReviewEmailLinks)[0]?.consumedAt).toBeInstanceOf(Date);
  });

  it("rolls the answer back with the acceptance when the acceptance fails", async () => {
    resetStore({ passedBy: [REFERRER] });
    const response = await oneClick(documentAccessApp(), REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(events()).toHaveLength(0);
    expect(askStatus()).toBe("pending");
  });
});

describe("replays keep the original answer", () => {
  it("returns the stored answer for the same answer, with no second event", async () => {
    const server = documentAccessApp();
    await oneClick(server, REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    const replay = await oneClick(server, REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ status: "approved", vouchBasis: "known_work", replayed: true });
    expect(acceptances()).toHaveLength(1);
  });

  it("refuses a different answer with 409 and never overwrites the stored one", async () => {
    const server = documentAccessApp();
    await oneClick(server, REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    const conflict = await oneClick(server, REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toMatchObject({ code: "vouch_conflict" });
    expect(acceptances().map(event => event.vouchBasis)).toEqual(["known_work"]);
  });

  it("settles two concurrent acceptances with different answers to one stored answer and one refusal", async () => {
    const server = documentAccessApp();
    const [first, second] = await Promise.all([
      oneClick(server, REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" }),
      oneClick(server, REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const stored = acceptances();
    expect(stored).toHaveLength(1);
    expect((first.status === 200 ? first : second).body.vouchBasis).toBe(stored[0]?.vouchBasis);
  });

  it("leaves a legacy acceptance unanswered: a replay neither fills it nor claims the new answer was saved", async () => {
    resetStore({ ask: { status: "approved", referrerId: REFERRER }, acceptance: { by: REFERRER, at: new Date() } });
    const replay = await oneClick(documentAccessApp(), REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ status: "approved", vouchBasis: null, replayed: true });
    expect(acceptances().map(event => event.vouchBasis ?? null)).toEqual([null]);
  });
});

describe("only the accepting referrer's private view reads the answer", () => {
  it("shows the accepting referrer their answer, and nobody else", async () => {
    const server = documentAccessApp();
    await oneClick(server, REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "profile_match" });
    const own = await detail(server, REFERRER);
    expect(own.status).toBe(200);
    expect(own.body.request.vouchBasis).toBe("profile_match");
    for (const other of [COLLEAGUE, OUTSIDER, SEEKER]) {
      const response = await detail(server, other);
      expect(JSON.stringify(response.body)).not.toMatch(/vouchBasis|profile_match/);
    }
  });

  it("never reads an answer before acceptance", async () => {
    resetStore({ ask: { referrerId: REFERRER } });
    const response = await detail(documentAccessApp(), REFERRER);
    expect(response.status).toBe(200);
    expect(response.body.request).not.toHaveProperty("vouchBasis");
  });

  it("keeps the acceptance's answer after a later approved -> approved event (an extension is not an acceptance)", async () => {
    const server = documentAccessApp();
    await oneClick(server, REFERRER, { decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
    const accepted = acceptances()[0];
    await store.db.insert(referralTransitionEvents).values({ referralRequestId: REQUEST_ID, operationKey: `referred-extension:${REFERRER}`, actorUserId: REFERRER, action: "referred_extension", fromStatus: "approved", resultingStatus: "approved", resultingRevision: Number(accepted?.resultingRevision) + 1, referenceId: null, vouchBasis: "profile_match", createdAt: new Date() });
    expect((await detail(server, REFERRER)).body.request.vouchBasis).toBe("known_work");
  });

  it("reads a legacy acceptance as unanswered, never a guessed choice", async () => {
    resetStore({ ask: { status: "approved", referrerId: REFERRER }, acceptance: { by: REFERRER, at: new Date() } });
    const response = await detail(documentAccessApp(), REFERRER);
    expect(response.status).toBe(200);
    expect(response.body.request.vouchBasis).toBeNull();
  });
});
