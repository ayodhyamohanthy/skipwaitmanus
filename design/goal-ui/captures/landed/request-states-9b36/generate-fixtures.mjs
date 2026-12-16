import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const template = {
  signedIn: { id: 4101, name: "State Fixture", email: "seeker@example.test", role: "user" },
  localStorage: { "skipwait:cookie-consent": "essential", skipwait_passkey_offer_seen: "1", "sw:language-consent": "1" },
  routes: [
    { path: "/api/notifications", body: { notifications: [], unreadCount: 0 } },
    { path: "/api/credits/summary", body: { summary: { totalAvailable: 3 } } },
    { path: "/api/company-referrals/access", body: { verifiedCompanyAccess: false } },
    { path: "/api/account/preferences", body: { preferences: { timeZone: "UTC", dateFormat: "dmy" } } },
    { method: "POST", path: "/api/account/signup-language", body: { ok: true } },
  ],
};
const states = {
  loading: { delayMs: 20_000, body: { requests: [] }, actions: [{ waitFor: '[data-skipwait-loading="true"]' }] },
  slow: { delayMs: 30_000, body: { requests: [] }, actions: [{ wait: 16_000 }, { waitFor: '[data-skipwait-loading-slow="true"]' }] },
  error: { status: 503, body: { error: "We could not load your referral requests" }, actions: [{ waitFor: '[data-skipwait-error="true"]' }] },
  offline: { abort: true, actions: [{ waitFor: '[data-skipwait-error="true"]' }] },
  empty: { body: { requests: [] }, actions: [{ waitFor: 'text=No hires to thank yet.' }] },
};
for (const [state, { actions, ...route }] of Object.entries(states)) {
  const fixture = { ...template, routes: [...template.routes, { path: "/api/company-referrals/mine", ...route }], actions };
  const file = path.join(here, `landed__${state}.json`);
  await writeFile(file, `${JSON.stringify(fixture, null, 2)}\n`);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), fixture);
  console.log(`Verified fixture: ${file}`);
}
