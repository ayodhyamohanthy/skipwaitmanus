// D-057-referrer-continuity.revocation (packet step 7, red first): logout ends the selected
// session's pending continuity proof and step-up; revoking another hosted session ends only
// that session's proof and leaves this device signed in; global logout and suspension
// invalidate every intent through the durable revocation epoch.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, referrerContinuityIntents, referrerStepUps, users } from "../drizzle/schema";
import { continuityIntentSchema, type ContinuityIntent, type ContinuityResult } from "../shared/referrerContinuity";
import { createContinuityFixture } from "./referrerContinuityStore.testkit";
import { encodeContinuityIntent } from "./referrerContinuityRows";
import { readContinuityIntentTx, recordContinuityProofTx } from "./referrerContinuityStore";
import { createMemoryStepUpStore, revokeContinuityIntentsForSession, revokeReferrerStepUpsForSessionToken, sha256Hex } from "./referrerStepUp";
import { revokeOtherSessionProofs } from "./accountSessions";
import { sdk } from "./_core/sdk";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

const mocked = vi.hoisted(() => ({ database: vi.fn(), getUserByOpenId: vi.fn() }));
// Minimal db boundary: the real module is circular with the continuity state it guards.
vi.mock("./db", () => ({ getDb: mocked.database, getUserByOpenId: mocked.getUserByOpenId, listJobs: vi.fn(async () => []) }));

// The logout and hosted-session hooks use the app clock, so the fixture window is real.
const NOW = new Date();
const EPOCH = new Date(NOW.getTime() - 24 * 60 * 60_000);
const TTL = 10 * 60_000;
const ACCOUNT = { id: 21, openId: "user_P", suspended: false, sessionsValidAfter: EPOCH };
const UUID = (n: number) => `${String(n).padStart(8, "0")}-1234-4123-8123-123456789abc`;
const DIGEST_ONE = sha256Hex("workos:session_one");
const DIGEST_TWO = sha256Hex("workos:session_two");
const DIGEST_APP = sha256Hex("app:0f8fad5b-d9cb-469f-a165-70867728950e");

type Seed = { id: number; digest: string; userId?: number; personId?: number; createdAt?: Date; expiresAt?: Date };
function at(offsetMs: number) { return new Date(NOW.getTime() + offsetMs).toISOString(); }
function pending(seed: Seed): ContinuityIntent {
  return continuityIntentSchema.parse({
    version: 1, intentId: UUID(seed.id), operationId: UUID(seed.id + 100),
    source: {
      sourcePersonId: seed.personId ?? 11, sourceUserId: seed.userId ?? ACCOUNT.id, sessionKeyDigest: seed.digest,
      sourceRevocationEpoch: EPOCH.getTime(), expectedEmploymentVersion: 0,
    },
    target: { kind: "gap" }, stateDigest: String(seed.id).padStart(64, "b"),
    createdAt: seed.createdAt?.toISOString() ?? at(-5 * 60_000), expiresAt: seed.expiresAt?.toISOString() ?? at(5 * 60_000),
    attempts: 0, state: "pending", proof: null, result: null, consumedAt: null, cancelledAt: null, expiredAt: null,
  });
}
function proven(seed: Seed): ContinuityIntent {
  const row = pending(seed);
  return continuityIntentSchema.parse({
    ...row, state: "proven",
    proof: {
      version: 1, intentId: row.intentId, operationId: row.operationId, source: row.source, stateDigest: row.stateDigest,
      provedAt: at(-4 * 60_000), kind: "gap", personalLoginUsable: true,
    },
  });
}
const RESULT: ContinuityResult = {
  version: 1, kind: "employment_gap",
  state: {
    version: 1, personalLogin: "linked", employment: "gap", companyDomain: null, companyName: null,
    companyInitials: null, employmentVersion: 1, canChangeEmployment: true, history: { acceptedCount: 2, referredCount: 1 },
  },
};
function committed(seed: Seed): ContinuityIntent {
  const row = proven(seed);
  return continuityIntentSchema.parse({ ...row, state: "committed", result: RESULT, consumedAt: at(-3 * 60_000) });
}

