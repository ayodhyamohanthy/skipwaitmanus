# ASK-unresolved-link-company: a pasted LinkedIn or Indeed link on /ask tells the seeker to select the company, but no company choice can match that link and the only company route loses the typed reasons (D-781)

| Field | Value |
|---|---|
| Task / tier | `ASK-unresolved-link-company` / Tier 2 |
| Lane / branch | `ask-unresolved-link-company` / `agent/queue/ask-unresolved-link-company` |
| Checked | main `83ca3b8e6`, D-781 |

## Why

Live 20 Dec 2026 (web `c4fc4ce799`, API `8accee1ff`), signed out at 390 and 1280:

- On `/ask`, pasting `https://www.linkedin.com/jobs/view/1234567890/` shows under `Job link`: **"Select the company listed on the job. The link must match it before you can send."** (`findModel.ts:53`). There is no company `<select>` or picker on the page; the only company control is the top `All companies` link to `/explore` (`Ask.tsx:122`).
- `POST /api/job-link/preview` for that link answers `{"canonicalUrl":"https://linkedin.com/jobs/view/1234567890","status":"unreachable","employerConfidence":"unreachable","fetched":false,"reason":"We couldn't read this link","recoveryAction":"Choose the company that posted it."}` (Indeed links answer the same). `JobLinkFromPosting` stays silent for `fetched:false` (`jobLinkPrefill.ts:44` → `isUsablePreview` false → `jobLinkLine` returns null), so the only guidance is the impossible instruction above.
- Filling all three reason fields and following `All companies` goes to `/explore?location=India`; choosing Stripe and opening its ask drawer shows all three reason fields empty and no pasted link (nothing is saved in local or session storage; only signed-in server drafts exist via `useAskDraft`). Browser Back returns to `/ask` with the link restored from the start hand-off and all three reasons empty.
- Server behaviour proves no company choice can make this link match: `isForbiddenJobLinkHost` classifies LinkedIn and Indeed (and the other unread platforms) as forbidden (`shared/jobLinkHosts.ts:48-51`) and they are never fetched (D-452 (4), D-501 §4.6). `resolveEmployerDomainFromTargetUrl` therefore yields no domain, and `createCompanyReferralRequest` throws "We could not safely identify the employer behind this job link. Paste the employer’s careers-page link so we notify only the right employees." when no company is sent (`server/db.ts:2760-2775`); when a company is sent, `selectedCompany` requires the resolved/confirmed domain to match that company’s domains (`server/db.ts:2765-2771`) and throws `CompanyLinkMismatchError` ("This job link is not from Stripe…", `server/db.ts:2593`). So the seeker is invited to satisfy a check that cannot pass, is not blocked client-side (`useAskComposer.tsx:596-598`), and only meets the refusal after sign-in and resume upload.
- Contrast: a company-domain link resolves its company on `/ask` (`Ask.tsx:76-88`), and permitted boards (Greenhouse, Ashby, Lever, Workable, Personio, Teamtailor, Recruitee) can be read for an employer answer; both paths are unchanged by this fix.

## What to build (`owns`)

1. **Tell the truth under the link.** In `client/src/pages/explore/findModel.ts`, when the link host is unreadable (`isForbiddenJobLinkHost`) and no company resolves, return an error-tone hint that says we cannot match that link and asks for the company’s own careers-page link or a role chosen from the company page — never "Select the company listed on the job". Keep the permitted-board, company-domain and ambiguous-but-unfetched cases as they are (D-501 §4.6, D-753/D-754 behaviour).
2. **Block Send for that link before sign-in.** In `useAskComposer.tsx`, a forbidden-host link with no resolved company sets the existing link-block reason to that honest message, so Send cannot take the seeker through sign-in and resume upload to a guaranteed server refusal; the server refusal stays unchanged as defence and no forbidden host is ever fetched (D-452 (4)).
3. **A company route that keeps the draft.** When the link is unreadable, offer an explicit action that chooses a role/company without losing what the seeker typed: save the three reasons as the existing ask prefill (`saveAskPrefill`, sessionStorage) before moving to the company page/explore, and restore them in the company ask drawer for that company (the drawer keeps its own selected catalog role; the unreadable link does not travel as a target link); or provide an inline company/role picker on `/ask` that sets the company without navigation. Either way the seeker can finish a valid request with a company-domain link without retyping, and no draft is orphaned.
4. **Red-first tests.** `client/src/pages/explore/findModel.test.ts`: LinkedIn, Indeed and a Workday host with no company get the honest error hint; a company-domain URL, Greenhouse/Ashby/Lever URL and empty link unchanged; `client/src/pages/explore/jobLinkPrefill.test.tsx`: unchanged silent `fetched:false` behaviour; `client/src/pages/ask.test.tsx` / `client/src/pages/ask.startHandoff.test.tsx` / `client/src/pages/explore/jobAsk.test.tsx`: Send blocked with the honest reason for a forbidden-host link, unblocked with the company’s own link; typed reasons survive choosing the company and restore in the drawer; a permitted-board or company-domain link still sends as today.
5. **Live readback.** After deploy, `/ask` with a LinkedIn link at 390 and 1280 shows the honest hint and a blocked Send reason (no "Select the company listed on the job"); the choose-company action keeps the typed reasons and the drawer restores them; a company-domain link still quotes and sends as today.

