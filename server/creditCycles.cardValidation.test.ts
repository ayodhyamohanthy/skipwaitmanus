// D-1259 restores the D-219 (3)/D-079 verified-card gate under the existing
// FREE_CREDITS_REQUIRE_CARD_VALIDATION switch (default on): a Free job_seeker
// cycle with no confirmed card opens locked (allowance 0, no plan_grant row).
// With the switch off, D-127's old behaviour (3 credits at sign-up) is unchanged.
// The grant-on-validation heal stays as an idempotent current-month repair.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureTokenWallet, getTokenWallet, grantFreeCreditsOnValidation, reconcileSeekerCredits } from "./db";
import { openCycleTx } from "./creditCycles";
import { cycleRulesFor } from "./creditLedger";
import { createLedgerFixture, type Row } from "./ledgerFixtureDb";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const fixture = createLedgerFixture();
const db = fixture.tables;
const at = (iso: string) => new Date(iso);
const SEEKER = 7;
const freeWallet = (patch: Row = {}): Row => ({ id: 1, userId: SEEKER, role: "job_seeker", balance: 0, monthlyCreditsRemaining: 0, monthlyAllowance: 0, monthlyCycleKey: "2026-09", plan: "free", cardValidatedAt: null, updatedAt: at("2026-09-01T00:00:00Z"), ...patch });
const planGrants = () => db.txns.filter(row => row.kind === "plan_grant");
const seekerUser = [{ id: SEEKER, canonicalPersonId: 1 }];

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  vi.stubEnv("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "true"); // default on: the gate is live under D-1259
  fixture.reset({ wallets: [], txns: [], users: seekerUser });
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(fixture.database);
  vi.useFakeTimers();
  vi.setSystemTime(at("2026-10-06T00:05:00Z"));
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("Free cycle open requires a validated card under FREE_CREDITS_REQUIRE_CARD_VALIDATION (D-1259)", () => {
  // FIRST-REQUEST-FREE (owner, 2 Jan 2027): before, a new Free seeker with no card opened locked - 0 allowance, 0
  // remaining, no plan_grant row. An account that has never asked now opens with the one free ask, recorded as an
  // ordinary plan_grant row so the spend, debit and refund paths are untouched.
  it("with the switch on, a new Free job_seeker with no validated card and no request yet opens with the one free ask", async () => {
    await ensureTokenWallet(SEEKER, "job_seeker");
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 1, monthlyCreditsRemaining: 1 });
    expect(db.wallets[0].cardValidatedAt ?? null).toBeNull();
    expect(planGrants()).toHaveLength(1);
    expect(planGrants()[0]).toMatchObject({ tokenCount: 1, sourceCycleKey: "2026-10", referenceType: "first_request_grant" });
    expect(planGrants()[0].idempotencyKey).toMatch(/^first-ask:/);
  });

  it("with the switch on, a seeded wallet missing the allowance opens with the one free ask", async () => {
    fixture.reset({ wallets: [freeWallet()], txns: [], users: seekerUser });
    await ensureTokenWallet(SEEKER, "job_seeker");
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 1, monthlyCreditsRemaining: 1 });
    expect(planGrants()).toHaveLength(1);
  });

  it("with the switch on, an account that has already asked opens locked: 0 allowance, 0 remaining, no plan_grant row", async () => {
    fixture.reset({ wallets: [freeWallet()], txns: [], users: seekerUser, requests: [{ id: 1, jobSeekerId: SEEKER, status: "pending" }] });
    await ensureTokenWallet(SEEKER, "job_seeker");
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
    expect(planGrants()).toHaveLength(0);
  });

  it("the free ask is granted once for a cycle, and the next cycle after the first ask stays locked", async () => {
    // Once for the cycle: the key guard refuses a second row even though the account has still never asked.
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 1, monthlyCreditsRemaining: 1 })], txns: [{ id: 1, userId: SEEKER, kind: "plan_grant", tokenCount: 1, sourceCycleKey: "2026-10", referenceType: "first_request_grant", idempotencyKey: `first-ask:${SEEKER}:2026-10` }], users: seekerUser });
    await ensureTokenWallet(SEEKER, "job_seeker");
    expect(planGrants()).toHaveLength(1);
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 1, monthlyCreditsRemaining: 1 });

    // After the first ask exists, the roll opens locked: nobody gets a second free request.
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 1, monthlyCreditsRemaining: 0 })], txns: [{ id: 1, userId: SEEKER, kind: "plan_grant", tokenCount: 1, sourceCycleKey: "2026-10", referenceType: "first_request_grant", idempotencyKey: `first-ask:${SEEKER}:2026-10` }], users: seekerUser, requests: [{ id: 1, jobSeekerId: SEEKER, status: "pending" }] });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-11-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-11", monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
    expect(planGrants()).toHaveLength(1);
  });

  it("a current locked cycle on an account that has never asked shows the free ask on read (FIRST-REQUEST-FREE)", async () => {
    // The live defect: the wallet is already on this month and its cycle opened locked, so no cycle ever opens again and
    // nothing was granted. The account read "0 referrals left" on /requests and again on /ask, while the promise says the
    // first request is free. The read heals it with the same plan_grant row and key the open-cycle path uses.
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0, cardValidatedAt: null })], txns: [], users: seekerUser });
    const summary = await getTokenWallet(SEEKER, "job_seeker");
    expect(summary.totalAvailable).toBe(1);
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 1, monthlyCreditsRemaining: 1 });
    expect(planGrants()).toHaveLength(1);
    expect(planGrants()[0]).toMatchObject({ tokenCount: 1, sourceCycleKey: "2026-10", referenceType: "first_request_grant" });
    expect(planGrants()[0].idempotencyKey).toBe(`first-ask:${SEEKER}:2026-10`);

    // Granted once: a second read adds no row.
    await getTokenWallet(SEEKER, "job_seeker");
    expect(planGrants()).toHaveLength(1);
  });

  it("a current locked cycle on an account that has already asked still reads 0, and grants nothing", async () => {
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0, cardValidatedAt: null })], txns: [], users: seekerUser, requests: [{ id: 1, jobSeekerId: SEEKER, status: "pending" }] });
    const summary = await getTokenWallet(SEEKER, "job_seeker");
    expect(summary.totalAvailable).toBe(0);
    expect(db.wallets[0]).toMatchObject({ monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
    expect(planGrants()).toHaveLength(0);
  });

  it("with the switch off, D-127's behaviour is unchanged: 3 credits and one plan_grant row without a card", async () => {
    vi.stubEnv("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "false");
    await ensureTokenWallet(SEEKER, "job_seeker");
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(1);
    expect(planGrants()[0]).toMatchObject({ tokenCount: 3, sourceCycleKey: "2026-10" });
  });

  it("with the switch off, a monthly roll still grants 3 credits without a card", async () => {
    vi.stubEnv("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "false");
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 3, monthlyCreditsRemaining: 3, cardValidatedAt: null })], txns: [{ id: 1, userId: SEEKER, kind: "plan_grant", tokenCount: 3, sourceCycleKey: "2026-10" }], users: seekerUser });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-11-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-11", monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(2);
    expect(planGrants()[1]).toMatchObject({ tokenCount: 3, sourceCycleKey: "2026-11" });
  });

  it("a validated card opens the cycle with 3 credits and one plan_grant row", async () => {
    fixture.reset({ wallets: [freeWallet({ cardValidatedAt: at("2026-09-20T00:00:00Z") })], txns: [], users: seekerUser });
    await ensureTokenWallet(SEEKER, "job_seeker");
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(1);
    expect(planGrants()[0]).toMatchObject({ tokenCount: 3, sourceCycleKey: "2026-10" });
  });

  it("a paid plan still opens with its own cycle rules while the switch is on and no card is validated", async () => {
    const rules = cycleRulesFor("start", "job_seeker");
    const patch = await openCycleTx(fixture.database as never, {
      userId: SEEKER,
      role: "job_seeker",
      next: { key: "start-cycle-1", startsAt: at("2026-10-01T00:00:00Z") },
      plan: "start",
      subscriptionId: "sub_paid",
      cardValidatedAt: null,
    });
    expect(patch).toMatchObject({ monthlyAllowance: rules.creditsPerMonth, monthlyCreditsRemaining: rules.creditsPerMonth, monthlyCycleKey: "start-cycle-1" });
    expect(planGrants()).toHaveLength(1);
  });

  it("a monthly roll with the switch on and no validated card re-grants the one free ask for the new cycle", async () => {
    // Before: the roll stayed locked and granted nothing. Now an account that has still never asked carries its one free
    // ask into the new cycle, because "no carry-forward" would otherwise spend it on a month the person did not use.
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0, cardValidatedAt: null })], txns: [], users: seekerUser });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-11-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-11", monthlyAllowance: 1, monthlyCreditsRemaining: 1 });
    expect(planGrants()).toHaveLength(1);
    expect(planGrants()[0]).toMatchObject({ tokenCount: 1, sourceCycleKey: "2026-11", referenceType: "first_request_grant" });
  });

  it("a monthly roll after card validation grants the new cycle once", async () => {
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 3, monthlyCreditsRemaining: 2, cardValidatedAt: at("2026-10-04T00:05:00Z") })], txns: [{ id: 1, userId: SEEKER, kind: "plan_grant", tokenCount: 3, sourceCycleKey: "2026-10" }], users: seekerUser });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-11-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-11", monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(2);
    expect(planGrants()[1]).toMatchObject({ tokenCount: 3, sourceCycleKey: "2026-11" });
  });

  it("the validation heal grants a grant-less current cycle once, and a repeat signal grants nothing", async () => {
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", cardValidatedAt: at("2026-10-06T08:00:00Z") })], txns: [], users: seekerUser });
    expect(await grantFreeCreditsOnValidation(SEEKER, at("2026-10-06T08:05:00Z"))).toEqual({ granted: true });
    expect(db.wallets[0]).toMatchObject({ monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(1);
    expect(planGrants()[0].idempotencyKey).toMatch(/^plan-cycle:/);

    expect(await grantFreeCreditsOnValidation(SEEKER, at("2026-10-06T08:06:00Z"))).toEqual({ granted: false });
    expect(planGrants()).toHaveLength(1);
    expect(db.wallets[0]).toMatchObject({ monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
  });

  it("the heal refuses a cycle that is behind (reconcile owns the roll)", async () => {
    fixture.reset({ wallets: [freeWallet({ cardValidatedAt: at("2026-10-06T08:00:00Z") })], txns: [], users: seekerUser });
    expect(await grantFreeCreditsOnValidation(SEEKER, at("2026-10-06T08:05:00Z"))).toEqual({ granted: false });
    expect(planGrants()).toHaveLength(0);
  });
});

// BUG-7875: on 1 Jan 2027 the calendar month rolled while the D-1259 gate was on and the fixed D-393 sandbox seeker
// (seeker@reviewer.skipwait.me) has no validated card, so its free cycle opened locked (allowance 0, remaining 0).
// The live QA wallet preflight refused it ("Offline journey could not complete", "free-only wallet"). The sandbox
// seeker has no monthly limit and no real card by design (D-393 (a), D-065), so the gate never locks its cycle.
describe("the D-393 sandbox seeker is never card-locked (BUG-7875)", () => {
  const SANDBOX_EMAIL = "seeker@reviewer.skipwait.me";
  const sandboxUser = [{ id: SEEKER, email: SANDBOX_EMAIL }];

  it("opens its free cycle with the 3-credit allowance and one plan_grant row while the switch is on and it has no validated card", async () => {
    fixture.reset({ wallets: [], txns: [], users: sandboxUser });
    await ensureTokenWallet(SEEKER, "job_seeker");
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(1);
    expect(planGrants()[0]).toMatchObject({ tokenCount: 3, sourceCycleKey: "2026-10" });
  });

  it("a monthly roll for the sandbox seeker's demo-test banded wallet grants the new free month once", async () => {
    fixture.reset({
      wallets: [freeWallet({ plan: "early_to_mid", monthlyCycleKey: "2026-10", monthlyAllowance: 3, monthlyCreditsRemaining: 3 })],
      txns: [{ id: 1, userId: SEEKER, kind: "plan_grant", tokenCount: 3, sourceCycleKey: "2026-10" }],
      users: sandboxUser,
    });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-11-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-11", monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants().map(row => row.sourceCycleKey)).toEqual(["2026-10", "2026-11"]);
  });

  it("heals the sandbox seeker's current locked calendar month once with the ordinary plan_grant row", async () => {
    fixture.reset({
      wallets: [freeWallet({ plan: "early_to_mid", monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0, cardValidatedAt: null })],
      txns: [],
      users: sandboxUser,
    });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-10-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(1);
    expect(planGrants()[0].idempotencyKey).toMatch(/^plan-cycle:/);
    expect(await reconcileSeekerCredits(SEEKER, at("2026-10-06T00:06:00Z"))).toEqual({ changed: false });
    expect(planGrants()).toHaveLength(1);
    expect(db.wallets[0]).toMatchObject({ monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
  });

  it("heals a Free-plan sandbox seeker's locked current month too", async () => {
    fixture.reset({
      wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0, cardValidatedAt: null })],
      txns: [],
      users: sandboxUser,
    });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-10-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(1);
  });

  it("leaves a real seeker locked on the same cycle and banded plan", async () => {
    fixture.reset({
      wallets: [freeWallet({ plan: "early_to_mid", monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0, cardValidatedAt: null })],
      txns: [],
      users: [{ id: SEEKER, email: "person@example.test" }],
    });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-10-06T00:05:00Z"))).toEqual({ changed: false });
    expect(db.wallets[0]).toMatchObject({ monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
    expect(planGrants()).toHaveLength(0);
  });
});
