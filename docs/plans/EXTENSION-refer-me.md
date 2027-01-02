# Packet EXTENSION-refer-me: minimal MV3 "Refer me on SkipWait" browser extension (D-426, D-427, D-428, D-475)

> Read `docs/BRIEF.md`, `docs/PSYCHOLOGY.md` and `docs/DECISIONS.md` (D-031, D-426, D-427, D-428, D-475) first. Approved to build in full up to a store-ready `.zip` artifact (D-427, D-428); paying the Chrome Web Store one-time $5 developer registration fee and clicking Publish stays a single founder-reserved push step (`EXTENSION-store-publish`, `owner`).

## 1. Human moment & 10/10 precheck (D-437, D-442, D-454)

- **Human:**
  1. **Who and when:** a job seeker reading an open role on LinkedIn, Greenhouse, Lever, Ashby, Workday or a company's careers page who thinks *"I want a warm referral for this exact posting before I cold-apply."*
  2. **Want, fear, expect:** wants one click to open SkipWait with that posting already filled in; fears creepy browser extensions that read browsing history, LinkedIn cookies, DOM messages or personal data; expects zero background tracking and transparent minimal permissions.
  3. **Principle:** effort reduction (Fogg B = MAP) + endowed progress (Nunes & Drèze 2006) — clicking the toolbar action carries the exact job URL straight into SkipWait's prefilled request flow (`/ask?jobUrl=...` / `/start?jobUrl=...`), cutting copy-paste friction to zero.
  4. **Would they thank us?** Yes: `permissions: ["activeTab"]` only, zero `host_permissions`, zero content scripts running on page load, zero background history reads, zero analytics or network calls from the extension itself.
- **10/10 precheck:** Manifest V3 compliant for Chrome, Edge and Brave (plus Firefox `browser_specific_settings` build target); keyboard shortcut (`Alt+Shift+R`) and accessible popup fallback when the active tab is not an `https:` job page (e.g., `chrome://`, local file, or blank tab — opens `https://skipwait.me/explore` cleanly with a plain explanation); crisp Goal UI popup (`#ffffff` surface, `#0a0a0a` ink, Instrument Sans / system sans, single black commit button, 0 bytes of external scripts so MV3 CSP `script-src 'self'; object-src 'self'` is strictly satisfied).

## 2. Architecture & security boundaries

1. **Zero-collection guarantee:**
   - `manifest.json` requests **only** `"permissions": ["activeTab"]` — no `"tabs"`, no `"storage"` sync of URLs, no `"cookies"`, no `"webRequest"`, no `<all_urls>`, and no always-on `content_scripts`.
   - Nothing runs until the user explicitly clicks the SkipWait toolbar icon or presses the keyboard command.
2. **URL handoff & SkipWait receiver (`EXTENSION-handoff`):**
   - `shared/extensionHandoff.ts` validates incoming `?jobUrl=` on `/start` and `/ask`: `https:` only, max 2,048 chars, credentials stripped, `utm_*` / tracking query tokens preserved or normalized through `normalizeTargetRoleUrl`, rejecting `javascript:`, `data:`, private/loopback hosts and SkipWait's own URLs.
   - `GoalStart.tsx` uses the validated query as a fresh `/start` prefill only when there is no saved referral draft. The existing `/ask` prefill reader accepts the same validated query only when no saved session prefill exists. Both paths keep the existing `/api/job-link/preview` company and role resolution, and `/start` continues to carry the selected link across sign-in.
3. **Popup & packaging (`EXTENSION-mv3-package`):**
   - Lives in `extension/` (`manifest.json`, `popup.html`, `popup.css`, `popup.ts` compiled to deterministic self-contained `dist/extension/` and zipped reproducibly by `scripts/build-extension.mjs` using already-installed `esbuild` + `fflate` — zero new npm dependencies).
   - Popup reads `chrome.tabs.query({ active: true, currentWindow: true })` inside the user-gesture popup open:
     - Valid `https:` URL (non-SkipWait): displays the hostname and path preview, privacy line (*"Reads only this tab's URL when you click. Nothing is stored or tracked."*), and one primary black commit `Request a referral on SkipWait ->` opening `https://skipwait.me/start?jobUrl=<encoded>&src=ext` in a new tab.
     - Non-web or SkipWait tab: displays *"Open any job posting on a company careers site or job board, then click Refer me."* with secondary link `Search companies on SkipWait`.

