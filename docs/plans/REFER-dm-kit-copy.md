# REFER-dm-kit-copy: choose a DM reply, bio or signature and know which text copied

| Field | Value |
|---|---|
| Row / tier | `ROADMAP` · `REFER-dm-kit-copy` · Tier 2 · L4 |
| Lane / branch | `refer-dm-kit-copy` / `agent/queue/refer-dm-kit-copy` |
| Checked | main `ab7f81e24`, 23 Dec 2026, [D-1151](../decisions/D-1151.md) |
| Depends on | none |

## 10/10 for the referrer (D-437)

On `/referrer-home`, a verified employee sharing their own link can pick the right template by button name alone, hear which text copied and recover if the browser blocks copying. This works by touch, keyboard and screen reader. The D-443 browser path uses only the referrer's existing work-email session (D-030, D-057, D-290 R8).

## Evidence and targets

- [Production, 19 Dec 2026](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50436695694/artifacts/17287724674), web/API `980026a09`: each signed-in `requests-paused-{320,390,1280}.yml` lists three buttons named “Copy snippet”. The link-on PNGs show the templates. Pausing requests and pausing the link are separate controls.
- Same component on `ab7f81e24`: `ReferrerDmKit.tsx:154–171` repeats the label. `handleCopy` at `:127–135` skips a missing clipboard and discards a rejection. `GoalReferralLinkPanel.tsx:120–139` shows the nearby manual-copy pattern.
- 23 Dec React Testing Library/jsdom probe, synthetic fixture, three templates × three clipboard states: a strict “Copy snippet” query matched three controls. Scoping by surrounding text worked. No unhandled errors. Repeat this matrix after the fix:

| Check | Before | Target |
|---|---:|---:|
| Choose each template by unique button name | 0/3 | 3/3 |
| Successful write matches the full displayed text | 3/3 | 3/3 |
| Manual guidance when clipboard is absent or write rejects | 0/6 | 6/6 |

The 23 Dec review checked 1,489 assignments and 96 open PRs. `REFER-copy-failure-message` covered the wall and drives. `DM-KIT-release` has separate capture work; leave its row and evidence unchanged.

## Write the failing tests first

1. In `referrerDmKit.test.tsx:63,97`, replace the first-button lookup with exact role/name queries for each template. Keep the total of three, including for long links. In `goalReferralLinkPanel.test.tsx:220`, replace the three-identical-name assertion with three distinct exact names plus the total. Keep all QR, placement, single cached read and `assertGoalPage` checks.
2. For each template, assert one `writeText` call with the exact displayed snippet including its link. Only a resolved write may show “Copied” for that template. Test missing clipboard and rejected write separately: visible guidance beside the chosen button, no false success, text selectable, focus retained. Cover a missing method and synchronous throw too.
3. Retry after failure, repeat on the same button, then switch templates. Use deferred promises and fake timers to prove an older result or timeout cannot replace or clear newer feedback. Check cleanup on unmount and link change.

## Implement in `ReferrerDmKit.tsx`

- Include the visible “Copy snippet” or “Copied” followed by the template title in each accessible name. Keep native buttons, tab order, Enter/Space activation and visible focus. Leave the snippet text intact and let long links wrap.
- Clear stale feedback on each attempt. Announce the chosen template's result politely beside its button (`role="status"`). Keep the two-second success confirmation. On failure leave a visible instruction, e.g. “Couldn’t copy the bio. Select the text above and copy it.” Allow another attempt. Ignore obsolete completions and timers.
- Keep the existing switch, active-link validation, shared query cache, QR generation and PNG save behavior. Test switch off, link paused or missing, requests paused with an active link, loading, errors, offline with and without cached data, and a link too long for QR. Preserve existing availability and retry controls.
- No grant, API, clipboard read, tracking, sending, link or template change. No login, identity, payment, privacy, legal, schema, configuration or dependency change.

## Scope and proof

Own only `client/src/components/referrer-home/ReferrerDmKit.tsx`, `client/src/components/referrer-home/referrerDmKit.test.tsx`, `client/src/components/referrer-home/goalReferralLinkPanel.test.tsx`, `design/goal-ui/captures/refer-dm-kit-copy/`, this packet and `docs/plans/assignments.json`.

- Run both affected Vitest files and `shared/referrerDmKit.test.ts`. Record red and green results. Run the [full gate](../BRIEF.md#how-to-ship) on current main integrated into the branch and require green CI on the exact head.
- Verify the deployed web SHA and signed-in journey on `https://skipwait.me/referrer-home`. Capture before/after at 1280, 390 and 320 px, including success, failure, retry and long text with no overflow. Use safe demo data; keep personal links and QR payloads private.
- Record BrowserStack sessions that reach the kit or explain why device proof remains open. Build `skipwait-devices-51342456677` stopped earlier at iOS invite-link and Android seeker sign-in. Neither device reached the kit.

## Status

23 Dec 2026: CEO review (D-515, D-085) registered the task. Implementation and live proof pending.

- REFER-dm-kit-copy: in progress — Claude Code · 7b00 — 2026-12-25 — branch agent/queue/refer-dm-kit-copy
- REFER-dm-kit-copy: done — bd21b09a3 — verified 2026-12-26 (verification re-sync, D-986) by new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · efb8 — [PR #5536](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5536) (head `ae93aaeb4`, merged 2026-12-25T08:00:05Z) merged as `bd21b09a3`, an ancestor of `origin/main` and of live web/API `e6b826bc5` (live meta `git-commit` and `/api/health/ready` both read `e6b826bc5`); it changed `client/src/components/referrer-home/ReferrerDmKit.tsx`, `client/src/components/referrer-home/referrerDmKit.test.tsx`, `client/src/components/referrer-home/goalReferralLinkPanel.test.tsx` and this packet, and every check on its head passed (typecheck, unit + component + route tests, unit shards 1-3, production build, e2e journeys shards 1-4, CodeQL). Focused tests re-run today on this branch merged with main: 50/50 (`referrerDmKit.test.tsx` 17/17, `goalReferralLinkPanel.test.tsx` 27/27, `shared/referrerDmKit.test.ts` 6/6). Live: signed-in Live QA run [51826974586](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51826974586) (artifact `live-qa-e6b826bc5…`) signed in as the demo referrer at that exact release and captured `/referrer-home` at 1280, 390 and 320 — 200, finalPath `/referrer-home`, `sideways: false`, no fails or findings; the captures show the DM kit with its three template cards, three copy buttons, the QR block, and the long personal link wrapped at 320 with no overflow. The live `assets/ReferrerDmKit-CClM5CL-.js` chunk (served via the live `ReferrerHome-Be79vTsj.js` and `index-C-_n6H1f.js`) carries the fixed accessible name (`aria-label` `${action}: ${title}`, i.e. `Copy snippet: <template>` / `Copied: <template>`) and both status lines (`Couldn’t copy the <noun>. Select the text above and copy it.`, `Copied the <noun>.`). Not observed live: a browser click-through of the success/failure/retry states — they are covered by the merged jsdom tests (missing clipboard, rejected write, missing method, synchronous throw, retry, repeat/template switch, stale write and timer, unmount, link change); no BrowserStack session reaches the kit (the device journeys cover seeker ask/referrer accept, and build `skipwait-devices-51342456677` stopped at iOS invite-link and Android seeker sign-in before the kit), so device proof remains open as the packet allows. No runtime, schema, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
