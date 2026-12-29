# STORE-sdk-inventory: the store checklist's own pass condition requires an SDK inventory, a deletion answer and an encryption answer, and none exists

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-50001.md) · `agent/queue/store-sdk-inventory` · no dependencies. Implementation needs a separate assignment.

**Human:** Before a store submission the owner has to answer Play's Data safety and Apple's App Privacy questions about every SDK and data type. The checklist he made the rule (`docs/STORE-COMPLIANCE.md` §4) says the pass condition is that "an SDK inventory exists … deletion and encryption are answered; the policy matches both declarations" — and no inventory exists, while the live bundle configures Mixpanel and Google One Tap and the live `/privacy` page names only Microsoft Clarity.

## Evidence (30 Dec 2026, origin/main `d2e2e871c7`; live reads 29 Dec 2026 20:46 UTC; code read)

- `docs/STORE-COMPLIANCE.md:43-50` §4: "Play Data safety and Apple App Privacy must name every data type and every SDK, and must match the privacy policy. **Pass condition:** an SDK inventory exists (every dependency that collects, transmits or stores anything: analytics, crash reporting, push, payments, maps) and each is declared; deletion and encryption are answered; the policy matches both declarations word for word where it makes a claim."
- `git grep -il "sdk inventory" -- docs scripts client server` matches `docs/STORE-COMPLIANCE.md` only (the pass condition itself). No document answers the deletion and encryption questions. `QUALITY-unmeasured-lines` (D-1237, row 1545, done) recorded the data safety answers as not filled (Play listing form not filled) and wrote no inventory.
- The browser's whole third-party set is the enforced CSP, `functions/_middleware.ts:244-261` (set at `:489`): `script-src` allows `https://cdn.usefathom.com`, `https://static.cloudflareinsights.com`, `https://accounts.google.com/gsi/`, `CLARITY_HOSTS` (`https://*.clarity.ms https://c.bing.com`, `:236`) and `MIXPANEL_SCRIPT_HOSTS` (`https://cdn.mxpnl.com`, `:242`); `connect-src` adds `https://api.workos.com`, `https://*.chargebee.com`, `https://api.razorpay.com`, `https://o4511355895676928.ingest.de.sentry.io`, `https://cloudflareinsights.com`, `MIXPANEL_CONNECT_HOSTS` (`https://api-js.mixpanel.com https://api.mixpanel.com`, `:243`); `frame-src` adds `https://*.razorpay.com`.
- Loaders: `client/src/main.tsx:57,63` Cloudflare Insights beacon; `client/src/components/auth/DeviceAutoPrompt.tsx:19,166` Google One Tap; `client/src/lib/mixpanel.ts:32,145-146` Mixpanel; `client/src/pages/goal/employer-billing/employerBillingData.ts:144` Razorpay checkout; `client/src/lib/clarity.ts:1` `@microsoft/clarity`; `client/src/lib/sentry.ts:215-221` `@sentry/react` to the `VITE_SENTRY_DSN` host. `https://cdn.usefathom.com` is in the CSP with no loader in `client/src` (`git grep -n "usefathom\|fathom"` matches the CSP only).
- Live, 29 Dec 2026 20:46 UTC: `GET https://skipwait.me/` 200; bundle `/assets/index-CXh8-txd.js` `VITE_GIT_COMMIT_SHA` `34cca4dc2295a17091987afc499283e71cc8847b`; `/api/health` `commitSha` `508e36cb775b568aa1f4b8fca5e9971ddfae661c`. The bundle's build config: `VITE_MIXPANEL_TOKEN` (32 chars), `VITE_GOOGLE_ONE_TAP_CLIENT_ID` (70 chars), `VITE_SENTRY_DSN`, `VITE_WORKOS_CLIENT_ID`, `VITE_WEB_PUSH_ENABLED:"true"`; `VITE_CLARITY_PROJECT_ID` `""`; `VITE_ANALYTICS_ENDPOINT` and `VITE_ANALYTICS_WEBSITE_ID` `""`.
- Live `GET https://skipwait.me/privacy` 200, 41,854 bytes: "Microsoft Clarity" ×2, "Mixpanel" 0, "Google" 0, "Umami" 0. Source: `client/src/pages/TrustPrivacy.tsx:58,69` names Clarity only; `client/src/components/CookieConsent.tsx:213` reads `isClarityConfigured() && isMixpanelConfigured() && isUmamiConfigured()` for the analytics choice; `client/src/lib/mixpanel.ts:145` loads the script once granted.
- Rows: `ANALYTICS-mixpanel-live` done (D-962, token added); `ANALYTICS-clarity-live` owner (D-1034, project id not set); `ANALYTICS-umami-release` owner (D-4702); `PRIVACY-azure-processor` done (D-527).
- Not covered (30 Dec 2026): rows, decisions and open pull requests searched for `SDK inventory`, `data safety`, `data declaration`, `mixpanel`, `clarity`, `one tap`; no row names an inventory, the two declaration answers or this mismatch.