let fixture = createContinuityFixture();
beforeEach(() => {
  fixture = createContinuityFixture();
  mocked.database.mockResolvedValue(fixture.db);
  mocked.getUserByOpenId.mockReset();
  vi.restoreAllMocks();
});

describe("logout cancellation of the selected session's continuity proof", () => {
  it("cancels only that account and session's pending and proven intents, never a committed result, another session or another person", async () => {
    fixture.seed(referrerContinuityIntents, [
      encodeContinuityIntent(pending({ id: 1, digest: DIGEST_ONE })),
      encodeContinuityIntent(proven({ id: 2, digest: DIGEST_ONE })),
      encodeContinuityIntent(committed({ id: 3, digest: DIGEST_ONE })),
      encodeContinuityIntent(pending({ id: 4, digest: DIGEST_TWO })),
      encodeContinuityIntent(pending({ id: 5, digest: DIGEST_ONE, userId: 22, personId: 12 })),
      encodeContinuityIntent(pending({ id: 6, digest: DIGEST_ONE, createdAt: new Date(NOW.getTime() - 15 * 60_000), expiresAt: new Date(NOW.getTime() - 5 * 60_000) })),
    ]);
    expect(await revokeContinuityIntentsForSession(ACCOUNT.id, DIGEST_ONE, NOW)).toBe(2);
    const rows = fixture.rows(referrerContinuityIntents);
    const state = (id: number) => rows.find(row => row.intentId === UUID(id));
    for (const id of [1, 2]) expect(state(id)).toMatchObject({ state: "cancelled", cancelledAt: NOW });
    expect(state(3)).toMatchObject({ state: "committed", cancelledAt: null });
    expect(state(4)).toMatchObject({ state: "pending", cancelledAt: null });
    expect(state(5)).toMatchObject({ state: "pending", cancelledAt: null });
    expect(state(6)).toMatchObject({ state: "pending", cancelledAt: null });
  });

  it("does nothing without a database and never throws to the sign-out", async () => {
    mocked.database.mockResolvedValueOnce(undefined);
    expect(await revokeContinuityIntentsForSession(ACCOUNT.id, DIGEST_ONE, NOW)).toBe(0);
  });

  it.each(["hosted", "app"] as const)("the shared logout hook ends the %s session's intents and step-up only", async kind => {
    const digest = kind === "hosted" ? DIGEST_ONE : DIGEST_APP;
    const verify = vi.spyOn(sdk, "verifySession").mockResolvedValue({
      openId: ACCOUNT.openId, appId: "skipwait", name: "",
      ...(kind === "hosted" ? { sid: "session_one" } : { ssid: "0f8fad5b-d9cb-469f-a165-70867728950e" }),
    });
    mocked.getUserByOpenId.mockResolvedValue(ACCOUNT);
    const store = createMemoryStepUpStore();
    await store.insertChallenge({
      challengeIdHash: sha256Hex(`challenge-${kind}`), userId: ACCOUNT.id, sessionKeyHash: digest,
      emailFingerprint: "fingerprint", workEmailDomain: "acme.com", codeHash: "code",
      codeExpiresAt: new Date(NOW.getTime() + TTL), createdAt: NOW,
    });
    fixture.seed(referrerContinuityIntents, [
      encodeContinuityIntent(pending({ id: 10, digest })),
      encodeContinuityIntent(pending({ id: 11, digest: kind === "hosted" ? DIGEST_APP : DIGEST_ONE })),
      encodeContinuityIntent(pending({ id: 12, digest, userId: 22, personId: 12 })),
    ]);
    await revokeReferrerStepUpsForSessionToken("signed-cookie", store);
    expect(verify).toHaveBeenCalledWith("signed-cookie");
    expect(store.rows().find(row => row.challengeIdHash === sha256Hex(`challenge-${kind}`))?.revokedReason).toBe("logout");
    const rows = fixture.rows(referrerContinuityIntents);
    expect(rows.find(row => row.intentId === UUID(10))).toMatchObject({ state: "cancelled", cancelledAt: expect.any(Date) });
    const cancelledAt = new Date(rows.find(row => row.intentId === UUID(10))?.cancelledAt as Date).getTime();
    expect(cancelledAt).toBeGreaterThanOrEqual(NOW.getTime());
    expect(rows.find(row => row.intentId === UUID(11))).toMatchObject({ state: "pending", cancelledAt: null });
    expect(rows.find(row => row.intentId === UUID(12))).toMatchObject({ state: "pending", cancelledAt: null });
  });

  it("keeps the step-up revocation when the intent write fails, and never reports database detail", async () => {
    vi.spyOn(sdk, "verifySession").mockResolvedValue({ openId: ACCOUNT.openId, appId: "skipwait", name: "", sid: "session_one" });
    mocked.getUserByOpenId.mockResolvedValue(ACCOUNT);
    fixture.failWrites(referrerContinuityIntents);
    const store = createMemoryStepUpStore();
    await store.insertChallenge({
      challengeIdHash: sha256Hex("challenge-failure"), userId: ACCOUNT.id, sessionKeyHash: DIGEST_ONE,
      emailFingerprint: "fingerprint", workEmailDomain: "acme.com", codeHash: "code",
      codeExpiresAt: new Date(NOW.getTime() + TTL), createdAt: NOW,
    });
    await expect(revokeReferrerStepUpsForSessionToken("signed-cookie", store)).resolves.toBeUndefined();
    expect(store.rows().find(row => row.challengeIdHash === sha256Hex("challenge-failure"))?.revokedReason).toBe("logout");
  });
});

