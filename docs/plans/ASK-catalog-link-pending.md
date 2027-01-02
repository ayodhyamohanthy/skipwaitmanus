# ASK-catalog-link-pending: on /ask a Workday- or SuccessFactors-hosted catalog link shows the forbidden-host error and "Choose a company and role" while its preview is still pending

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4016.md) · `agent/queue/ask-catalog-link-pending` · no dependencies. Implementation needs a separate assignment.

**Human:** a seeker taps "Request a referral" on a Workday-hosted job from `/jobs` (or pastes the link on `/ask`). While SkipWait checks the link, the Job link field turns crimson: "We don’t read links from this job board, so we can’t match it to a company. Paste the company’s own careers-page link, or search the company’s name on Find and pick it there." with a "Choose a company and role" button. A second or two later the same link resolves to "Get referred at Mastercard." and the company, role and posting line appear. `/start` shows "Checking the link…" for the same wait.

## Evidence

The full evidence is in the decision, recorded on origin/main `2cd45e47db5bce0e17fdcc94a96e6d9a82025340` (2 Jan 2027), live web and API `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`, Playwright signed out at 390x844:

- `client/src/pages/explore/findModel.ts:78-84` — `isUnreadableJobLink(url, company)` is true for any valid URL on a forbidden host while `company` is null.
- `client/src/pages/explore/findModel.ts:87-93` — `linkHint` checks it at `:92` and returns `{ tone: "error", text: UNREADABLE_JOB_LINK_HINT }` before its `pending` branch at `:93` (`pending ? CHECKING_JOB_LINK_HINT : UNLISTED_COMPANY_HINT`, added by D-17100). `CHECKING_JOB_LINK_HINT = "Checking the link…"` is at `:73`; `UNREADABLE_JOB_LINK_HINT` at `:62`.
- `client/src/pages/explore/useAskComposer.tsx:682` — `const unreadableLink = isUnreadableJobLink(url, linkCompany)`; `:728` — `const previewState = useJobLinkPreview(url, { enabled: jobLinkPrefillEnabled() })`; `:730` — `linkHint(url, linkCompany, linkTouched || attempted, jobLinkPreview, previewState.pending || options?.companyLookupPending === true)`; `:734` — `const jobLinkBlocked = previewMismatch ?? (unreadableLink ? UNREADABLE_JOB_LINK_HINT : null)` (ignores pending); `:796` — `blocked` includes `jobLinkBlocked`; `:1322` — `chooseCompany: unreadableLink ? chooseCompany : null`.
- `client/src/pages/explore/jobLinkPrefill.ts:121` `DEBOUNCE_MS = 450`, `:122` `REQUEST_TIMEOUT_MS = 8000`, `:205-207` `pending: current === null`.
- `client/src/pages/Ask.tsx:73` `useCompanyDirectory()`, `:82` `directoryCompany = slugCompany ?? urlCompany`, `:84` `useAskComposer(directoryCompany, { companyLookupPending: directory.isPending })`, `:268` non-error hint under the field, `:285-296` crimson error and the "Choose a company and role" button (`:295`) with "Your reasons are kept while you choose.". `AskDrawer.tsx` renders the same composer props.
- `client/src/pages/goal/start/GoalStart.tsx:230` — `/start` renders "Checking the link…" while its preview request is in flight.
- `server/jobLinkPreviewRoutes.ts:104-110` (`isWorkdayCatalogHost`) and `:188-193` (Workday catalog lookup), `:216-218` (SuccessFactors and custom hosts) — since D-1317 and D-1328 the preview answers a forbidden-host link that matches an open catalog row from the row itself, without fetching the host.
- **Live measurements (390x844, signed out):**
  - `/ask?jobUrl=https%3A%2F%2Fmastercard.wd1.myworkdayjobs.com%2FCorporateCareers%2Fjob%2FPune-India%2FSoftware-Engineer-II--Performance-Engineering--Dynatrace--Splunk--Jmeter--Java-_R-293225%2Fapply`, cold load: the page rendered at 4.05 s with the crimson `UNREADABLE_JOB_LINK_HINT` and "Choose a company and role"; `POST /api/job-link/preview` answered at 5.68 s; "Get referred at Mastercard. Mastercard · Software Engineer II …" at 5.78 s. In another run the error was on screen from 5.42 s until the preview answered at 9.19 s ("Get referred at Mastercard." at 9.26 s).
  - Click-through from `/jobs?q=software+engineer` → Details on Mastercard's Software Engineer II (`/jobs?q=software+engineer&loc=India&job=945031`) → "Request a referral" → `/ask?jobUrl=<the Workday link>`: 3.5 s after the click the same crimson error and "Choose a company and role" showed, with no company in the header.
  - `POST /api/job-link/preview` for that link returned `{"status":"fresh","employerConfidence":"verified","companyDomain":"mastercard.com","companyName":"Mastercard","roleTitle":"Software Engineer II (Performance Engineering, Dynatrace, Splunk, Jmeter, Java)","fetched":false,"catalogListed":true,"reason":"This role is listed in our job catalog.","recoveryAction":"Continue to your resume."}` (curl 5.23 s and 1.49 s on two runs).
  - `/start?jobUrl=<the same link>`: "Checking the link…" at 4.46 s, preview answered at 6.08 s, "Company identified: Mastercard · Software Engineer II (P…" at 6.28 s.
