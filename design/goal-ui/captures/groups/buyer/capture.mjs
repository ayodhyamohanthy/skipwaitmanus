// GROUP-buyer-ui (§6.10, D-413): synthetic 1280/390 captures of the buyer flow states. Fictional
// buyer and recipients only; every API response is intercepted here. Run from the repository root:
// env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/groups/buyer/capture.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright";
import { createServer } from "vite";

const folder = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(folder, "../../../../..");
const relativeFolder = path.relative(root, folder).split(path.sep).join("/");
const viewports = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];
const GROUP_ID = "44444444-4444-4444-8444-444444444444";
const ORDER_ID = "55555555-5555-4555-8555-555555555555";
const QUOTE_ID = "66666666-6666-4666-8666-666666666666";
const ALLOCATION_A = "11111111-1111-4111-8111-111111111111";
const ALLOCATION_B = "11111111-1111-4111-8111-222222222222";
const COMPONENT_A = "22222222-2222-4222-8222-111111111111";
const COMPONENT_B = "22222222-2222-4222-8222-222222222222";
const EMAIL_A = "asha@example.test";
const EMAIL_B = "ravi@example.test";
const NOW = new Date().toISOString();
const EXPIRES = new Date(Date.now() + 15 * 60_000).toISOString();
const ISSUED = new Date(Date.now() - 20 * 60_000).toISOString();
const EXPIRED = new Date(Date.now() - 5 * 60_000).toISOString();

const POLICY = {
  version: 1, policyVersion: "D-413-v1", decision: "D-413",
  institutionDiscount: { eligibility: "admin_approved_institution_only", percent: 10, combination: "larger_applicable_no_stacking", additions: "same_rule" },
  payer: "buyer", renewer: "buyer", minimumCandidates: 1,
  term: { interval: "monthly", startsAt: "candidate_claim", duration: "full", evidence: "provider_confirmed", proration: "none", additions: "independent_existing_seats_unchanged" },
  unclaimed: "claimable_for_paid_term_existing_refund_policy_only",
  activePaidPlan: "exclude_before_payment_without_buyer_account_disclosure",
  founding: { count: "each_issued_membership_once", recycle: false, priceLock: "continuously_active" },
};
const selection = (email, plan = "mid_to_senior") => ({ email, plan, extras: plan === "mid_to_senior" ? [{ level: "mid", quantity: 2 }] : [] });
const draftOrder = (over = {}) => ({
  version: 1, id: ORDER_ID, groupId: GROUP_ID, site: "skipwait", environment: "test",
  kind: { kind: "initial" }, state: "draft", recipients: [selection(EMAIL_A)],
  currency: "INR", billingRoute: "chargebee_hosted", policyVersion: "D-413-v1", catalogVersion: "banded-v1",
  quoteFingerprint: null, subtotal: 129700, discount: 0, total: 129700,
  createdAt: NOW, updatedAt: NOW, draftFingerprint: "a".repeat(64), paidSeatCount: 0, allocations: [], ...over,
});
const allocation = (id, email, state, plan = "mid_to_senior") => ({
  id, recipientIndex: id === ALLOCATION_A ? 0 : 1, email, plan,
  extras: plan === "mid_to_senior" ? [{ level: "mid", quantity: 2 }] : [],
  currency: "INR", amountShare: { subtotal: plan === "mid_to_senior" ? 129700 : 22900, discount: 0, total: plan === "mid_to_senior" ? 129700 : 22900 }, state,
});
const confirmedOrder = (over = {}) => draftOrder({
  state: "quoted", quoteFingerprint: "d".repeat(64), allocations: [allocation(ALLOCATION_A, EMAIL_A, "awaiting_payment")], ...over,
});
const quote = (expiresAt = EXPIRES, issuedAt = NOW) => ({
  version: 1,
  fingerprintInput: {
    version: 1, quoteId: QUOTE_ID, intent: { kind: "initial", orderId: ORDER_ID },
    site: "skipwait", environment: "test", catalog: { version: "banded-v1", fingerprint: "c".repeat(64) },
    policy: POLICY, recipients: [selection(EMAIL_A)], currency: "INR", billingRoute: "chargebee_hosted",
    lines: [
      { email: EMAIL_A, price: { kind: "banded_plan", plan: "mid_to_senior", interval: "monthly", currency: "INR", amount: 89900, itemPriceId: "skipwait_mid_to_senior_monthly-INR" }, quantity: 1, subtotal: 89900, discount: 0, total: 89900 },
      { email: EMAIL_A, price: { kind: "banded_referral", level: "mid", currency: "INR", amount: 19900, itemPriceId: "skipwait_referral_mid-INR" }, quantity: 2, subtotal: 39800, discount: 0, total: 39800 },
    ],
    subtotal: 129700, discount: 0, total: 129700, issuedAt, expiresAt,
  },
  fingerprint: "d".repeat(64),
});
const recovery = (over = {}) => ({
  order: {
    orderId: ORDER_ID, state: "partially_paid", currency: "INR", total: 152600, requiresReview: false,
    components: [
      { id: COMPONENT_A, purpose: "plan", kind: "recurring", state: "paid", hasInvoice: true, hasSubscription: true },
      { id: COMPONENT_B, purpose: "referrals", kind: "one_time", state: "pending_payment", hasInvoice: false, hasSubscription: false },
    ],
    allocations: [
      { id: ALLOCATION_A, recipientIndex: 0, plan: "mid_to_senior", state: "paid" },
      { id: ALLOCATION_B, recipientIndex: 1, plan: "early_to_mid", state: "awaiting_payment" },
    ],
    ...over,
  },
});

