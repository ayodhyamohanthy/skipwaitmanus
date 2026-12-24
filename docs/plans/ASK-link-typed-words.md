# ASK-link-typed-words: the job link typed into the /ask composer is lost before the app is ready

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · P2.** [D-1230](../decisions/D-1230.md) · `agent/queue/ask-link-typed-words` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a slow phone opens `/ask` and pastes or types the job link straight away. The field shows the link, then it is empty again; Send says "Add the official job link first." and nothing explains that the words were dropped. The link they typed must stay in the field.

## Evidence (24 Dec 2026)

Main CI run [51621649779](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51621649779) on the PR #5417 merge (`b5bebda33`), `e2e journeys (shard 2/4)`:

- `e2e/pre-accept-question.e2e.ts:115` at 390 failed at `sendAsk(page)` with `No ask request was sent. Beside Send the page says: nothing (no guidance and no error were rendered)` — the instrumentation PR #5417 added to `e2e/fixtures.ts`.
- The trace (`test-failed-1.png`, `trace.zip`, downloaded from the run's `e2e-journeys-51621649779-1-shard2` artifact) shows the job link fill was lost before the blur: `fill` resolved the input with `data-ask-send-field="link"` and set `https://careers.acme.example/jobs/my1rgmm810-product-designer`; the `blur` locator then resolved `<input value="">`; the failure snapshot shows the link field empty and focused with the alert "Add the official job link first."
- The same test passed on PR #5417's own CI run and failed on the merge run, so it is timing-dependent. The trace timestamps: the `Ask` chunk loaded at 16:13:21.126Z, the fill's input event at 16:13:21.555Z, the blur at ~16:13:21.586Z.

The same class was filed as [#5169](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5169) (landing search box loses typed words during start-up; fixed in `GlobalLandingHero.tsx` by re-reading `window.__swLandingQuery` in a `useLayoutEffect`) and [#5168](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5168) (explore drawer drops the typed job link). No open issue or row covers the `/ask` page.

Code read main `b5bebda33`:

- `client/src/pages/Ask.tsx:257-270` — the job link `GoalTextInput` is controlled: `value={composer.url}`, `onChange={event => composer.onUrlChange(...)}`, `onBlur={composer.onUrlBlur}`.
- `client/src/pages/explore/useAskComposer.tsx:1191-1192` — `onUrlChange` sets `url`; `onUrlBlur` completes it.
- `client/src/pages/explore/useAskComposer.tsx:355-356,548-560,575-595` — the start-up effects (account draft, sign-in prefill, `/start` hand-off) fill `url` only when it is empty (`setUrl(current => current || …)`); none resets a non-empty `url`, so the reset that drops the typed link is still to be found.
- `client/src/pages/Ask.tsx:205` — the `/ask` page's `sendError` div has no `data-testid`; `client/src/pages/explore/AskDrawer.tsx:216` has `data-testid="ask-send-error"`. `readSendProblem` (`e2e/fixtures.ts`) looks for `ask-send-guidance` and `ask-send-error`, so on `/ask` it reports "nothing" even when the error is rendered.

No row or open PR covers it (board and open PRs checked 24 Dec 2026).

## What to build (`owns`)

- **Reproduce first, twice**, on the local e2e server at 390: `page.goto("/ask")`, `writeAsk(page)`, `attachResume(page)`, `sendAsk(page)` (or the trace's sequence) and capture the input value after the fill and after the blur. Find the start-up step that resets the composer's `url` state and make the typed link survive it — the same shape as the #5169 fix: the value the person typed into the rendered input is not dropped at the hand-over. Do not weaken the test or add a wait that hides the loss.
- **`client/src/pages/Ask.tsx:205`**: add `data-testid="ask-send-error"` to the `sendError` div so `readSendProblem` reports the words on `/ask` as it does in the drawer.
- **Red-first tests**: a test that types into the job link before the composer's start-up settles and asserts the value survives; a test that `readSendProblem` finds the error on `/ask`.
- **This packet**, **`docs/plans/tasks/1460-ASK-link-typed-words.json`** and **`docs/plans/assignments.json`**: row state only.

Not in scope: the send guard, `sendProblemFieldFor`, `revealSendProblemField`, the reasons coach, the landing search box (#5169), the explore drawer (#5168), any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** a job link typed or pasted right after `/ask` appears stays in the field; Send uses it.
- **Truth (D-153):** the field shows what the person typed; no silent reset and no invented value.
- **Failures stay honest:** when Send is refused, the reason is rendered at the field and beside Send, and `readSendProblem` reports it on `/ask` as it does in the drawer.
- **No regression:** the send guard, the missing-field reveal and the existing ask suites stay green.

## Acceptance

- Red-first tests fail before the change and pass after; the affected ask suites (`askCta`, `ask`, `ask.startHandoff`, `explore/jobLinkPrefill`, `explore/sendProblemField`, `explore/askDrawer.*`) stay green.
- Local e2e at 390: the job link typed right after `/ask` appears survives to the Send click; the `pre-accept-question` journey passes.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Main CI run [51621649779](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51621649779), `e2e journeys (shard 2/4)` job 159558717845, artifact `e2e-journeys-51621649779-1-shard2` (`pre-accept-question.e2e.ts-39bf6-he-real-server-MySQL-at-390`: `error-context.md`, `test-failed-1.png`, `trace.zip`).
- `client/src/pages/Ask.tsx:205,257-270`; `client/src/pages/explore/useAskComposer.tsx:355-356,548-560,575-595,1191-1192`; `client/src/pages/explore/AskDrawer.tsx:216`; `e2e/fixtures.ts` (`sendAsk`, `readSendProblem`).
- Issues [#5169](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5169), [#5168](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5168), [#5415](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5415).
- D-1230, D-437, D-153, D-434, D-200, D-085.

## Status

- ASK-link-typed-words: todo — registered by the D-1230 CEO review (docs only); no build yet.
- ASK-link-typed-words: todo — note from Claude Code · db76, 24 Dec 2026: since `44247f7d4` (#5456, red-main fix on main `b8c5cf7aa`) `writeAsk` in `e2e/fixtures.ts` clears the link, types it key by key with `pressSequentially` and asserts `toHaveValue(jobLink)`, so the journeys no longer exercise the one-shot `fill` (`Input.insertText`). To reproduce this row's loss, call `page.getByLabel("Job link").fill(...)` directly in a scratch probe; `writeAsk` would now fail fast on its `toHaveValue` check instead of timing out at Send. What #5456 found (CI run 51644369684 trace): the field keeps the same element id and `value=""` before and after the fill, no screencast frame ever shows the text, and its focus ring paints only after the fill returns (within 3 ms in a passing run). No `setUrl("")` path runs on `/ask` start-up. Locally 0 losses in about 200 instrumented runs (CPU x1-6, first data delayed 0-180 ms, a second context, a busy renderer). The product fix this row asks for stays open; the harness change does not close it.
- ASK-link-typed-words: in progress — Claude Code · db76 — 2026-12-24 — branch agent/queue/ask-link-typed-words
