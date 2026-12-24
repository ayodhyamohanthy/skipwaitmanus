// GROUP-buyer-ui (§6.10, D-413): the buyer's REST client for the GROUP-api routes. Every response is
// parsed with a strict schema; the server quote, order and recovery view are the only sources of money
// and state. No provider secret, candidate identity or account-existence lookup crosses this boundary.
import { z } from "zod";
import {
  groupPlanAllocationStateSchema, groupPlanComponentStateSchema, groupPlanCurrencySchema,
  groupPlanEnvironmentSchema, groupPlanFingerprintSchema, groupPlanIdSchema, groupPlanInstantSchema,
  groupPlanOrderStateSchema, groupPlanQuoteConfirmationInputSchema, groupPlanQuoteRequestSchema,
  groupPlanQuoteSchema, groupPlanRecipientSelectionSchema, groupPlanSiteSchema,
  type GroupPlanQuote, type GroupPlanQuoteConfirmationInput, type GroupPlanQuoteRequest,
} from "@shared/groupPlan";
import { PLAN_FAMILY_IDS, REFERRAL_LEVELS, type PlanFamilyId, type ReferralLevel } from "@shared/planFamily";
import { buyerErrorMessage, GROUPS_NETWORK_ERROR } from "./groupBuyerCopy";

export class GroupBuyerError extends Error {
  constructor(readonly code: string, readonly status: number, message: string) {
    super(message);
    this.name = "GroupBuyerError";
  }
}

const buyerAllocationSchema = z.strictObject({
  id: groupPlanIdSchema,
  recipientIndex: z.number().int().nonnegative().max(499),
  email: z.email().max(254),
  plan: z.enum(PLAN_FAMILY_IDS),
  extras: z.array(z.strictObject({ level: z.enum(REFERRAL_LEVELS), quantity: z.number().int().positive() })).max(4),
  currency: groupPlanCurrencySchema,
  amountShare: z.strictObject({
    subtotal: z.number().int().nonnegative(),
    discount: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  state: groupPlanAllocationStateSchema,
});
export type GroupBuyerAllocation = z.infer<typeof buyerAllocationSchema>;

const buyerOrderSchema = z.strictObject({
  version: z.literal(1),
  id: groupPlanIdSchema,
  groupId: groupPlanIdSchema,
  site: groupPlanSiteSchema,
  environment: groupPlanEnvironmentSchema,
  kind: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("initial") }),
    z.strictObject({ kind: z.literal("addition"), groupId: groupPlanIdSchema }),
  ]),
  state: groupPlanOrderStateSchema,
  recipients: z.array(groupPlanRecipientSelectionSchema).min(1).max(500),
  currency: groupPlanCurrencySchema,
  billingRoute: z.literal("chargebee_hosted"),
  policyVersion: z.string().min(1).max(128),
  catalogVersion: z.string().min(1).max(128),
  quoteFingerprint: groupPlanFingerprintSchema.nullable(),
  subtotal: z.number().int().nonnegative(),
  discount: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  createdAt: groupPlanInstantSchema,
  updatedAt: groupPlanInstantSchema,
  draftFingerprint: groupPlanFingerprintSchema,
  paidSeatCount: z.number().int().nonnegative(),
  allocations: z.array(buyerAllocationSchema),
});
export type GroupBuyerOrder = z.infer<typeof buyerOrderSchema>;

const orderResponseSchema = z.strictObject({ order: buyerOrderSchema });
const quoteResponseSchema = z.strictObject({ quote: groupPlanQuoteSchema, draftFingerprint: groupPlanFingerprintSchema });

const checkoutPageSchema = z.strictObject({
  hostedPageId: z.string().min(1).max(255),
  checkoutUrl: z.string().url().nullable(),
  componentId: z.string().min(1).max(255),
  state: z.string().min(1).max(64),
});
export type GroupBuyerCheckoutPage = z.infer<typeof checkoutPageSchema>;
const checkoutResponseSchema = z.strictObject({
  ok: z.literal(true),
  orderId: groupPlanIdSchema,
  checkoutIntentId: z.string().min(1).max(200),
  checkoutUrl: z.string().url().nullable(),
  hostedPageId: z.string().nullable(),
  replayed: z.boolean(),
  pages: z.array(checkoutPageSchema),
});
export type GroupBuyerCheckout = z.infer<typeof checkoutResponseSchema>;