No schema, migration, switch, env key, dependency, price, money rule, login rule, identity, privacy or legal-text change. Forbidden hosts stay unread.

Owns: `client/src/pages/explore/findModel.ts`, `client/src/pages/explore/findModel.test.ts`, `client/src/pages/explore/useAskComposer.tsx`, `client/src/pages/explore/jobLinkPrefill.ts`, `client/src/pages/explore/jobLinkPrefill.test.tsx`, `client/src/pages/explore/JobLinkFromPosting.tsx`, `client/src/pages/explore/AskDrawer.tsx`, `client/src/pages/explore/CompanyAskDrawer.tsx`, `client/src/pages/explore/ExploreAskDrawer.tsx`, `client/src/pages/Ask.tsx`, `client/src/pages/ask.test.tsx`, `client/src/pages/ask.startHandoff.test.tsx`, `client/src/pages/explore/jobAsk.test.tsx`, `client/src/lib/askPrefill.ts`, `client/src/lib/askPrefill.test.ts`, `design/goal-ui/captures/ask-unresolved-link-company/`, `docs/plans/ASK-unresolved-link-company.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A seeker pasting a LinkedIn or Indeed link on desktop or phone:** reads immediately that SkipWait cannot read that link and exactly what works instead; Send never proceeds into a guaranteed refusal; typed reasons survive the company choice and the company drawer restores them.
- **Truth:** no claim that a company selection fixes an unreadable host; the permitted-board and own-domain paths keep their honest lines; no forbidden host is fetched.
- **Failure and empty states:** empty link unchanged; unreadable link shows the error hint; choosing a company keeps the draft; a stale/foreign prefill is ignored by the existing validated prefill rules.
- **Privacy and identity:** same sign-in, same request, no new data stored beyond the existing session-scoped prefill; referrers see the same request.
- **Reversible:** client-side hint, block and draft handoff only; the server refusal stays as it is.

## Acceptance

- `/ask` with a LinkedIn/Indeed link shows the honest hint and blocks Send with that reason; no "Select the company listed on the job" appears for an unreadable host.
- The choose-company action preserves the typed reasons; the company drawer restores them; a company-domain link still prices and sends as today.
- Focused Vitest files, `pnpm check`, `node scripts/design-token-audit.mjs`, deploy-trigger check and `pnpm build` pass; 1280/390 captures and the live readback are recorded on the row.
- No schema, migration, switch, env key, dependency, price, money rule, login rule, identity, privacy or legal-text change.

## Sources

- Live reads 20 Dec 2026 on web `c4fc4ce799`, API `8accee1ff`; `client/src/pages/explore/findModel.ts:53`; `client/src/pages/Ask.tsx:76-88,122`; `client/src/pages/explore/useAskComposer.tsx:587-598`; `client/src/pages/explore/jobLinkPrefill.ts:5-17,44,72-93`; `shared/jobLinkHosts.ts:48-51`; `server/jobLinkPreviewRoutes.ts:86`; `server/db.ts:2760-2775`; `server/db.ts:2593`; D-452 (4), D-501 §4.6, D-753, D-754, D-153, D-437, D-434, D-200, D-085.

## Status

- 20 Dec 2026: registered by CEO review D-781 under D-200; docs-only carrier.
- ASK-unresolved-link-company: landed — Claude Code · ec9f — 2026-12-20 — PR #3765 (merge `fcfb789`), code `ac6a2f64b`; exact-head CI and both deploys green; live readback on API `ff9a492fd` and live web chunks `findModel-C63zmgTe.js` / `Ask-CeaqTH5m.js` at 1280 and 390 (signed out): a LinkedIn link on `/ask` shows "We can’t match this link to a company…", never "Select the company listed on the job", with Send `aria-disabled` and **Choose a company and role**; choosing kept all three reasons in the company-less prefill (`targetRoleUrl: ""`) and Wipro’s drawer restored them with Job link empty; a Wipro company-domain link still shows "Matches Wipro’s careers site" with Send enabled (signed-in live quote/send not run here, covered by tests). Evidence: red first, 39 Vitest files / 380 tests, `pnpm check`, design-token audit, deploy-trigger check, scope-check (18 owned paths), `pnpm build`, 1280/390 captures in `design/goal-ui/captures/ask-unresolved-link-company/` (6 images, 0 overflow, 0 page errors, 0 unmocked routes).
