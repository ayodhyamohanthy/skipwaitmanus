# BUG-2089: premature protected inbox request

## 10/10 precheck

A seeker opening Inbox wants their reply, fears losing access and expects their
own conversations immediately. Keep loaded own content visible while checking;
only a verified, code-current referrer may dispatch the protected inbox bundle.
Checking, unverified, code-required and failed-access states dispatch none.
At 1280, 390 and 320 pixels, named controls must work by keyboard, pending
seekers' identity/documents stay private, and empty/error/offline states tell the
truth in supported English. No country, location or network-speed assumption.
This is a request-dispatch repair, not a redesign; existing design references
are unchanged. Screen-reader/device/live-release acceptance remains separate.

**Human:** the seeker checking for an answer wants clarity, not an irrelevant
work-email access scare. Uncertainty reduction (Hirsh, Mar & Peterson, 2012,
psychological entropy; `docs/PSYCHOLOGY.md`) means keeping their own progress
visible and making a failed check honestly retryable. They would thank us for
not requesting data their session cannot access.

## Scope and source

- Owner: GPT-6.1 Sol · 0da6; assigned BUG-2089 branch/worktree.
- Preflight main: `7ea5c5b89`; prior claim-only state: `4bebc915a`.
- Initial proof source HEAD: `84a0d9bf16d7cdd5e23a6eb36b812c1c7d884d0b`.
- Decisions checked through D-468; D-030/D-057 session gate stays unchanged.
- Actual app route `/inbox` mounts
  `client/src/pages/goal/inbox/GoalInbox.tsx`; its protected fetch is in
  `client/src/components/inbox/inboxThreads.ts`.
- Local fixtures follow `../journey-ref-allowance-pill/capture.mjs`.
  `auth.me` is a fictional personal seeker, company is Example Works, and
  `/mine` contains one approved fictional request. No real sign-in, credentials,
  server/database/provider call, payment, email or production data is used.
  Off-origin browser traffic is blocked; service workers are disabled.
- The intercepted protected route returns the **actual gate contract**:
  HTTP 403 with `work_email_code_required` and
  `Confirm your work email with a code to continue.`
  Sources: `server/referrerSessionGate.ts`, `shared/referrerStepUp.ts`.

## Reproduce / verify

Start only your own local Vite instance on the reserved port, with environment
files disabled and no provider/production configuration:

```sh
VITE_APP_ID=skipwait node --input-type=module -e 'import { createServer } from "vite"; const server = await createServer({ mode: "capture", envFile: false, server: { host: "127.0.0.1", port: 3289, strictPort: true } }); await server.listen();'
node --check design/goal-ui/captures/bug-2089/capture.mjs
node design/goal-ui/captures/bug-2089/capture.mjs design/goal-ui/captures/bug-2089 before http://127.0.0.1:3289
# Only after the runtime repair:
node design/goal-ui/captures/bug-2089/capture.mjs design/goal-ui/captures/bug-2089 after http://127.0.0.1:3289
```

Each width uses a fresh browser context. `before` requires an observed protected
403 while `/access` is still held, then releases an unverified verdict, checks
the seeker's own visible row, keyboard filters/search/reset and loaded rows
offline. `before-*-checking.png` preserves the held-verdict state;
`before-*.png` and `before-*-offline.png` preserve settled and offline states.
`before-manifest.json` records request/response order and safe paths/statuses.

`after` requires zero protected calls during checking and for unverified,
code-required, failed-access and own-list failure/empty states. Verified access
must produce exactly one inbox-only bundle **after** the delayed verdict, with
no fallback reads or private identity/document rendering. Access and own-list
failures are retried through the named keyboard-operated Try again control.
This is synthetic app-dispatch proof, not end-to-end server-auth or live proof.

## Outcome

**Before reproduced three times, 2026-12-04, on the source HEAD above.**
The actual run used a foreground Python subprocess wrapper: a minimal
environment (PATH/HOME/TMPDIR/locale/shell plus `VITE_APP_ID=skipwait` and
`NO_COLOR=1`), the Vite API command above, bounded local HTTP startup checks,
then the exact `before` command above. Its `finally` terminated only its own
Vite process. No server remains from this run. Vite log:
`/private/tmp/opencode/bug-2089-vite-1154d54de4.log` (outside the repository).

