// @vitest-environment node
// BANDED-release (D-383 (3)): the TEST-site international-card runner must be safe to run in CI. These tests pin the
// guards that keep it off the live site, out of the live key and out of the logs, and pin the workflow that runs it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CARD_EXPIRY, CURRENCY, DEMO_PASSWORD_ENV, DEMO_SEEKER_EMAIL, HANDSHAKE_PLAN_LABEL, INTERNATIONAL_TEST_CARDS, KEY_ENV, OWNER_QA_EMAIL, PLAN, PRODUCTION_ORIGIN, SITE,
  apiKeyOf, cardFieldDiagnostic, cardOf, findOwnerProof, handshake, markdownOf, parseMode, probe, readBack, readLiveOffer, redactor, refundInvoice, settleCardProof, summaryOf,
} from "./bandedTestCardQa";

const root = path.resolve(__dirname, "..");
const WORKFLOW = readFileSync(path.join(root, ".github/workflows/banded-test-card-qa.yml"), "utf8");
const KEY = "test_fixture_key_0001";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("TEST-site guards", () => {
  it("can only ever talk to the Chargebee TEST site", () => {
    expect(SITE).toBe("skipwait-test");
    expect(SITE).not.toMatch(/^skipwait$/);
  });

  it("reads the QA secret, never the live key", () => {
    expect(KEY_ENV).toBe("QA_CHARGEBEE_TEST_API_KEY");
    expect(KEY_ENV).not.toContain("LIVE");
  });

  it("refuses a missing or blank key without echoing anything", () => {
    expect(() => apiKeyOf({})).toThrow(/QA_CHARGEBEE_TEST_API_KEY is not set/);
    expect(() => apiKeyOf({ [KEY_ENV]: "   " })).toThrow(/not set/);
    expect(apiKeyOf({ [KEY_ENV]: ` ${KEY} ` })).toBe(KEY);
  });

  it("redacts the key from every printed line", () => {
    const redact = redactor(KEY);
    expect(redact(`Authorization: Basic ${KEY}`)).toBe("Authorization: Basic [redacted]");
    expect(redact("no secret here")).toBe("no secret here");
  });

  it("redacts a password as well as a key", () => {
    const redact = redactor(KEY, "demo-password-0001");
    expect(redact(`key ${KEY} password demo-password-0001`)).toBe("key [redacted] password [redacted]");
  });

  it("accepts only the five modes", () => {
    expect(parseMode(undefined)).toBe("probe");
    expect(parseMode("probe")).toBe("probe");
    expect(parseMode("provision")).toBe("provision");
    expect(parseMode("card")).toBe("card");
    expect(parseMode("handshake")).toBe("handshake");
    expect(parseMode("verify")).toBe("verify");
    expect(() => parseMode("live")).toThrow(/probe, provision, card, handshake or verify/);
  });
});

describe("the runbook's international test cards", () => {
  it("uses the documented international cards and nothing else", () => {
    expect(INTERNATIONAL_TEST_CARDS.map(card => card.number)).toEqual(["4012888888881881", "5555555555554444"]);
    expect(cardOf(0).brand).toBe("Visa");
    expect(cardOf(1).brand).toBe("Mastercard");
    expect(() => cardOf(2)).toThrow(/no international test card/);
  });
});

