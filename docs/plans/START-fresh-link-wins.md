# START-fresh-link-wins: a fresh `/start` Continue is ignored when an older saved ask prefill exists, so `/ask` shows the earlier job (D-1146)

| Field | Value |
|---|---|
| Task / tier | `START-fresh-link-wins` / Tier 2 |
| Lane / branch | `start-fresh-link-wins` / `agent/queue/start-fresh-link-wins` |
| Packet | `docs/plans/START-fresh-link-wins.md` |
| Checked | main `b5b257760`, D-1146 |
| Depends on | none |

## Why

Live 23 Dec 2026 (web/API `4235a9ec7`), signed out at 390:

1. `/jobs` → Details on "Senior Corporate Security Engineer" (Airwallex) → **Request a referral** opens `/ask?jobUrl=https%3A%2F%2Fjobs.ashbyhq.com%2Fairwallex%2F089c7a41-f382-4312-a24c-b98121cc132d` and saves `skipwait-ask-prefill` = `{companySlug:null, targetRoleUrl:"https://jobs.ashbyhq.com/airwallex/089c7a41-f382-4312-a24c-b98121cc132d", note:"", savedAt:1798008068983}`.
2. `/jobs` → **Paste a job link** → `/start` (empty input) → paste `https://stripe.com/jobs/search?gh_jid=8447237` → **Continue** → `/ask`.
3. `/ask` shows **"Get referred at Airwallex."** with the Airwallex link in the Job link field; `skipwait-pwa-referral-draft` holds the Stripe link (`updatedAt:1798008109922`) and is ignored.

The seeker pasted the Stripe job on `/start` ("Paste the job link. We match it privately to the company. Your resume comes next.") and clicked Continue; the form then shows a different company's job from an earlier abandoned request (within the one-hour prefill TTL). If they do not notice, they send a request for the wrong job/company.

Cause:

- `GoalStart.begin` (`client/src/pages/goal/start/GoalStart.tsx:136`) writes `skipwait-pwa-referral-draft` and `bridge-company-confirmation` and routes `/request` → `/ask`; it does not touch `skipwait-ask-prefill`.
- `useAskComposer` reads the saved prefill first (`readAskPrefill`, `client/src/lib/askPrefill.ts:93-115`; `useAskComposer.tsx:565-566`) and the `/start` handoff fills only the still-empty link (`useAskComposer.tsx:572-579`), so the older prefill wins. `readStartHandoff` (`useAskComposer.tsx:174-190`) returns only `{ targetUrl }`, not the draft's `updatedAt`.
- `client/src/pages/ask.startHandoff.test.tsx:88-93` ("keeps the session prefill ahead of the start draft", `e46d22753`) pins the precedence; it protects the sign-in return but also lets an older prefill beat a fresh paste.

## What to build (`owns`)

1. **The seeker's latest explicit handoff wins.** In `GoalStart.begin` (`client/src/pages/goal/start/GoalStart.tsx:136`), before routing to `/request`, write the ask prefill for the link the seeker just confirmed: `saveAskPrefill({ companySlug: null, targetRoleUrl: normalizedTargetUrl, note: sameLink ? existing.note : "", ...resumeReference })` — replacing any older saved prefill so `/ask` fills the new link and resolves the company from it. Keep the saved resume reference (`resumeId`/`resumeFileName`) when present; do not carry the older prefill's `companySlug`, `discoveredCompany`, `opportunityId`, fast-track fields or reasons for a different link. When the normalized link is unchanged, the saved prefill's reasons stay.
2. **Keep the existing handoff validation and the sign-in return.** A prefill saved later than the `/start` draft (the "Sign in and send" handoff, same link with reasons) still wins; stale, mismatched or unbound `/start` drafts still never apply; the extension `?jobUrl=` fallback and the "saved work wins" rule (EXTENSION-refer-me §2) are unchanged.
3. **Red-first tests** in `client/src/pages/goal/start/goalStart.prefill.test.tsx` (or `client/src/pages/startGoal.test.tsx`) and `client/src/pages/ask.startHandoff.test.tsx`:
   - an older saved prefill (different link, empty note) + `/start` Continue → the new link fills `/ask` and the old company is not shown;
   - an older saved prefill with reasons + `/start` Continue for a different link → the new link fills, the old reasons are not carried;
   - an older saved prefill with a resume reference + `/start` Continue → the resume reference is kept;
   - the sign-in return ("keeps the link and reasons through the existing seeker sign-in handoff") and the "keeps the session prefill ahead of the start draft" test still pass (a prefill newer than the draft still wins);
   - stale/mismatched handoffs still never apply.