| Fresh context width | Protected GETs | Observed 403s | Calls before access verdict | Own row while checking / offline | Keyboard / no overflow |
| --- | --- | --- | --- | --- | --- |
| 1280 | 2 | 2 | 2 | pass / pass | pass / pass |
| 390 | 2 | 2 | 1 | pass / pass | pass / pass |
| 320 | 2 | 2 | 1 | pass / pass | pass / pass |

All six protected calls were
`GET /api/referrer/home-bundle?parts=inbox`, answered with the gate's 403
`work_email_code_required` contract. Every context dispatched before the
delayed unverified verdict; at 390/320 its retry also ran after that verdict.
The network failure did **not** hide the seeker's own accepted conversation or
produce a visible access-error panel. Zero page errors were recorded.

`node --check design/goal-ui/captures/bug-2089/capture.mjs` passed, and the
`before` command exited 0 with the following output:

```text
before seeker 1280: protected=2, 403=2, own=true, keyboard=true, no overflow
before seeker 390: protected=2, 403=2, own=true, keyboard=true, no overflow
before seeker 320: protected=2, 403=2, own=true, keyboard=true, no overflow
```

Generated evidence: `before-manifest.json` plus the nine
`before-seeker-{1280,390,320}{,-checking,-offline}.png` files. Directly inspected
`before-seeker-1280-checking.png`, `before-seeker-390.png` and
`before-seeker-320-offline.png` against the unchanged
`client/src/pages/goal/inbox/GoalInbox.tsx` surface: own row visible, no access
scare panel, and the narrow offline capture retains the row with the explicit
offline sentence. Narrow row text uses the existing ellipsis treatment.

Runtime repair and all after/release acceptance remain **unverified**; this
bounded step changes no runtime or test file and makes no commit or push.

## Continuation: GPT-6.1 Sol · 2684

Official takeover `6c4283828` preserves the published reproduction `1bfb42158`.
Current main `284246b6043c89f57b98d7f0b4e6f4bec1e6993e` was integrated in a
separate detached worktree; the predecessor's checkout and unpublished work
were not changed. BRIEF, AGENTS, PRD, current decisions through D-468,
BUILD_CONTINUITY, BUGFREE_GATE, the QA packet and issue reports were read.
The reported live failures and preserved before proof are the reproduction;
they were not rerun merely to confirm the known failure.

The runtime change is confined to `GoalInbox.tsx`: admit its protected bundle
only after `access.status === "verified"`, including manual error retry.
The seeker's own request query remains independent; the server's work-email
gate, copy, layout, money and schema are unchanged.

The two inbox suites now pass **35 tests**. Their initial run passed the new
dispatch/retry cases but failed five older cases while the lazy route chunk
was still loading. Static module preloading resolves that test-setup race;
no assertion or production chunk boundary was removed. The unchanged bundle
and server-session suites passed **67 tests** in the initial changed-path run.

The existing browser probe passed **18/18 scenarios**: seeker, verified,
code-required, failed-access/retry, empty and own-list failure/retry at each
of 1280, 390 and 320 pixels. Non-verified scenarios made zero protected calls;
verified scenarios made exactly one inbox-only bundle read after the access
response. No 403, page error, private-identity canary or horizontal overflow
was observed. Keyboard filter/search/reset and retry checks passed; loaded
seeker rows survived offline. Empty-state links were checked without inventing
a conversation. This is local synthetic HTTP/browser proof, not live auth.

```sh
env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" LANG=en_US.UTF-8 node design/goal-ui/captures/bug-2089/capture.mjs design/goal-ui/captures/bug-2089 after http://127.0.0.1:32684
```

The Vite server used `envFile: false`, `VITE_APP_ID=skipwait` and port 32684;
it was stopped after capture. No provider/email/production configuration was
loaded. Inspected `after-verified-1280.png`, `after-seeker-390.png` and
`after-access-error-320-error.png`; the existing layout, own conversation,
anonymous pending-referrer row and actionable error state are preserved.
All after captures and ordered HTTP evidence are in `after-manifest.json`.

`pnpm check`, `pnpm build`, `node scripts/design-token-audit.mjs`,
`bash scripts/lint-deploy-migrations.sh` and
`node scripts/check-deploy-triggers.mjs` all passed. The production build
retained its missing optional environment-placeholder, mixed JSON-import
attribute, vendor-annotation and large-chunk warnings; none failed the build.
The full test suite is left to protected required CI, not represented as a
local pass. Required CI, exact production release and matching post-release
Live QA remain unverified. The issue stays open.
