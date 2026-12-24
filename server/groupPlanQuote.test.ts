import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BANDED_CATALOG_CURRENCIES, bandedPlanCatalogPrice, bandedReferralCatalogPrice } from "../shared/bandedCatalog";
import { PLAN_FAMILY_IDS, REFERRAL_LEVELS } from "../shared/planFamily";
import { serializeGroupPlanQuoteFingerprintInput } from "../shared/groupPlanQuote";
import {
  GROUP_PLAN_APPROVED_POLICY, GROUP_PLAN_CATALOG_WITNESS, GROUP_PLAN_POLICY_VERSION, GROUP_PLAN_QUOTE_TTL_MS,
  allocateGroupPlanDiscount, priceGroupPlanLine, quoteGroupPlan,
} from "./groupPlanQuote";
import { productionGroupPlanQuoteWitness } from "./groupPlanRoutes";

describe("Group quote arithmetic before the shared quote contract lands", () => {
  it("reads every plan and referral price from the existing currency-specific catalog", () => {
    for (const currency of ["INR", "USD"] as const) {
      for (const plan of PLAN_FAMILY_IDS) {
        const price = bandedPlanCatalogPrice(plan, currency);
        expect(priceGroupPlanLine({ kind: "plan", plan, quantity: 3 }, currency)).toEqual({
          itemPriceId: price.itemPriceId, currency, quantity: 3,
          unitAmount: price.amount, subtotal: price.amount * 3,
        });
      }
      for (const level of REFERRAL_LEVELS) {
        const price = bandedReferralCatalogPrice(level, currency);
        expect(priceGroupPlanLine({ kind: "referral", level, quantity: 7 }, currency)).toEqual({
          itemPriceId: price.itemPriceId, currency, quantity: 7,
          unitAmount: price.amount, subtotal: price.amount * 7,
        });
      }
    }
  });

  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])("rejects invalid quantity %s", quantity => {
    expect(() => priceGroupPlanLine({ kind: "plan", plan: "early_to_mid", quantity }, "USD")).toThrow();
  });

  it("rejects multiplication overflow before returning a payable amount", () => {
    expect(() => priceGroupPlanLine({ kind: "referral", level: "executive", quantity: Number.MAX_SAFE_INTEGER }, "INR")).toThrow();
  });

  it("rejects extra fields and a currency outside the frozen books", () => {
    const withPrice = { kind: "plan" as const, plan: "early_to_mid" as const, quantity: 1, amount: 1 };
    expect(() => priceGroupPlanLine(withPrice, "USD")).toThrow();
    // Exercise the runtime validator independently of the compile-time union.
    expect(() => Reflect.apply(priceGroupPlanLine, undefined, [{ kind: "plan", plan: "early_to_mid", quantity: 1 }, "EUR"])).toThrow();
  });

  it("rounds the known ten percent once, then distributes exact minor units by largest remainder", () => {
    expect(allocateGroupPlanDiscount([449, 449, 1799], 10)).toEqual({
      subtotal: 2697, discount: 270, total: 2427,
      lines: [
        { subtotal: 449, discount: 45, total: 404 },
        { subtotal: 449, discount: 45, total: 404 },
        { subtotal: 1799, discount: 180, total: 1619 },
      ],
    });
  });

  it("breaks equal remainders by confirmed line order and never changes the aggregate total", () => {
    const result = allocateGroupPlanDiscount([1, 1, 1, 1, 1], 10);
    expect(result).toMatchObject({ subtotal: 5, discount: 1, total: 4 });
    expect(result.lines.map(line => line.discount)).toEqual([1, 0, 0, 0, 0]);
    expect(result.lines.reduce((sum, line) => sum + line.total, 0)).toBe(result.total);
  });

  it("uses exact integer math near the safe-integer limit", () => {
    const subtotal = Number.MAX_SAFE_INTEGER;
    const result = allocateGroupPlanDiscount([subtotal], 10);
    expect(result.discount).toBe(Number((BigInt(subtotal) * BigInt(10) + BigInt(50)) / BigInt(100)));
    expect(result.total + result.discount).toBe(subtotal);
  });

  it("preserves the undiscounted and fully discounted controls", () => {
    expect(allocateGroupPlanDiscount([1, 99], 0)).toMatchObject({ subtotal: 100, discount: 0, total: 100 });
    expect(allocateGroupPlanDiscount([1, 99], 100)).toMatchObject({ subtotal: 100, discount: 100, total: 0 });
    expect(allocateGroupPlanDiscount([0, 0], 10)).toEqual({
      subtotal: 0, discount: 0, total: 0,
      lines: [{ subtotal: 0, discount: 0, total: 0 }, { subtotal: 0, discount: 0, total: 0 }],
    });
  });

  it("reconciles all line shares for mixed amounts and integer percentages", () => {
    for (let pct = 0; pct <= 100; pct += 1) {
      const result = allocateGroupPlanDiscount([449, 1799, 1, 100, 799], pct);
      expect(result.lines.reduce((sum, line) => sum + line.discount, 0)).toBe(result.discount);
      expect(result.lines.reduce((sum, line) => sum + line.total, 0)).toBe(result.total);
      for (const line of result.lines) expect(line.discount).toBeGreaterThanOrEqual(0);
      for (const line of result.lines) expect(line.discount).toBeLessThanOrEqual(line.subtotal);
    }
  });

  it.each([-1, 101, 1.5, NaN, Infinity])("rejects invalid percentage %s", pct => {
    expect(() => allocateGroupPlanDiscount([100], pct)).toThrow();
  });

  it("rejects empty, invalid and overflowing line totals", () => {
    for (const amounts of [[], [-1], [1.5], [NaN], [Infinity], [Number.MAX_SAFE_INTEGER, 1]]) {
      expect(() => allocateGroupPlanDiscount(amounts, 10)).toThrow();
    }
  });
});
const QUOTE_ID = "10000000-0000-4000-8000-000000000003";
const ORDER_ID = "10000000-0000-4000-8000-000000000001";
const GROUP_ID = "10000000-0000-4000-8000-000000000002";
const ISSUED = "2026-12-16T10:00:00.000Z";
const RECIPIENT = { email: "a@example.com", plan: "early_to_mid", extras: [{ level: "mid", quantity: 2 }] } as const;
const request = (over: Record<string, unknown> = {}) => ({
  kind: "initial", recipientInput: "A <A@example.com>", diagnosticsReviewed: false,
  recipients: [RECIPIENT], currency: "INR", ...over,
});
const witness = (over: Record<string, unknown> = {}) => ({
  policy: GROUP_PLAN_APPROVED_POLICY,
  catalog: GROUP_PLAN_CATALOG_WITNESS,
  institutionApproved: true,
  volumeDiscountBasis: "order",
  ...over,
});
const input = (over: Record<string, unknown> = {}) => ({
  request: request(), quoteId: QUOTE_ID, orderId: ORDER_ID, site: "group-proof", environment: "test",
  issuedAt: ISSUED, witness: witness(), ...over,
});
const recipients = (count: number) => Array.from({ length: count }, (_, index) => ({
  email: `c${String(index).padStart(3, "0")}@example.com`, plan: "early_to_mid" as const, extras: [] as const,
}));
const listRequest = (rows: readonly { email: string }[], over: Record<string, unknown> = {}) =>
  request({ recipientInput: rows.map(row => row.email).join("\n"), recipients: rows, ...over });

