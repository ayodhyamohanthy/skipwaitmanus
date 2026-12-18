# Mobile v2 proof

## Released (Dec 3 2026, MOBILE-v2-release, D-435 (4))

Both switches are now true on disk (`MOBILE_LANDING_V2` in `shared/landingContent.ts`,
`MOBILE_SIGNIN_V2` in `client/src/pages/goal/sign-in/GoalSignInPage.tsx`). The journeys
run in `e2e/mobile-v2-release.e2e.ts` against the local real API and a throwaway MySQL 8
(the CI `e2e journeys` job), with no in-memory transform: the test refuses to start unless
both declarations read `true` on disk. `released/` holds the local run's PNGs, layout
receipts and journey receipts; CI uploads the same files on every run.

| Audience | Journey (390x664 and 320x568) | Captures in `released/` |
|---|---|---|
| Signed out | `/` one-screen landing -> search "acme.example" -> company drawer; unqualified `/sign-in` asks for the role first | `landing`, `signed-out-company`, `sign-in-role` |
| Seeker | landing -> `/sign-in?intent=seeker` -> email link + code (send/verify provider boundary simulated, real local session) -> `/explore` -> company -> composer with resume -> request sent -> Track | `seeker-initial`, `seeker-code`, `composer-company`, `request-success` |
| Referrer | landing "I can refer someone" -> work-email code only (no social, password or personal email) -> code (send/verify boundary simulated, seeded verified referrer session) -> `/referrer-setup`; signed-in referrer `/` -> `/referrer-home` -> queue -> Accept -> conversation with the seeker's name and file | `referrer-initial`, `referrer-code`, `referrer-signed-in`, `referrer-home`, `referrer-queue`, `referrer-accepted` |
| Desktop 1280x800 | `/`, `/sign-in`, `/sign-in?intent=referrer` keep the incumbent pages | `desktop-landing`, `desktop-sign-in`, `desktop-sign-in-referrer` |

Every capture asserts `document.documentElement.scrollWidth` and `body.scrollWidth` are no
wider than the viewport, and that each named control sits fully inside it: all 26 phone
layout receipts read 0 px overflow and 0 offenders, including the 320 composer that
read 45 px before the #1932 shell repair. `desktop-unchanged-1280.json` records an exact
PNG `Buffer.equals` of `/`, `/sign-in`, `/sign-in?intent=referrer` and `/sign-in?intent=seeker`
at 1280x800 with the switches on (disk) and off (in-memory only): all four identical.
The local comparison spec is kept as `released/desktop-compare.e2e.ts.txt`.

Not covered here (stays with the founder or post-launch, D-434/D-435): a physical phone,
real screen readers, every language, a slow or offline network, real email delivery,
and the canonical live release. The landing-to-search and sign-in-completion comparison
runs after launch on real traffic; rollback is both constants back to false.

