// FIRST-REQUEST-FREE (2 Jan 2027, owner): the card gates the second request. The rule is one named predicate in
// server/db.ts, and this is its truth table.
//
// It is stated here rather than in a journey because the e2e server runs with the card switch off: serverEnv() spreads
// process.env, no workflow sets FREE_CREDITS_REQUIRE_CARD_VALIDATION, and billingSettings.flag() reads only the literal
// "true". With the switch off there is no card to add and the refusal must not fire, so an e2e journey that expects the
// refusal would be asserting behaviour the environment deliberately does not have. The journeys keep what they can prove:
// the first request goes through with no card, and an account that carries a card is unaffected.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { secondRequestNeedsCard } from "./db";
import { freeCreditsRequireCardValidation } from "./billingSettings";
import { SECOND_REQUEST_NEEDS_CARD } from "../shared/moneyCopy";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));

const cardless = { role: "job_seeker" as const, plan: "free", cardValidatedAt: null, subscriptionId: null };
const carded = { ...cardless, cardValidatedAt: new Date("2026-12-01T00:00:00Z") };
const subscriber = { ...cardless, plan: "early_to_mid", subscriptionId: "sub_live_1" };

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("the second request needs a card (FIRST-REQUEST-FREE)", () => {
  it("refuses a cardless account that has already asked, while the card check is on", () => {
    vi.stubEnv("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "true");
    // The switch is stated, not assumed: this test means nothing if it is off.
    expect(freeCreditsRequireCardValidation()).toBe(true);
    expect(secondRequestNeedsCard({ sandbox: false, priorAsks: 1, wallet: cardless })).toBe(true);
    expect(SECOND_REQUEST_NEEDS_CARD).toContain("add a card in Plans");
  });

  it("allows the first request with no card on the account", () => {
    vi.stubEnv("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "true");
    expect(secondRequestNeedsCard({ sandbox: false, priorAsks: 0, wallet: cardless })).toBe(false);
  });

  it("never refuses an account that carries a card, or a plan subscriber whose card is on file", () => {
    vi.stubEnv("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "true");
    expect(secondRequestNeedsCard({ sandbox: false, priorAsks: 4, wallet: carded })).toBe(false);
    expect(secondRequestNeedsCard({ sandbox: false, priorAsks: 4, wallet: subscriber })).toBe(false);
  });

  it("never refuses a request the buyer's prepaid seat pays for, or the sandbox seeker", () => {
    vi.stubEnv("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "true");
    expect(secondRequestNeedsCard({ sandbox: false, priorAsks: 2, fundedByPrepaidSeat: true, wallet: cardless })).toBe(false);
    expect(secondRequestNeedsCard({ sandbox: true, priorAsks: 2, wallet: cardless })).toBe(false);
  });

  it("does not exist while the card check is off, because there is no card to add", () => {
    vi.stubEnv("FREE_CREDITS_REQUIRE_CARD_VALIDATION", "false");
    expect(freeCreditsRequireCardValidation()).toBe(false);
    expect(secondRequestNeedsCard({ sandbox: false, priorAsks: 9, wallet: cardless })).toBe(false);
  });
});