const recoveryComponentSchema = z.strictObject({
  id: z.string().min(1).max(255),
  purpose: z.enum(["plan", "referrals"]),
  kind: z.enum(["recurring", "one_time"]),
  state: groupPlanComponentStateSchema,
  hasInvoice: z.boolean(),
  hasSubscription: z.boolean(),
});
const recoveryAllocationSchema = z.strictObject({
  id: z.string().min(1).max(255),
  recipientIndex: z.number().int().nonnegative(),
  plan: z.enum(PLAN_FAMILY_IDS),
  state: groupPlanAllocationStateSchema,
});
const recoveryViewSchema = z.strictObject({
  order: z.strictObject({
    orderId: groupPlanIdSchema,
    state: groupPlanOrderStateSchema,
    currency: groupPlanCurrencySchema,
    total: z.number().int().nonnegative(),
    requiresReview: z.boolean(),
    components: z.array(recoveryComponentSchema),
    allocations: z.array(recoveryAllocationSchema),
  }),
});
export type GroupBuyerRecoveryView = z.infer<typeof recoveryViewSchema>["order"];
const recoveryResponseSchema = z.strictObject({ order: recoveryViewSchema.shape.order });
const recheckResponseSchema = z.strictObject({
  ok: z.literal(true),
  order: recoveryViewSchema.shape.order,
  results: z.array(z.strictObject({
    componentId: z.string(),
    status: z.string(),
    reason: z.string().optional(),
  })),
});
const errorResponseSchema = z.object({ code: z.string().optional(), error: z.string().optional() });

export type GroupBuyerCheckoutInput = {
  readonly checkoutIntentId: string;
  readonly quote: GroupPlanQuote;
  readonly confirmation: GroupPlanQuoteConfirmationInput;
  readonly customer: { readonly id: string; readonly email?: string; readonly firstName?: string; readonly lastName?: string };
  readonly redirectUrl: string;
  readonly cancelUrl: string;
  readonly billingCountry: "IN" | "INTL";
};

export type GroupBuyerTokenSource = () => Promise<string | null | undefined>;

export const GROUP_BUYER_PATHS = {
  orders: "/api/group-plans/orders",
  order: (orderId: string) => `/api/group-plans/orders/${encodeURIComponent(orderId)}`,
  quote: (orderId: string) => `/api/group-plans/orders/${encodeURIComponent(orderId)}/quote`,
  confirm: (orderId: string) => `/api/group-plans/orders/${encodeURIComponent(orderId)}/confirm`,
  checkout: (orderId: string) => `/api/group-plans/orders/${encodeURIComponent(orderId)}/checkout`,
  checkoutRecover: (orderId: string) => `/api/group-plans/orders/${encodeURIComponent(orderId)}/checkout/recover`,
  recovery: (orderId: string) => `/api/group-plans/orders/${encodeURIComponent(orderId)}/recovery`,
} as const;

async function requestJson<T>(url: string, schema: z.ZodType<T>, getToken: GroupBuyerTokenSource, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await getToken();
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? "GET",
      credentials: "include",
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new GroupBuyerError("network", 0, GROUPS_NETWORK_ERROR);
  }
  let payload: unknown = null;
  try { payload = await response.json(); } catch { /* a non-JSON gateway answer is handled below */ }
  if (!response.ok) {
    const parsedError = errorResponseSchema.safeParse(payload);
    const code = parsedError.success && parsedError.data.code ? parsedError.data.code : response.status === 404 ? "not_available" : "unavailable";
    const serverMessage = parsedError.success && parsedError.data.error ? parsedError.data.error : "We could not complete that Group Plan request. Try again.";
    throw new GroupBuyerError(code, response.status, buyerErrorMessage(code, serverMessage));
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new GroupBuyerError("invalid_response", response.status, buyerErrorMessage("invalid_response", "We could not read the Group Plan response. Try again."));
  return parsed.data;
}