describe("probe", () => {
  const credentials = { site: SITE, apiKey: KEY };
  const usdId = "skipwait_early_to_mid_monthly-USD";

  function stubFetch(prices: { id: string; item_id?: string; currency_code: string; price: number; status: string }[]) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/items?")) return new Response(JSON.stringify({ list: [{ item: { id: "skipwait_early_to_mid" } }] }), { status: 200 });
      if (String(url).includes("/item_prices?")) return new Response(JSON.stringify({ list: prices.map(price => ({ item_price: { item_id: "skipwait_early_to_mid", ...price } })) }), { status: 200 });
      return new Response("{}", { status: 404 });
    }));
  }

  it("passes when the USD item price matches the frozen book", async () => {
    stubFetch([{ id: usdId, currency_code: "USD", price: 449, status: "active" }]);
    await expect(probe(credentials)).resolves.toMatchObject({ usdItemPriceId: usdId, usdAmount: 449 });
  });

  it("refuses a missing USD item price", async () => {
    stubFetch([]);
    await expect(probe(credentials)).rejects.toThrow(/no item price/);
  });

  it("refuses a price that drifted from the frozen book", async () => {
    stubFetch([{ id: usdId, currency_code: "USD", price: 999, status: "active" }]);
    await expect(probe(credentials)).rejects.toThrow(/expected USD 449/);
  });

  it("never sends the key anywhere but the TEST site", async () => {
    stubFetch([{ id: usdId, currency_code: "USD", price: 449, status: "active" }]);
    await probe(credentials);
    for (const call of vi.mocked(fetch).mock.calls) expect(String(call[0])).toContain(`https://${SITE}.chargebee.com/`);
  });
});

describe("readBack", () => {
  const credentials = { site: SITE, apiKey: KEY };
  const hostedPage = (invoice: { id: string; status: string } | null = { id: "inv_1", status: "paid" }) => ({
    hosted_page: {
      id: "hp_1", url: "https://skipwait-test.chargebee.com/pages/v4/hp_1", state: "succeeded",
      content: {
        subscription: { id: "sub_1", status: "active", currency_code: "USD" },
        ...(invoice ? { invoice } : {}),
      },
    },
  });

  it("proves a paid USD subscription only from a fetched paid invoice", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
      String(url).includes("/hosted_pages/") ? hostedPage() : {
        invoice: { id: "inv_1", status: "paid", currency_code: "USD", total: 449, amount_paid: 449 },
      },
    ), { status: 200 })));
    await expect(readBack(credentials, "hp_1")).resolves.toMatchObject({
      subscriptionId: "sub_1", currencyCode: "USD", invoiceId: "inv_1", invoiceStatus: "paid",
      invoiceTotal: 449, invoiceCurrency: "USD", invoiceAmountPaid: 449, paid: true, refund: null,
    });
  });

  it("does not treat an active or trial subscription as paid-invoice proof", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
      String(url).includes("/hosted_pages/") ? hostedPage({ id: "inv_1", status: "pending" }) : {
        invoice: { id: "inv_1", status: "payment_due", currency_code: "USD", total: 449, amount_paid: 0 },
      },
    ), { status: 200 })));
    await expect(readBack(credentials, "hp_1")).resolves.toMatchObject({ invoiceStatus: "payment_due", paid: false });
  });

  it("does not infer payment when the hosted page has no invoice", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(hostedPage(null)), { status: 200 })));
    await expect(readBack(credentials, "hp_1")).resolves.toMatchObject({ invoiceId: null, invoiceStatus: null, paid: false });
  });

  it("refuses a hosted page that created no subscription", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ hosted_page: { id: "hp_1", url: "u", state: "not_yet_opened" } }), { status: 200 })));
    await expect(readBack(credentials, "hp_1")).rejects.toThrow(/created no subscription/);
  });

  it("refuses an invalid provider invoice instead of trusting a cast", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
      String(url).includes("/hosted_pages/") ? hostedPage() : { invoice: { id: "inv_1", status: "paid", total: "449" } },
    ), { status: 200 })));
    await expect(readBack(credentials, "hp_1")).rejects.toThrow(/invalid_response/);
  });
});

