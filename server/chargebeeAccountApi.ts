// Chargebee calls for the billing account: the member's customer record, saved
// payment sources (read as labels only), the hosted page that adds or updates
// them, invoice PDFs and collecting a due invoice. Card numbers, UPI handles and
// download links are never logged. Mocked in tests.
import { z } from "zod";
import { paymentFailureReasonFrom, type PaymentFailureReason, type PaymentMethod } from "../shared/billingAccount";
import { ChargebeeApiError, chargebeeRequest, idPath, providerDate, type ChargebeeCredentials } from "./chargebeeApi";
import { publicCheckoutUrl } from "./chargebeeCheckoutHost";

const customerSchema = z.object({ customer: z.object({ id: z.string().min(1).max(80), primary_payment_source_id: z.string().optional() }) });

export async function retrieveCustomer(credentials: ChargebeeCredentials, customerId: string): Promise<{ id: string; primaryPaymentSourceId: string | null } | null> {
  try {
    const body = await chargebeeRequest(credentials, { method: "GET", path: `/customers/${idPath(customerId)}`, timeoutMs: 8_000 }, customerSchema);
    return body.customer.id === customerId ? { id: body.customer.id, primaryPaymentSourceId: body.customer.primary_payment_source_id ?? null } : null;
  } catch (error) {
    if (error instanceof ChargebeeApiError && error.status === 404) return null;
    throw error;
  }
}

/** A customer for a member who has never checked out, so "Add payment method" has somewhere to save. */
export async function createCustomer(credentials: ChargebeeCredentials, input: { email?: string; firstName?: string; lastName?: string }): Promise<string> {
  const form = new URLSearchParams();
  if (input.email) form.set("email", input.email);
  if (input.firstName) form.set("first_name", input.firstName);
  if (input.lastName) form.set("last_name", input.lastName);
  const body = await chargebeeRequest(credentials, { method: "POST", path: "/customers", form }, customerSchema);
  return body.customer.id;
}

export const providerPaymentSourceSchema = z.object({
  id: z.string().min(1).max(64),
  customer_id: z.string(),
  type: z.string(),
  status: z.string().optional(),
  card: z.object({ brand: z.string().optional(), last4: z.string().optional(), expiry_month: z.number().int().optional(), expiry_year: z.number().int().optional() }).optional(),
  upi: z.object({ vpa: z.string().optional() }).optional(),
  paypal: z.object({ email: z.string().optional() }).optional(),
  bank_account: z.object({ bank_name: z.string().optional(), last4: z.string().optional() }).optional(),
});
export type ProviderPaymentSource = z.infer<typeof providerPaymentSourceSchema>;

const sourceListSchema = z.object({ list: z.array(z.object({ payment_source: providerPaymentSourceSchema })) });
const sourceSchema = z.object({ payment_source: providerPaymentSourceSchema });

/** The customer's saved sources; any row naming another customer is dropped, never shown. */
export async function listPaymentSources(credentials: ChargebeeCredentials, customerId: string): Promise<ProviderPaymentSource[]> {
  const query = new URLSearchParams({ "customer_id[is]": customerId, limit: "20" });
  const body = await chargebeeRequest(credentials, { method: "GET", path: "/payment_sources", query, timeoutMs: 8_000 }, sourceListSchema);
  return body.list.map(entry => entry.payment_source).filter(source => source.customer_id === customerId && source.status !== "invalid");
}

export async function retrievePaymentSource(credentials: ChargebeeCredentials, sourceId: string): Promise<ProviderPaymentSource | null> {
  try {
    const body = await chargebeeRequest(credentials, { method: "GET", path: `/payment_sources/${idPath(sourceId)}`, timeoutMs: 8_000 }, sourceSchema);
    return body.payment_source.id === sourceId ? body.payment_source : null;
  } catch (error) {
    if (error instanceof ChargebeeApiError && error.status === 404) return null;
    throw error;
  }
}