The sections below are the earlier candidate proof (PR #1932). Its `serve.mjs`,
`capture.mjs` and `keyboard.mjs` required both switches false on disk, so they now refuse
to start; they are kept as history.

## Candidate proof (PR #1932) — not activation acceptance

These scripts render the existing app through the existing production-mode Vite
configuration. An `enforce: pre` plugin checks an exact, unique source match in
Home and GoalSignInPage, then changes only the two default props **in memory**.
Both exported mobile constants must stay false on disk. Source SHA, per-file
SHA-256, replacement strings and actual transform matches appear in the receipt.
The server refuses source drift. No UI, authentication method or release switch
is edited. The `/api` proxy points only to `127.0.0.1:34161`.

Run from the repository root with a minimal environment:

```sh
env -i PATH="$PATH" HOME="$HOME" NODE_ENV=production node design/goal-ui/captures/mobile-v2-release/serve.mjs
env -i PATH="$PATH" HOME="$HOME" node design/goal-ui/captures/mobile-v2-release/capture.mjs
```

The fixed browser origin is `http://127.0.0.1:4311`. All other browser HTTP traffic
and external WebSockets are blocked; service workers are blocked. Browser API
requests never reach the proxy in this phase. Auth uses the existing harness's
tRPC `auth.me` null response; passkey availability is explicitly false. Only OTP
send and rejected verify transport are simulated. Unknown APIs fail the receipt;
referral creation is never mocked. No real email is sent. Each viewport gets a
fresh context, no authenticated identity, no cookies loaded, and no credential
state, trace, headers or request payloads saved. Fictional reserved-domain emails
are used. Passkey availability/auth configuration are controlled fixtures, not
claims about deployment. The inherited local-environment auth fallback is not
production authentication proof.

Screenshots and `summary.json` are generated in `candidate/`. A failed run exits
nonzero and saves a failure screenshot; inspect the receipt before claiming a
pass. Controls are checked for visible, scroll-reachable boxes and zero
horizontal overflow. Initial control boxes are measured before any scrolling;
scroll-reachable is not a claim that every recovery control fits above the fold.
Cold Vite compilation gets a separate 60-second navigation/readiness allowance;
each control still has a 12-second assertion timeout. Desktop retains inline alternatives rather than a phone
sheet. These are Chromium viewport captures, not physical-phone/keyboard/AT,
every-language, authenticated or canonical-live journey evidence.

For switch-off desktop comparison, stop the candidate server, restart it with
`MOBILE_V2_CANDIDATE=0` in the minimal environment, then rerun capture. Results go
to `switch-off/`; the capture itself never changes flags. A completed signed-out
run is necessary but insufficient: genuine local authenticated seeker/referrer
journeys, the required comparisons, physical-phone checks and the packet's live
release acceptance remain separate. No activation permission is implied.

## Preserved retry failure and diagnostic boundary

`candidate-initial-failure/summary.json` preserves the original 36-state failed
run and its desktop retry screenshot. `diagnosis/reproduction.json` compares
normal seeker entry with malformed-link recovery using value-presence booleans,
DOM identity and alerts; no entered values are logged. Both retain the email,
error and enabled retry immediately after HTTP 503 and scrolling. DOM replacement
and cleared email were observed around some file-path screenshot calls.
`diagnosis/isolation.json` and `diagnosis/file-write-probe.json` retain the
buffer-only and separate-file-write controls. No navigation or HMR reload was
observed; the precise mechanism remains unverified. This is not evidence that
the authentication application itself caused the reset.

The harness now takes screenshots into memory and writes artifacts only after
the browser closes. It additionally asserts input-presence booleans remain
unchanged across every screenshot, keeping all retry and overflow checks. It
never refills to hide a reset. Existing output is renamed to a timestamped
`candidate-prior-*` or `switch-off-prior-*` directory before a rerun, not deleted.
Read the latest receipt for the actual result; these diagnostics are not a pass.

## Full-page capture side effect: instrumented cause

`diagnosis/viewport-comparison.json` records the controlled comparison. During
full-page desktop referrer-code capture, the 1280×800 window and visual viewport
transiently became **1×1**, then returned to 1280×800. The phone media query
changed false → true → false. The responsive branches in
`client/src/pages/goal/sign-in/GoalSignInPage.tsx` changed, replacing the code
input with an empty email form. Viewport-only captures of seeker HTTP503 and
referrer-code states retained the original inputs at exactly 1280×800. This
supersedes the earlier file-path/artifact-I/O hypothesis; deferring writes alone
did not prevent the full-page failure.

`candidate-fullpage-diagnostic/` preserves the latest failed full-page run;
`candidate-initial-failure/` remains intact. Acceptance screenshots now use
`fullPage: false`, including failure screenshots. Every normal capture asserts
the PNG dimensions and post-capture window equal the requested viewport, the
original input nodes remain mounted, and input-state booleans are unchanged.
All functional, retry and horizontal-overflow assertions remain. Each image
shows exactly one viewport; below-fold controls are checked by scrolling and
their measured boxes, not misrepresented as initially visible.

**Real browser resize recovery remains a separate, unverified potential gap.**
The harness change does not fix or certify state preservation when a real user
crosses the phone breakpoint. No product source or production constant changed.

## Candidate journey against the disposable E2E MySQL server

`e2e/mobile-v2-release.e2e.ts` is discovered by the existing CI MySQL 8 journey
job (`pnpm e2e`), before any activation. It starts its own production-mode Vite
server on `127.0.0.1:4312`, using the repository config, an empty temporary env
directory, and only a loopback API proxy (`E2E_PORT`, default 3100). Home's prop
and GoalSignInPage's default are changed only in memory using the same exact,
unique source targets and SHA-256 drift checks as `serve.mjs`. Unlike that
signed-out script, this spec accepts either original mobile flag value and
checks the original declarations and source hashes remain unchanged afterward.

The E2E candidate uses an `enforce: pre` **load** hook for those exact two module
IDs, not a hash comparison against a transform hook's input. In-process
Playwright can transform Vite-loaded TSX before that transform hook, so its
bytes need not equal the raw source. The load hook re-reads the disk source,
requires its SHA-256 to match the original snapshot, requires exactly one
replacement target, and returns only the intended in-memory substitution to
Vite's normal downstream transforms. The per-target match assertions and final
unchanged-disk checks remain mandatory; no source guarantee or journey assertion
is relaxed. This changes only the E2E generator, not `serve.mjs` or app source.

```sh
# Discovery only: does not start Vite, the API, or MySQL.
pnpm exec playwright test -c e2e/playwright.config.ts --list
pnpm check
# Requires disposable local MySQL 8, the E2E database URL and installed Chromium.
# prepare resets the E2E database: never point E2E_DATABASE_URL at real data.
pnpm build
node scripts/e2e-server.mjs prepare
pnpm exec playwright test -c e2e/playwright.config.ts e2e/mobile-v2-release.e2e.ts
```

Each 390×664 and 320×568 journey has fresh seeker and seeded-referrer contexts.
Only the seeker email-code send/verify provider boundary and posting preview
are simulated; verify establishes a genuine local dev-auth session. Directory,
auth.me, referrer access, quote, upload and referral creation reach the real
backend. Setup reuses or creates only the synthetic `acme.example` directory
entry through the seeded administrator API. Each created request is withdrawn
by its owner in `finally`, after the accepting referrer steps back through the
existing own-request API. The seeker returns to `/explore` after simulated
provider completion and searches again using the real search UI. The selected
company's native drawer handles link, reasons, file selection and send without
direct navigation to `/ask`. The new request must reach the real referrer inbox;
its exact-ID deep link opens the decision pane. Locked preview/file denial and
hidden name/filename are checked before the real **Accept & connect** action;
the resulting conversation must reveal the name and permit the uploaded file.
Missing delivery, controls or acceptance fails the test, never a conditional
skip. Cleanup reconciles the owner's own status, steps back if approved, checks
document access is revoked, then withdraws only that request. Browser external HTTP/WebSocket traffic
and service workers are blocked; no email, provider login or payment is needed.

The guard additionally permits only the exact POST
`/api/auth/passkey/login/options`, after checking the browser request's origin
is `http://127.0.0.1:4312`. It reaches the real loopback-proxied backend: the
handler generates local WebAuthn options and stores an expiring challenge, with
no email, external-provider call, session creation or spending. Passkey
availability, challenge responses and UI are not mocked or disabled. The
receipt lists this path under `realAllowedAuthPosts`; all other unsimulated
auth/payment mutation paths remain blocked by the existing guard.

Viewport-only `mobile-v2-*.png` files check dimensions, control boxes and
horizontal overflow, with first-screen checks on landing and initial sign-in
controls. The attached sanitized receipt records original flag declarations,
source hashes, transform matches and the real/simulated/gap distinctions; it
contains no cookies, auth state, headers, codes or request bodies. The additional
CI upload retains only these PNGs and the receipt JSON for 14 days, not traces
or credentials. Existing failure-artifact handling is unchanged.

`e2e/mobileV2Capture.ts` writes each exact-viewport PNG and
`mobile-v2-receipt-layout-${name}.json` **before** any hard layout assertion.
The JSON contains viewport/document/body widths, control geometry, helper-source
SHA-256 and up to 25 horizontally out-of-viewport elements with allow-listed
tag/role/test-ID/class, boxes and computed sizing/grid/position styles. It never
reads text content, form values, element IDs, account IDs, headers or cookies;
numeric/dynamic test IDs are redacted. The existing receipt glob includes these
diagnostics without a workflow change. Zero-overflow, control bounds and
first-screen checks still fail strictly; recording a failure does not waive it.
CI must capture the actual authenticated 320px failure before a product fix is
chosen; an isolated drawer fixture is not evidence of its cause.

Discovery/typechecking are not journey execution. Without local MySQL/Docker,
the real journey remains **not executed locally** until its CI run proves it.
The main TypeScript project excludes E2E files. For a direct spec check, create
an external temporary `tsconfig.json` extending the repository's absolute
`tsconfig.json`, with `include` containing the absolute spec path, `exclude: []`,
and `compilerOptions.incremental: false`, then run `pnpm exec tsc --project`
against that temporary config. Keep the temporary file out of the worktree.

Even a green run is not desktop comparison, real provider/email, physical-phone,
keyboard/screen-reader, every-language, offline/slow-network or canonical-live
release proof, and grants no activation permission.

## Independent native-keyboard and denied-storage proof — pre-fix history

`node design/goal-ui/captures/mobile-v2-release/keyboard.mjs` was actually run
on December 2, 2026, against source `6fc918b2652407193f9288a3ce99464b9d881c9b`.
The preserved `keyboard-before-focus-fix.json` records **12/14 scenario passes, 2 failures**
and 19 exact-viewport PNGs at 390×664, 320×568 and 1280×800. It exits **1**;
this is not a keyboard-accessibility acceptance pass.

- All three sizes: both direct role controls were reached with native Tab and
  had visible focus; Enter selected each role. Named headings, email labels and
  initial controls passed. Carried referrer intent offered no social/password
  method. Both initial forms rendered with local/session storage getters
  throwing `SecurityError` (5/1 denied accesses per entry), without a page error.
- Both phone sizes: native Enter opened the named methods sheet. Thirteen Tab
  and thirteen Shift+Tab presses each stayed inside and reached all six named
  controls with visible focus. **Escape closed the sheet but left focus on
  `BODY`, not the “More ways to sign in” trigger.** Both checks failed at
  `escape-focus-restoration`; no assertion was skipped or weakened.
- Failure surface: `client/src/pages/goal/sign-in/GoalSeekerForm.tsx` and
  `client/src/components/goal/GoalSheet.tsx`. See
  `keyboard-sheet-tab-contained-{390x664,320x568}.png` and
  `keyboard-failure-more-methods-keyboard-{390x664,320x568}.png` (explicit files,
  not full-page captures). The 320px contained sheet, 390px Escape failure and
  1280px role-focus image were visually inspected.

The runner owns preview PID **96133**, started with a minimal environment and
the documented `NODE_ENV=production`; shutdown is verified and port 4311 is
free. It refuses an occupied port. That run's source/harness hashes, PNG hashes and
dimensions were checked; both on-disk switches remain false. There were zero
uncaught page errors, unexpected APIs or auth mutations. External HTTP/socket
traffic and service workers were blocked; only local Vite HMR was permitted.

Earlier blank-render attempts remain historical records in `previousRuns`;
some early filenames were reused. Only the latest top-level screenshot hashes
are verified current artifacts. The documented production environment resolved
the blank render; the earlier HMR-only correction had not. This signed-out,
fake-auth-boundary proof sends no email, creates no genuine session and never
mocks referral creation. It is not screen-reader certification, physical-phone,
real-provider, authenticated, all-language or live-release proof. Focus return
still required repair at that source; the completed post-fix rerun is recorded
below. **Activation is not authorized**.

## Completed switch-off desktop comparison — signed-out simulation only

The existing candidate capture at
`52d4e66daae3dccb7acc341d309051f3911c65c1` and the actual switch-off run at
`7e90e0cb277f28b81dd55e7227ff745e628bd7f5` each passed **39 states**: 13 at
390×664, 13 at 320×568 and 13 at 1280×800. The incumbent preview used the
existing `serve.mjs` with a minimal environment and `MOBILE_V2_CANDIDATE=0`;
neither in-memory replacement was applied. `fullPage: false`, exact PNG/window
dimensions, input-node continuity, input-state, functional retry and overflow
assertions stayed enabled. Both runs recorded zero failures, horizontal
overflow, page errors and unexpected API calls.

`desktop-comparison.json` records all 13 desktop state pairs, each file's actual
SHA-256 and exact `Buffer.equals` result: **13/13 PNGs are byte-for-byte
identical**, with no tolerance, normalization or unexplained mismatch. Candidate,
incumbent and current transform-target source hashes agree. Git comparison also
found no changes in `client/`, the shared landing/email-link files, Vite config,
package manifest or lockfile between the recorded commits. Both exported mobile
constants remain false. The older candidate metadata is retained, not relabeled
as a fresh capture of the newer commit.

The actual incumbent receipt and 39 viewport images are in `switch-off/`.
Desktop home and referrer-code images and the 320×568 incumbent home were
visually inspected. Original failing receipts and diagnostic directories remain
unchanged. `preview-lifecycle.json` records the verified task-preview PIDs and
shutdown; no generic server was stopped. No additional test suite, build, E2E,
CI, UI, authentication method or production setting was changed for this run.

This proves only signed-out/transport-simulated desktop visual parity for these
13 states. It is not genuine authentication, physical-phone, real provider or
canonical-live proof, and it does not resolve the separately documented real
browser resize-recovery gap or authorize activation.

December 2 source-fix update: Escape left focus on `BODY` at 390/320 in the
preserved browser proof. Optional native `Dialog.Trigger` support in `GoalSheet`
and the existing More ways button wired through it in `GoalSeekerForm` now fix
focus return in source: the regression was RED (2 failures), then GREEN (4
focus/reset tests); all 71 combined focused tests and typecheck passed. The
unchanged browser keyboard rerun subsequently passed as recorded below. Last CI run `46808445680` passed 128
existing E2E tests; the new journeys were blocked by an overbroad local-passkey
challenge guard, now corrected, but the full journey remains unverified. CI
unit shards were all green; local full Vitest had 32 file failures under load,
so no local full-gate pass is claimed. Draft PR #1932 remains pending CI
acceptance; both mobile switches stay off, and activation is not authorized.

## Post-fix native-keyboard rerun — 14/14 bounded checks passed

On December 2, 2026 (05:30:11–05:31:29 UTC), the existing, unchanged
`keyboard.mjs` was syntax-checked and executed at immutable source
`f6a404bed34a7060cf8beda71155dce46e3216a2`. It exited **0**: **14/14 checks
passed, 0 failed**, with **19 exact-viewport PNGs** at 390×664, 320×568 and
1280×800. `keyboard-proof.json` is the current receipt; the pre-fix receipt is
preserved separately in `keyboard-before-focus-fix.json` and in Git history.

Native Tab/Enter role choice, visible focus, named headings/form labels,
referrer-only methods and both denied-storage forms passed at every size.
Both phone sheets contained all six controls through 13 Tab and 13 Shift+Tab
presses each. Escape closed each sheet and the final focus assertions confirmed
the trigger was active and `:focus-visible`. The actual return-focus images
were visually inspected:
- `keyboard-sheet-escape-restored-390x664.png`
- `keyboard-sheet-escape-restored-320x568.png`

All 19 current PNG SHA-256 hashes/dimensions and the unchanged harness hash
`9fee190bb977efbbb289bb7a6a771c84d9845b3e79abf1a1eb32b78a7c3f04d4` were
verified. There were zero page errors, unexpected APIs or auth mutations.
The runner's own preview PID **16297** was stopped in cleanup; port **4311**
was confirmed free. No script, assertion or product source was changed for
this rerun; both disk switches remain false. This remains signed-out,
controlled-auth-boundary Chromium evidence—not screen-reader certification,
physical-device, real-provider/email, authenticated or production-release proof.
It authorizes no activation.

Synthetic drawer exploration (December 2, 2026): the isolated 320×568 filled
and sending states measured 0px overflow, not CI’s 45px failure. The inconclusive
evidence is archived outside this repository; actual failing-state CI diagnostics
remain pending, and no product fix is claimed.

## December 2 shell-overflow repair — Cline GPT-6 · cd50

Downloaded CI 46823854398's candidate PNG/layout artifact before choosing a
repair. The 320px composer screenshot fits its drawer, but the document and
underlying shell header/main/navigation are 365px wide. The retained real-CSS
`shell-layout.mjs` runner reproduces this without an API or provider: a signed-in
seeker's ready/loading/error top bar reaches 364/362/388px at 320px. Its explicit
44px account-menu fixture mirrors the adapter's phone slot. It exercises real
GoalShell source, tokens and Tailwind, with only presentation props supplied.

The phone-only repair bounds the grid, leaves the decorative beta badge on
desktop, and wraps failed-balance copy above its existing Retry action in an
88px header. It preserves every existing control, text, API and switch.
Two new component tests were RED (2 failures, 26 passes), then the combined
shell/sign-in/login/landing set passed 88 tests. Typecheck, build and broader
journey results are recorded separately when complete.

`shell-overflow/before/summary.json` records three failing 320px seeker states;
`shell-overflow/after/summary.json` records 18/18 passing states (seeker/referrer,
ready/loading/error, 320/390/1280), zero page errors and zero horizontal overflow.
All six 1280px before/after PNGs were compared byte-for-byte and match. The
bounded PNG subset includes both narrow ready/error states and phone/desktop
controls; these actual images were inspected. The executable runner writes a
receipt and viewport screenshots before failing a fit assertion:

```sh
NODE_ENV=production node design/goal-ui/captures/mobile-v2-release/shell-layout.mjs /tmp/mobile-v2-shell-layout
```

This is component/CSS proof, separate from the real-API MySQL candidate journey,
canonical release, physical-device and assistive-technology acceptance. Both
mobile constants remain false; no activation or completed release is claimed.