## What to build (`owns`)

`docs/STORE-DATA-SAFETY.md` (new), `docs/STORE-COMPLIANCE.md`, `scripts/storeDataSafety.test.ts`, this packet and its row file.

- **`docs/STORE-DATA-SAFETY.md`** — the inventory, built from the enforced CSP host list (`functions/_middleware.ts:236-261`) plus the server-side processors `/privacy` names (WorkOS, ZeptoMail, Microsoft Azure and Azure OpenAI, Wikipedia/Wikidata, Chargebee, Razorpay, PayPal, Cloudflare, Sentry). One line per dependency: product; origin host(s); where it loads or is called (file:line); the environment/repository variable that configures it and the file that reads it; whether the live build configured it on the date read (name the date, the bundle path and its `VITE_GIT_COMMIT_SHA`); whether it is consent-gated; what data it receives; where `/privacy` names it (section and line, or "not named"). Include every CSP host, with `cdn.usefathom.com` recorded as "allowed by the CSP, no loader found". Answer the two declaration questions: deletion (self-serve flow is `PRIVACY-self-serve-account-deletion`, owner-held) and encryption (in transit and at rest, naming the facts it rests on). Record the live-vs-policy findings as they are: Mixpanel configured live and not named on `/privacy`; Google One Tap configured and not named; Clarity named and not configured; Umami loader present and not configured.
- **`docs/STORE-COMPLIANCE.md` §4** — point at `docs/STORE-DATA-SAFETY.md` as the inventory; add a Status line saying what §4 meets now and what stays with the owner (the Privacy wording that names Mixpanel and Google One Tap is legal text, D-434 (3)).
- **Red-first `scripts/storeDataSafety.test.ts`** — parse `functions/_middleware.ts` for every host literal in `CSP_POLICY` (the four dynamic directives and the `CLARITY_HOSTS` / `MIXPANEL_*` constants) and every external script `src` the client loaders set (`client/src/main.tsx`, `client/src/components/auth/DeviceAutoPrompt.tsx`, `client/src/lib/mixpanel.ts`, `client/src/pages/goal/employer-billing/employerBillingData.ts`), normalise each to a host (`*.clarity.ms` → `clarity.ms`), and assert `docs/STORE-DATA-SAFETY.md` names every one; assert it names the configuring variables (`VITE_MIXPANEL_TOKEN`, `VITE_CLARITY_PROJECT_ID`, `VITE_ANALYTICS_ENDPOINT`, `VITE_ANALYTICS_WEBSITE_ID`, `VITE_GOOGLE_ONE_TAP_CLIENT_ID`, `VITE_SENTRY_DSN`, `VITE_WORKOS_CLIENT_ID`, `VITE_WEB_PUSH_ENABLED`) and answers deletion and encryption; assert a host not in the parsed list is not in the inventory (so the check is proved live). Fails before the file exists, passes after.

## Not in scope

No edit to `client/src/pages/TrustPrivacy.tsx` or any other legal text (owner-reserved, D-434 (3)); no change to any loader, consent code, CSP host, environment key, switch, route, API, schema, migration, dependency, price, money, login rule, identity, rank order or stored row.

## Acceptance

- Red-first test fails before and passes after; `pnpm check` and the docs gate pass; required CI green on the exact head (D-082).
- The inventory covers every host the CSP allows and every external script the client loaders set; `/privacy` naming status is checked line by line against `client/src/pages/TrustPrivacy.tsx`; the live values in the "configured on live" column carry the date, bundle path and commit sha they were read from.

## Sources

- Code on origin/main `d2e2e871c7`: `functions/_middleware.ts:236-261,489`; `client/src/main.tsx:57,63`; `client/src/components/auth/DeviceAutoPrompt.tsx:19,166`; `client/src/lib/mixpanel.ts:32,145-146`; `client/src/lib/clarity.ts:1`; `client/src/lib/sentry.ts:215-221`; `client/src/pages/goal/employer-billing/employerBillingData.ts:144`; `client/src/components/CookieConsent.tsx:213`; `client/src/pages/TrustPrivacy.tsx:58,69`; `docs/STORE-COMPLIANCE.md:43-50`.
- Live reads 29 Dec 2026 20:46 UTC: `/`, `/assets/index-CXh8-txd.js`, `/privacy`, `/api/health`.
- Decisions: D-50001, D-153, D-437, D-434, D-200, D-085, D-515, D-1237, D-962, D-1034, D-4702, D-527.

## Status

- STORE-sdk-inventory: in progress — DeepSeek V4.1 Flash · cab1 — 2026-12-30 — branch agent/queue/store-sdk-inventory.