export async function assignPrimaryPaymentSource(credentials: ChargebeeCredentials, input: { customerId: string; sourceId: string }): Promise<void> {
  await chargebeeRequest(credentials, { method: "POST", path: `/customers/${idPath(input.customerId)}/assign_payment_role`, form: new URLSearchParams({ payment_source_id: input.sourceId, role: "primary" }) }, z.object({ customer: z.object({ id: z.string() }) }));
}

/** Chargebee's hosted page where the member adds, removes or updates cards, UPI AutoPay and PayPal. */
export async function createManagePaymentSourcesPage(credentials: ChargebeeCredentials, input: { customerId: string; redirectUrl: string }): Promise<string> {
  const form = new URLSearchParams({ "customer[id]": input.customerId, redirect_url: input.redirectUrl });
  const body = await chargebeeRequest(credentials, { method: "POST", path: "/hosted_pages/manage_payment_sources", form }, z.object({ hosted_page: z.object({ url: z.string().url() }) }));
  return publicCheckoutUrl(body.hosted_page.url);
}

/**
 * D-100.provider-recon: one payment transaction as Chargebee documents it
 * (apidocs.chargebee.com/docs/api/transactions), reduced to the ids and amounts a
 * reconciliation needs. Chargebee has no payments list endpoint: a payment IS a
 * transaction (`type=payment`), and the invoices it paid are in `linked_invoices`
 * (each with `invoice_id` and `applied_amount`, in the currency's smallest unit).
 */
export const providerPaymentSchema = z.object({
  id: z.string().min(1).max(80),
  amount: z.number().int().nonnegative().optional(),
  currency_code: z.string().length(3),
  date: providerDate,
  status: z.string().min(1).max(40),
  // A subscription payment names its subscription; the daily check uses it to
  // cover banded plan invoices, which have no invoice receipt row of their own.
  subscription_id: z.string().min(1).max(80).optional(),
  linked_invoices: z.array(z.object({
    invoice_id: z.string().min(1).max(80),
    applied_amount: z.number().int().nonnegative(),
  })).optional(),
});
export type ProviderPayment = {
  id: string;
  /** The transaction's own amount, in the currency's smallest unit. */
  amount: number;
  currency: string;
  status: string;
  date: Date;
  /** The subscription this transaction paid, when Chargebee names one. */
  subscriptionId?: string;
  /** The invoices this transaction paid, with the amount applied to each. */
  applications: { invoiceId: string; amount: number }[];
};
const paymentListSchema = z.object({
  next_offset: z.string().max(1000).optional(),
  list: z.array(z.object({ transaction: providerPaymentSchema })),
});
export const PROVIDER_RECON_PAGE_SIZE = 100;
export const PROVIDER_RECON_MAX_PAGES = 5;

/**
 * D-100.provider-recon: Chargebee's payment transactions in [since, until], newest
 * first, read only. Paged by the opaque `next_offset` Chargebee returns (a number is
 * not an offset). If more pages remain at the cap, throws so the daily check
 * reports an incomplete read instead of comparing partial invoice totals.
 * Card data and customer ids are never part of the parsed shape or cap error.
 */