describe("verify (D-392 (3)(a))", () => {
  const credentials = { site: SITE, apiKey: KEY };
  const list = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const ownerRoutes = (invoices: unknown[]) => vi.fn(async (url: string) => {
    const path = new URL(String(url)).pathname + new URL(String(url)).search;
    if (path.startsWith("/api/v2/customers")) return list({ list: [{ customer: { id: "cust_owner", email: OWNER_QA_EMAIL } }] });
    if (path.startsWith("/api/v2/subscriptions")) return list({ list: [{ subscription: { id: "sub_owner", status: "active", currency_code: "USD", customer_id: "cust_owner" } }] });
    if (path.startsWith("/api/v2/invoices")) return list({ list: invoices });
    return new Response("{}", { status: 404 });
  });

  it("finds the owner's paid TEST invoice by the fixed QA email", async () => {
    const fetchMock = ownerRoutes([{ invoice: { id: "inv_owner", status: "paid", currency_code: "USD", total: 449, amount_paid: 449 } }]);
    vi.stubGlobal("fetch", fetchMock);
    const found = await findOwnerProof(credentials);
    expect(found.customerId).toBe("cust_owner");
    expect(found.proof).toMatchObject({
      subscriptionId: "sub_owner", subscriptionStatus: "active", currencyCode: "USD",
      invoiceId: "inv_owner", invoiceStatus: "paid", invoiceCurrency: "USD", invoiceAmountPaid: 449, paid: true,
    });
    // The lookup asks for the fixed address, never a link or a card: the owner's payment is found by email alone.
    expect(String(fetchMock.mock.calls[0][0])).toContain(encodeURIComponent(OWNER_QA_EMAIL));
    expect(OWNER_QA_EMAIL).toBe("banded-qa+owner@skipwait.me");
  });

  it("refuses when the owner has not paid yet", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => list({ list: [] })));
    await expect(findOwnerProof(credentials)).rejects.toThrow(/has not paid yet/);
  });

  it("refuses a subscription with no paid invoice", async () => {
    vi.stubGlobal("fetch", ownerRoutes([{ invoice: { id: "inv_owner", status: "payment_due", currency_code: "USD", total: 449, amount_paid: 0 } }]));
    await expect(findOwnerProof(credentials)).rejects.toThrow(/no paid invoice/);
  });

  it("settles the owner's proof through the same refund and cancellation path", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/refund")) return list({
        invoice: { id: "inv_owner", status: "paid" },
        transaction: { id: "txn_refund", type: "refund", status: "success", amount: 449, currency_code: "USD" },
        credit_note: { id: "cn_1", status: "issued" },
      });
      if (path.endsWith("/cancel_for_items")) return new Response("{}", { status: 200 });
      if (path.startsWith("/api/v2/customers")) return list({ list: [{ customer: { id: "cust_owner", email: OWNER_QA_EMAIL } }] });
      if (path.startsWith("/api/v2/subscriptions")) return list({ list: [{ subscription: { id: "sub_owner", status: "active", currency_code: "USD", customer_id: "cust_owner" } }] });
      if (path.startsWith("/api/v2/invoices")) return list({ list: [{ invoice: { id: "inv_owner", status: "paid", currency_code: "USD", total: 449, amount_paid: 449 } }] });
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const found = await findOwnerProof(credentials);
    const settled = await settleCardProof(credentials, found.proof, () => undefined, { attempts: 1 });
    expect(settled).toEqual({ cancelled: true, errors: [] });
    expect(found.proof.refund).toMatchObject({ transactionId: "txn_refund", transactionStatus: "success", verified: true });
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/cancel_for_items"))).toBe(true);
  });

  it("does not cancel a subscription a previous verify already cancelled", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/refund")) return list({
        invoice: { id: "inv_owner", status: "paid" },
        transaction: { id: "txn_refund", type: "refund", status: "success", amount: 449, currency_code: "USD" },
        credit_note: { id: "cn_1", status: "issued" },
      });
      if (path.endsWith("/cancel_for_items")) throw new Error("a cancelled subscription must not be cancelled twice");
      if (path.startsWith("/api/v2/customers")) return list({ list: [{ customer: { id: "cust_owner", email: OWNER_QA_EMAIL } }] });
      if (path.startsWith("/api/v2/subscriptions")) return list({ list: [{ subscription: { id: "sub_owner", status: "cancelled", currency_code: "USD", customer_id: "cust_owner" } }] });
      if (path.startsWith("/api/v2/invoices")) return list({ list: [{ invoice: { id: "inv_owner", status: "paid", currency_code: "USD", total: 449, amount_paid: 449 } }] });
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const found = await findOwnerProof(credentials);
    const settled = await settleCardProof(credentials, found.proof, () => undefined, { attempts: 1 });
    expect(settled).toEqual({ cancelled: true, errors: [] });
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/cancel_for_items"))).toBe(false);
  });
});

