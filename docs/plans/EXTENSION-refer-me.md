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
   - Owns: `extension/**`, `scripts/build-extension.mjs`, `scripts/buildExtension.test.ts`, `docs/plans/EXTENSION-refer-me.md`, `docs/plans/assignments.json`.
   - Delivers the complete Manifest V3 extension, deterministic `.zip` builder (`dist/skipwait-refer-me-mv3.zip`), manifest permission pin tests (fails if any permission beyond `activeTab` or any `host_permissions` / remote script appears), and Playwright/JSDOM popup tests.
3. **`EXTENSION-refer-me` (retained parent -> Tier 2 QA & store-kit row, `todo`, dependsOn: `["EXTENSION-handoff", "EXTENSION-mv3-package"]`)**
   - Owns: `design/goal-ui/captures/extension-refer-me/**`, `docs/plans/ROADMAP-versions.md`, `docs/plans/EXTENSION-refer-me.md`, `docs/plans/assignments.json`.
   - Exercises Chromium with the unpacked extension loaded end-to-end (`job posting -> Refer me popup -> /start?jobUrl=... -> resolved company & role`), captures store-ready screenshots (1280x800 promo + popup captures), and writes the exact Chrome Web Store listing text + single-step founder upload checklist.
4. **`EXTENSION-store-publish` (Tier 3, `owner`, dependsOn: `["EXTENSION-refer-me"]`)**
   - Owns: `docs/plans/EXTENSION-refer-me.md`, `docs/plans/assignments.json`.
   - Parked at `owner` per D-031 / D-428: Chrome Web Store charges a $5 USD one-time developer registration fee (source: `https://developer.chrome.com/docs/webstore/register`, checked 2026-12-05) and publishing is in the company's name. Once `EXTENSION-refer-me` lands the verified `.zip` and captures, the founder pays $5 and uploads the zip.

## Status

- EXTENSION-mv3-package: in progress — GPT-6.1 Sol · 0737 — 2026-12-11 — takeover preserves existing claim-only history; baseline main `82f16f0f`, local merge `f094f2a5a`; no prior implementation or PR; popup/build/CI/unpacked QA still unverified.
- Packet written and split into `EXTENSION-handoff`, `EXTENSION-mv3-package`, `EXTENSION-refer-me` (QA + store kit) and `EXTENSION-store-publish` (`owner` fee/upload step) (D-475) — Claude Code — 2026-12-05.
- EXTENSION-handoff: in progress — Codex GPT-6 · fc68 — takeover 2026-12-06 — branch `agent/queue/extension-handoff`, HEAD `1432ad5b5` (`main` `5b99fa4c7` integrated); inherited outcome is documentation-only scope for direct `/ask?jobUrl=`, with no runtime implementation delivered. This step updates the packet and this task's decision-sync stamp only; implementation, tests and live acceptance remain unverified.
- EXTENSION-handoff: in progress — GPT-6.1 Sol · dbca — 2026-12-06 — takeover preserves the documentation-only carrier; main `92e826703` integrated at `7c5d62989`; sanitized URL admission and existing-flow prefill implemented, focused/browser/required-CI/live evidence pending.
- EXTENSION-handoff: in progress — GPT-6.1 Sol · 7881 — 2026-12-07 — [PR #2264](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2264) retains its source and integrates main `cef38ab7a`; 200 focused/caller/doc tests pass, including eight-second timeout and keyboard retry focus. Seven local Chromium cases pass at 1280/390/320 using a real public preview, with no ready-state page error or overflow; token audit/detector pass. Scope-check could not execute (`git ENOBUFS`); exact required CI and canonical acceptance remain unverified. Packaging/store acceptance stays separate.