const manifest = {
  kind: "synthetic-group-buyer-ui-fixture", status: "running", startedAt: new Date().toISOString(),
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  component: "client/src/pages/goal/groups/buyer/GoalGroups.tsx",
  safety: { configFile: false, envDir: false, syntheticAuth: true, liveProviders: false, productFlagChanged: false },
  scenarios: [], screenshots: [],
  unverified: ["Signed-in live identity or canonical release", "Actual server/storage/provider/email/payment", "Screen-reader or axe audit", "Non-English and real-device/installed-app journeys"],
};
let server;
let browser;
let cacheDir;

function replyFor(state, method, pathname) {
  const json = (body, status = 200) => ({ status, body });
  if (pathname === "/api/group-plans/orders" && method === "POST") return json({ order: draftOrder() }, 201);
  if (pathname === `/api/group-plans/orders/${ORDER_ID}` && method === "PUT") return json({ order: draftOrder() });
  if (pathname === `/api/group-plans/orders/${ORDER_ID}/quote` && method === "POST") {
    if (state === "error") return json({ code: "unavailable", error: "We could not complete that Group Plan request. Try again." }, 503);
    return json({ quote: state === "quote-expired" ? quote(EXPIRED, ISSUED) : quote(), draftFingerprint: "a".repeat(64) });
  }
  if (pathname === `/api/group-plans/orders/${ORDER_ID}/confirm` && method === "POST") return json({ order: confirmedOrder() });
  if (pathname === `/api/group-plans/orders/${ORDER_ID}/checkout` && method === "POST") {
    if (state === "checkout-refused") return json({ code: "group_terms_unconfirmed", error: "Group Plan terms are not confirmed yet." }, 409);
    return json({
      ok: true, orderId: ORDER_ID, checkoutIntentId: "checkout-1", checkoutUrl: "https://skipwait.chargebee.com/pay/1",
      hostedPageId: "page-1", replayed: false, pages: [{ hostedPageId: "page-1", checkoutUrl: "https://skipwait.chargebee.com/pay/1", componentId: COMPONENT_A, state: "pending_payment" }],
    });
  }
  if (pathname === `/api/group-plans/orders/${ORDER_ID}` && method === "GET") {
    if (state === "progress-active") return json({ order: confirmedOrder({ state: "complete", paidSeatCount: 1, allocations: [allocation(ALLOCATION_A, EMAIL_A, "active")] }) });
    return json({ order: confirmedOrder({ state: "partially_paid", paidSeatCount: 1, allocations: [allocation(ALLOCATION_A, EMAIL_A, "paid"), allocation(ALLOCATION_B, EMAIL_B, "awaiting_payment", "early_to_mid")] }) });
  }
  if (pathname === `/api/group-plans/orders/${ORDER_ID}/recovery` && method === "GET") {
    if (state === "progress-active") return json(recovery({ state: "complete", allocations: [{ id: ALLOCATION_A, recipientIndex: 0, plan: "mid_to_senior", state: "active" }] }));
    return json(recovery());
  }
  if (pathname === `/api/group-plans/orders/${ORDER_ID}/recovery` && method === "POST") {
    if (state === "progress-active") return json({ ok: true, order: recovery({ state: "complete", allocations: [{ id: ALLOCATION_A, recipientIndex: 0, plan: "mid_to_senior", state: "active" }] }).order, results: [] });
    return json({ ok: true, order: recovery().order, results: [] });
  }
  return json({ code: "not_found", error: "Not found" }, 404);
}