export async function listRecentPayments(credentials: ChargebeeCredentials, input: { since: Date; until: Date; maxPages?: number }): Promise<ProviderPayment[]> {
  const after = Math.floor(input.since.getTime() / 1000);
  const before = Math.floor(input.until.getTime() / 1000);
  const pages = Math.max(1, Math.min(input.maxPages ?? PROVIDER_RECON_MAX_PAGES, PROVIDER_RECON_MAX_PAGES));
  const payments: ProviderPayment[] = [];
  let offset: string | undefined;
  for (let page = 0; page < pages; page += 1) {
    const query = new URLSearchParams({ "type[is]": "payment", "date[after]": String(after), "date[before]": String(before), limit: String(PROVIDER_RECON_PAGE_SIZE), "sort_by[desc]": "date" });
    if (offset) query.set("offset", offset);
    const body = await chargebeeRequest(credentials, { method: "GET", path: "/transactions", query, timeoutMs: 10_000 }, paymentListSchema);
    for (const entry of body.list) {
      const payment = entry.transaction;
      payments.push({
        id: payment.id,
        amount: payment.amount ?? 0,
        currency: payment.currency_code.toUpperCase(),
        status: payment.status,
        date: payment.date,
        ...(payment.subscription_id ? { subscriptionId: payment.subscription_id } : {}),
        applications: (payment.linked_invoices ?? []).map(link => ({ invoiceId: link.invoice_id, amount: link.applied_amount })),
      });
    }
    if (!body.next_offset) break;
    if (page + 1 >= pages) throw new Error(`provider_recon_truncated: Chargebee's payment read stopped at ${pages} page(s) with more pages remaining; the comparison is incomplete`);
    offset = body.next_offset;
  }
  return payments;
}

/**
 * D-212 follow-up (owner, 28 Dec 2026): Chargebee's own failed webhook deliveries in
 * [since, until], read only. An event carries `webhook_status = "failed"` only when
 * Chargebee attempted a delivery and our endpoint did not accept it, so this is the
 * evidence that a 401 on the webhook path was a real provider delivery and not an
 * internet scanner probing the path. The status test is applied here in code, so a
 * provider that ignored the query parameter could not turn a clean read into a pass.
 */
export const providerWebhookEventSchema = z.object({
  id: z.string().min(1).max(80),
  event_type: z.string().min(1).max(80),
  occurred_at: providerDate,
  webhook_status: z.string().max(40).optional(),
});
const webhookEventListSchema = z.object({
  next_offset: z.string().max(1000).optional(),
  list: z.array(z.object({ event: providerWebhookEventSchema })),
});
export const PROVIDER_WEBHOOK_PAGE_SIZE = 100;
export const PROVIDER_WEBHOOK_MAX_PAGES = 5;

export type ProviderFailedWebhookDelivery = { eventId: string; eventType: string; occurredAt: Date };

/**
 * The events Chargebee tried to deliver and we refused, in [since, until], newest first.
 * If more pages remain at the cap this throws, so the money check reports an incomplete
 * read instead of concluding that no delivery failed.
 */
export async function listFailedWebhookDeliveries(credentials: ChargebeeCredentials, input: { since: Date; until: Date; maxPages?: number }): Promise<ProviderFailedWebhookDelivery[]> {
  const after = Math.floor(input.since.getTime() / 1000);
  const before = Math.floor(input.until.getTime() / 1000);
  const pages = Math.max(1, Math.min(input.maxPages ?? PROVIDER_WEBHOOK_MAX_PAGES, PROVIDER_WEBHOOK_MAX_PAGES));
  const failed: ProviderFailedWebhookDelivery[] = [];
  let offset: string | undefined;
  for (let page = 0; page < pages; page += 1) {
    const query = new URLSearchParams({ "occurred_at[after]": String(after), "occurred_at[before]": String(before), limit: String(PROVIDER_WEBHOOK_PAGE_SIZE), "sort_by[desc]": "occurred_at" });
    if (offset) query.set("offset", offset);
    const body = await chargebeeRequest(credentials, { method: "GET", path: "/events", query, timeoutMs: 10_000 }, webhookEventListSchema);
    for (const entry of body.list) {
      if (entry.event.webhook_status === "failed") failed.push({ eventId: entry.event.id, eventType: entry.event.event_type, occurredAt: entry.event.occurred_at });
    }
    if (!body.next_offset) break;
    if (page + 1 >= pages) throw new Error(`provider_webhook_read_truncated: Chargebee's event read stopped at ${pages} page(s) with more pages remaining; a failed delivery may be unseen`);
    offset = body.next_offset;
  }
  return failed;
}

