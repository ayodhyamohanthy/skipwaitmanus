/** Pure pricing and server-authorized Group Plan quote primitives. */
import { createHash } from "node:crypto";
import { z } from "zod";
import { BANDED_CATALOG_CURRENCIES, bandedPlanCatalogPrice, bandedReferralCatalogPrice } from "../shared/bandedCatalog";
import { groupPlanPolicySchema, groupPlanVersionLabelSchema, type GroupPlanPolicy } from "../shared/groupPlanPolicy";
import {
  groupPlanQuoteFingerprintInputSchema, groupPlanQuoteLineSchema, groupPlanQuoteRequestSchema, groupPlanQuoteSchema,
  serializeGroupPlanQuoteFingerprintInput,
  type GroupPlanQuote, type GroupPlanQuoteLine,
} from "../shared/groupPlanQuote";
import { GROUP_RECIPIENT_LIMIT } from "../shared/groupPlanRecipients";
import {
  groupPlanEnvironmentSchema, groupPlanFingerprintSchema, groupPlanIdSchema,
  groupPlanInstantSchema, groupPlanSiteSchema,
} from "../shared/groupPlanStates";
import {
  PLAN_FAMILY_IDS, REFERRAL_LEVELS, VOLUME_DISCOUNTS, planFamilyEntry, type PlanPriceBook,
} from "../shared/planFamily";

const safeAmount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const ZERO = BigInt(0);
const ONE = BigInt(1);
const HALF = BigInt(50);
const HUNDRED = BigInt(100);
const quantity = safeAmount.min(1);
const lineInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("plan"), plan: z.enum(PLAN_FAMILY_IDS), quantity }),
  z.strictObject({ kind: z.literal("referral"), level: z.enum(REFERRAL_LEVELS), quantity }),
]);
export type GroupPlanPriceLineInput = z.infer<typeof lineInput>;

function safeMinorUnits(value: bigint): number {
  if (value < ZERO || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("Group amount exceeds the safe minor-unit range.");
  }
  return Number(value);
}

/** Uses the frozen catalog only; band/application/policy checks belong to quoteGroupPlan. */
export function priceGroupPlanLine(input: GroupPlanPriceLineInput, currency: PlanPriceBook) {
  const line = lineInput.parse(input);
  const book = z.enum(["INR", "USD"]).parse(currency);
  const price = line.kind === "plan"
    ? bandedPlanCatalogPrice(line.plan, book)
    : bandedReferralCatalogPrice(line.level, book);
  const subtotal = safeMinorUnits(BigInt(price.amount) * BigInt(line.quantity));
  return { itemPriceId: price.itemPriceId, currency: book, quantity: line.quantity, unitAmount: price.amount, subtotal };
}

/**
 * The caller supplies an explicitly approved percentage, never an inferred policy.
 * Round the aggregate discount half up once. Allocate its minor units proportionally
 * using largest remainders, with confirmed input order breaking ties. Line rounding
 * therefore cannot change the approved total. BigInt keeps intermediate math exact.
 */
