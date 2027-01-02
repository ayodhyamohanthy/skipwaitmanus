// PENDING-recovery (28 Dec 2026): the caller-driven recovery reads only the caller's own open checkouts, and it must
// never answer "still confirming" as a resting state. These cases pin the two properties that are easy to lose: every
// query carries the caller's id, and a checkout we cannot read falls through to the next one instead of parking the
// buyer on a spinner.
import { beforeEach, describe, expect, it, vi } from "vitest";

const listCallerOpenBandedIntents = vi.fn();
const listCallerOpenSubscriptionIntents = vi.fn();
const getBandedCheckoutIntentStatus = vi.fn();
const getSubscriptionCheckoutIntent = vi.fn();

vi.mock("./db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./db")>();
  return {
    ...actual,
    listCallerOpenBandedIntents: (...args: unknown[]) => listCallerOpenBandedIntents(...args),
    listCallerOpenSubscriptionIntents: (...args: unknown[]) => listCallerOpenSubscriptionIntents(...args),
    getBandedCheckoutIntentStatus: (...args: unknown[]) => getBandedCheckoutIntentStatus(...args),
    getSubscriptionCheckoutIntent: (...args: unknown[]) => getSubscriptionCheckoutIntent(...args),
    applyChargebeeSubscriptionEvent: vi.fn(async () => ({ status: "applied" })),
    markSubscriptionCheckoutIntentCancelled: vi.fn(async () => undefined),
    markSubscriptionCheckoutIntentReview: vi.fn(async () => undefined),
  };
});

const retrieveCheckoutSubscription = vi.fn(async () => null);
vi.mock("./chargebeeSubscriptionApi", () => ({
  retrieveCheckoutSubscription: (...args: unknown[]) => retrieveCheckoutSubscription(...args),
  subscriptionEventFromCheckoutPage: () => null,
}));
vi.mock("./errorAlerting", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./errorAlerting")>();
  return { ...actual, createRetiredPlanAlerter: () => async () => undefined };
});

const { recoverCallerPendingCheckout } = await import("./pendingRecovery");

const NOW = Date.parse("2026-12-28T06:00:00Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000);

const bandedRow = (over: Record<string, unknown> = {}) => ({
  id: 11, site: "live", kind: "plan", hostedPageId: "hp_banded", checkoutIntentId: "ci_banded",
  userId: 7, expectedTotal: 9900, currency: "INR", createdAt: at(5), ...over,
});
const subscriptionRow = (over: Record<string, unknown> = {}) => ({
  id: 21, hostedPageId: "hp_sub", checkoutIntentId: "ci_sub", userId: 7, role: "job_seeker",
  plan: "momentum", itemPriceId: "skipwait_momentum_30d-INR", currency: "INR", site: "live", createdAt: at(30), ...over,
});

beforeEach(() => {
  // A read needs a configured pair; the reconciler resolves it per row before it asks the provider anything.
  process.env.BILLING_ENV = "live";
  process.env.CHARGEBEE_SITE = "skipwait-test";
  process.env.CHARGEBEE_API_KEY = "test-key";
  process.env.CHARGEBEE_LIVE_SITE = "skipwait";
  process.env.CHARGEBEE_LIVE_API_KEY = "live-key";
  listCallerOpenBandedIntents.mockReset().mockResolvedValue([]);
  listCallerOpenSubscriptionIntents.mockReset().mockResolvedValue([]);
  getBandedCheckoutIntentStatus.mockReset();
  getSubscriptionCheckoutIntent.mockReset();
  retrieveCheckoutSubscription.mockClear();
});

describe("caller pending recovery", () => {
  it("asks only for the caller's own open checkouts, by id and by role", async () => {
    await recoverCallerPendingCheckout({ userId: 7, role: "job_seeker", nowMs: NOW });
    expect(listCallerOpenBandedIntents.mock.calls[0][0]).toBe(7);
    expect(listCallerOpenSubscriptionIntents.mock.calls[0][0]).toBe(7);
    expect(listCallerOpenSubscriptionIntents.mock.calls[0][1]).toBe("job_seeker");
  });

  it("answers nothing_to_recover when the caller has no open checkout at all", async () => {
    expect(await recoverCallerPendingCheckout({ userId: 7, role: "job_seeker", nowMs: NOW })).toEqual({ status: "nothing_to_recover" });
  });

  it("tries the caller's next checkout when the newest row cannot be read on its own", async () => {
    // A live banded row with no subscription row for its page: there is nothing here to ask the provider about, so the
    // older subscription row - also the caller's - is the one that gets checked.
    listCallerOpenBandedIntents.mockResolvedValue([bandedRow()]);
    listCallerOpenSubscriptionIntents.mockResolvedValue([subscriptionRow()]);
    getSubscriptionCheckoutIntent.mockResolvedValue({ status: "pending", failureReason: null });
    const outcome = await recoverCallerPendingCheckout({ userId: 7, role: "job_seeker", nowMs: NOW });
    expect(retrieveCheckoutSubscription).toHaveBeenCalledTimes(1);
    expect(retrieveCheckoutSubscription.mock.calls[0][1]).toBe("hp_sub");
    expect(outcome.status).toBe("pending");
  });

  it("answers requires_review, never pending, when nothing of the caller's can be read", async () => {
    listCallerOpenBandedIntents.mockResolvedValue([bandedRow()]);
    const outcome = await recoverCallerPendingCheckout({ userId: 7, role: "job_seeker", nowMs: NOW });
    expect(retrieveCheckoutSubscription).not.toHaveBeenCalled();
    expect(outcome).toEqual({ status: "requires_review", hostedPageId: "hp_banded", site: "live", reason: "checkout_not_resolvable_here" });
  });

  it("reads a TEST row on the TEST site, not the process default", async () => {
    listCallerOpenBandedIntents.mockResolvedValue([bandedRow({ site: "test", hostedPageId: "hp_test" })]);
    getBandedCheckoutIntentStatus.mockResolvedValue({ id: 11, status: "pending", failureReason: null });
    const outcome = await recoverCallerPendingCheckout({ userId: 7, role: "job_seeker", nowMs: NOW });
    expect(outcome).toMatchObject({ status: "pending", hostedPageId: "hp_test", site: "test" });
  });
});
