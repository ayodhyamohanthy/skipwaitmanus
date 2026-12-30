import request from "supertest";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifications, referralRequests, referralTransitionEvents, tokenTransactions } from "../drizzle/schema";
import { COLLEAGUE, OUTSIDER, REFERRER, REQUEST_ID, SEEKER, resetStore, store } from "./documentAccess.testkit";
import { confirmReferredBySeekerForUser, extendReferredDeadlineForUser, stepBackFromReferralForUser } from "./db";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";

/*
 * D-038-B referral actions through the real routes and the real store. The
 * shipped wiring passed the signed-in user's id where the timer-facing Tx
 * functions take the ledger transaction, so every call 409'd with
 * "tx.select is not a function" (QA, Oct 20). These tests drive the production
 * wrappers (stepBackFromReferralForUser & co.), which open the transaction and
 * prove ownership before delegating; a wiring regression fails here, and so
 * does a stranger acting on someone else's ask.
 */

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

type RequiredDepName = { [K in keyof PrivateReferralRouteDeps]-?: undefined extends PrivateReferralRouteDeps[K] ? never : K }[keyof PrivateReferralRouteDeps];
const unusedDep = (name: RequiredDepName) => (): never => { throw new Error(`referral action routes test: the route reached ${name}, which this test does not provide`); };

/** On unless a test says otherwise, so the pre-switch behaviour stays pinned; the off-state is its own suite. */
const actionApp = (options: { referredDeadlineEnabled?: boolean } = {}) => {
  const server = express();
  server.use(express.json());
  const people = new Set([SEEKER, REFERRER, COLLEAGUE, OUTSIDER]);
  registerPrivateReferralRoutes(server, {
    referredDeadlineEnabled: options.referredDeadlineEnabled ?? true,
    dataUrlToBuffer: unusedDep("dataUrlToBuffer"), sanitizeDocumentName: unusedDep("sanitizeDocumentName"), storagePut: unusedDep("storagePut"),
    createReferralAttachment: unusedDep("createReferralAttachment"), saveVerifiedWorkEmail: unusedDep("saveVerifiedWorkEmail"),
    createCompanyReferralRequest: unusedDep("createCompanyReferralRequest"), listCompanyReferralInbox: unusedDep("listCompanyReferralInbox"),
    listPublicCompanyOpportunities: unusedDep("listPublicCompanyOpportunities"), publishCompanyOpportunity: unusedDep("publishCompanyOpportunity"),
    resolveIdentity: async req => { const id = Number(req.header("x-test-user")); return people.has(id) ? { account: { id, openId: `user-${id}` } } : undefined; },
    getBlockedReferralRequestIds: async () => new Set<number>(),
    resolveCompanyIdentities: async () => new Map(),
    recordActivity: async () => undefined,
    storageGetSignedUrl: async key => `https://signed.example/${key}`,
    getAccessibleReferralAttachment: unusedDep("getAccessibleReferralAttachment"), claimCompanyReferralRequest: unusedDep("claimCompanyReferralRequest"),
    getClaimedCompanyReferralDetail: unusedDep("getClaimedCompanyReferralDetail"), oneClickReviewReferralRequest: unusedDep("oneClickReviewReferralRequest"),
    reviewReferralRequest: unusedDep("reviewReferralRequest"), lapseReferredTx: unusedDep("lapseReferredTx"),
    // The production wiring (server/_core/index.ts): the user-facing wrappers, never the raw Tx functions.
    extendReferredDeadlineTx: extendReferredDeadlineForUser, stepBackFromReferral: stepBackFromReferralForUser, confirmReferredBySeeker: confirmReferredBySeekerForUser,
  });
  return server;
};

const post = (server: express.Express, action: string, user?: number) => {
  const call = request(server).post(`/api/company-referrals/${REQUEST_ID}/${action}`);
  return user === undefined ? call : call.set("x-test-user", String(user));
};
const acceptedSeed = () => resetStore({ ask: { status: "approved", referrerId: REFERRER, revision: 1 }, acceptance: { by: REFERRER, at: new Date() } });
const ask = () => store.rows(referralRequests).find(row => row.id === REQUEST_ID);

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("referral action routes (D-038-B)", () => {
  it("a signed-out caller gets 401 on all three actions", async () => {
    acceptedSeed();
    const server = actionApp();
    for (const action of ["step-back", "extend-referred-deadline", "confirm-referred"]) {
      const res = await post(server, action);
      expect(res.status).toBe(401);
    }
  });

  it("a stranger cannot step back someone else's accepted ask (404, state untouched)", async () => {
    acceptedSeed();
    const res = await post(actionApp(), "step-back", COLLEAGUE);
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not in your account/);
    expect(ask()?.status).toBe("approved");
    expect(ask()?.referrerId).toBe(REFERRER);
  });

  it("the accepting referrer steps back: the ask reopens with no fault", async () => {
    acceptedSeed();
    const res = await post(actionApp(), "step-back", REFERRER);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ steppedBack: true, reason: "stepped_back" });
    expect(ask()?.status).toBe("pending");
    expect(ask()?.referrerId).toBeNull();
  });

  it("the accepting referrer uses the one extension; a second is a replay", async () => {
    acceptedSeed();
    const server = actionApp();
    const first = await post(server, "extend-referred-deadline", REFERRER);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ extended: true, replayed: false });
    const second = await post(server, "extend-referred-deadline", REFERRER);
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ extended: false, replayed: true });
  });

  it("a non-owner cannot extend the deadline", async () => {
    acceptedSeed();
    const res = await post(actionApp(), "extend-referred-deadline", OUTSIDER);
    expect(res.status).toBe(404);
  });

  it("the seeker confirms the referral; the ask stops the clock as intro_made", async () => {
    acceptedSeed();
    const res = await post(actionApp(), "confirm-referred", SEEKER);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ confirmed: true, replayed: false });
    expect(ask()?.status).toBe("intro_made");
  });

  it("the referrer cannot confirm on the seeker's behalf", async () => {
    acceptedSeed();
    const res = await post(actionApp(), "confirm-referred", REFERRER);
    expect(res.status).toBe(404);
    expect(ask()?.status).toBe("approved");
  });
});