export function allocateGroupPlanDiscount(amounts: readonly number[], discountPct: number) {
  const lines = z.array(safeAmount).min(1).parse(amounts);
  const pct = BigInt(z.number().int().min(0).max(100).parse(discountPct));
  const subtotal = lines.reduce((sum, amount) => sum + BigInt(amount), ZERO);
  const subtotalMinor = safeMinorUnits(subtotal);
  const discount = (subtotal * pct + HALF) / HUNDRED;
  const shares = lines.map((amount, index) => {
    const numerator = BigInt(amount) * discount;
    return { index, amount, discount: subtotal === ZERO ? ZERO : numerator / subtotal, remainder: subtotal === ZERO ? ZERO : numerator % subtotal };
  });
  let remaining = discount - shares.reduce((sum, share) => sum + share.discount, ZERO);
  const ranked = [...shares].sort((a, b) => a.remainder === b.remainder
    ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (const share of ranked) {
    if (remaining === ZERO) break;
    share.discount += ONE;
    remaining -= ONE;
  }
  if (remaining !== ZERO) throw new RangeError("Group discount allocation did not reconcile.");
  return {
    subtotal: subtotalMinor, discount: safeMinorUnits(discount), total: safeMinorUnits(subtotal - discount),
    lines: shares.map(share => ({ subtotal: share.amount, discount: safeMinorUnits(share.discount), total: safeMinorUnits(BigInt(share.amount) - share.discount) })),
  };
}
// --- Server-owned Group Plan quote (packet §6.4) -------------------------------
// A quote is authorized only by a server-supplied approved-policy witness: the
// buyer's request carries selections, never a policy, price, discount, eligibility
// or catalog version. Quotes are pure and make no provider, database or wallet call.

/** The current approved D-413 policy version recorded on every quote snapshot. */
export const GROUP_PLAN_POLICY_VERSION = "group-d413-v1" as const;
/** The current frozen banded catalog label recorded on every quote snapshot. */
export const GROUP_PLAN_CATALOG_VERSION = "banded-d219-v1" as const;
/** A quote is short-lived; issuedAt and expiresAt are bound into the fingerprint. */
export const GROUP_PLAN_QUOTE_TTL_MS = 10 * 60_000;

/** Approved D-413 terms. Fixtures pass an explicit copy; production resolves the current one. */
export const GROUP_PLAN_APPROVED_POLICY: GroupPlanPolicy = groupPlanPolicySchema.parse({
  version: 1,
  policyVersion: GROUP_PLAN_POLICY_VERSION,
  decision: "D-413",
  institutionDiscount: {
    eligibility: "admin_approved_institution_only",
    percent: 10,
    combination: "larger_applicable_no_stacking",
    additions: "same_rule",
  },
  payer: "buyer",
  renewer: "buyer",
  minimumCandidates: 1,
  term: {
    interval: "monthly",
    startsAt: "candidate_claim",
    duration: "full",
    evidence: "provider_confirmed",
    proration: "none",
    additions: "independent_existing_seats_unchanged",
  },
  unclaimed: "claimable_for_paid_term_existing_refund_policy_only",
  activePaidPlan: "exclude_before_payment_without_buyer_account_disclosure",
  founding: {
    count: "each_issued_membership_once",
    recycle: false,
    priceLock: "continuously_active",
  },
});

/** Deterministic digest of the frozen plan and referral prices this build quotes from. */
export function groupPlanCatalogFingerprint(): string {
  const entries = BANDED_CATALOG_CURRENCIES.flatMap(currency => [
    ...PLAN_FAMILY_IDS.map(plan => bandedPlanCatalogPrice(plan, currency)),
    ...REFERRAL_LEVELS.map(level => bandedReferralCatalogPrice(level, currency)),
  ]);
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

export const GROUP_PLAN_CATALOG_WITNESS = Object.freeze({
  version: GROUP_PLAN_CATALOG_VERSION,
  fingerprint: groupPlanCatalogFingerprint(),
});

/** Server-only witness: an approved policy, current catalog and explicit eligibility decisions. */
const groupPlanQuoteWitnessSchema = z.strictObject({
  policy: groupPlanPolicySchema,
  catalog: z.strictObject({
    version: groupPlanVersionLabelSchema,
    fingerprint: groupPlanFingerprintSchema,
  }).readonly(),
  /** Set only from the admin institution review, never from buyer input or email domain. */
  institutionApproved: z.boolean(),
  /**
   * Explicit volume-discount basis. "order" pools top-up quantities for the whole
   * quote, "per_seat" evaluates each recipient's own extras. "unconfirmed" refuses
   * rather than silently choosing a pooling rule. Top-up volume discounts use the
   * frozen D-219 ladders; the larger of institution and volume percentages wins.
   */
  volumeDiscountBasis: z.enum(["order", "per_seat", "unconfirmed"]),
  /** Server-approved applications for by-application plans, matched by normalized email. */
  applicationApprovedEmails: z.array(
    z.email().max(254).refine(email => email === email.toLowerCase()),
  ).max(GROUP_RECIPIENT_LIMIT).readonly().optional(),
}).readonly();
export type GroupPlanQuoteWitness = z.infer<typeof groupPlanQuoteWitnessSchema>;

const quoteMetadataSchema = z.strictObject({
  quoteId: groupPlanIdSchema,
  orderId: groupPlanIdSchema,
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  issuedAt: groupPlanInstantSchema,
  expiresAt: groupPlanInstantSchema.optional(),
});

export interface QuoteGroupPlanInput {
  /** Untrusted buyer selection; parsed by groupPlanQuoteRequestSchema. */
  readonly request: unknown;
  /** Server-owned identifiers, site/environment and lifetime; never buyer-supplied. */
  readonly quoteId: string;
  readonly orderId: string;
  readonly site: string;
  readonly environment: "test" | "live";
  readonly issuedAt: string;
  readonly expiresAt?: string;
  /** Server-owned approved-policy witness. Missing or unapproved returns group_terms_unconfirmed. */
  readonly witness?: unknown;
}

export type GroupPlanQuoteErrorCode = "group_terms_unconfirmed";
export type QuoteGroupPlanResult =
  | { readonly ok: true; readonly quote: GroupPlanQuote }
  | { readonly ok: false; readonly code: GroupPlanQuoteErrorCode };

const termsUnconfirmed = (): QuoteGroupPlanResult => ({ ok: false, code: "group_terms_unconfirmed" });

type PricedQuoteLine = {
  readonly email: string;
  readonly price: GroupPlanQuoteLine["price"];
  readonly quantity: number;
  readonly subtotal: number;
};

type QuoteSeat = {
  readonly lines: readonly PricedQuoteLine[];
  readonly extrasQuantity: bigint;
};

/** Frozen D-219 top-up volume percentage for an exact integer quantity (BigInt-safe). */
function volumeDiscountPercent(quantity: bigint): number {
  let pct = 0;
  for (const rung of VOLUME_DISCOUNTS) {
    if (quantity >= BigInt(rung.minQuantity)) pct = rung.savePct;
  }
  return pct;
}

function sumMinor(values: readonly number[]): number {
  return safeMinorUnits(values.reduce((sum, value) => sum + BigInt(value), ZERO));
}

function discountQuoteLines(lines: readonly PricedQuoteLine[], discountPct: number): GroupPlanQuoteLine[] {
  const allocated = allocateGroupPlanDiscount(lines.map(line => line.subtotal), discountPct);
  return lines.map((line, index) => groupPlanQuoteLineSchema.parse({
    email: line.email,
    price: line.price,
    quantity: line.quantity,
    subtotal: allocated.lines[index]!.subtotal,
    discount: allocated.lines[index]!.discount,
    total: allocated.lines[index]!.total,
  }));
}

/**
 * Build a server-authorized immutable quote from the frozen catalog.
 *
 * Refusals (no quote, no payable intent, no provider request):
 * - missing, malformed or stale approved policy/catalog witness;
 * - missing institution eligibility decision; buyer input cannot assert it;
 * - unresolved volume-discount basis ("unconfirmed");
 * - a by-application plan without the server's explicit approved-email witness.
 *
 * Only explicit commercial terms are applied: D-413's institution 10% when the
 * server marks the buyer an approved institution, and the frozen D-219 top-up
 * volume percentage when the witness declares its basis. The larger applicable
 * percentage is applied once across the quote subtotal (never stacked), allocated
 * to lines by allocateGroupPlanDiscount so shares reconcile to the exact total.
 * No padding, minimum seats, proration, renewal or founding term is invented.
 */
export function quoteGroupPlan(input: QuoteGroupPlanInput): QuoteGroupPlanResult {
  const request = groupPlanQuoteRequestSchema.parse(input.request);
  const metadata = quoteMetadataSchema.parse({
    quoteId: input.quoteId,
    orderId: input.orderId,
    site: input.site,
    environment: input.environment,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  });
  const parsedWitness = groupPlanQuoteWitnessSchema.safeParse(input.witness);
  if (!parsedWitness.success) return termsUnconfirmed();
  const witness = parsedWitness.data;
  if (witness.policy.policyVersion !== GROUP_PLAN_POLICY_VERSION) return termsUnconfirmed();
  if (witness.catalog.version !== GROUP_PLAN_CATALOG_WITNESS.version
    || witness.catalog.fingerprint !== GROUP_PLAN_CATALOG_WITNESS.fingerprint) return termsUnconfirmed();

  const approvedApplications = new Set(witness.applicationApprovedEmails ?? []);
  for (const recipient of request.recipients) {
    if (planFamilyEntry(recipient.plan).byApplication && !approvedApplications.has(recipient.email)) {
      return termsUnconfirmed();
    }
  }

  const seats: QuoteSeat[] = request.recipients.map(recipient => {
    const planPrice = bandedPlanCatalogPrice(recipient.plan, request.currency);
    const lines: PricedQuoteLine[] = [{
      email: recipient.email, price: planPrice, quantity: 1, subtotal: planPrice.amount,
    }];
    let extrasQuantity = ZERO;
    for (const extra of recipient.extras) {
      const price = bandedReferralCatalogPrice(extra.level, request.currency);
      lines.push({
        email: recipient.email,
        price,
        quantity: extra.quantity,
        subtotal: safeMinorUnits(BigInt(price.amount) * BigInt(extra.quantity)),
      });
      extrasQuantity += BigInt(extra.quantity);
    }
    return { lines, extrasQuantity };
  });

  const institutionPct = witness.institutionApproved ? witness.policy.institutionDiscount.percent : 0;
  const pricedWith = (basis: "order" | "per_seat"): GroupPlanQuoteLine[] => {
    if (basis === "order") {
      const totalExtras = seats.reduce((sum, seat) => sum + seat.extrasQuantity, ZERO);
      const discountPct = Math.max(institutionPct, volumeDiscountPercent(totalExtras));
      return discountQuoteLines(seats.flatMap(seat => seat.lines), discountPct);
    }
    return seats.flatMap(seat => {
      const discountPct = Math.max(institutionPct, volumeDiscountPercent(seat.extrasQuantity));
      return discountQuoteLines(seat.lines, discountPct);
    });
  };
  // GROUP-quote-pooling (owner, 20 Dec): the volume-discount pooling basis is not decided. Rather than
  // choose a commercial rule, price the order under both open readings. When they produce the same lines
  // and the same money, that shared number is the price under every admissible rule and the quote records
  // that the basis is still open. When they differ, the quote refuses exactly as before: only the owner's
  // answer can price that order, and nothing here pretends he gave one.
  const lines = pricedWith(witness.volumeDiscountBasis === "per_seat" ? "per_seat" : "order");
  let openPoolingBasis: { status: "not_decided_priced_identically_either_way"; orderTotal: number; perSeatTotal: number; note: string } | undefined;
  if (witness.volumeDiscountBasis === "unconfirmed") {
    const pooled = pricedWith("order");
    const perSeat = pricedWith("per_seat");
    const totalOf = (candidate: GroupPlanQuoteLine[]) => sumMinor(candidate.map(line => line.total));
    const pooledTotal = totalOf(pooled);
    const perSeatTotal = totalOf(perSeat);
    if (JSON.stringify(pooled) !== JSON.stringify(perSeat) || pooledTotal !== perSeatTotal) return termsUnconfirmed();
    openPoolingBasis = {
      status: "not_decided_priced_identically_either_way",
      orderTotal: pooledTotal,
      perSeatTotal,
      note: "The Group Plan volume-discount pooling basis is not decided. This order costs the same whether the D-219 top-up ladder counts the whole order's extra referrals or each candidate's own, so it is quoted at that shared price. No pooling rule has been chosen.",
    };
  }

  const subtotal = sumMinor(lines.map(line => line.subtotal));
  const discount = sumMinor(lines.map(line => line.discount));
  const total = sumMinor(lines.map(line => line.total));
  const expiresAt = metadata.expiresAt
    ?? new Date(Date.parse(metadata.issuedAt) + GROUP_PLAN_QUOTE_TTL_MS).toISOString();

  const fingerprintInput = groupPlanQuoteFingerprintInputSchema.parse({
    version: 1,
    quoteId: metadata.quoteId,
    intent: request.kind === "initial"
      ? { kind: "initial", orderId: metadata.orderId }
      : { kind: "addition", orderId: metadata.orderId, groupId: request.groupId },
    site: metadata.site,
    environment: metadata.environment,
    catalog: witness.catalog,
    policy: witness.policy,
    recipients: request.recipients,
    currency: request.currency,
    billingRoute: "chargebee_hosted",
    lines,
    subtotal,
    discount,
    total,
    issuedAt: metadata.issuedAt,
    expiresAt,
    ...(openPoolingBasis ? { volumePoolingBasisOpen: openPoolingBasis } : {}),
  });
  const fingerprint = createHash("sha256")
    .update(serializeGroupPlanQuoteFingerprintInput(fingerprintInput))
    .digest("hex");
  return { ok: true, quote: groupPlanQuoteSchema.parse({ version: 1, fingerprintInput, fingerprint }) };
}