async function capture(page, result, state) {
  await page.evaluate(async () => { await document.fonts.ready; });
  const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  result.states.push({ state, overflow });
  const file = `${state}-${result.viewport.width}.png`;
  await page.screenshot({ path: path.join(folder, file), fullPage: true, animations: "disabled" });
  manifest.screenshots.push(`${relativeFolder}/${file}`);
  assert.ok(overflow.document <= overflow.viewport && overflow.body <= overflow.viewport, `${state}: horizontal overflow at ${result.viewport.width}`);
}

async function runState(viewport, origin, state) {
  const result = { viewport, state, status: "running", states: [], api: { reads: 0, writes: 0, unexpected: [] }, expectedConsoleErrors: [], unexpectedConsoleErrors: [], pageErrors: [], failedRequests: [] };
  manifest.scenarios.push(result);
  const context = await browser.newContext({ viewport, locale: "en-US", timezoneId: "UTC", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("console", message => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (text.includes("VITE_WORKOS_CLIENT_ID is not set")
      || (state === "signed-out" && /401 \(Unauthorized\)|404 \(Not Found\)/.test(text))
      || (state === "checkout-refused" && /409 \(Conflict\)/.test(text))
      || (state === "error" && /503 \(Service Unavailable\)/.test(text))) result.expectedConsoleErrors.push(text);
    else result.unexpectedConsoleErrors.push(text);
  });
  page.on("pageerror", error => result.pageErrors.push(error.message));
  page.on("requestfailed", request => result.failedRequests.push({ method: request.method(), path: new URL(request.url()).pathname, error: request.failure()?.errorText }));
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) { await route.abort("blockedbyclient"); return; }
    if (url.pathname.startsWith("/api/trpc/")) {
      await route.fulfill({ status: 401, json: { error: { json: { message: "Sign in required", code: -32001, data: { code: "UNAUTHORIZED", httpStatus: 401 } } } } });
      return;
    }
    if (!url.pathname.startsWith("/api/")) { await route.continue(); return; }
    const method = request.method();
    if (method === "GET") result.api.reads += 1; else result.api.writes += 1;
    const reply = replyFor(state, method, url.pathname);
    await route.fulfill({ status: reply.status, json: reply.body });
  });
  try {
    const query = state === "signed-out" ? "?signedOut=1" : state.startsWith("progress-") ? `?groupId=${GROUP_ID}&orderId=${ORDER_ID}` : "";
    await page.goto(`${origin}/${relativeFolder}/fixture.html${query}`, { waitUntil: "networkidle" });
    if (state === "signed-out") {
      await page.getByRole("button", { name: "Sign in" }).waitFor();
    } else if (state === "recipients-empty") {
      await page.getByRole("heading", { name: "Buy and manage referral seats for your candidates." }).waitFor();
    } else if (state === "recipients-validation") {
      await page.getByLabel("Candidate emails").fill(`${EMAIL_A}\nnot-an-email\n${EMAIL_A}\n${EMAIL_B}`);
      await page.getByText(/1 invalid/).waitFor();
    } else if (state === "plans") {
      await page.getByLabel("Candidate emails").fill(`${EMAIL_A}\n${EMAIL_B}`);
      await page.getByRole("button", { name: "Continue to plans" }).click();
      await page.getByText(/Adding seats|Choose a plan/).first().waitFor();
    } else if (state === "quote" || state === "quote-expired" || state === "error") {
      await page.getByLabel("Candidate emails").fill(EMAIL_A);
      await page.getByRole("button", { name: "Continue to plans" }).click();
      await page.getByLabel("Plan", { exact: true }).selectOption("mid_to_senior");
      await page.getByLabel("Extra Mid referrals").fill("2");
      await page.getByRole("button", { name: "Get a quote" }).click();
      if (state === "error") await page.getByText("We could not complete that Group Plan request. Try again.").waitFor();
      else if (state === "quote-expired") await page.getByText("This quote expired. Get a fresh quote before paying.").waitFor();
      else await page.getByText("Your quote").waitFor();
    } else if (state === "checkout-refused" || state === "checkout-pending") {
      await page.getByLabel("Candidate emails").fill(EMAIL_A);
      await page.getByRole("button", { name: "Continue to plans" }).click();
      await page.getByLabel("Plan", { exact: true }).selectOption("mid_to_senior");
      await page.getByLabel("Extra Mid referrals").fill("2");
      await page.getByRole("button", { name: "Get a quote" }).click();
      await page.getByText("Your quote").waitFor();
      await page.getByRole("button", { name: "Confirm and continue to payment" }).click();
      await page.getByText("Confirmed order").waitFor();
      await page.getByRole("button", { name: "Continue to payment" }).click();
      if (state === "checkout-refused") await page.getByText("Group Plan terms are not confirmed yet. Nothing has been charged.").waitFor();
      else await page.getByRole("heading", { name: "Payment page" }).waitFor();
    } else if (state === "progress-partial" || state === "progress-active") {
      await page.getByText("Order progress").waitFor();
    } else if (state === "offline") {
      await context.setOffline(true);
      await page.getByText(/You’re offline\. Connect to load or change your group order\./).waitFor();
    }
    await capture(page, result, state);
    result.status = "passed";
  } catch (error) {
    result.status = "failed";
    result.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally { await context.close(); }
}