describe("Group Plan server quote authority (packet §6.4)", () => {
  it("quotes the explicit INR D-413 approved institution fixture from the frozen catalog", () => {
    const result = quoteGroupPlan(input());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { quote } = result;
    expect(quote.fingerprintInput.subtotal).toBe(62700);
    expect(quote.fingerprintInput.discount).toBe(6270);
    expect(quote.fingerprintInput.total).toBe(56430);
    expect(quote.fingerprintInput.lines.map(line => [line.email, line.price.kind, line.price.currency, line.quantity, line.subtotal, line.discount, line.total])).toEqual([
      ["a@example.com", "banded_plan", "INR", 1, 22900, 2290, 20610],
      ["a@example.com", "banded_referral", "INR", 2, 39800, 3980, 35820],
    ]);
    expect(quote.fingerprintInput.catalog).toEqual(GROUP_PLAN_CATALOG_WITNESS);
    expect(quote.fingerprintInput.policy).toEqual(GROUP_PLAN_APPROVED_POLICY);
    expect(quote.fingerprintInput.policy.policyVersion).toBe(GROUP_PLAN_POLICY_VERSION);
    expect(quote.fingerprintInput.expiresAt).toBe(new Date(Date.parse(ISSUED) + GROUP_PLAN_QUOTE_TTL_MS).toISOString());
    expect(quote.fingerprint).toBe(createHash("sha256")
      .update(serializeGroupPlanQuoteFingerprintInput(quote.fingerprintInput)).digest("hex"));
    expect(quoteGroupPlan(input())).toEqual(result);
  });

  it("quotes USD with the exact largest-remainder line allocation and a rounding witness that cannot change the total", () => {
    const result = quoteGroupPlan(input({ request: request({ currency: "USD" }) }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote.fingerprintInput.subtotal).toBe(1249);
    expect(result.quote.fingerprintInput.discount).toBe(125);
    expect(result.quote.fingerprintInput.total).toBe(1124);
    expect(result.quote.fingerprintInput.lines.map(line => [line.subtotal, line.discount, line.total])).toEqual([
      [449, 45, 404], [800, 80, 720],
    ]);
    const mixed = quoteGroupPlan(input({
      request: listRequest([
        { email: "a@example.com", plan: "early_to_mid", extras: [] },
        { email: "b@example.com", plan: "mid_to_senior", extras: [] },
      ], { currency: "USD" }),
    }));
    expect(mixed.ok).toBe(true);
    if (!mixed.ok) return;
    expect([mixed.quote.fingerprintInput.subtotal, mixed.quote.fingerprintInput.discount, mixed.quote.fingerprintInput.total]).toEqual([2248, 225, 2023]);
    expect(mixed.quote.fingerprintInput.lines.map(line => [line.discount, line.total])).toEqual([[45, 404], [180, 1619]]);
  });

  it("applies no discount when the server witness says the buyer is not an approved institution", () => {
    const result = quoteGroupPlan(input({ witness: witness({ institutionApproved: false }) }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote.fingerprintInput.subtotal).toBe(62700);
    expect(result.quote.fingerprintInput.discount).toBe(0);
    expect(result.quote.fingerprintInput.total).toBe(62700);
    for (const line of result.quote.fingerprintInput.lines) expect(line.discount).toBe(0);
  });

  it("applies the frozen top-up volume ladder only when the witness gives its explicit basis", () => {
    const twoSeats = [
      { email: "a@example.com", plan: "early_to_mid" as const, extras: [{ level: "mid" as const, quantity: 5 }] },
      { email: "b@example.com", plan: "early_to_mid" as const, extras: [] as const },
    ];
    const order = quoteGroupPlan(input({
      request: listRequest(twoSeats), witness: witness({ institutionApproved: false, volumeDiscountBasis: "order" }),
    }));
    const seat = quoteGroupPlan(input({
      request: listRequest(twoSeats), witness: witness({ institutionApproved: false, volumeDiscountBasis: "per_seat" }),
    }));
    expect(order.ok && seat.ok).toBe(true);
    if (!order.ok || !seat.ok) return;
    // Total extras = 5 => 2%; pooled order applies 2% to both seats' subtotal (22900 + 122400 = 145300).
    expect(order.quote.fingerprintInput.subtotal).toBe(145300);
    expect(order.quote.fingerprintInput.discount).toBe(2906);
    expect(order.quote.fingerprintInput.total).toBe(142394);
    // Per-seat applies 2% only to seat A's subtotal (122400) and nothing to seat B.
    expect(seat.quote.fingerprintInput.subtotal).toBe(145300);
    expect(seat.quote.fingerprintInput.discount).toBe(2448);
    expect(seat.quote.fingerprintInput.total).toBe(142852);
    expect(seat.quote.fingerprintInput.lines.filter(line => line.email === "b@example.com").every(line => line.discount === 0)).toBe(true);
  });

  // GROUP-quote-pooling (owner, 20 Dec): the pooling basis is not decided. A quote is issued only when the
  // order costs the same under both open readings, and the quote says so in its own record.
  it("prices an order that costs the same either way and records that the pooling basis is still open", () => {
    const agreed = quoteGroupPlan(input({ witness: witness({ volumeDiscountBasis: "unconfirmed" }) }));
    expect(agreed.ok).toBe(true);
    if (!agreed.ok) return;
    const snapshot = agreed.quote.fingerprintInput;
    // The default fixture is one seat with two extras: both readings apply the same 10% institution discount.
    expect(snapshot.volumePoolingBasisOpen).toMatchObject({
      status: "not_decided_priced_identically_either_way",
      orderTotal: snapshot.total,
      perSeatTotal: snapshot.total,
    });
    expect(snapshot.volumePoolingBasisOpen?.note).toContain("not decided");
    // The same order priced with a decided basis carries no such block.
    const decided = quoteGroupPlan(input({ witness: witness({ volumeDiscountBasis: "order" }) }));
    expect(decided.ok && decided.quote.fingerprintInput.volumePoolingBasisOpen).toBeFalsy();
  });

  it("refuses when the two open readings would charge different money", () => {
    const twoSeats = [
      { email: "a@example.com", plan: "early_to_mid" as const, extras: [{ level: "mid" as const, quantity: 5 }] },
      { email: "b@example.com", plan: "early_to_mid" as const, extras: [] as const },
    ];
    expect(quoteGroupPlan(input({
      request: listRequest(twoSeats), witness: witness({ institutionApproved: false, volumeDiscountBasis: "unconfirmed" }),
    }))).toEqual({ ok: false, code: "group_terms_unconfirmed" });
  });

  // GROUP-quote-basis (owner, 21 Dec 2026): the volume ladder counts the order's total extra referrals,
  // not each candidate's own. An institution buying extras for ten candidates in one order reaches the
  // bigger step, which is the reason to consolidate instead of drip-feeding seats; per seat nobody ever
  // reaches the 25, 50 or 200 step.
  it("prices a real order from the production witness instead of refusing it", () => {
    const twoSeats = [
      { email: "a@example.com", plan: "early_to_mid" as const, extras: [{ level: "mid" as const, quantity: 5 }] },
      { email: "b@example.com", plan: "early_to_mid" as const, extras: [] as const },
    ];
    const result = quoteGroupPlan(input({ request: listRequest(twoSeats), witness: productionGroupPlanQuoteWitness() }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // 5 extras is the 2% rung. Subtotal 22900 + 122400 = 145300, 2% = 2906, total 142394.
    expect(result.quote.fingerprintInput.subtotal).toBe(145300);
    expect(result.quote.fingerprintInput.discount).toBe(2906);
    expect(result.quote.fingerprintInput.total).toBe(142394);
    expect(result.quote.fingerprintInput.volumePoolingBasisOpen).toBeFalsy();
  });

  it("reaches the ladder step on the order's total, so ten across two seats pay 4% and not 2% each", () => {
    const twoSeats = [
      { email: "a@example.com", plan: "early_to_mid" as const, extras: [{ level: "mid" as const, quantity: 5 }] },
      { email: "b@example.com", plan: "early_to_mid" as const, extras: [{ level: "mid" as const, quantity: 5 }] },
    ];
    const pooled = quoteGroupPlan(input({
      request: listRequest(twoSeats), witness: witness({ institutionApproved: false, volumeDiscountBasis: "order" }),
    }));
    const perSeat = quoteGroupPlan(input({
      request: listRequest(twoSeats), witness: witness({ institutionApproved: false, volumeDiscountBasis: "per_seat" }),
    }));
    expect(pooled.ok && perSeat.ok).toBe(true);
    if (!pooled.ok || !perSeat.ok) return;
    // 10 extras is the 4% rung. Subtotal 244800, 4% = 9792, total 235008.
    expect(pooled.quote.fingerprintInput.subtotal).toBe(244800);
    expect(pooled.quote.fingerprintInput.discount).toBe(9792);
    expect(pooled.quote.fingerprintInput.total).toBe(235008);
    // Read per seat, the same order only reaches the 2% rung on each 122400 seat: 2448 + 2448 = 4896.
    expect(perSeat.quote.fingerprintInput.discount).toBe(4896);
    expect(perSeat.quote.fingerprintInput.total).toBe(239904);
  });

  it("gives an approved institution the volume step when it beats 10 percent, never the sum", () => {
    const result = quoteGroupPlan(input({
      request: request({ recipients: [{ email: "a@example.com", plan: "mid_to_senior", extras: [{ level: "senior", quantity: 200 }] }], recipientInput: "a@example.com" }),
      witness: witness({ institutionApproved: true, volumeDiscountBasis: "order" }),
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // 200 extras is the 20% rung, which beats the 10% institution discount: 20%, never 30%.
    expect(result.quote.fingerprintInput.subtotal).toBe(8069900);
    expect(result.quote.fingerprintInput.discount).toBe(1613980);
    expect(result.quote.fingerprintInput.total).toBe(6455920);
  });

  it("chooses the larger of institution 10% and volume discount, never stacking them", () => {
    const smallVolume = quoteGroupPlan(input({
      request: request({ recipients: [{ email: "a@example.com", plan: "mid_to_senior", extras: [{ level: "mid", quantity: 10 }] }], recipientInput: "a@example.com" }),
      witness: witness({ institutionApproved: true, volumeDiscountBasis: "order" }),
    }));
    expect(smallVolume.ok).toBe(true);
    if (!smallVolume.ok) return;
    const smallSubtotal = 89900 + 19900 * 10;
    expect(smallVolume.quote.fingerprintInput.subtotal).toBe(smallSubtotal);
    expect(smallVolume.quote.fingerprintInput.discount).toBe(allocateGroupPlanDiscount([89900, 199000], 10).discount);
    const largeVolume = quoteGroupPlan(input({
      request: request({ recipients: [{ email: "a@example.com", plan: "mid_to_senior", extras: [{ level: "senior", quantity: 200 }] }], recipientInput: "a@example.com" }),
      witness: witness({ institutionApproved: true, volumeDiscountBasis: "order" }),
    }));
    expect(largeVolume.ok).toBe(true);
    if (!largeVolume.ok) return;
    const largeSubtotal = 89900 + 39900 * 200;
    expect(largeVolume.quote.fingerprintInput.subtotal).toBe(largeSubtotal);
    expect(largeVolume.quote.fingerprintInput.discount).toBe(allocateGroupPlanDiscount([89900, 39900 * 200], 20).discount);
  });

  it.each([
    ["missing witness", undefined],
    ["null witness", null],
    ["missing policy", { ...witness(), policy: undefined }],
    ["missing catalog", { ...witness(), catalog: undefined }],
    ["stale policy version", witness({ policy: { ...GROUP_PLAN_APPROVED_POLICY, policyVersion: "group-d413-v0" } })],
    ["stale catalog version", witness({ catalog: { ...GROUP_PLAN_CATALOG_WITNESS, version: "banded-old" } })],
    ["stale catalog fingerprint", witness({ catalog: { ...GROUP_PLAN_CATALOG_WITNESS, fingerprint: "0".repeat(64) } })],
    ["invalid policy terms", witness({ policy: { ...GROUP_PLAN_APPROVED_POLICY, institutionDiscount: { ...GROUP_PLAN_APPROVED_POLICY.institutionDiscount, percent: 20 } } })],
    ["missing institution decision", witness({ institutionApproved: undefined })],
    ["unknown witness field", witness({ unexpected: true })],
  ])("refuses with group_terms_unconfirmed for %s before any quote or payable intent", (_name, rejectedWitness) => {
    expect(quoteGroupPlan(input({ witness: rejectedWitness }))).toEqual({ ok: false, code: "group_terms_unconfirmed" });
  });

  it("refuses by-application plans without server-approved email evidence and allows them with it", () => {
    const senior = { email: "senior@example.com", plan: "senior_to_executive", extras: [] } as const;
    const req = request({ recipientInput: senior.email, recipients: [senior] });
    expect(quoteGroupPlan(input({ request: req }))).toEqual({ ok: false, code: "group_terms_unconfirmed" });
    const approved = quoteGroupPlan(input({ request: req, witness: witness({ applicationApprovedEmails: [senior.email] }) }));
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.quote.fingerprintInput.subtotal).toBe(129900);
    expect(approved.quote.fingerprintInput.discount).toBe(12990);
  });

  it("refuses extras outside the selected band and malformed buyer selections", () => {
    const outside = request({
      recipients: [{ email: "a@example.com", plan: "early_to_mid", extras: [{ level: "senior", quantity: 1 }] }],
    });
    expect(() => quoteGroupPlan(input({ request: outside }))).toThrow();
    expect(() => quoteGroupPlan(input({ request: { ...request(), policy: GROUP_PLAN_APPROVED_POLICY } }))).toThrow();
    expect(() => quoteGroupPlan(input({ request: request({ recipients: [] }) }))).toThrow();
  });

  it("accepts 500 recipients and refuses 501 without quoting a dropped recipient", () => {
    const rows500 = recipients(500);
    const ok = quoteGroupPlan(input({
      request: listRequest(rows500), witness: witness({ institutionApproved: false }),
    }));
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.quote.fingerprintInput.lines).toHaveLength(500);
    expect(ok.quote.fingerprintInput.subtotal).toBe(500 * 22900);
    expect(ok.quote.fingerprintInput.discount).toBe(0);

    const rows501 = recipients(501);
    expect(() => quoteGroupPlan(input({
      request: listRequest(rows501), witness: witness({ institutionApproved: false }),
    }))).toThrow();
  });

  it("rejects safe-integer overflow before returning a payable quote", () => {
    const overflowRows = recipients(500).map(row => ({
      ...row, plan: "senior_to_executive" as const,
      extras: [{ level: "executive" as const, quantity: 2_147_483_647 }],
    }));
    expect(() => quoteGroupPlan(input({
      request: listRequest(overflowRows),
      witness: witness({ institutionApproved: false, volumeDiscountBasis: "order", applicationApprovedEmails: overflowRows.map(row => row.email) }),
    }))).toThrow(RangeError);
  });

  it("binds site, order intent, expiry and eligibility into the quote fingerprint", () => {
    const base = quoteGroupPlan(input());
    const otherSite = quoteGroupPlan(input({ site: "group-other" }));
    const nonInstitution = quoteGroupPlan(input({ witness: witness({ institutionApproved: false }) }));
    const addition = quoteGroupPlan(input({ request: request({ kind: "addition", groupId: GROUP_ID }) }));
    const explicitExpiry = quoteGroupPlan(input({ expiresAt: "2026-12-16T10:05:00.000Z" }));
    expect(base.ok && otherSite.ok && nonInstitution.ok && addition.ok && explicitExpiry.ok).toBe(true);
    if (!base.ok || !otherSite.ok || !nonInstitution.ok || !addition.ok || !explicitExpiry.ok) return;
    expect(base.quote.fingerprint).not.toBe(otherSite.quote.fingerprint);
    expect(base.quote.fingerprint).not.toBe(nonInstitution.quote.fingerprint);
    expect(base.quote.fingerprint).not.toBe(addition.quote.fingerprint);
    expect(addition.quote.fingerprintInput.intent).toEqual({ kind: "addition", orderId: ORDER_ID, groupId: GROUP_ID });
    expect(explicitExpiry.quote.fingerprintInput.expiresAt).toBe("2026-12-16T10:05:00.000Z");
    expect(base.quote.fingerprint).not.toBe(explicitExpiry.quote.fingerprint);
  });

  it("derives the catalog witness from every frozen currency price and keeps the quote module free of provider/database I/O", () => {
    expect(GROUP_PLAN_CATALOG_WITNESS.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(BANDED_CATALOG_CURRENCIES).toEqual(["INR", "USD"]);
    const source = readFileSync(new URL("./groupPlanQuote.ts", import.meta.url), "utf8");
    const imports = source.match(/^import .*$/gm)?.join("\n") ?? "";
    expect(imports).not.toMatch(/chargebee|groupPlanStore|groupPlanProvider|groupPlanOrders|\/db["']/i);
    expect(source).not.toMatch(/\b(?:fetch|getDb)\s*\(|\bprocess\./);
  });
});
