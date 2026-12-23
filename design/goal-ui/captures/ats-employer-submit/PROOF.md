# ATS-EMPLOYER-ui captures and proof

Session: `new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0896` (takeover of `DeepSeek V4.1 Flash 1214 · e3ce`'s build-ahead draft)
Branch: `agent/queue/ats-employer-ui`, PR #3253 (packet `docs/plans/ATS-employer-submit.md` §12)
Switch: `ATS_EMPLOYER_SUBMIT_ENABLED = false` in `shared/atsEmployerSubmit.ts` (unchanged); both components render nothing and fetch nothing while off. The release row `ATS-EMPLOYER-release` flips it after the employer-consented sandbox proof.

## Captures (`design/goal-ui/captures/ats-employer-submit/`)

Every state of both real components, in the goal-token stylesheet (`client/src/index.css`), at 1280 and 390:

- **Referrer `AtsSubmitCard`:** `not_connected`, `unsupported_provider`, `referrer_not_matched`, `awaiting_seeker_consent`, `ready_to_send` (exact fields preview), `sending`, `sent_to_ats` (reference), `failed` (job closed), `reconcile_pending`.
- **Seeker `AtsSubmitStatus`:** `awaiting_seeker_consent` (exact fields list, Allow / Not now), `consented` (Withdraw permission), `withdrawn`, `sending`, `sent_to_ats` (date and job link), `failed` (job closed with the reported-not-confirmed line), `reconcile_pending`.

32 PNGs: `<view>-<state>-<1280|390>.png`. `results.json` records `overflow: 0` and `consoleErrors: []` for all 32.

The capture build is a local harness only (`harness.html`, `harness.tsx`, `mockAuth.ts`, `atsEmployerSubmitCapture.ts`, `vite.config.mjs`, `capture.mjs`): it aliases the shared switch to `true` for the capture and stubs `fetch` with server-shaped responses; the shipped switch, routes, conversation pages and component behaviours are unchanged (the components compile against the real `shared/atsEmployerSubmit.ts` contracts). No live provider call, credential, employer connection or real person is involved.

```bash
PATH="/Users/ayodhya/.local/bin-gitfix:$PATH" node design/goal-ui/captures/ats-employer-submit/capture.mjs
```

Note: `mockAuth.ts` returns a stable `getToken` (an inline per-render function re-triggered the load effect in the harness and was fixed there).

## Component tests

- `client/src/components/referrer-review/atsSubmitCard.test.tsx` (10 tests): switch-off renders nothing and fetches nothing; loading + retryable error; offline line without a request; closed truth labels; exact-fields preview; one POST `{method:"POST", body:"{}"}` and `sent_to_ats` from the receipt; closed `job_closed` error copy and reported-by-you fallback; never "the company accepted"/"you were referred".
- `client/src/components/requests/atsSubmitStatus.test.tsx` (10 tests): switch-off renders nothing and fetches nothing; `not_connected`/`unsupported_provider` render nothing; retryable error; offline; exact available fields list; allow POST with `{approvedFields:[...]}`; Not now sends nothing; withdraw POST to `/withdraw`; sent state with date + job link and no referrer detail; failed job-closed copy with the reported-not-confirmed line; no primary black commit.
- Conversation mounts: `ReferrerConversation` renders `AtsSubmitCard` after acceptance (excluding closed) beside `AtsProofBadge`; `SeekerConversation` renders `AtsSubmitStatus` after acceptance (post-approval status with a referrer) beside `AtsProofBadge`. Existing conversation tests 52/52 pass; `client/src/test/goalPagesBoundary.test.ts` 82/82 passes with the two audited goal-styled entries.
- `pnpm check` passes on the merged head; `docs/plans/GOAL_UI_COVERAGE.md` lists both components.

## Not in this row

Live employer-consented Greenhouse/Ashby send proof, the switch flip, live readback and the 24 h Sentry watch belong to `ATS-EMPLOYER-release`. This row changes no schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy or legal text.