### EXTENSION-handoff receiver: 10/10 precheck and downstream contract design

Receiver implementation uses the existing Goal screens and preview service. Extension packaging, store-kit acceptance and publication remain separate rows.

- **Human (L6):** a seeker arriving from a job posting wants that exact link ready, fears losing a saved request or an unexplained failure, and expects to review before sending. Effort reduction (Fogg B = MAP) and endowed progress (Nunes & Drèze 2006; [shared playbook](../PSYCHOLOGY.md)) mean preserving real work and prefilling known facts. They would thank us for avoiding repeat entry without sending or spending automatically.
- **10/10 precheck:** first-time and returning seekers, signed in or signed out, reach an editable request with their chosen link intact and a real company/role preview as soon as the existing resolver succeeds. Empty, invalid, loading, failed and offline states explain the next action without inventing facts. Prove keyboard-only use, accessible names, screen-reader status/error announcements and retry focus at 320, 390 and 1280 px, in every supported language, including long links and slow connections from any country.
- **Exports:** `readExtensionJobUrl(search: string): string | null` and `extensionJobUrlSchema` in `shared/extensionHandoff.ts`. The packager may validate the active tab with the same schema. Missing, empty, duplicate or disallowed query values return `null`; credentials are stripped before a link is returned. `readAskPrefill(storage?, now?, search?)` returns a validated ephemeral `/ask` prefill only after the existing saved-session path; it does not persist the extension input.
- **URL boundary:** accept only absolute public HTTPS job URLs, at most 2,048 characters; strip username/password before the value is returned, persisted or passed to preview. Reject private, loopback, link-local and local/internal hosts, and SkipWait's own hosts/subdomains, checking the parsed canonical hostname including IPv4/IPv6 and alternate loopback forms. Reuse the existing `normalizeTargetRoleUrl` behavior without changing its query/canonicalization rules, then recheck the emitted URL's scheme, host and length. This receiver does not replace the preview service's existing DNS/redirect protections.
- **Saved work wins:** a saved referral draft on `/start`, or a saved session prefill on `/ask`, takes precedence over `jobUrl`. Only a fresh entry without that saved work consumes the extension query; do not overwrite a restored or edited request on rerender.
- **Immediate preview and recovery:** `/start` starts a fresh incoming link's existing preview without the typing debounce, checks the response with the existing schema, and displays its company and role only for the matching URL. The request has an eight-second deadline; failure preserves the editable link and the existing retry. Direct `/ask` uses the existing shared preview/cache after automatic prefill, with no paste, blur or confirmation step.
- **Sign-in and privacy:** preserve the selected link and higher-priority saved work through the existing signed-out `/start` → sign-in → `/ask` handoff; authentication, review and charging gates stay unchanged. No sensitive analytics, logs or breadcrumbs: no raw URL, query/fragment, credentials, company/role text, identity or auth/session material. Any handoff measurement uses consented field-free outcome counts only; the extension itself still collects nothing.

**Decision reconciliation:** checked through D-478; D-477's shell/composer presentation and D-478's private scoring do not alter this receiver. No layout, login, money, provider setting, migration or spending change. D-370 required CI remains the landing gate. Source implementation and focused/browser evidence do not certify the separate unpacked-extension/store acceptance.

## 3. Four file-owned rows

1. **`EXTENSION-handoff` (Tier 2, `todo`, dependsOn: `[]`)**
   - Owns: `shared/extensionHandoff.ts`, `shared/extensionHandoff.test.ts`, `client/src/pages/goal/start/GoalStart.tsx`, `client/src/pages/goal/start/goalStart.prefill.test.tsx`, `client/src/pages/startGoal.test.tsx`, `client/src/lib/askPrefill.ts`, `client/src/lib/askPrefill.test.ts`, `client/src/pages/ask.startHandoff.test.tsx`, the affected entry/review docs, this packet and `docs/plans/assignments.json` (D-370). The existing start tests now use the preview service's actual `fresh`/omitted-domain contract, not the obsolete `ok`/null fixture.
   - Delivers validated `?jobUrl=` prefill into `/start` (and carries through sign-in into `/ask`), with red-first unit and component tests.