- **Tests today pin it:** `client/src/pages/explore/findModel.test.ts:123-127` (pending hosted-board link → `CHECKING_JOB_LINK_HINT`) and `:131-132` ("keeps the unreadable-host error … while pending (D-17100)" with a LinkedIn link); `client/src/pages/ask.test.tsx:248-298` (pending preview/directory shows "Checking the link…" on non-forbidden hosts). `docs/plans/ASK-link-checking-hint.md` §What to build explicitly kept `UNREADABLE_JOB_LINK_HINT` while pending; this row narrows that rule for the pending window.

## What to do (`owns`)

`client/src/pages/explore/findModel.ts`, `client/src/pages/explore/useAskComposer.tsx`, `client/src/pages/explore/findModel.test.ts`, `client/src/pages/ask.test.tsx`, this packet and its row file `docs/plans/rows/202701021125-ASK-catalog-link-pending.json`.

1. **`findModel.ts` — pending before the unreadable-host error.** In `linkHint` (`:87-93`), when the link is valid, `company === null`, `pending === true` and `isUnreadableJobLink(trimmed, null)` is true, return `{ tone: "muted", text: CHECKING_JOB_LINK_HINT }` (not the error). When `pending` is false/omitted keep today's `{ tone: "error", text: UNREADABLE_JOB_LINK_HINT }`. Every other branch stays byte-identical: empty/invalid URL, unlisted-company pending/settled (D-17100), jobs-list `null`, mismatch error, board check line, `Matches …` pass line.
2. **`useAskComposer.tsx` — pending-aware unreadable link.** Treat the "unreadable link" error as settled-only: `const lookupsPending = previewState.pending || options?.companyLookupPending === true;` and use it so that while `lookupsPending`, `jobLinkBlocked` does not carry `UNREADABLE_JOB_LINK_HINT`, `chooseCompany` is not exposed (`:1322`), and Send is not available against the unresolved link — `blocked` carries the muted `CHECKING_JOB_LINK_HINT` wording (or another plain "checking" block reason) instead of `UNREADABLE_JOB_LINK_HINT`, so no request can be posted before the preview answers. Once settled with no company the existing error, `chooseCompany` and blocked/send paths are unchanged; when the preview names the company/`catalogListed`, the existing company/posting path takes over unchanged. Keep `linkOk`, `missing`, `sendProblemField`, quote and price paths otherwise as they are.
3. **Red-first tests.**
   - `client/src/pages/explore/findModel.test.ts`: `linkHint("https://www.linkedin.com/jobs/view/1234567890/", null, false, null, true)` equals `{ tone: "muted", text: CHECKING_JOB_LINK_HINT }`; the same call with `pending` false/omitted still equals `{ tone: "error", text: UNREADABLE_JOB_LINK_HINT }` (update `:131-132` to this narrowed rule); existing pending/settled unlisted-company and company-known pins stay green.
   - `client/src/pages/ask.test.tsx`: with a deferred `/api/job-link/preview` and a Workday catalog link (`https://mastercard.wd1.myworkdayjobs.com/...`), the field renders "Checking the link…", not `UNREADABLE_JOB_LINK_HINT`, and no "Choose a company and role" while pending; when the deferred preview answers `catalogListed: true`, `companyDomain: "mastercard.com"`, `companyName: "Mastercard"`, `roleTitle: "…"`, the company and posting line render as today; a deferred preview that settles with no company shows `UNREADABLE_JOB_LINK_HINT` and the choose-company button. Existing D-17100 tests stay green.
   - Each fails before and passes after.
