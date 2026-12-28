# Referrer journey acceptance evidence — December 25, 2026 (c9bf)

**Verdict: the row stays `todo`; warm referrer outreach stays gated. No 10/10 certification.**
Two agent legs moved: supported-language coverage (b) is met for the sole supported UI
language, English; error/offline states (c) are proven at component level on the current
main and the live signed-in leg remains unverified. Actual screen-reader traversal (a)
stays unverified, and founder proof (d) stays with the owner.

## Read receipt and scope

- Task `JOURNEY-referrer-10`, session `DeepSeek V4.1 Flash 1214 · c9bf`, branch
  `agent/queue/journey-referrer-10-acceptance-20261225` (claim `9c3805f71`, status commit
  `4f723f50b`).
- Preflight on main `16db0a40e237c65ccb7236d98d48013b4ac25a50`. Prior repo-only outcome:
  status line by `Claude Code · db76` (commit `04aaa784f`, PR #5556) recording run 51700574703
  and the four open legs. Read: `AGENTS.md`, `docs/BRIEF.md`, `docs/DECISIONS.md` (newest
  through D-1250; task decisions D-462, D-467, D-475), `docs/BUILD_CONTINUITY.md`,
  `docs/DELEGATION.md` §4 and `docs/plans/GROWTH-playbook.md`.
- Live readback at probe time (2026-12-25T10:34Z): web `git-commit` meta
  `b7fd1ba9255f000f24db30e177a569ce4f4ff1e8`; `/api/health/ready` `ok: true`,
  `state: "ready"`, `commitSha: b7fd1ba9255f000f24db30e177a569ce4f4ff1e8`.
- Scope: only `docs/plans/GROWTH-playbook.md` and this directory. No runtime, test, schema,
  price, login, identity or registry change. Growth loop L4: a verified employee decides
  privately on a request with little effort.

## Preserved passing journey evidence (no new run)

The 25 Dec referrer-journey run
[51700574703](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51700574703)
summary is retained verbatim as `run-51700574703.summary.json`
(SHA-256 `4c6896f6bf7a942c8d23c61838b9aa2a552e73315a55483d12b1865b9ed8adb6`), copied from
artifact `live-qa-referrer-journey-6ffb31b535e7c0609fc19d8adb5c885bc587c930`.

| Recorded fact | Value |
| --- | --- |
| Release | API `61bd170c6a8d59f70fae63ad0f73298bac55e6ae`; web `6ffb31b535e7c0609fc19d8adb5c885bc587c930` |
| Route checks | 44 (320: 14 · 390: 16 · 1280: 14), **0 failures**; `signIn.ok: true` |
| Slow 4G at 390 | `/referrer-home` LCP 1848 ms, primary action usable 4243 ms; `/inbox` LCP 1904 ms, usable 4661 ms |
| Run-owned requests | made `[286, 287]`, steppedBack `[286]`, passed `[287]`, withdrawn `[287, 286]`, remaining `[]`, referred `[]` |

This is the same run already recorded in the status line; it is retained here for
traceability and claims no new run.

## Agent leg (b) — supported-language coverage: met for the current supported set

The app's supported UI language set is English only today:

- `shared/languages.ts:16,24,25` marks `en`, `es` and `pt` reviewed;
  `client/src/lib/i18nStore.ts:24` keeps `UNTRANSLATED_UI_LANGUAGES = ["es", "pt"]` and
  `selectableLanguages()` (`i18nStore.ts:26`) filters them out until the screens are wired.
  `GoalLanguagePicker.tsx:46` renders nothing while fewer than two languages are selectable;
  `GoalLanguageConsent.tsx:31` reads the same selectable list.
- No referrer screen calls `useT`: the only component that does is
  `client/src/components/requests/CompanyResponseTime.tsx:50`, mounted only on the seeker's
  `Ask.tsx:202` and `MyRequests.tsx:146`. Referrer entry, home, inbox, conversation and
  setup render English copy.

Test evidence (branch head on `16db0a40e`, Node 22.21.1, `vitest run --maxWorkers=1`):
**6 files / 47 tests passed, 0 failed** —

- `client/src/components/goal/goalLanguage.test.tsx` (pins "renders nothing while only English has translated app screens (the real registry reviewed es/pt are hidden)" and "stays hidden for reviewed but untranslated device languages (es/pt) while only English is wired")
- `client/src/components/accountMenu.language.test.tsx` (pins "adds no Language entry while only English has wired translations (en, es, pt reviewed but hidden)")
- `client/src/components/appShell.language.test.tsx`
- `client/src/lib/useLanguageSync.test.ts`
- `shared/languages.test.ts`
- `shared/i18n/catalog.test.ts`

Live signed-out probe (headless Chromium via Playwright 1.62.1, 2026-12-25T10:34Z, web
`b7fd1ba9…`): `language-probe.mjs` opened `/sign-in?intent=referrer` and `/refer` at
390×844 and 1280×900 with device locales es-ES, pt-BR, hi-IN and en-US. **All 16 rows:
HTTP 200 at the same URL, `<html lang="en">`, English h1 and copy, no
`select[aria-label="Language"]`, no `Language suggestion` region, no horizontal overflow.**
Saved: `language-probe.json`, screenshots `language-es-ES-390.png`,
`language-pt-BR-1280.png`, `language-hi-IN-390.png`.

Residual: this proves coverage for English, the only selectable UI language. When `es` or
`pt` is wired (a separate D-093 row), the referrer screens have no translation calls yet
and will need their own language pass. Not claimed: any translated referrer screen.

## Agent leg (c) — error and offline states on signed-in referrer screens: component pass; live leg open

Component tests on `16db0a40e` + this branch (Node 22.21.1, `vitest run --maxWorkers=1`):
**7 files / 194 tests passed, 0 failed** —

| File | Tests |
| --- | --- |
| `client/src/pages/referralConversation.test.tsx` | 71 |
| `client/src/pages/referrerHomeGoal.test.tsx` | 52 |
| `client/src/pages/inboxGoal.test.tsx` | 21 |
| `client/src/pages/referrerHome.test.tsx` | 17 |
| `client/src/pages/referrerSetup.test.tsx` | 14 |
| `client/src/pages/goal/referrer-home/goalImpactCard.test.tsx` | 13 |
| `client/src/pages/goal/referrer-home/goalReferrerSetup.test.tsx` | 6 |

States covered by passing tests, per screen:

- **`/referrer-home`** — offline: "announces an offline connection after the page has loaded"
  (`referrerHomeGoal.test.tsx`); error/retry: "renders the error state and retries the real
  home query", "shows a retryable error instead of the verify gate when loading fails", "shows
  no thank-you count and an error instead of zero when the wall did not load"; write failure:
  "keeps the paused state and says so when the pause change fails".
- **`/inbox`** — offline: "says it is offline and clears the notice on reconnect"; error/retry:
  "turns a load failure into a visible retry, never an empty inbox", "keeps loaded rows visible
  when one source fails", "does not retry an old referrer failure after verified access is
  lost".
- **`/conversation/:id`** — offline: "says the referrer is offline instead of failing silently"
  (Accept is `aria-disabled="true"`), "an offline final confirmation never ticks or submits";
  error/retry: "shows a retryable error when the network fails, then recovers", "keeps the
  accept confirmation open with the server error when accepting fails", "surfaces a failed
  message send without losing the draft", "renders a server refusal of the accept in plain
  words and keeps the confirm open", "sends a message as the accepted referrer and keeps the
  draft when the server refuses".
- **`/referrer-setup` and impact card** — offline: "announces an offline connection after
  setup has loaded"; error/retry: "renders the setup error state and retries the real setup
  query", "keeps the steps and shows the server's reason when saving fails", "preserves
  edited saved values across refetch, offline protection, save retry and cache invalidation",
  "offers retry for malformed without echoing private errors", "offers retry for 503 without
  echoing private errors", "hides a ready card on background failure and offline, and rechecks
  on reconnect".

**Remaining for this leg: a live signed-in offline/error run on the canonical site.**
`scripts/live-qa-referrer-journey.mjs` has no offline/error step; network mode covers public
pages and the seeker only, and `e2e/devices/measure.ts:457` measures offline navigation for
`/requests` on devices. Adding an offline/error step to the referrer-journey runner is outside
this row's `owns` (`docs/plans/GROWTH-playbook.md`, `design/goal-ui/captures/journey-referrer-10/**`),
so it is not changed here. A follow-up row owning `scripts/live-qa-referrer-journey.mjs`, its
test and the workflow is needed; the component evidence above does not substitute for that
live leg.

## Agent leg (a) — actual screen-reader traversal: unverified

- `e2e/devices/measure.ts:1-9` records that VoiceOver (iOS) and TalkBack (Android) traversal is
  not measurable from a Playwright device session; `e2e/devices/journeys.ts:636` pushes that
  line into every device run's measurements.
- The referrer a11y proof (axe WCAG 2.2 AA, primary accessible names, keyboard steps) is
  semantic evidence, not screen-reader traversal. This session could not open a real
  VoiceOver/TalkBack session: the macOS GUI automation check (`osascript` / System Events)
  timed out (`AppleEvent timed out (-1712)`), and no AT device session is available from this
  agent.
- Remaining: one real-device VoiceOver/TalkBack traversal of the referrer entry,
  `/referrer-home`, `/inbox` and `/conversation/:id`, including the accept/pass and offline
  decisions. Not claimed.

## Founder leg (d) — unchanged, owner-bound

Real work-inbox delivery and code consumption (G7), and one genuine employer referral
confirmed by the founder. Not supplied here; the demo sign-in, confirmation screens and
`referred: []` in run 51700574703 are not founder proof.

## Remaining before 10/10

1. (a) Real screen-reader traversal (VoiceOver/TalkBack) of the referrer screens.
2. (c) A live signed-in error/offline step on the canonical referrer screens (needs a
   runner-owning row).
3. (d) Founder work-inbox G7 code consumption and one confirmed employer referral (owner).

The row stays `todo`; warm referrer outreach stays gated until all three pass. Reproduce the
test commands with Node 22 (`PATH="$HOME/.local/node22/bin:$PATH"`; system Node 20 fails jsdom
with `ERR_REQUIRE_ESM`), and the probe with
`PATH="$HOME/.local/node22/bin:$PATH" node design/goal-ui/captures/journey-referrer-10/acceptance-2026-12-25-c9bf/language-probe.mjs`.