describe("global logout and suspension invalidate every intent by epoch or suspension", () => {
  function context(digest = DIGEST_ONE) {
    return {
      source: {
        sourcePersonId: 11, sourceUserId: ACCOUNT.id, sessionKeyDigest: digest,
        sourceRevocationEpoch: EPOCH.getTime(), expectedEmploymentVersion: 0,
      },
      now: NOW,
      assertSessionTx: vi.fn(async () => {}),
    };
  }
  async function transaction<T>(work: (tx: NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>) => Promise<T>) {
    return fixture.db.transaction(work as never) as Promise<T>;
  }
  function seedOwner(over: { personSessionsValidAfter?: Date; userSessionsValidAfter?: Date; suspended?: boolean } = {}) {
    fixture.seed(canonicalPeople, [{ id: 11, suspended: over.suspended ?? false, reviewReason: null, sessionsValidAfter: over.personSessionsValidAfter ?? EPOCH }]);
    fixture.seed(users, [{ id: ACCOUNT.id, canonicalPersonId: 11, suspended: over.suspended ?? false, sessionsValidAfter: over.userSessionsValidAfter ?? EPOCH }]);
  }

  it("refuses pending and proven work after the canonical person or user epoch moved (global logout)", async () => {
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(pending({ id: 20, digest: DIGEST_ONE }))]);
    for (const over of [{ personSessionsValidAfter: NOW }, { userSessionsValidAfter: NOW }]) {
      seedOwner(over);
      await expect(transaction(tx => readContinuityIntentTx(tx, context(), { intentId: UUID(20) }))).rejects.toMatchObject({ code: "reauth_required" });
      await expect(transaction(tx => recordContinuityProofTx(tx, context(), proven({ id: 20, digest: DIGEST_ONE }).proof!))).rejects.toMatchObject({ code: "reauth_required" });
    }
    expect(fixture.rows(referrerContinuityIntents)[0]).toMatchObject({ state: "pending", proof: null });
  });

  it("refuses every intent while suspended, and a committed result is not recoverable across the suspension epoch", async () => {
    fixture.seed(referrerContinuityIntents, [encodeContinuityIntent(committed({ id: 21, digest: DIGEST_ONE }))]);
    seedOwner({ suspended: true });
    await expect(transaction(tx => readContinuityIntentTx(tx, context(), { intentId: UUID(21) }))).rejects.toMatchObject({ code: "reauth_required" });
    seedOwner({ personSessionsValidAfter: NOW, userSessionsValidAfter: NOW });
    await expect(transaction(tx => readContinuityIntentTx(tx, context(), { intentId: UUID(21) }))).rejects.toMatchObject({ code: "reauth_required" });
  });
});

