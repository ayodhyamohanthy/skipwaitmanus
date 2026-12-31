import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { billingReviewOutbox } from "../drizzle/schema";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { enqueueBillingReviewTx, listBillingReviewOutboxRows, type BillingReview0187Summary, type BillingReviewOutboxRow } from "./billingReviewOutbox";
import { registerAdminBillingReviewOutboxRoutes, REVIEW_OUTBOX_DEFAULT_LIMIT, REVIEW_OUTBOX_MAX_LIMIT } from "./adminBillingReviewOutbox";

const admin = { account: { id: 1, role: "admin" as const } };
const member = { account: { id: 2, role: "user" as const } };
const at = (s: string) => new Date(s);

const row = (over: Partial<BillingReviewOutboxRow> = {}): BillingReviewOutboxRow => ({
  id: 1,
  status: "pending",
  attemptCount: 0,
  lastError: null,
  nextAttemptAt: at("2026-12-22T08:00:00Z"),
  providerMessageId: null,
  submissionState: "never_submitted",
  createdAt: at("2026-12-22T07:00:00Z"),
  updatedAt: at("2026-12-22T07:00:00Z"),
  ...over,
});

const summary: BillingReview0187Summary = {
  tombstoned: 1,
  survivingOnEventKey: 1,
  candidatesRemaining: 0,
  duplicateLiveEventIds: 0,
  tombstonedEventIds: ["ev_16Bl2NVeO6l702cEJ"],
};

function appFor(rows: BillingReviewOutboxRow[] | undefined, identity: typeof admin | typeof member | null = admin, loadRows = vi.fn(async () => rows), load0187Summary = vi.fn(async (): Promise<BillingReview0187Summary | undefined> => summary)) {
  const app = express();
  registerAdminBillingReviewOutboxRoutes(app, { resolveIdentity: async () => identity ?? undefined, loadRows, load0187Summary });
  return { app, loadRows, load0187Summary };
}

describe("admin billing-review outbox read", () => {
  it("rejects non-admins and anonymous callers without touching the database", async () => {
    for (const who of [member, null]) {
      const { app, loadRows } = appFor([row()], who);
      const res = await request(app).get("/api/admin/billing/review-outbox").expect(403);
      expect(res.body).toEqual({ error: "Administrator access is required" });
      expect(loadRows).not.toHaveBeenCalled();
    }
  });

  it("returns the newest rows with exactly the nine status fields and no body, subject, recipient or payload", async () => {
    const { app, loadRows } = appFor([row()]);
    const res = await request(app).get("/api/admin/billing/review-outbox").expect(200);
    expect(loadRows).toHaveBeenCalledWith(REVIEW_OUTBOX_DEFAULT_LIMIT);
    expect(Object.keys(res.body.rows[0]).sort()).toEqual([
      "attemptCount", "createdAt", "id", "lastError", "nextAttemptAt", "providerMessageId", "status", "submissionState", "updatedAt",
    ]);
    for (const key of ["payload", "envelope", "subject", "body", "text", "to", "recipient", "conflictDigest", "obligationKey", "leaseOwner", "leaseUntil"]) {
      expect(res.body.rows[0]).not.toHaveProperty(key);
    }
    expect(JSON.stringify(res.body)).not.toContain("ayodhya@skipwait.me");
  });

  it("tells a never-attempted row from a failed one by attemptCount and lastError", async () => {
    const { app } = appFor([
      row({ id: 2, status: "pending", attemptCount: 0, lastError: null, submissionState: "never_submitted" }),
      row({ id: 1, status: "pending", attemptCount: 2, lastError: "provider_rejected", submissionState: "known_rejected", nextAttemptAt: at("2026-12-22T09:00:00Z") }),
    ]);
    const res = await request(app).get("/api/admin/billing/review-outbox").expect(200);
    expect(res.body.rows[0]).toMatchObject({ id: 2, attemptCount: 0, lastError: null, submissionState: "never_submitted" });
    expect(res.body.rows[1]).toMatchObject({ id: 1, attemptCount: 2, lastError: "provider_rejected", submissionState: "known_rejected" });
  });

  it("validates the limit and passes a valid one through", async () => {
    const { app, loadRows } = appFor([row()]);
    await request(app).get("/api/admin/billing/review-outbox?limit=0").expect(400);
    await request(app).get(`/api/admin/billing/review-outbox?limit=${REVIEW_OUTBOX_MAX_LIMIT + 1}`).expect(400);
    await request(app).get("/api/admin/billing/review-outbox?limit=nope").expect(400);
    await request(app).get(`/api/admin/billing/review-outbox?limit=${REVIEW_OUTBOX_MAX_LIMIT}`).expect(200);
    expect(loadRows).toHaveBeenLastCalledWith(REVIEW_OUTBOX_MAX_LIMIT);
  });

  it("answers 503 when the database is unavailable and 500 on an unexpected failure", async () => {
    const unavailable = appFor(undefined);
    await request(unavailable.app).get("/api/admin/billing/review-outbox").expect(503);
    const failing = appFor([row()], admin, vi.fn(async () => { throw new Error("boom"); }));
    const res = await request(failing.app).get("/api/admin/billing/review-outbox").expect(500);
    expect(res.body).toEqual({ error: "Review outbox query failed" });
  });
});

