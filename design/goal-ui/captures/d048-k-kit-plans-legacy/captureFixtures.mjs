// Synthetic browser fixtures only; schemas are the production read contracts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { planCatalogResponse } from "../../../../shared/billingCatalog.ts";
import { creditsLedgerSchema } from "../../../../shared/creditLedger.ts";
import { openAskSlotsSchema } from "../../../../shared/openAskSlots.ts";
import { referrerAccessResponseSchema } from "../../../../shared/referrerAccess.ts";
import { bandedOfferResponseSchema } from "../../../../shared/subscriptionManagement.ts";
import { creditSummarySchema } from "../../../../client/src/components/plans/billingApi.ts";

export const pendingKey = "skipwait.pending-chargebee-checkout";
export const clockTime = new Date("2026-10-31T12:00:00.000Z");
export const baselineNames = ["pending-no-receipt", "rollback", "referrer"];
const pendingRoute = "/plans?payment=pending";
const rollbackHeading = "Choose how much help you need";
export const cases = [
  { name: "pending-no-receipt", route: pendingRoute, ready: "We’re confirming your payment." },
  { name: "rollback", route: "/plans", rollback: true, ready: rollbackHeading },
  { name: "referrer", route: "/plans?role=referrer", ready: "Choose your referrers.", unchangedV2: true },
  { name: "activated", route: pendingRoute, recovery: "activated", ready: "Your pass is active." },
  { name: "review", route: pendingRoute, recovery: "requires_review", ready: "We’re confirming your pass with the payment provider." },
  { name: "cancelled", route: pendingRoute, recovery: "cancelled", ready: "That checkout expired before payment." },
  { name: "network-exhausted", route: pendingRoute, recovery: "network-exhausted", ready: "We’re confirming your payment." },
  { name: "pending-with-receipt", route: pendingRoute, recovery: "deferred", ready: "We’re confirming your payment." },
  { name: "activated-stored-referrer", route: "/plans?role=job_seeker&payment=pending", recovery: "activated", storedRole: "referrer", ready: "Your pass is active." },
  { name: "pack-no-recovery", route: pendingRoute, pack: true, ready: "We’re confirming your payment." },
  { name: "rollback-active", route: "/plans", rollback: true, active: true, ready: rollbackHeading },
  { name: "cancellation-confirm", route: "/plans", rollback: true, active: true, cancel: "confirm", ready: rollbackHeading },
  { name: "cancellation-success", route: "/plans", rollback: true, active: true, cancel: "success", ready: rollbackHeading },
  { name: "cancellation-failure", route: "/plans", rollback: true, active: true, cancel: "failure", ready: rollbackHeading },
  { name: "legacy-referrer", route: "/plans?role=referrer", rollback: true, active: true, verified: true, ready: "Referrers never pay on skipwait.me." },
  { name: "auth-loading", route: "/plans", rollback: true, hold: "auth" },
  { name: "account-loading", route: "/plans", rollback: true, hold: "account", ready: rollbackHeading },
  { name: "catalog-error", route: "/plans", rollback: true, catalogFailure: "http", ready: rollbackHeading },
  { name: "catalog-offline", route: "/plans", rollback: true, catalogFailure: "network", ready: rollbackHeading },
];
export const baselineSummary = { plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: 3, purchasedCreditsRemaining: 0, totalAvailable: 3, subscriptionStatus: null, subscriptionCurrentTermEnd: null };
const cycle = { key: "2026-10", startsAt: "2026-10-01T00:00:00.000Z", endsAt: "2026-11-01T00:00:00.000Z", granted: 3, used: 0 };
const freeLedger = creditsLedgerSchema.parse({ balance: 3, buckets: { cycle: 3, carriedOver: 0, trial: 0, welcome: 0, purchased: 0, promo: 0 }, creditsPerMonth: 3, carryover: 0, cycle, planCreditsRemaining: 3, nextExpiry: null, planCreditsExpiringSoon: null, welcome: { granted: false, credits: 0, remaining: 0 } });
export const freeSummary = creditSummarySchema.parse({ ...baselineSummary, ledger: freeLedger, slots: openAskSlotsSchema.parse({ plan: "free", planLabel: "Free", open: 0, cap: 3, full: false, nextPlan: null }) });
// Matches plans.kit.test.tsx's Start fixture, including dates, ledger and slots.
export const activeSummary = creditSummarySchema.parse({
  plan: "start", monthlyAllowance: 10, monthlyCreditsRemaining: 7, purchasedCreditsRemaining: 2, totalAvailable: 9,
  subscriptionStatus: "active", subscriptionCurrentTermEnd: "2026-11-06T00:00:00.000Z",
  slots: openAskSlotsSchema.parse({ plan: "start", planLabel: "Start", open: 2, cap: 8, full: false, nextPlan: null }),
  ledger: creditsLedgerSchema.parse({ ...freeLedger, balance: 9, buckets: { cycle: 7, carriedOver: 0, trial: 0, welcome: 0, purchased: 2, promo: 0 }, creditsPerMonth: 10, carryover: 1, cycle: { key: "2026-10", startsAt: "2026-10-06T00:00:00.000Z", endsAt: "2026-11-06T00:00:00.000Z", granted: 10, used: 3 }, planCreditsRemaining: 7, nextExpiry: { credits: 7, expiresAt: "2026-12-06T00:00:00.000Z" } }),
});
assert.ok(activeSummary.ledger && activeSummary.slots && freeSummary.ledger && freeSummary.slots);
const catalog = planCatalogResponse({ region: "INTL", available: () => false, usdRecurringConfirmed: false, sessionsStaffed: false, indiaGstRegistered: false });
const offer = bandedOfferResponseSchema.parse({ onSale: false });
export function checkoutReceipt(sample) {
  return sample.recovery || sample.pack ? { hostedPageId: "hp-synthetic-plans", role: sample.storedRole ?? "job_seeker", kind: sample.pack ? "pack" : "plan" } : null;
}
function gate() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}
export function fixtureController() {
  const gates = { auth: gate(), account: gate(), recovery: gate() };
  return { calls: [], unmatched: [], holds: [], catalogHealthy: false, gates, releaseAll() { Object.values(gates).forEach(item => item.release()); } };
}
export async function apiFixture(request, sample, phase, controller) {
  const url = new URL(request.url()), method = request.method(), endpoint = url.pathname;
  const call = { method, path: endpoint };
  controller.calls.push(call);
  const ok = body => { call.status = 200; return { status: 200, body }; };
  const abort = () => { call.expectedFailure = "synthetic-network"; return { abort: "failed" }; };
  const hold = async name => { controller.holds.push(name); await controller.gates[name].promise; };
  const account = { id: 79, openId: "synthetic-plans", name: "Synthetic Seeker", email: sample.verified ? "employee@synthetic.example" : "seeker@synthetic.example", role: "user", loginMethod: "fixture" };
  const summary = sample.active ? activeSummary : phase === "before" ? baselineSummary : freeSummary;
  if (method === "GET" && endpoint.startsWith("/api/trpc/")) {
    const names = endpoint.slice("/api/trpc/".length).split(",");
    if (names.every(name => ["auth.me", "profile.mine", "profile.level"].includes(name))) {
      if (sample.hold === "auth" && names.includes("auth.me")) await hold("auth");
      const values = names.map(name => ({ result: { data: { json: name === "auth.me" ? account : null } } }));
      return ok(url.searchParams.has("batch") ? values : values[0]);
    }
  } else if (method === "GET") {
    if (endpoint === "/api/credits/summary" && sample.hold === "account") await hold("account");
    if (endpoint === "/api/plans/catalog" && sample.catalogFailure && !controller.catalogHealthy) {
      if (sample.catalogFailure === "network") return abort();
      call.status = 503; call.expectedFailure = "synthetic-catalog-outage";
      return { status: 503, body: { error: "Synthetic billing outage" } };
    }
    const bodies = {
      "/api/dev-auth/session": { signedIn: true, account }, "/api/plans/catalog": catalog,
      "/api/chargebee/banded/offer": offer, "/api/credits/summary": { summary },
      "/api/company-referrals/access": referrerAccessResponseSchema.parse({ verifiedCompanyAccess: Boolean(sample.verified), workEmailDomain: sample.verified ? "synthetic.example" : null, companyName: sample.verified ? "Synthetic Company" : null, companyInitials: sample.verified ? "SC" : null }),
      "/api/company-referrals/mine": { requests: [] }, "/api/notifications": { notifications: [] },
      "/api/account/preferences": { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } }, "/api/work-items": { items: [] },
    };
    if (Object.hasOwn(bodies, endpoint)) return ok(bodies[endpoint]);
  } else if (method === "POST") {
    if (["/api/account/signup-language", "/api/csp-report"].includes(endpoint)) { call.status = 204; return { status: 204, body: null }; }
    if (endpoint === "/api/chargebee/subscription-recovery" && sample.recovery) {
      const stored = checkoutReceipt(sample);
      call.body = request.postDataJSON();
      assert.deepEqual(call.body, { hostedPageId: stored.hostedPageId, role: stored.role }, "recovery must use the stored checkout and role");
      if (sample.recovery === "network-exhausted") return abort();
      if (sample.recovery === "deferred") await hold("recovery");
      return ok({ status: sample.recovery === "deferred" ? "pending" : sample.recovery, ...(sample.recovery === "activated" ? { summary: { subscriptionCurrentTermEnd: activeSummary.subscriptionCurrentTermEnd } } : {}) });
    }
    if (endpoint === "/api/chargebee/subscription-cancel" && ["success", "failure"].includes(sample.cancel)) {
      call.body = request.postDataJSON();
      assert.deepEqual(call.body, { role: "job_seeker" });
      if (sample.cancel === "failure") return abort();
      return ok({ currentTermEnd: activeSummary.subscriptionCurrentTermEnd });
    }
  }
  controller.unmatched.push(`${method} ${endpoint}`);
  call.status = 501;
  return { status: 501, body: { error: "Missing local capture fixture" } };
}