describe("revoking another hosted session cancels only its own proof", () => {
  it("ends that hosted session's pending intents and step-up and returns the count, leaving this device and other people untouched", async () => {
    fixture.seed(referrerContinuityIntents, [
      encodeContinuityIntent(pending({ id: 30, digest: DIGEST_TWO })),
      encodeContinuityIntent(pending({ id: 31, digest: DIGEST_APP })),
      encodeContinuityIntent(pending({ id: 32, digest: DIGEST_TWO, userId: 22, personId: 12 })),
    ]);
    expect(await revokeOtherSessionProofs({ actorUserId: ACCOUNT.id, hostedSessionId: "session_two" })).toBe(1);
    const rows = fixture.rows(referrerContinuityIntents);
    expect(rows.find(row => row.intentId === UUID(30))).toMatchObject({ state: "cancelled" });
    expect(rows.find(row => row.intentId === UUID(31))).toMatchObject({ state: "pending" });
    expect(rows.find(row => row.intentId === UUID(32))).toMatchObject({ state: "pending" });
  });

  it("fails closed when the proof store is unavailable instead of letting the provider revoke stand alone", async () => {
    mocked.database.mockResolvedValueOnce(undefined);
    await expect(revokeOtherSessionProofs({ actorUserId: ACCOUNT.id, hostedSessionId: "session_two" })).rejects.toThrow("SESSION_PROOF_STORE_UNAVAILABLE");
  });
});

describe("tRPC logout no longer reports a cookie-only clear", () => {
  function ctx(cookie?: string) {
    const cleared: string[] = [];
    const context = {
      user: undefined,
      req: { protocol: "https", headers: cookie ? { cookie } : {} } as TrpcContext["req"],
      res: { clearCookie: (name: string) => { cleared.push(name); } } as TrpcContext["res"],
    } as TrpcContext;
    return { context, cleared };
  }
  it("revokes the selected session chain and pending proof before clearing the cookie", async () => {
    const verify = vi.spyOn(sdk, "verifySession").mockResolvedValue(null);
    const revoke = vi.spyOn(sdk, "revokeSession").mockResolvedValue(null);
    const { context, cleared } = ctx("app_session_id=signed-cookie");
    await expect(appRouter.createCaller(context).auth.logout()).resolves.toEqual({ success: true });
    expect(verify).toHaveBeenCalledWith("signed-cookie");
    expect(revoke).toHaveBeenCalledWith("signed-cookie");
    expect(cleared).toEqual(["app_session_id"]);
  });
  it("keeps the cookie and reports failure when the durable revocation cannot commit", async () => {
    vi.spyOn(sdk, "verifySession").mockResolvedValue(null);
    vi.spyOn(sdk, "revokeSession").mockRejectedValue(new Error("SESSION_REVOCATION_WRITE_FAILED"));
    const { context, cleared } = ctx("app_session_id=signed-cookie");
    await expect(appRouter.createCaller(context).auth.logout()).rejects.toThrow("Sign-out could not be completed");
    expect(cleared).toEqual([]);
  });
  it("stays idempotent for a visitor with no session cookie", async () => {
    const revoke = vi.spyOn(sdk, "revokeSession");
    const { context, cleared } = ctx();
    await expect(appRouter.createCaller(context).auth.logout()).resolves.toEqual({ success: true });
    expect(revoke).not.toHaveBeenCalled();
    expect(cleared).toEqual(["app_session_id"]);
  });
});
