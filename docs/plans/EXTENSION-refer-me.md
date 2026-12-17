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
- EXTENSION-handoff: in progress — GPT-6.1 Sol · 7881 — 2026-12-07 — [PR #2264](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2264) retains its source and integrates main `cef38ab7a`; 200 focused/caller/doc tests pass, including eight-second timeout and keyboard retry focus. Seven local Chromium cases pass at 1280/390/320 using a real public preview, with no ready-state page error or overflow; token audit/detector pass. Scope-check could not execute (`git ENOBUFS`); exact required CI and canonical acceptance remain unverified. Packaging/store acceptance stays separate.
- EXTENSION rows: todo — Claude Code (cloud session) — 2026-12-17 — D-542 amends D-487: EXTENSION-handoff, EXTENSION-mv3-package and EXTENSION-refer-me build now (D-428: build first, pay at push); EXTENSION-store-publish stays owner for the $5 Chrome Web Store fee and the submission.
- EXTENSION-refer-me: done — Claude Sonnet 4.5 · b607 — 2026-12-17 — branch agent/queue/extension-refer-me; real unpacked Chromium run, popup job/fallback captures, live `/start` receiver and store kit (§4).
- EXTENSION-refer-me: historical carrier — DeepSeek v4.1 Flash · 6f7a — 2026-12-17 — branch agent/queue/extension-refer-me at main `ad6ad79c0`; read `docs/BRIEF.md`, `docs/PSYCHOLOGY.md`, decisions through D-545, this packet, and the dependency runtime already on main (`extension/`, `scripts/build-extension.mjs`, `shared/extensionHandoff.ts`, `client/src/lib/askPrefill.ts`; the two child rows are still `todo`). Plan: build the package, load it unpacked in Chromium, exercise a real public job posting → popup → live `/start?jobUrl=…&src=ext` resolution, capture popup and receiver screenshots at 1280/390 into `design/goal-ui/captures/extension-refer-me/`, and write the exact store listing plus the one-step founder upload checklist. No runtime, switch, price or legal change.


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