describe("refundInvoice", () => {
  const credentials = { site: SITE, apiKey: KEY };
  const invoice = { id: "inv_1", status: "paid", currencyCode: "USD", amountMinor: 449 };
  const key = "banded-qa-refund-inv_1";
  const transaction = (status: string) => ({
    transaction: { id: "txn_refund_1", type: "refund", status, amount: 449, currency_code: "USD" },
  });

  it("requests the exact refund once and verifies the provider transaction", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      invoice: { id: "inv_1", status: "paid" },
      transaction: transaction("success").transaction,
      credit_note: { id: "cn_1", status: "refunded" },
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const proof = await refundInvoice(credentials, invoice, key, { attempts: 1, wait: async () => undefined });
    expect(proof).toMatchObject({
      transactionId: "txn_refund_1", transactionStatus: "success", amountMinor: 449,
      currencyCode: "USD", creditNoteId: "cn_1", verified: true, idempotencyKey: key,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`https://${SITE}.chargebee.com/api/v2/invoices/inv_1/refund`);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("chargebee-idempotency-key")).toBe(key);
    expect(String(init?.body)).toContain("refund_amount=449");
    expect(String(init?.body)).not.toContain(KEY);
  });

  it("polls an asynchronous refund until the provider says success", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      return new Response(JSON.stringify(calls === 1 ? {
        invoice: { id: "inv_1", status: "paid" },
        transaction: transaction("in_progress").transaction,
        credit_note: { id: "cn_1", status: "refund_due" },
      } : transaction("success")), { status: 200 });
    }));
    const wait = vi.fn(async () => undefined);
    const proof = await refundInvoice(credentials, invoice, key, { attempts: 2, wait });
    expect(proof.verified).toBe(true);
    expect(proof.transactionStatus).toBe("success");
    expect(calls).toBe(2);
    expect(wait).toHaveBeenCalledTimes(1);
  });

  it("does not verify a refund that remains in progress", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      invoice: { id: "inv_1", status: "paid" },
      transaction: transaction("in_progress").transaction,
      credit_note: { id: "cn_1", status: "refund_due" },
    }), { status: 200 })));
    const proof = await refundInvoice(credentials, invoice, key, { attempts: 1, wait: async () => undefined });
    expect(proof).toMatchObject({ transactionId: "txn_refund_1", transactionStatus: "in_progress", verified: false });
  });

  it("fails immediately on a provider refund failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      invoice: { id: "inv_1", status: "paid" },
      transaction: { ...transaction("failure").transaction, error_code: "gateway_declined" },
      credit_note: { id: "cn_1", status: "refund_due" },
    }), { status: 200 })));
    await expect(refundInvoice(credentials, invoice, key, { attempts: 3, wait: async () => undefined })).rejects.toThrow(/gateway_declined/);
  });

  it("refuses a refund transaction with the wrong amount or currency", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      invoice: { id: "inv_1", status: "paid" },
      transaction: { ...transaction("success").transaction, amount: 448 },
      credit_note: { id: "cn_1", status: "refunded" },
    }), { status: 200 })));
    await expect(refundInvoice(credentials, invoice, key, { attempts: 1, wait: async () => undefined })).rejects.toThrow(/amount\/currency/);
  });
});

