# Reasons coach: local real-mount proof (D-094/D-431)

`REASONS_COACH_ENABLED` remains `false` in `shared/reasonsCoach.ts`. These captures and the e2e journey use only fictional local responses over loopback; they are not production, provider, account or live-acceptance proof.

## Reproduce

```sh
pnpm exec node design/goal-ui/captures/reasons-coach/capture.mjs
pnpm exec playwright test e2e/reasons-coach.e2e.ts --config e2e/playwright.config.ts
```

Both run the test-only helper `vite-server.mjs`, which replaces the source constant only for requests carrying `?coach-proof=on`. No production file is edited, no network leaves 127.0.0.1 and no provider, account, payment or email action runs.

## Evidence in this folder

- `ask-off-1280.png`: shipped switch off on `/ask`; no coaching control; the normal composer and Send remain.
- `ask-question-1280.png`, `ask-question-390.png`: explicit "Sharpen this" press shows the labelled questions under the reasons on `/ask`; the reasons stay unchanged.
- `ask-help-390.png`: a 503 coaching answer shows today's help line and keeps Send available.
- `drawer-question-1280.png`, `drawer-question-390.png`: the real explore AskDrawer mount opens `/explore?company=wipro` and shows the same labelled questions.
- `local-proof.json`: browser version, source commit/hash, capture dimensions/hashes, zero horizontal overflow, exact keyed request bodies and no unmocked fixture calls or page writes.

## Interaction proof

- `client/src/pages/explore/reasonsCoach.test.tsx` (9 tests): switch-off/signed-out suppression, explicit press only, UUID-v4 `Idempotency-Key` per attempt, a new key on the next press, one request while pending, 429 limit copy, fallback help for empty/network/HTTP/malformed answers, no automatic retry, and late-answer discard after an edit.
- `client/src/pages/explore/askDrawer.reasonsCoach.test.tsx` (4 tests): the real AskDrawer mount at the component boundary, explicit press and key/body, Send usable while coaching is pending, unchanged reasons and Send payload, 429/503/empty/offline help, late-answer discard after an edit.
- `client/src/pages/ask.reasonsCoach.test.tsx` (7 tests): the real `/ask` page and live `useAskComposer` Send path, exact Send payload while a slow coaching request is pending, 429/503/empty/offline help without blocking or retrying, and edited-reason Send after a discarded late answer.
- `e2e/reasons-coach.e2e.ts` (5 synthetic sandbox journeys, 1280 and 390): shipped-off parity, explicit keyed press, Send while pending with unchanged POST body, question/dismiss/new-key behaviour, help for empty/429/503/offline, and the explore drawer mount, with zero unmocked fixture calls or provider writes.

## Limits

Local fixtures do not establish a funded provider call, production authentication or activation. The shared switch stays false; release and funding remain separate decisions.
