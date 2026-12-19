import { drizzle, MySql2PreparedQuery } from "drizzle-orm/mysql2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { reasonsCoachFundingPools, reasonsCoachGlobalDays, reasonsCoachReceipts, reasonsCoachUserDays } from "../drizzle/schema";
import { serializeReasonsCoachInput, type ReasonsCoachInput } from "../shared/reasonsCoach";
import type { ReasonsCoachPolicy } from "../shared/reasonsCoachBudget";
import {
  assertCoachIdentityHistory, digest, lockCoachControl, lockCoachIdentity,
  type CoachDatabase, type ReasonsCoachBudgetOptions,
} from "./reasonsCoachBudgetAuthority";
import { reserveCoachAttempt, type CoachReservation } from "./reasonsCoachBudgetReservation";
import { createReasonsCoachBudgetStore } from "./reasonsCoachBudgetStore";
import { validateReasonsCoachSchema } from "./reasonsCoachSchemaValidation";

vi.mock(import("./reasonsCoachBudgetAuthority"), async original => ({
  ...await original(), lockCoachControl: vi.fn(), lockCoachIdentity: vi.fn(), assertCoachIdentityHistory: vi.fn(),
}));
vi.mock(import("./reasonsCoachBudgetReservation"), async original => ({ ...await original(), reserveCoachAttempt: vi.fn() }));
vi.mock("./reasonsCoachSchemaValidation", () => ({ validateReasonsCoachSchema: vi.fn() }));
vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const poolId = "12345678-1234-4123-8123-123456789abc", evidence = "a".repeat(64), root = "test-only-coach-root-".repeat(3);
const now = new Date("2026-12-08T12:00:00.000Z"), deadline = "2026-12-08T12:00:10.000Z";
const input: ReasonsCoachInput = { reasons: ["I improved the support flow.", "I work with designers.", "I know the product."] };
const attempt = { accountId: 7, key: poolId, input };
const policy: ReasonsCoachPolicy = {
  endpoint: "https://model.example.invalid/chat/completions", model: "pinned-model",
  termsEvidenceRef: evidence, pricingEvidenceRef: evidence, tokenBoundEvidenceRef: evidence,
  freeEntitlementEvidenceRef: evidence, evidenceExpiresAt: "2026-12-09T00:00:00.000Z",
  inputTokensMax: 8192, billableOutputTokensMax: 1024,
  inputMicrosPerMillion: "0", outputMicrosPerMillion: "0", fixedChargeMicros: "0",
};
const reservation: Extract<CoachReservation, { state: "admitted" }> = {
  state: "admitted", deadline, policy, receipt: {
    principal: "person:42", accountId: 7, keyDigest: evidence, inputHmac: digest(root, serializeReasonsCoachInput(input)),
    inputVersion: 1, hmacVersion: 1, poolId, policyRevision: 1, dayUtc: "2026-12-08", liabilityMicros: "0",
    state: "reserved", reservedAt: now.toISOString(), dispatchedAt: null,
  },
};
const pool: typeof reasonsCoachFundingPools.$inferSelect = {
  id: poolId, fundingAccountRef: evidence, state: "authorized", policyRevision: 1,
  lifetimeCeilingMicros: BigInt(0), consumedMicros: BigInt(0), dailyCeilingMicros: BigInt(0),
  expiresAt: new Date(policy.evidenceExpiresAt), fundingEvidenceRef: evidence, hardStopEvidenceRef: evidence, policyJson: policy,
};
const globalDay: typeof reasonsCoachGlobalDays.$inferSelect = {
  dayUtc: "2026-12-08", requestCount: 1, ceilingMicros: BigInt(0), consumedMicros: BigInt(0),
};
const userDay: typeof reasonsCoachUserDays.$inferSelect = { dayUtc: "2026-12-08", principal: "person:42", requestCount: 1 };
const receipt: typeof reasonsCoachReceipts.$inferSelect = {
  ...reservation.receipt, liabilityMicros: BigInt(0), reservedAt: now, dispatchedAt: null, completedAt: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(validateReasonsCoachSchema).mockResolvedValue([{ key: "singleton:reasonsCoachControl", ok: true }]);
  vi.mocked(reserveCoachAttempt).mockResolvedValue(reservation);
  vi.mocked(lockCoachControl).mockResolvedValue({ root, check: evidence, now, control: {
    id: 1, enabled: true, activePoolId: poolId, policyRevision: 1, rootKeyCheck: evidence, highWaterAt: now.toISOString(),
  } });
  vi.mocked(lockCoachIdentity).mockResolvedValue({ principal: "person:42", accountIds: [7] });
  vi.mocked(assertCoachIdentityHistory).mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

// Keep Drizzle's real callback -> COMMIT -> rejection ordering, but stub all prepared I/O.
// Rows are already decoded fixtures: this proves store authority boundaries, not MySQL locking/accounting.
function fixture() {
  const db: CoachDatabase = drizzle.mock();
  const execute = vi.spyOn(MySql2PreparedQuery.prototype, "execute").mockResolvedValue([]);
  const transaction = vi.spyOn(db, "transaction"), database = vi.fn(async () => db), enabled = vi.fn(() => true);
  const onFailure = vi.fn<NonNullable<ReasonsCoachBudgetOptions["onFailure"]>>();
  const options: ReasonsCoachBudgetOptions = {
    database, enabled, onFailure, rootKey: () => root, clock: () => ({ now, trusted: true }),
    configuration: () => ({ poolId, policyRevision: 1 }),
  };
  return { store: createReasonsCoachBudgetStore(options), options, execute, transaction, database, enabled, onFailure };
}
function queueAuthorization(test: ReturnType<typeof fixture>, commit: () => Promise<object[]>) {
  test.execute.mockResolvedValueOnce([]) // BEGIN
    .mockResolvedValueOnce([pool]).mockResolvedValueOnce([globalDay]).mockResolvedValueOnce([userDay])
    .mockResolvedValueOnce([receipt]).mockResolvedValueOnce([]) // dispatch marker update
    .mockImplementationOnce(commit);
}
function operation() {
  return vi.fn(async (): Promise<{ state: "succeeded"; value: string }> => ({ state: "succeeded", value: "coached" }));
}
async function admitted(test: ReturnType<typeof fixture>) {
  const result = await test.store.admit(attempt);
  expect(result.state).toBe("admitted");
  if (result.state !== "admitted") throw new Error("Expected a confirmed admission");
  return { capability: result.capability, accountId: attempt.accountId, input };
}

describe("coach store commit and one-use capability boundaries (isolated I/O)", () => {
  it("does not acquire or validate a database when admission is disabled", async () => {
    const test = fixture(); test.enabled.mockReturnValue(false);
    await expect(test.store.admit(attempt)).resolves.toEqual({ state: "unavailable", reason: "disabled" });
    expect(test.database).not.toHaveBeenCalled();
    expect(validateReasonsCoachSchema).not.toHaveBeenCalled();
    expect(reserveCoachAttempt).not.toHaveBeenCalled();
    expect(test.transaction).not.toHaveBeenCalled();
    expect(test.execute).not.toHaveBeenCalled();
  });

  it("mints no capability when reservation succeeds but its COMMIT result is lost", async () => {
    const test = fixture(), commit = vi.fn(async (): Promise<object[]> => { throw new Error("COMMIT response lost"); });
    test.execute.mockResolvedValueOnce([]).mockImplementationOnce(commit);
    const result = await test.store.admit(attempt);
    expect(reserveCoachAttempt).toHaveResolvedWith(reservation);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ state: "unavailable", reason: "storage" });
    expect(result).not.toHaveProperty("capability");
    expect(test.onFailure).toHaveBeenCalledExactlyOnceWith("storage");
  });

  it("never invokes the operation after an authorization COMMIT rejects, even on capability reuse", async () => {
    const test = fixture(), request = await admitted(test), run = operation();
    const commit = vi.fn(async (): Promise<object[]> => { throw new Error("Authorization COMMIT response lost"); });
    queueAuthorization(test, commit);
    await expect(test.store.dispatch(request, run)).resolves.toEqual({ state: "unavailable" });
    expect(commit).toHaveBeenCalledTimes(1); // reached only after the authorization callback resolved
    expect(assertCoachIdentityHistory).toHaveResolvedTimes(1);
    expect(test.onFailure).toHaveBeenCalledExactlyOnceWith("dispatch");
    await expect(test.store.dispatch(request, run)).resolves.toEqual({ state: "unavailable" });
    expect(run).not.toHaveBeenCalled();
    expect(test.database).toHaveBeenCalledTimes(2);
    expect(test.transaction).toHaveBeenCalledTimes(2);
  });

  it("dispatches only after confirmed authorization and refuses concurrent and completed reuse", async () => {
    const test = fixture(), request = await admitted(test), run = operation();
    const commit = vi.fn(async (): Promise<object[]> => { expect(run).not.toHaveBeenCalled(); return []; });
    queueAuthorization(test, commit);
    for (const rows of [[], [], [], [], [{ ...receipt, dispatchedAt: now }], [], []]) test.execute.mockResolvedValueOnce(rows);
    const first = test.store.dispatch(request, run);
    await expect(test.store.dispatch(request, run)).resolves.toEqual({ state: "unavailable" });
    await expect(first).resolves.toEqual({ state: "completed", outcome: "succeeded", value: "coached" });
    expect(commit).toHaveResolvedTimes(1);
    expect(run).toHaveBeenCalledExactlyOnceWith({ input, policy, deadline: new Date(deadline) });
    await expect(test.store.dispatch(request, run)).resolves.toEqual({ state: "unavailable" });
    expect(test.database).toHaveBeenCalledTimes(2);
    expect(test.transaction).toHaveBeenCalledTimes(3);
    expect(test.onFailure).not.toHaveBeenCalled();
  });

  it("rejects a structurally cloned capability and another store's genuine capability before storage", async () => {
    const test = fixture(), request = await admitted(test), run = operation();
    const clone = { ...request.capability }, other = createReasonsCoachBudgetStore(test.options);
    expect(clone).not.toBe(request.capability);
    await expect(test.store.dispatch({ ...request, capability: clone }, run)).resolves.toEqual({ state: "unavailable" });
    await expect(other.dispatch(request, run)).resolves.toEqual({ state: "unavailable" });
    expect(test.database).toHaveBeenCalledTimes(1);
    expect(test.transaction).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    { name: "another account", accountId: 8, input },
    { name: "changed input", accountId: 7, input: { ...input, roleTitle: "Changed role" } },
  ])("consumes and refuses authority used with $name", async context => {
    const test = fixture(), request = await admitted(test), run = operation();
    await expect(test.store.dispatch({ ...request, accountId: context.accountId, input: context.input }, run))
      .resolves.toEqual({ state: "unavailable" });
    await expect(test.store.dispatch(request, run)).resolves.toEqual({ state: "unavailable" });
    expect(run).not.toHaveBeenCalled();
    expect(test.database).toHaveBeenCalledTimes(2);
    expect(test.transaction).toHaveBeenCalledTimes(2);
    expect(test.onFailure).not.toHaveBeenCalled();
  });

  it("consumes disabled dispatch authority without another database acquisition", async () => {
    const test = fixture(), request = await admitted(test), run = operation();
    test.enabled.mockReturnValue(false);
    await expect(test.store.dispatch(request, run)).resolves.toEqual({ state: "unavailable" });
    test.enabled.mockReturnValue(true);
    await expect(test.store.dispatch(request, run)).resolves.toEqual({ state: "unavailable" });
    expect(run).not.toHaveBeenCalled();
    expect(test.database).toHaveBeenCalledTimes(1);
    expect(test.transaction).toHaveBeenCalledTimes(1);
  });
});