describe("settleCardProof", () => {
  const credentials = { site: SITE, apiKey: KEY };
  const proof = () => ({
    hostedPageId: "hp_1", checkoutUrl: "u", subscriptionId: "sub_1", subscriptionStatus: "active", currencyCode: "USD",
    invoiceId: "inv_1", invoiceStatus: "paid", invoiceTotal: 449, invoiceCurrency: "USD", invoiceAmountPaid: 449,
    paid: true, refund: null,
  });
  const refundBody = {
    invoice: { id: "inv_1", status: "paid" },
    transaction: { id: "txn_refund_1", type: "refund", status: "success", amount: 449, currency_code: "USD" },
    credit_note: { id: "cn_1", status: "refunded" },
  };

  it("refunds before cancelling and reports both provider outcomes", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string }) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      return new Response(JSON.stringify(String(url).includes("/refund") ? refundBody : {}), { status: 200 });
    }));
    const cardProof = proof();
    const result = await settleCardProof(credentials, cardProof, () => undefined, { attempts: 1, wait: async () => undefined });
    expect(result).toEqual({ cancelled: true, errors: [] });
    expect(cardProof.refund).toMatchObject({ transactionId: "txn_refund_1", verified: true });
    expect(calls).toEqual([
      `POST https://${SITE}.chargebee.com/api/v2/invoices/inv_1/refund`,
      `POST https://${SITE}.chargebee.com/api/v2/subscriptions/sub_1/cancel_for_items`,
    ]);
  });

  it("still cancels when the refund request fails", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string }) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      return String(url).includes("/refund")
        ? new Response(JSON.stringify({ api_error_code: "refund_failed" }), { status: 400 })
        : new Response("{}", { status: 200 });
    }));
    const result = await settleCardProof(credentials, proof(), () => undefined, { attempts: 1, wait: async () => undefined });
    expect(result.cancelled).toBe(true);
    expect(result.errors.join(" ")).toMatch(/refund_failed/);
    expect(calls.at(-1)).toContain("/subscriptions/sub_1/cancel_for_items");
  });

  it("cancels an unpaid subscription and reports missing payment proof", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const cardProof = { ...proof(), invoiceStatus: "payment_due", invoiceAmountPaid: 0, paid: false };
    const result = await settleCardProof(credentials, cardProof, () => undefined);
    expect(result.cancelled).toBe(true);
    expect(result.errors.join(" ")).toMatch(/did not record a paid USD invoice/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/subscriptions/sub_1/cancel_for_items");
  });

  it("reports a cancellation failure instead of claiming cleanup", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(
      String(url).includes("/refund") ? JSON.stringify(refundBody) : "{}",
      { status: String(url).includes("/refund") ? 200 : 500 },
    )));
    const result = await settleCardProof(credentials, proof(), () => undefined, { attempts: 1, wait: async () => undefined });
    expect(result.cancelled).toBe(false);
    expect(result.errors.join(" ")).toMatch(/cancel of sub_1 answered 500/);
  });
});

describe("card diagnostics", () => {
  it("records field state and length without card values", () => {
    const diagnostic = cardFieldDiagnostic("number", "#card_number", "4012888888881881");
    expect(diagnostic).toBe("number=#card_number state=set length=16");
    expect(diagnostic).not.toContain("4012888888881881");
    expect(diagnostic).not.toContain("1881");
  });

  it("enters the displayed expiry format as one input and refuses invalid fields before payment", () => {
    const source = readFileSync(path.join(root, "scripts/bandedTestCardQa.ts"), "utf8");
    expect(CARD_EXPIRY).toBe("12/30");
    expect(source).toContain('field === "expiry" ? "insert" : "type"');
    expect(source).toContain("await page.keyboard.insertText(value)");
    expect(source).toContain('getAttribute("aria-invalid") === "true"');
    expect(source).toContain("remained invalid after entry");
  });
});

