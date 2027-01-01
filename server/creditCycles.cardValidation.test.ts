// D-1259 restores the D-219 (3)/D-079 verified-card gate under the existing
// FREE_CREDITS_REQUIRE_CARD_VALIDATION switch (default on): a Free job_seeker
// cycle with no confirmed card opens locked (allowance 0, no plan_grant row).
// With the switch off, D-127's old behaviour (3 credits at sign-up) is unchanged.
// The grant-on-validation heal stays as an idempotent current-month repair.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureTokenWallet, grantFreeCreditsOnValidation, reconcileSeekerCredits } from "./db";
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
  it("with the switch on, a new Free job_seeker with no validated card opens locked: 0 allowance, 0 remaining, no plan_grant row", async () => {
    await ensureTokenWallet(SEEKER, "job_seeker");
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
    expect(db.wallets[0].cardValidatedAt ?? null).toBeNull();
    expect(planGrants()).toHaveLength(0);
  });

  it("with the switch on, a seeded wallet missing the allowance also opens locked with no plan_grant row", async () => {
    fixture.reset({ wallets: [freeWallet()], txns: [], users: seekerUser });
    await ensureTokenWallet(SEEKER, "job_seeker");
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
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

  it("a monthly roll with the switch on and no validated card stays locked and grants nothing", async () => {
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0, cardValidatedAt: null })], txns: [], users: seekerUser });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-11-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-11", monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
    expect(planGrants()).toHaveLength(0);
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

// BUG-7876: the fixed D-393 sandbox seeker (`seeker@reviewer.skipwait.me`) tests every journey without a card, so
// the D-1259 card gate never locks its free month. On 1 Jan 2027 the January roll opened it locked (allowance 0,
// no plan_grant row) and the live QA preflights (a11y /demo-request, network /ask) refused a non-free wallet.
describe("D-393 sandbox seeker keeps its Free month under the D-1259 card gate (BUG-7876)", () => {
  const sandboxUser = [{ id: SEEKER, canonicalPersonId: 1, email: "seeker@reviewer.skipwait.me" }];

  it("a monthly roll opens the sandbox seeker's Free month with 3 credits and one plan_grant row without a card", async () => {
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 3, monthlyCreditsRemaining: 2, cardValidatedAt: null })], txns: [{ id: 1, userId: SEEKER, kind: "plan_grant", tokenCount: 3, sourceCycleKey: "2026-10" }], users: sandboxUser });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-11-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-11", monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(2);
    expect(planGrants()[1]).toMatchObject({ tokenCount: 3, sourceCycleKey: "2026-11" });
  });

  it("a banded sandbox wallet's stale free cycle rolls open at the January boundary instead of locking", async () => {
    vi.setSystemTime(at("2027-01-01T00:05:00Z"));
    fixture.reset({ wallets: [freeWallet({ plan: "early_to_mid", monthlyCycleKey: "2026-12", monthlyAllowance: 3, monthlyCreditsRemaining: 1, cardValidatedAt: null })], txns: [{ id: 1, userId: SEEKER, kind: "plan_grant", tokenCount: 3, sourceCycleKey: "2026-12" }], users: sandboxUser });
    expect(await reconcileSeekerCredits(SEEKER, at("2027-01-01T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ plan: "early_to_mid", monthlyCycleKey: "2027-01", monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants().filter(row => row.sourceCycleKey === "2027-01")).toHaveLength(1);
  });

  it("a sandbox wallet already rolled into a locked current month is healed once, on either plan", async () => {
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0, cardValidatedAt: null })], txns: [], users: sandboxUser });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-10-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(1);
    expect(await reconcileSeekerCredits(SEEKER, at("2026-10-06T00:06:00Z"))).toEqual({ changed: false });
    expect(planGrants()).toHaveLength(1);

    fixture.reset({ wallets: [freeWallet({ plan: "early_to_mid", monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0, cardValidatedAt: null })], txns: [], users: sandboxUser });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-10-06T00:05:00Z"))).toEqual({ changed: true });
    expect(db.wallets[0]).toMatchObject({ plan: "early_to_mid", monthlyAllowance: 3, monthlyCreditsRemaining: 3 });
    expect(planGrants()).toHaveLength(1);
  });

  it("a real seeker in the same locked current month stays locked (D-1259 is unchanged)", async () => {
    fixture.reset({ wallets: [freeWallet({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0, cardValidatedAt: null })], txns: [], users: seekerUser });
    expect(await reconcileSeekerCredits(SEEKER, at("2026-10-06T00:05:00Z"))).toEqual({ changed: false });
    expect(db.wallets[0]).toMatchObject({ monthlyCycleKey: "2026-10", monthlyAllowance: 0, monthlyCreditsRemaining: 0 });
    expect(planGrants()).toHaveLength(0);
  });
});