try {
  assert.ok(!Object.keys(process.env).some(key => /(?:SECRET|TOKEN|API_KEY|DATABASE_URL|^VITE_|^WORKOS_)/i.test(key)), "Run with env -i: inherited provider/config values are forbidden");
  await mkdir(tmpdir(), { recursive: true });
  cacheDir = await mkdtemp(path.join(tmpdir(), "group-buyer-ui-"));
  server = await createServer({
    configFile: false, envDir: false, envPrefix: "FIXTURE_NEVER_LOAD_", root, publicDir: path.join(root, "client/public"), cacheDir,
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": path.join(root, "client/src"), "@shared": path.join(root, "shared") } },
    define: { "import.meta.env.VITE_WORKOS_CLIENT_ID": JSON.stringify(""), "import.meta.env.VITE_CLARITY_PROJECT_ID": JSON.stringify(""), "import.meta.env.VITE_SENTRY_DSN": JSON.stringify(""), "import.meta.env.VITE_GROUP_PLAN": JSON.stringify("true") },
    css: { postcss: { plugins: [] } },
    optimizeDeps: { entries: [path.join(folder, "fixture.html")] },
    server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, open: false },
  });
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address !== "string" && address.address === "127.0.0.1");
  browser = await chromium.launch({ headless: true, args: ["--disable-background-networking", "--disable-component-update", "--disable-domain-reliability"] });
  manifest.browser = browser.version();
  const states = ["signed-out", "recipients-empty", "recipients-validation", "plans", "quote", "quote-expired", "checkout-refused", "checkout-pending", "progress-partial", "progress-active", "offline", "error"];
  for (const viewport of viewports) for (const state of states) await runState(viewport, `http://127.0.0.1:${address.port}`, state);
  manifest.status = "passed";
} catch (error) {
  manifest.status = "failed";
  manifest.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  manifest.finishedAt = new Date().toISOString();
  await writeFile(path.join(folder, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify({ status: manifest.status, scenarios: manifest.scenarios.length, screenshots: manifest.screenshots.length, manifest: `${relativeFolder}/manifest.json`, error: manifest.error ?? null }, null, 2));
}