describe("summary", () => {
  it("states the result and never a key", () => {
    const summary = summaryOf({
      site: SITE, mode: "card", plan: PLAN, currency: CURRENCY,
      probe: { items: [], usdItemPriceId: "skipwait_early_to_mid_monthly-USD", usdAmount: 449 },
      card: { brand: "Visa", last4: "1881" },
      proof: {
        hostedPageId: "hp_1", checkoutUrl: "u", subscriptionId: "sub_1", subscriptionStatus: "active", currencyCode: "USD",
        invoiceId: "inv_1", invoiceStatus: "paid", invoiceTotal: 449, invoiceCurrency: "USD", invoiceAmountPaid: 449, paid: true,
        refund: { transactionId: "txn_refund_1", transactionStatus: "success", amountMinor: 449, currencyCode: "USD", creditNoteId: "cn_1", creditNoteStatus: "refunded", errorCode: null, verified: true, idempotencyKey: "banded-qa-refund-inv_1" },
      },
      cancelled: true, ok: true, reason: "paid and refunded",
    });
    const markdown = markdownOf(summary);
    expect(markdown).toContain("PASS");
    expect(markdown).toContain("sub_1");
    expect(markdown).toContain("Visa ending 1881");
    expect(markdown).toContain("txn_refund_1");
    expect(markdown).not.toContain(KEY);
  });
});

describe("the live handshake", () => {
  const PASSWORD = "demo-seeker-password-0001";

  function fakeBrowser({ signInStatus = 200, buyLabel = "Buy Early to Mid", finalUrl = "https://skipwait.chargebee.com/pages/v4/hp_1" } = {}) {
    const calls: string[] = [];
    const button = { textContent: async () => buyLabel, click: async () => { calls.push("CLICK buy"); } };
    const page = {
      context: () => ({ request: { post: async (url: string, init: { data?: unknown }) => { calls.push(`POST ${url} ${JSON.stringify(init.data)}`); return { status: () => signInStatus }; } } }),
      setViewportSize: async () => undefined,
      goto: async (url: string) => { calls.push(`GOTO ${url}`); },
      waitForLoadState: async () => undefined,
      evaluate: async () => false,
      getByRole: (role: string, options: { name?: string }) => {
        calls.push(`ROLE ${role} ${options.name ?? ""}`);
        return { getByRole: () => button };
      },
      waitForURL: async () => undefined,
      url: () => finalUrl,
      title: async () => "SkipWait checkout",
    };
    return { calls, launch: async () => ({ newPage: async () => page, close: async () => undefined }) };
  }

  const deps = (browser: ReturnType<typeof fakeBrowser>) => ({
    launch: browser.launch,
    screenshot: async () => undefined,
    log: () => undefined,
  });

  it("reads the live offer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ onSale: true }), { status: 200 })));
    await expect(readLiveOffer()).resolves.toEqual({ onSale: true });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ onSale: false }), { status: 200 })));
    await expect(readLiveOffer()).resolves.toEqual({ onSale: false });
  });

  it("refuses to handshake while the live offer is off sale", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ onSale: false }), { status: 200 })));
    const browser = fakeBrowser();
    await expect(handshake(deps(browser), PASSWORD)).rejects.toThrow(/not on sale yet/);
    expect(browser.calls).toEqual([]);
  });

  it("signs in as the demo seeker and opens the hosted page without paying", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ onSale: true }), { status: 200 })));
    const browser = fakeBrowser();
    const proof = await handshake(deps(browser), PASSWORD);
    expect(proof).toMatchObject({ offerOnSale: true, buyLabel: "Buy Early to Mid", hostedPageHost: "skipwait.chargebee.com", paid: false });
    expect(proof.plansCaptured).toEqual(["plans-1280.png", "plans-390.png"]);
    expect(browser.calls).toContain(`POST ${PRODUCTION_ORIGIN}/api/auth/reviewer/sign-in ${JSON.stringify({ email: DEMO_SEEKER_EMAIL, password: PASSWORD })}`);
    expect(browser.calls).toContain(`ROLE region ${HANDSHAKE_PLAN_LABEL}`);
    expect(browser.calls).toContain("CLICK buy");
    // Nothing is ever paid: no request goes to a payment endpoint.
    expect(browser.calls.filter(call => /pay|charge|purchase/i.test(call))).toEqual([]);
  });

  it("refuses a sign-in that does not answer 200", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ onSale: true }), { status: 200 })));
    await expect(handshake(deps(fakeBrowser({ signInStatus: 401 })), PASSWORD)).rejects.toThrow(/sign-in answered 401/);
  });

  it("accepts the public checkout host billing.skipwait.me (D-512) without paying", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ onSale: true }), { status: 200 })));
    const browser = fakeBrowser({ finalUrl: "https://billing.skipwait.me/pages/v4/hp_1" });
    const proof = await handshake(deps(browser), PASSWORD);
    expect(proof).toMatchObject({ hostedPageHost: "billing.skipwait.me", paid: false });
    expect(browser.calls.filter(call => /pay|charge|purchase/i.test(call))).toEqual([]);
  });

  it("accepts the configured public checkout host override", async () => {
    vi.stubEnv("CHARGEBEE_PUBLIC_CHECKOUT_HOST", "checkout.example.test");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ onSale: true }), { status: 200 })));
    const proof = await handshake(deps(fakeBrowser({ finalUrl: "https://checkout.example.test/pages/v4/hp_1" })), PASSWORD);
    expect(proof).toMatchObject({ hostedPageHost: "checkout.example.test", paid: false });
  });

  it("names the expected public host when a foreign host opens", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ onSale: true }), { status: 200 })));
    await expect(handshake(deps(fakeBrowser({ finalUrl: "https://example.com/pay" })), PASSWORD)).rejects.toThrow(/not a Chargebee hosted page \(expected billing\.skipwait\.me or a \*\.chargebee\.com host\)/);
  });

  it("refuses a Buy that leaves the site for something other than Chargebee", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ onSale: true }), { status: 200 })));
    await expect(handshake(deps(fakeBrowser({ finalUrl: "https://example.com/pay" })), PASSWORD)).rejects.toThrow(/not a Chargebee hosted page/);
  });

  it("pins the demo account and its secret name", () => {
    expect(DEMO_SEEKER_EMAIL).toBe("seeker@reviewer.skipwait.me");
    expect(DEMO_PASSWORD_ENV).toBe("REVIEWER_SEEKER_PASSWORD");
    expect(PRODUCTION_ORIGIN).toBe("https://skipwait.me");
  });
});