/** A short-lived download link for the invoice PDF. The caller redirects; nobody stores or logs it. */
export async function invoicePdfUrl(credentials: ChargebeeCredentials, invoiceId: string): Promise<string> {
  const body = await chargebeeRequest(credentials, { method: "POST", path: `/invoices/${idPath(invoiceId)}/pdf` }, z.object({ download: z.object({ download_url: z.string().url() }) }));
  return body.download.download_url;
}

export type CollectResult = { status: "paid" | "pending" } | { status: "failed"; failureReason: PaymentFailureReason; failureCode: string };

/** Charges the due invoice to the customer's saved default method now (the member asked for it). */
export async function collectInvoicePayment(credentials: ChargebeeCredentials, invoiceId: string): Promise<CollectResult> {
  try {
    const body = await chargebeeRequest(credentials, { method: "POST", path: `/invoices/${idPath(invoiceId)}/collect_payment`, timeoutMs: 25_000 }, z.object({ invoice: z.object({ id: z.string(), status: z.string() }) }));
    return { status: body.invoice.status === "paid" ? "paid" : "pending" };
  } catch (error) {
    if (error instanceof ChargebeeApiError && (error.status === 402 || /payment/.test(error.apiErrorCode))) {
      return { status: "failed", failureReason: paymentFailureReasonFrom(error.errorCode ?? error.apiErrorCode, error.providerMessage), failureCode: (error.errorCode ?? error.apiErrorCode).slice(0, 64) };
    }
    throw error;
  }
}

const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", american_express: "American Express", rupay: "RuPay", discover: "Discover", jcb: "JCB", diners_club: "Diners Club", maestro: "Maestro" };

function expiry(card: NonNullable<ProviderPaymentSource["card"]>): string | null {
  if (!card.expiry_month || !card.expiry_year) return null;
  return `${String(card.expiry_month).padStart(2, "0")}/${String(card.expiry_year).slice(-2)}`;
}

/** Kit rows: "Visa •••• 4242 / Default · expires 08/28", "UPI · name@bank / India only · AutoPay mandate", "PayPal / Outside India". */
export function paymentMethodFromSource(source: ProviderPaymentSource, primaryId: string | null): PaymentMethod {
  const method = describeSource(source, primaryId);
  return { ...method, label: method.label.slice(0, 80), detail: method.detail ? method.detail.slice(0, 120) : null };
}

function describeSource(source: ProviderPaymentSource, primaryId: string | null): PaymentMethod {
  const isDefault = source.id === primaryId;
  const parts = (...values: Array<string | null | undefined>) => values.filter((value): value is string => Boolean(value)).join(" · ") || null;
  const flag = isDefault ? "Default" : null;
  const expired = source.status === "expired" ? "Expired" : null;
  if (source.type === "card" && source.card) {
    const brand = BRANDS[source.card.brand ?? ""] ?? "Card";
    const ends = expiry(source.card);
    return { id: source.id, type: "card", label: source.card.last4 ? `${brand} •••• ${source.card.last4}` : brand, detail: parts(flag, expired ?? (ends ? `expires ${ends}` : null)), isDefault };
  }
  if (source.type === "upi") return { id: source.id, type: "upi", label: source.upi?.vpa ? `UPI · ${source.upi.vpa}` : "UPI", detail: parts(flag, expired, "India only · AutoPay mandate"), isDefault };
  if (source.type === "paypal_express_checkout") return { id: source.id, type: "paypal", label: "PayPal", detail: parts(flag, expired, "Outside India"), isDefault };
  if (source.type === "netbanking_emandates" || source.type === "direct_debit") return { id: source.id, type: "netbanking", label: source.bank_account?.bank_name ? `Netbanking · ${source.bank_account.bank_name}` : "Netbanking", detail: parts(flag, expired, "India only · AutoPay mandate"), isDefault };
  return { id: source.id, type: "other", label: "Saved payment method", detail: parts(flag, expired), isDefault };
}