const require = createRequire(import.meta.url);
const fontCache = new Map();
export async function localFontFixture(url) {
  const match = decodeURIComponent(url.pathname).match(/\/(\@fontsource\/(?:instrument-sans|jetbrains-mono|ibm-plex-mono|noto-sans-devanagari))\/files\/([a-z0-9-]+\.woff2?)$/);
  if (!match || !url.pathname.startsWith("/@fs/")) return null;
  const [, packageName, file] = match, source = `${packageName}/files/${file}`;
  if (!fontCache.has(source)) {
    const packageFile = require.resolve(`${packageName}/package.json`);
    const allowedRoot = await realpath(path.dirname(packageFile));
    const resolvedFile = await realpath(require.resolve(source));
    assert.ok(resolvedFile.startsWith(`${allowedRoot}${path.sep}files${path.sep}`), "font fixture escaped its installed package");
    const body = await readFile(resolvedFile), metadata = JSON.parse(await readFile(packageFile, "utf8"));
    fontCache.set(source, { body, contentType: file.endsWith("woff2") ? "font/woff2" : "font/woff", source, version: metadata.version, sha256: createHash("sha256").update(body).digest("hex") });
  }
  return fontCache.get(source);
}

export function safeMessage(text) {
  return String(text).replace(/https?:\/\/[^\s)]+/g, value => {
    try { const url = new URL(value); return `${url.origin}${safePath(url)}`; } catch { return "[url]"; }
  }).replace(/\/(?:Users|private|var)\/[^\s:]+/g, "[local-path]").slice(0, 220);
}
export function safePath(url) {
  return url.pathname.startsWith("/@fs/") ? `/@fs/<installed>/${path.basename(url.pathname)}` : url.pathname;
}
export function addDiagnostic(result, item) {
  const key = JSON.stringify(item), previous = result.diagnostics.find(row => row.key === key);
  if (previous) previous.count += 1;
  else result.diagnostics.push({ key, ...item, count: 1 });
}
export function consoleDiagnostic(message) {
  if (!["error", "warning"].includes(message.type())) return null;
  const text = message.text();
  if (text.includes("[auth] VITE_WORKOS_CLIENT_ID is not set")) return { kind: "local-auth-fallback", expected: true };
  if (text.includes("Permissions policy violation: unload is not allowed")) return { kind: "dev-unload-policy", expected: true };
  // Resource failures are classified from their method/path/status, not hidden.
  if (text.startsWith("Failed to load resource:")) return { kind: "resource-console", classifiedByNetwork: true };
  return { kind: `console-${message.type()}`, expected: false, text: safeMessage(text) };
}