2. **`EXTENSION-mv3-package` (Tier 2, `todo`, dependsOn: `["EXTENSION-handoff"]`)**
   - Owns: `extension/**`, `scripts/build-extension.mjs`, `scripts/buildExtension.test.ts`, `scripts/extensionPopup.test.ts`, `docs/plans/EXTENSION-refer-me.md`, `docs/plans/assignments.json`.
   - Delivers the complete Manifest V3 extension, deterministic `.zip` builder (`dist/skipwait-refer-me-mv3.zip`), manifest permission pin tests (fails if any permission beyond `activeTab` or any `host_permissions` / remote script appears), and Playwright/JSDOM popup tests.
3. **`EXTENSION-refer-me` (retained parent -> Tier 2 QA & store-kit row, `todo`, dependsOn: `["EXTENSION-handoff", "EXTENSION-mv3-package"]`)**
   - Owns: `design/goal-ui/captures/extension-refer-me/**`, `docs/plans/ROADMAP-versions.md`, `docs/plans/EXTENSION-refer-me.md`, `docs/plans/assignments.json`.
   - Exercises Chromium with the unpacked extension loaded end-to-end (`job posting -> Refer me popup -> /start?jobUrl=... -> resolved company & role`), captures store-ready screenshots (1280x800 promo + popup captures), and writes the exact Chrome Web Store listing text + single-step founder upload checklist.
4. **`EXTENSION-store-publish` (Tier 3, `owner`, dependsOn: `["EXTENSION-refer-me"]`)**
   - Owns: `docs/plans/EXTENSION-refer-me.md`, `docs/plans/assignments.json`.
   - Parked at `owner` per D-031 / D-428: Chrome Web Store charges a $5 USD one-time developer registration fee (source: `https://developer.chrome.com/docs/webstore/register`, checked 2026-12-05) and publishing is in the company's name. Once `EXTENSION-refer-me` lands the verified `.zip` and captures, the founder pays $5 and uploads the zip.

## MV3 package implementation contract (December 11, 2026)

**Read receipt:** `ZCode GPT-6.1 Sol · e98c`, official takeover `98a90918c`; main `aad762a7fb`, instructions and decisions through D-513 checked. The inherited `714cb9d47` checkpoint documents claims only, with no implementation or PR. D-487 keeps the extension last in queue order; D-509 governs the picker's computed priority and eligible takeover. D-497 removes release waits, while required CI, the current red-release landing hold and founder-only store publication remain.

**10/10 target (L6):** a seeker reading a posting sees the exact sanitized host/path and can open an editable request in one click or by keyboard, with no page-content read, storage, telemetry or startup network request. Missing/unsupported URLs and browser failures explain recovery; duplicate clicks create no duplicate tabs. White Goal surfaces, system sans, one black commit, wrapping long links, visible ink focus and announced loading/error/success states must work at 320/390/1280 and browser text zoom. The extension does not resolve an employer, send a referral or spend anything; the existing receiver keeps saved work and sign-in intact. Popup locales follow the browser for English, Spanish and Brazilian Portuguese, with English fallback.

**Build contract:** `buildExtension({ sourceDir?, distDir?, target? } = {})` returns `{ extensionDir, zipPath }`; `createExtensionZip(files)` takes a filename-to-`Uint8Array` map. Chromium outputs `dist/extension/` and `dist/skipwait-refer-me-mv3.zip`; `--target firefox` outputs `dist/extension-firefox/` and `dist/skipwait-refer-me-mv3-firefox.zip`. Both carry only local manifest/popup/icon assets; `extension/popupEntry.ts` compiles to the self-contained `popup.js` loaded by `popup.html`. Entry order, compression and local-calendar ZIP metadata are fixed across timezones. Validation and bundling precede replacing generated output; importing the builder has no side effects. `scripts/buildExtension.test.ts` retains ZIP-builder regressions; dedicated `scripts/extensionPopup.test.ts` covers popup DOM regressions without removing existing tests. Run `node scripts/build-extension.mjs` after `pnpm build`, which recreates `dist`.