/*
 * D-038-reconcile R-2: part B touched money and privacy before it was reviewed.
 * While REFERRED_DEADLINE_ENABLED is false these routes refuse first — before
 * identity, the block check, or any read/write — and nothing moves.
 */
describe("part B is switched off (D-038-reconcile R-2)", () => {
  const OFF = { code: "not_available_yet", error: "This option is not available yet. Nothing has changed." };

  it("answers 409 not_available_yet on all three actions and changes nothing", async () => {
    for (const action of ["step-back", "extend-referred-deadline", "confirm-referred"]) {
      acceptedSeed();
      const user = action === "confirm-referred" ? SEEKER : REFERRER;
      const beforeEvents = store.rows(referralTransitionEvents).length;
      const beforeLedger = store.rows(tokenTransactions).length;
      const res = await post(actionApp({ referredDeadlineEnabled: false }), action, user);
      expect(res.status).toBe(409);
      expect(res.body).toEqual(OFF);
      expect(store.rows(referralTransitionEvents).length).toBe(beforeEvents);
      expect(store.rows(tokenTransactions).length).toBe(beforeLedger);
      expect(store.rows(notifications)).toEqual([]);
      expect(ask()?.status).toBe("approved");
      expect(ask()?.referrerId).toBe(REFERRER);
    }
  });

  it("refuses a signed-out caller with the same 409, before any auth read", async () => {
    acceptedSeed();
    const res = await post(actionApp({ referredDeadlineEnabled: false }), "step-back");
    expect(res.status).toBe(409);
    expect(res.body).toEqual(OFF);
  });
});

/*
 * BUG-7035 (live-QA issue #7035, run 52661076420): the referrer journey's Step back answered the
 * masked database error "Something went wrong on our side. Please try again in a moment." while the
 * API container rolled, so the accepted request never reopened. A connection lost or a deadlock at
 * that window rolled the transaction back whole; one bounded retry re-runs the same step-back and
 * the ask reopens instead of failing the referrer's action.
 */
describe("step-back survives one transient database blip (BUG-7035, #7035)", () => {
  const originalTransaction = store.db.transaction;
  afterEach(() => { store.db.transaction = originalTransaction; });
  const droppedConnection = () => new Error("Failed query: update `referralRequests` set `status` = ?\nparams: pending", { cause: Object.assign(new Error("Connection lost: The server closed the connection."), { code: "PROTOCOL_CONNECTION_LOST", errno: 2013 }) });
  const deadlock = () => new Error("Failed query: update `referralRequests` set `status` = ?\nparams: pending", { cause: Object.assign(new Error("Deadlock found when trying to get lock; try restarting transaction"), { code: "ER_LOCK_DEADLOCK", errno: 1213 }) });
  /** Fails the first `failures.length` transaction attempts; returns how many attempts were made. */
  function failTransactions(failures: readonly Error[]) {
    let attempts = 0;
    store.db.transaction = async run => {
      attempts += 1;
      const failure = failures[attempts - 1];
      if (failure) throw failure;
      return originalTransaction(run);
    };
    return () => attempts;
  }

  it("retries the step-back transaction once after the connection drops and reopens the ask", async () => {
    acceptedSeed();
    const attempts = failTransactions([droppedConnection()]);
    const res = await post(actionApp(), "step-back", REFERRER);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ steppedBack: true, reason: "stepped_back" });
    expect(attempts()).toBe(2);
    expect(ask()?.status).toBe("pending");
    expect(ask()?.referrerId).toBeNull();
  });

  it("retries once after an InnoDB deadlock too", async () => {
    acceptedSeed();
    const attempts = failTransactions([deadlock()]);
    const res = await post(actionApp(), "step-back", REFERRER);
    expect(res.status).toBe(200);
    expect(attempts()).toBe(2);
    expect(ask()?.status).toBe("pending");
    expect(ask()?.referrerId).toBeNull();
  });

  it("does not retry a second time when the blip repeats, and leaks no SQL", async () => {
    acceptedSeed();
    const attempts = failTransactions([deadlock(), deadlock()]);
    const res = await post(actionApp(), "step-back", REFERRER);
    expect(attempts()).toBe(2);
    expect(res.body.error).toBe("Something went wrong on our side. Please try again in a moment.");
    expect(ask()?.status).toBe("approved");
    expect(ask()?.referrerId).toBe(REFERRER);
  });

  it("does not retry a failure that is not a transient database error", async () => {
    acceptedSeed();
    const attempts = failTransactions([new Error("boom")]);
    const res = await post(actionApp(), "step-back", REFERRER);
    expect(attempts()).toBe(1);
    expect(res.status).not.toBe(200);
    expect(ask()?.status).toBe("approved");
  });
});
