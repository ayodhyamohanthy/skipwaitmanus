# RECORD-referrer-home captures (D-552)

Local goal-UI captures of `/referrer/impact` with the record sections, rendered from the production build
(`pnpm build`, `VITE_APP_ID=skipwait`) with the API mocked at the network layer by
`design/goal-ui/tools/capture-live.mjs` and `fixture.json` in this folder (fictional data only).

- `record-1280.png` — 1280×900 full page.
- `record-390.png` — 390×844 full page (2× scale).

The fixture shows a verified referrer at Acme with three referred people (Hired with a shared outcome,
Interview with a shared outcome, Referred), a sourced employer bonus fact with no stated payout period
(so the check link shows, no payable date), and waiting demand at the D-086 floor (4 people).

Checks: no horizontal overflow reported by the capture tool at either width; the record sections render
below the existing impact card; the existing impact page tests (`referrerImpact.test.tsx`,
`referrerGoal.test.tsx`) and the new `ReferrerRecordSections.test.tsx` pass.

Live check on the deployed release remains pending until this branch lands and deploys (D-547).