**Browser contract:** [`activeTab`](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) grants the invoked tab's URL and [`_execute_action`](https://developer.chrome.com/docs/extensions/reference/api/commands) invokes the popup without a worker. Firefox's [`browser_specific_settings`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/browser_specific_settings) target declares its stable ID, minimum Firefox 140 and `data_collection_permissions.required: ["none"]` (official docs read December 11, 2026). No extra browser permission or dependency is introduced.

**Acceptance boundary:** this row proves emitted package permissions, URL handoff, popup behavior and reproducibility. Unpacked Chromium through the live receiver, store screenshots/listing and founder upload remain the separate QA/store rows. Test, browser and CI outcomes are recorded below only after running them.

## Status

- EXTENSION-mv3-package: in progress — DeepSeek V4.1 Flash · 4d7b — 2026-12-16 — [PR #2648](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2648) commits `87b5cdca3`, `5628a961f`, `fff3a85cb`: `extension/` MV3 popup (activeTab-only manifest, sanitized host/path preview, one black commit to `https://skipwait.me/start?jobUrl=…&src=ext`, fallback to company search, retry/error states, en/es/pt-BR copy) and deterministic `scripts/build-extension.mjs` for Chromium and Firefox targets. 59 focused tests, 108 with scope/queue suites, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; ZIP SHA-256 identical across three timezones; local Chromium renders verified at 320/360/390 and 150% text with no overflow, focused 44px commit; unpacked package loads in Chromium; manifest description held inside Chrome's 132-character limit; CodeQL's HTML-regexp alert fixed by an exact tag scan. Unpacked Chromium through the live receiver, store captures/listing and founder upload remain with `EXTENSION-refer-me` / `EXTENSION-store-publish`; exact PR CI pending.
- EXTENSION-mv3-package: in progress — GPT-6.1 Sol · ecd3 — takeover 2026-12-12 — main `f8d59f2608` integrated by `4275c5cf26`; dedicated popup DOM-test ownership and entry bundle contract added; runtime, tests, browser and CI still unverified.
- EXTENSION-mv3-package: historical contribution — ZCode GPT-6.1 Sol · e98c — 2026-12-11 — package acceptance contract recorded at `6f802801b9`; runtime, tests, browser and CI unverified.
- Packet written and split into `EXTENSION-handoff`, `EXTENSION-mv3-package`, `EXTENSION-refer-me` (QA + store kit) and `EXTENSION-store-publish` (`owner` fee/upload step) (D-475) — Claude Code — 2026-12-05.
- EXTENSION-handoff: in progress — Codex GPT-6 · fc68 — takeover 2026-12-06 — branch `agent/queue/extension-handoff`, HEAD `1432ad5b5` (`main` `5b99fa4c7` integrated); inherited outcome is documentation-only scope for direct `/ask?jobUrl=`, with no runtime implementation delivered. This step updates the packet and this task's decision-sync stamp only; implementation, tests and live acceptance remain unverified.
- EXTENSION-handoff: in progress — GPT-6.1 Sol · dbca — 2026-12-06 — takeover preserves the documentation-only carrier; main `92e826703` integrated at `7c5d62989`; sanitized URL admission and existing-flow prefill implemented, focused/browser/required-CI/live evidence pending.
- EXTENSION-handoff: done — 422e9263c — DeepSeek V4.1 Flash 1214 · f2bd — 2026-12-23 — verification re-sync (D-986): PR #2264 merged as 422e9263c (head 94be709b1, merge CI green: typecheck, unit shards 1-3, production build, release-gate, deploy, CodeQL). On main `shared/extensionHandoff.ts` exports `extensionJobUrlSchema` and `readExtensionJobUrl` (https only, max 2,048 chars, credentials stripped, private/loopback/SkipWait hosts refused, tracking normalized via `normalizeTargetRoleUrl`), and the `/start` and `/ask` prefill paths consume it only when no saved draft/prefill exists. Focused `shared/extensionHandoff.test.ts`, `client/src/pages/goal/start/goalStart.prefill.test.tsx`, `client/src/pages/startGoal.test.tsx`, `client/src/lib/askPrefill.test.ts` and `client/src/pages/ask.startHandoff.test.tsx` pass 121/121. Live: `/ask?jobUrl=<Greenhouse Verkada link>` prefills the link and resolves Verkada; the same link with credentials is prefilled with credentials stripped; `javascript:alert(1)` is refused (no prefill); `/start?jobUrl=<link>` prefills and shows "Company identified: Verkada · Product Designer". Packaging/store acceptance stays with `EXTENSION-mv3-package` and `EXTENSION-refer-me`.
- EXTENSION rows: todo — Claude Code (cloud session) — 2026-12-17 — D-542 amends D-487: EXTENSION-handoff, EXTENSION-mv3-package and EXTENSION-refer-me build now (D-428: build first, pay at push); EXTENSION-store-publish stays owner for the $5 Chrome Web Store fee and the submission.
- EXTENSION-refer-me: done — Claude Sonnet 4.5 · b607 — 2026-12-17 — branch agent/queue/extension-refer-me; real unpacked Chromium run, popup job/fallback captures, live `/start` receiver and store kit (§4).
- EXTENSION-refer-me: historical carrier — DeepSeek v4.1 Flash · 6f7a — 2026-12-17 — branch agent/queue/extension-refer-me at main `ad6ad79c0`; read `docs/BRIEF.md`, `docs/PSYCHOLOGY.md`, decisions through D-545, this packet, and the dependency runtime already on main (`extension/`, `scripts/build-extension.mjs`, `shared/extensionHandoff.ts`, `client/src/lib/askPrefill.ts`; the two child rows are still `todo`). Plan: build the package, load it unpacked in Chromium, exercise a real public job posting → popup → live `/start?jobUrl=…&src=ext` resolution, capture popup and receiver screenshots at 1280/390 into `design/goal-ui/captures/extension-refer-me/`, and write the exact store listing plus the one-step founder upload checklist. No runtime, switch, price or legal change.
- EXTENSION-store-publish: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · d436 — 2026-12-18 — branch agent/queue/extension-store-publish — build-ahead of a founder-held row; no code or docs work is left to build: the only remaining action is the owner's §4 single-step upload (sign in at Chrome Web Store devconsole with the company Google account, pay the $5 USD one-time registration fee, create "Refer me on SkipWait", upload `dist/skipwait-refer-me-mv3.zip` SHA-256 `672c7d897e1a09d3f806de0f6a00682af963dccfd47764be4df62d5db8c2fde5`, paste the listing, upload the promo and screenshot, set visibility Public and submit for review). Fee, account, publication and store acceptance remain with the founder and unverified here.


## 4. QA execution record and store kit (Claude Sonnet 4.5 · b607, December 17, 2026)

**Read receipt:** main `184c3f453`; `docs/BRIEF.md`, `docs/PSYCHOLOGY.md`, instructions and decisions through D-545, this packet and the dependency runtime on main (`extension/`, `scripts/build-extension.mjs`, `shared/extensionHandoff.ts`, `client/src/lib/askPrefill.ts`). The picker took over the quiet half-built carrier; the earlier session's untracked screenshots stayed in its own worktree and were not used. No runtime, switch, price or legal change.

**Package:** `node scripts/build-extension.mjs` rebuilt `dist/extension/` and `dist/skipwait-refer-me-mv3.zip` (109,235 bytes; SHA-256 `672c7d897e1a09d3f806de0f6a00682af963dccfd47764be4df62d5db8c2fde5`). The ZIP holds only `manifest.json` (814 B), `popup.html` (2,365 B), `popup.css` (4,023 B), `popup.js` (406,995 B) and the four icons. The manifest asks only `permissions: ["activeTab"]` with no `host_permissions`, content scripts or background worker.

**Unpacked Chromium run:** Playwright 1.62.1, Chromium 151.0.7922.34 (`channel: "chromium"`, new headless). The exact built package loaded via `--load-extension` (extension ID derived from its folder) and opened a real public job posting on a permitted provider: `https://job-boards.greenhouse.io/anthropic/jobs/5456619008` — "Job Application for 3P Revenue Accounting & Reporting at Anthropic". With the job tab active in its window, the real action popup opened through `chrome.action.openPopup({ windowId })`. Chromium does not grant `activeTab` to a programmatically opened popup (Chromium issue 399391539; w3c/webextensions#1149), and Playwright cannot click the browser toolbar, so the real popup showed its honest fallback: "No job link on this tab." The toolbar-click grant itself is **not verified** here.

**Popup job state:** the built `popup.html`, `popup.css` and `popup.js` rendered at 384×620 in Chromium with a test-only harness copy that supplies the active tab's URL through `window.browser.tabs.query` (the shipped ZIP is untouched). It shows "This posting is ready for SkipWait.", `JOB POSTING ON THIS TAB`, `job-boards.greenhouse.io/anthropic/jobs/5456619008`, "Review it on SkipWait before anything is sent.", the black "Request a referral on SkipWait" commit, the Alt+Shift+R hint and the privacy line ("Reads only this tab's URL when you click. Nothing is stored or tracked."). Viewport, client and scroll widths are equal (overflow 0). Clicking the commit called `chrome.tabs.create` with exactly `https://skipwait.me/start?jobUrl=https%3A%2F%2Fjob-boards.greenhouse.io%2Fanthropic%2Fjobs%2F5456619008&src=ext`. The fallback state ("No job link on this tab.", "Search companies on SkipWait") renders at the same size with overflow 0.

**Live receiver:** that exact URL opened in a clean Chromium profile on the live site at 1280×800 and 390×844. The Target Role URL field holds `https://job-boards.greenhouse.io/anthropic/jobs/5456619008` and the page resolves "Company identified: Anthropic · 3P Revenue Accounting & Reporting" with no page errors. This is a signed-out public receiver check, not a signed-in request or referral outcome.

**Captures:** [popup-384.png](../../design/goal-ui/captures/extension-refer-me/popup-384.png) (built popup, job state) · [popup-fallback-384.png](../../design/goal-ui/captures/extension-refer-me/popup-fallback-384.png) · [receiver-1280.png](../../design/goal-ui/captures/extension-refer-me/receiver-1280.png) · [receiver-390.png](../../design/goal-ui/captures/extension-refer-me/receiver-390.png) · [promo-1280x800.png](../../design/goal-ui/captures/extension-refer-me/promo-1280x800.png) (composed 1280×800 store promo from the real popup capture and the extension's own copy; not a raw browser screenshot).

**Chrome Web Store listing (paste verbatim):**

- **Name:** Refer me on SkipWait
- **Short description (132 characters max, 116 used):** Open any job posting in SkipWait with the link already filled in. Reads only this tab's URL when you click.
- **Category:** Productivity
- **Single purpose:** Open SkipWait's referral request page with the job link from the tab you clicked Refer me on already filled in.
- **Detailed description:**

  > Open a job posting on a company careers site or job board, click the SkipWait Refer me toolbar button, and SkipWait starts your referral request with that exact link already filled in.
  >
  > - Reads only this tab's URL when you click. Nothing runs in the background.
  > - No host permissions and no content scripts.
  > - Nothing is stored or tracked.
  > - Keyboard shortcut: Alt+Shift+R (Option+Shift+R on Mac).
  > - On other tabs it points you to Search companies on SkipWait.
  >
  > SkipWait matches your link privately to the company and role so you can review it before anything is sent. A match is not a referral: employees choose whether to help.
- **Permission justification — `activeTab`:** Temporary access to the active tab's URL only when the person clicks Refer me, so the popup can show the host and path and open SkipWait with that job link prefilled. Access ends when they navigate away or close the tab.
- **Remote code:** No.
- **Data usage:** The extension does not collect or transmit user data. The popup reads only the active tab's URL when clicked and opens skipwait.me in a new tab.
- **Assets to upload:** `promo-1280x800.png` (1280×800 promo) and `popup-384.png` (screenshot).

**Single-step founder upload checklist (`EXTENSION-store-publish`, `owner`):**

1. Sign in at https://chrome.google.com/webstore/devconsole with the company Google account, pay the one-time $5 USD developer registration fee (https://developer.chrome.com/docs/webstore/register), create the item "Refer me on SkipWait", upload `dist/skipwait-refer-me-mv3.zip` (SHA-256 `672c7d897e1a09d3f806de0f6a00682af963dccfd47764be4df62d5db8c2fde5`), paste the listing above, upload the promo and screenshot, set visibility Public and submit for review.

**Not verified here:** a real toolbar click granting `activeTab`, the Firefox target build and store review acceptance; the upload/fee stays with the founder. Required CI on this exact head and the red-main landing hold remain.
- EXTENSION-mv3-package: done — 8e9020f67 — verified 2026-12-23 (verification re-sync, D-986) by DeepSeek V4.1 Flash 1214 · e3ce against main `63e83adcb` — [PR #2648](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2648) (head `7e5a40a76`, merged 2026-12-16T07:51:57Z) is merged as `8e9020f67`, an ancestor of main. On main `extension/` carries the MV3 popup and `scripts/build-extension.mjs` builds deterministic Chromium and Firefox zips; focused `scripts/buildExtension.test.ts`, `scripts/extensionPopup.test.ts` and `shared/extensionHandoff.test.ts` pass 119/119 on main. Rebuilt on main: Chromium `dist/skipwait-refer-me-mv3.zip` 109,235 bytes SHA-256 `672c7d897e1a09d3f806de0f6a00682af963dccfd47764be4df62d5db8c2fde5` identical across UTC, Asia/Kolkata and America/Los_Angeles; Firefox zip 109,325 bytes SHA-256 `43fe44cbf5254e0f156e2fce7a4a9e9d7fa9f53e9ba61d5f5ab934f2a994e213` identical across timezones; emitted manifest is MV3 with `permissions: ["activeTab"]` only, no `host_permissions`, `content_scripts` or `background`, 8 files with fixed 1980 timestamps. Live: `/start?jobUrl=...&src=ext` serves the Start a referral request page on web `61738f170` (the live receiver is the EXTENSION-handoff/EXTENSION-refer-me rows). Store submission and the $5 fee remain with `EXTENSION-store-publish` (owner). No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

## 5. Version 1.1.0: the popup reads the posting, and the Chrome benchmark bar (Dec 24 2026)

**Why.** Owner, Dec 24 2026, after installing the published 1.0.0: "The extension is not getting the job links", then "It is blindly getting whatever is there on url" / "Without much thinking", and on a jobs list the popup still said "This posting is ready for SkipWait" and SkipWait answered "We could not reach this job link".

Two separate causes, both fixed here or in the site PR that lands first:
- **Site (lands first, no extension change needed):** `/start` preferred a saved draft over the incoming `jobUrl`, so every click after the first visit on a device opened the old link. Fixed in `GoalStart.tsx` (extension link wins, replaced link recoverable in one click).
- **Extension (this row):** the popup read only the tab's address. It now reads the posting.

**What changed**

| Area | 1.0.0 | 1.1.0 |
| --- | --- | --- |
| Page read | none, address only | `chrome.scripting.executeScript` on the clicked tab: schema.org `JobPosting` in JSON-LD (arrays and `@graph` unwrapped), then the page's `og:title`, `og:site_name`, `<h1>` and `<link rel=canonical>` |
| Link sent | raw tab URL, tracking and all | canonical link: the page's own canonical when it is on the same host, else the tab address, with `utm_*`, `gclid`, `fbclid`, `trk`, `ref`, `src`, `source`, `campaign`, `spm` and similar removed; job ids (`gh_jid`, `jobId`, `vjk`) and hash routes kept |
| Not a posting | opened SkipWait anyway | "This page isn't a job posting." with one explicit "Open SkipWait with this link anyway" and the company search link, so a wrong guess is never a dead end |
| What the popup shows | host and path | role title, company · place, then host and path |
| A page with many roles | opened SkipWait with the list address | reads the roles the page links to and shows up to six as a pickable list, with the count in the header, "31 more on this page" when there are more, and the raw link as the way to the rest; picking one sends that role's own canonical link |
| Permissions | `activeTab` | `activeTab`, `scripting` |

**Permission diff and why each one is there**

- `activeTab` (unchanged): the clicked tab's URL and temporary access to that same tab, granted by the click that opens the popup and dropped when the tab is closed or navigated.
- `scripting` (new): lets the popup run `readJobPostingInPage` in that granted tab, on that click, and get five short strings back. Without it the extension can only see the address, which is the bug he reported.
- Still absent, deliberately and pinned by test: `tabs` (read every tab's URL), `host_permissions`, `optional_permissions`, `content_scripts`, `background`, `storage`, `web_accessible_resources`, `externally_connectable`. No remote code, no `eval`, no CDN script, no source map in the shipped ZIP. Everything is bundled into `popup.js` by `scripts/build-extension.mjs`.

**Listing copy for 1.1.0 (paste verbatim)**

- **Name:** Refer me on SkipWait
- **Short description (132 max, 111 used):** Open the job you are reading in SkipWait with the link filled in. Reads this tab's posting only when you click.
- **Category:** Tools (the store's current category set no longer has "Productivity"; the closest honest fit is Tools, with Workflow & Planning as the alternative)
- **Single purpose:** Take the job posting you are reading into SkipWait, with its link already filled in.
- **Detailed description:**

  > Open a job posting on a company careers site or job board, click the SkipWait Refer me button, and SkipWait starts your referral request with that posting's link already filled in.
  >
  > - Reads this tab's job details (role, company, place and its canonical link) only when you click. Nothing runs in the background.
  > - The link it hands over is cleaned of tracking parameters.
  > - On a page that is not a job posting it says so instead of opening SkipWait.
  > - No host permissions, no content scripts, no background worker, no storage.
  > - Keyboard shortcut: Alt+Shift+R (Option+Shift+R on Mac).
  >
  > SkipWait matches your link privately to the company and role so you can review it before anything is sent. A match is not a referral: employees choose whether to help.
- **Permission justification, `activeTab`:** Temporary access to the active tab only when the person clicks Refer me, so the popup can read that posting and open SkipWait with its link.
- **Permission justification, `scripting`:** Runs one bundled function in the tab the person just clicked, to read the posting's title, company, place and canonical link. It runs only on that click, only in that tab, and returns those fields to the popup. It cannot read other tabs, run at page load, or reach the network.
- **Remote code:** No.
- **Data usage:** The popup reads the clicked tab's job details and sends only the cleaned job link to skipwait.me when the person presses the button. Nothing is stored, and no browsing history is read.
- **"What's new" for 1.1.0:** Reads the job posting you are on, fills SkipWait with a clean link, and says when a page is not a job posting.

**Privacy policy:** skipwait.me already serves one at https://skipwait.me/privacy (live, "Privacy & trust", last updated 18 Dec 2026), so the listing can point there. It does not mention the browser extension anywhere, so either the Privacy tab's own disclosure carries the extension paragraph (which Chrome requires anyway) or a short extension paragraph is added to that page. That wording change is the owner's call.

**Store assets still to produce:** 1280x800 promo tile (or 440x280 small tile), at least one 1280x800 or 640x400 screenshot of the real popup in its posting state, one of the not-a-posting state, and a 1400x560 marquee if we want the featured slot. The existing captures in `design/goal-ui/captures/extension-refer-me/` are 1.0.0 and show the old copy, so they must be re-captured from the 1.1.0 build.

**What still stands between this and a featured placement**

1. A real toolbar click with the packed 1.1.0 build on a live posting, captured as the store screenshots. Chromium does not grant `activeTab` to a programmatically opened popup, so the click path has to be exercised by a person or by a browser that can click the toolbar.
2. The listing's screenshots and promo tile at the sizes above, re-captured from 1.1.0.
3. A privacy policy URL on the listing and the Privacy tab filled in to match the paragraph above.
4. Review time for a permission change (`scripting` added), which is longer than a copy-only update.
5. Traffic and retention: recommendation is earned by installs and ratings, not by manifest quality alone.

### The role list (owner, Dec 24 2026)

His words, on Ather's jobs index: "As you see in screenshot there are n number of listings. The capture was not intelligent." A page that holds many roles is no longer a dead end:

- The injected read collects anchors whose `href` names one role (a job word followed by a segment, or a `gh_jid` / `jobId` / `vjk` style parameter) on the same host, pairs each with its visible title, drops duplicates by path and query, skips generic labels ("Apply now", "See all jobs", "Learn more"), and keeps the page's own order.
- The popup shows up to six as buttons with the role title and its host and path, and the header carries the count so the person can see the popup read the page rather than the address bar.
- Picking one hands SkipWait that role's canonical link, never the list address. The link is re-validated before it opens, so a role from another host cannot be sent.
- More than six: "N more on this page" plus the raw-link button. Nothing yields: the honest "This page isn't a job posting." state with the raw-link fallback.
- The read runs once, synchronously, in the tab the click granted. Nothing watches the page, nothing is stored, and the permission set stays `activeTab` plus `scripting`.