4. **Validate.** `pnpm check`, focused Vitest (`client/src/pages/explore/findModel.test.ts`, `client/src/pages/ask.test.tsx`), `node scripts/design-token-audit.mjs`, `pnpm build`, and required CI on the exact head; live readback at 390x844 signed out on cold `/ask?jobUrl=<the Mastercard Workday link>`: "Checking the link…" while pending (never the crimson unreadable error), then "Get referred at Mastercard."; a Workday/LinkedIn link not in the catalog still ends on `UNREADABLE_JOB_LINK_HINT` once settled.

**Not in scope:** `server/jobLinkPreviewRoutes.ts` or the preview timeout (settled behaviour is already right, D-1317/D-1328/D-41001), the `/start` page (`GoalStart.tsx:230` already shows "Checking the link…"), `AskDrawer.tsx` beyond the shared composer props, `/jobs`, copy changes elsewhere, or any API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** "Checking the link…" appears only while the preview or directory read is actually pending; the forbidden-host error appears only after the lookup settles with no match.
- **Any entry path and device:** cold `/ask?jobUrl=` from `/jobs` "Request a referral", pasted into a loaded `/ask`, from `/start` Continue, and the Explore drawer; signed out and signed in; 320/360/390 and 1280.
- **Accessibility and phone rules:** the line is existing muted hint text inside the field's described-by area; no new control, no layout change, no horizontal overflow; the "Choose a company and role" button is absent while pending instead of flashing.
- **Empty, error, offline:** a preview that fails or times out settles to today's unreadable error (forbidden host) or unlisted sentence; Send never posts against a pending link.

## Acceptance

- Red-first tests in `client/src/pages/explore/findModel.test.ts` and `client/src/pages/ask.test.tsx` fail before and pass after; those files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, focused Vitest, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback at 390x844 signed out: cold `/ask?jobUrl=<the Mastercard Workday link>` shows "Checking the link…" and not the crimson unreadable error while pending, then "Get referred at Mastercard." (with the posting line); a non-catalog forbidden-host link ends on `UNREADABLE_JOB_LINK_HINT` after settling; no request is posted while pending.
- No other copy, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `2cd45e47db5bce0e17fdcc94a96e6d9a82025340`: `client/src/pages/explore/findModel.ts:62,73,78-93`; `client/src/pages/explore/useAskComposer.tsx:682,728-734,796,1212,1322`; `client/src/pages/explore/jobLinkPrefill.ts:121-122,205-207`; `client/src/pages/Ask.tsx:73,82,84,268,285-296`; `client/src/pages/goal/start/GoalStart.tsx:230`; `server/jobLinkPreviewRoutes.ts:104-110,188-193,216-218`.
- Live https://skipwait.me (web and API `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`), 2 Jan 2027, 390x844 signed out, Playwright and `curl`: the measurements in Evidence above.
- Related rows and decisions: D-4016, D-17100, D-1317, D-1328, D-41001, D-1359, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ASK-catalog-link-pending: registered by CEO review (D-085, D-515 stand-in) — DeepSeek V4.1 Flash 1214 · 635f — 2027-01-02 — origin/main `2cd45e47db`. Evidence, fix and red-first tests in this packet; `todo`, no dependencies; awaiting a builder.