export function createGroupOrder(getToken: GroupBuyerTokenSource, clientRequestId: string, request: GroupPlanQuoteRequest): Promise<{ order: GroupBuyerOrder }> {
  return requestJson(GROUP_BUYER_PATHS.orders, orderResponseSchema, getToken, { method: "POST", body: { clientRequestId, request } });
}

export function updateGroupOrder(getToken: GroupBuyerTokenSource, orderId: string, groupId: string, expectedDraftFingerprint: string, request: GroupPlanQuoteRequest): Promise<{ order: GroupBuyerOrder }> {
  return requestJson(GROUP_BUYER_PATHS.order(orderId), orderResponseSchema, getToken, {
    method: "PUT", body: { groupId, expectedDraftFingerprint, request },
  });
}

export function quoteGroupOrder(getToken: GroupBuyerTokenSource, orderId: string, groupId: string, request: GroupPlanQuoteRequest): Promise<{ quote: GroupPlanQuote; draftFingerprint: string }> {
  return requestJson(GROUP_BUYER_PATHS.quote(orderId), quoteResponseSchema, getToken, { method: "POST", body: { groupId, request } });
}

export function confirmGroupOrder(getToken: GroupBuyerTokenSource, orderId: string, body: {
  groupId: string;
  expectedDraftFingerprint: string;
  request: GroupPlanQuoteRequest;
  quoteId: string;
  issuedAt: string;
  expiresAt: string;
  confirmation: GroupPlanQuoteConfirmationInput;
}): Promise<{ order: GroupBuyerOrder }> {
  return requestJson(GROUP_BUYER_PATHS.confirm(orderId), orderResponseSchema, getToken, { method: "POST", body });
}

export function startGroupCheckout(getToken: GroupBuyerTokenSource, orderId: string, input: GroupBuyerCheckoutInput): Promise<GroupBuyerCheckout> {
  return requestJson(GROUP_BUYER_PATHS.checkout(orderId), checkoutResponseSchema, getToken, { method: "POST", body: input });
}

export function recoverGroupCheckout(getToken: GroupBuyerTokenSource, orderId: string, input: GroupBuyerCheckoutInput): Promise<GroupBuyerCheckout> {
  return requestJson(GROUP_BUYER_PATHS.checkoutRecover(orderId), checkoutResponseSchema, getToken, { method: "POST", body: input });
}

export function readGroupOrder(getToken: GroupBuyerTokenSource, orderId: string, groupId: string): Promise<{ order: GroupBuyerOrder }> {
  return requestJson(`${GROUP_BUYER_PATHS.order(orderId)}?groupId=${encodeURIComponent(groupId)}`, orderResponseSchema, getToken);
}

export function readGroupRecovery(getToken: GroupBuyerTokenSource, orderId: string): Promise<{ order: GroupBuyerRecoveryView }> {
  return requestJson(GROUP_BUYER_PATHS.recovery(orderId), recoveryResponseSchema, getToken);
}

export function recheckGroupRecovery(getToken: GroupBuyerTokenSource, orderId: string): Promise<{ ok: true; order: GroupBuyerRecoveryView; results: readonly { componentId: string; status: string; reason?: string }[] }> {
  // The recovery route accepts only a JSON body (server/groupPlanReviewRoutes.ts parseJson); an empty object carries none of its own.
  return requestJson(GROUP_BUYER_PATHS.recovery(orderId), recheckResponseSchema, getToken, { method: "POST", body: {} });
}

export function parseGroupQuoteRequest(value: unknown): GroupPlanQuoteRequest | null {
  const parsed = groupPlanQuoteRequestSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseGroupQuoteConfirmation(value: unknown): GroupPlanQuoteConfirmationInput | null {
  const parsed = groupPlanQuoteConfirmationInputSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type { PlanFamilyId, ReferralLevel };