4. **Live readback.** After deploy, the repro above shows "Get referred at Stripe." with the Stripe link on `/ask`; the sign-in return still restores the link and reasons.

No schema, migration, switch, env key, dependency, price, money rule, login rule, identity, privacy or legal-text change.

Owns: `client/src/pages/goal/start/GoalStart.tsx`, `client/src/pages/goal/start/goalStart.prefill.test.tsx`, `client/src/pages/startGoal.test.tsx`, `client/src/pages/ask.startHandoff.test.tsx`, `design/goal-ui/captures/start-fresh-link-wins/`, `docs/plans/START-fresh-link-wins.md`, `docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A seeker who pastes a job link on `/start` after an earlier abandoned request:** Continue shows the job they just pasted, on phone and desktop, with the right company and role.
- **Truth:** the form's company, link and reasons belong to the job the seeker last chose; no older job or its reasons appear under a new link.
- **Failure and empty states:** stale, mismatched or unbound `/start` drafts still never apply; the sign-in return still restores the link and reasons; offline and storage-blocked paths unchanged.
- **Privacy and identity:** same sign-in gate and same composer; no new storage key, no new data.
- **Reversible:** client precedence only.

## Acceptance

- The live repro shows the Stripe link and "Get referred at Stripe." on `/ask`; the sign-in return keeps the link and reasons; stale/mismatched handoffs still never apply.
- Focused Vitest files, `pnpm check`, `node scripts/design-token-audit.mjs`, deploy-trigger check and `pnpm build` pass; 1280/390 captures and the live readback are recorded on the row.
- No schema, migration, switch, env key, dependency, price, money rule, login rule, identity, privacy or legal-text change.

## Sources

- Live reads 23 Dec 2026 on web/API `4235a9ec7`; `client/src/pages/goal/start/GoalStart.tsx:136`; `client/src/pages/explore/useAskComposer.tsx:174-190,473,565-579`; `client/src/lib/askPrefill.ts:93-115`; `client/src/pages/jobs/jobsResultsClient.ts:50-74`; `client/src/pages/ask.startHandoff.test.tsx:88-93`; `docs/plans/EXTENSION-refer-me.md` §2; D-048-fix-start-ask-handoff; D-010, D-153, D-437, D-434, D-200, D-085.

## Status

- 23 Dec 2026: registered by CEO review D-1146 under D-200; docs-only carrier.
- START-fresh-link-wins: takeover Freebuff · d9de — 2026-12-23 — `GoalStart.begin` now saves the confirmed link as the ask prefill (`saveAskPrefill`: `companySlug: null`, the new `targetRoleUrl`, the saved resume reference carried, the reasons kept only when the normalized link is unchanged, and the older prefill's `companySlug`/`discoveredCompany`/`opportunityId`/fast-track fields dropped), so `/ask` fills the link the seeker just pasted instead of an older abandoned request's job. New tests in `client/src/pages/goal/start/goalStart.prefill.test.tsx` (4) and `client/src/pages/ask.startHandoff.test.tsx` (1); `goalStart.prefill.test.tsx`, `ask.startHandoff.test.tsx` and `startGoal.test.tsx` pass 40/40 and `pnpm check` passes on the merged main. Remaining leg: 1280/390 captures and the live readback after deploy (the repro shows "Get referred at Stripe." on `/ask`), not yet verified.