describe("the workflow", () => {
  it("never runs on push or pull_request", () => {
    expect(WORKFLOW).toMatch(/on:\s*\n\s*workflow_dispatch:/);
    expect(WORKFLOW).not.toMatch(/^\s*push:/m);
    expect(WORKFLOW).not.toMatch(/^\s*pull_request:/m);
  });

  it("masks the key and the demo password before use and reads them only through env", () => {
    expect(WORKFLOW).toContain("::add-mask::$QA_KEY");
    expect(WORKFLOW).toContain("::add-mask::$DEMO_PASSWORD");
    expect(WORKFLOW).toContain("QA_CHARGEBEE_TEST_API_KEY: ${{ secrets.QA_CHARGEBEE_TEST_API_KEY }}");
    expect(WORKFLOW).toContain("REVIEWER_SEEKER_PASSWORD: ${{ secrets.REVIEWER_SEEKER_PASSWORD }}");
    expect(WORKFLOW).not.toMatch(/QA_CHARGEBEE_TEST_API_KEY=\S/);
    expect(WORKFLOW).not.toMatch(/REVIEWER_SEEKER_PASSWORD=\S/);
  });

  it("offers the five modes and uploads the evidence", () => {
    expect(WORKFLOW).toContain("options: [probe, provision, card, handshake, verify]");
    expect(WORKFLOW).toContain("actions/upload-artifact@v4");
    expect(WORKFLOW).toContain("path: banded-qa/");
    expect(WORKFLOW).toContain("QA_MODE: ${{ inputs.mode }}");
    expect(WORKFLOW).toContain('scripts/bandedTestCardQa.ts "$QA_MODE"');
  });

  it("runs card payments in a headed browser under Xvfb", () => {
    expect(WORKFLOW).toContain('if [ "$QA_MODE" = "card" ]; then');
    expect(WORKFLOW).toContain("HEADED=1 xvfb-run -a pnpm exec tsx");
    expect(WORKFLOW).toContain("command -v xvfb-run");
  });
});