describe("admin billing-review outbox 0187 verification read", () => {
  it("rejects non-admins and anonymous callers without touching the database", async () => {
    for (const who of [member, null]) {
      const { app, loadRows, load0187Summary } = appFor([row()], who);
      const res = await request(app).get("/api/admin/billing/review-outbox/0187-verification").expect(403);
      expect(res.body).toEqual({ error: "Administrator access is required" });
      expect(load0187Summary).not.toHaveBeenCalled();
      expect(loadRows).not.toHaveBeenCalled();
    }
  });

  it("returns only the summary counts and tombstoned event ids with no-store caching", async () => {
    const { app, load0187Summary } = appFor([row()]);
    const res = await request(app).get("/api/admin/billing/review-outbox/0187-verification").expect(200);
    expect(load0187Summary).toHaveBeenCalledTimes(1);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(Object.keys(res.body).sort()).toEqual([
      "candidatesRemaining", "duplicateLiveEventIds", "generatedAt", "survivingOnEventKey", "tombstoned", "tombstonedEventIds",
    ]);
    expect(res.body).toMatchObject({ tombstoned: 1, survivingOnEventKey: 1, candidatesRemaining: 0, duplicateLiveEventIds: 0, tombstonedEventIds: ["ev_16Bl2NVeO6l702cEJ"] });
    expect(new Date(res.body.generatedAt).toISOString()).toBe(res.body.generatedAt);
    const body = JSON.stringify(res.body);
    for (const forbidden of ["payload", "envelope", "subject", "recipient", "obligationKey", "resolution", "superseded:", "ayodhya@skipwait.me"]) {
      expect(body).not.toContain(forbidden);
    }
  });

  it("answers 503 when the database is unavailable and 500 on an unexpected failure", async () => {
    const unavailable = appFor([row()], admin, vi.fn(async () => [row()]), vi.fn(async () => undefined));
    await request(unavailable.app).get("/api/admin/billing/review-outbox/0187-verification").expect(503);
    const failing = appFor([row()], admin, vi.fn(async () => [row()]), vi.fn(async () => { throw new Error("boom"); }));
    const res = await request(failing.app).get("/api/admin/billing/review-outbox/0187-verification").expect(500);
    expect(res.body).toEqual({ error: "Review outbox 0187 verification failed" });
  });
});

describe("listBillingReviewOutboxRows", () => {
  const memory = createInMemoryDrizzle();
  beforeEach(() => {
    memory.reset([]);
    vi.stubEnv("BILLING_ENV", "test");
    vi.stubEnv("CHARGEBEE_SITE", "fixture-test");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reads only the nine status fields and never the payload, envelope or obligation key", async () => {
    await memory.db.transaction(tx => enqueueBillingReviewTx(tx as never, { giftId: "gift_fixture", reason: "gift_claimed" }));
    const rows = await listBillingReviewOutboxRows(10, memory.db as never);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows![0]).sort()).toEqual([
      "attemptCount", "createdAt", "id", "lastError", "nextAttemptAt", "providerMessageId", "status", "submissionState", "updatedAt",
    ]);
    expect(rows![0]).toMatchObject({ status: "pending", attemptCount: 0, lastError: null, submissionState: "never_submitted" });
    expect(rows![0]).not.toHaveProperty("payload");
    expect(rows![0]).not.toHaveProperty("envelope");
    expect(rows![0]).not.toHaveProperty("obligationKey");
    expect(memory.rows(billingReviewOutbox)[0].payload).toBeTruthy();
  });

  it("respects the limit", async () => {
    await memory.db.transaction(tx => enqueueBillingReviewTx(tx as never, { giftId: "gift_one", reason: "gift_claimed" }));
    await memory.db.transaction(tx => enqueueBillingReviewTx(tx as never, { giftId: "gift_two", reason: "gift_claimed" }));
    expect(await listBillingReviewOutboxRows(1, memory.db as never)).toHaveLength(1);
    expect(await listBillingReviewOutboxRows(10, memory.db as never)).toHaveLength(2);
  });
});
