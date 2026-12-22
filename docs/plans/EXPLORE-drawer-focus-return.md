# EXPLORE-drawer-focus-return: keep the keyboard seeker's place after closing a referral drawer

| Field | Value |
|---|---|
| Task / tier | `EXPLORE-drawer-focus-return` / Tier 2 |
| Lane / branch | `explore-drawer-focus-return` / `agent/queue/explore-drawer-focus-return` |
| Row / epic | `ROADMAP` / `ROADMAP` |
| Decision / synced to | [D-1122](../decisions/D-1122.md) / `D-1122` |
| Inspected base | `f53d49d7f25eaacab943184c7c2ef8a6328b167b`; fetched `origin/main` `62f869c5088a33f0a0c4c95d1450524b238c8327` adds unrelated D-1121 public-chrome touch targets |
| Depends on / priority | none / computed by the picker, no override |
| Status | todo — documentation registration only; no runtime claim, repair or release |

## 1. Person, goal and authority

**Human:** A seeker comparing jobs with a keyboard closes the referral drawer to keep browsing.
They want to retain their place, fear repeated navigation and expect focus back at the same result.
Use Fogg's effort/ability principle, [PSYCHOLOGY, “Effort is the enemy”](../PSYCHOLOGY.md): remove
unnecessary navigation without inventing progress. They would thank us for predictable focus.
Growth loop **L6, saved progress**; no referrer behavior or paid-send path changes.

This repairs the existing [GoalDrawer/GoalSheet §4.10 contract](D-048-phase-2-spec.md#410-goaldrawer--goalsheet--source-find-a-referralcss42-105127-141-referral-queuecss201-227-page-findmjs48-95-briefmd275-280725751):
“Esc closes; focus returns to the trigger.” D-437, D-153 and D-434 bind the keyboard journey;
D-200/D-085 authorize registration, not runtime work outside the picker. No new visual design,
product rule or owner approval is needed. Preserve [DESIGN](../../DESIGN.md) and
[device principles](../design/DEVICE_PRINCIPLES.md); do not restore the old spec's superseded
breakpoint: current `DOCKED_DRAWER_QUERY` is `(min-width: 1024px)`.

**7/10, changeable. Strongest counterargument:** pointer/touch users can still continue and a
keyboard user can recover via the skip link. No conversion effect or pointer-specific failure
was measured; this is not demonstrated P0 breakage. A careless repair could steal legitimate
outside focus from a desktop nonmodal drawer, so that negative regression is mandatory.

## 2. Pre-fix evidence and source boundary

Canonical live probe: **2026-12-22T14:04:54.637Z**, clean signed-out Chromium at **1280×900** and
**390×844**, QA marker `window.__swQaTraffic = true`, all browser mutation methods aborted.
Web `git-commit` **`a1ab409da1b5fe414d93af1faff41345e8451735`**; API readiness HTTP **200**,
ready, commit **`e623838a925bb008fe1173822d1ba49917d0348a`**.

1. Visit `https://skipwait.me/explore?q=product+designer&location=India`.
2. Focus **Ask for a referral** in the **Sarvam AI · Bengaluru** list item; press Enter.
3. Await the **Request a referral** dialog, press Escape and await its hidden/unmounted state.
4. Both widths: `activeElement === BODY`, `triggerFocused === false`; Tab reaches
   **Skip to main content**, not the next control after that result. Search/location remain in the URL.

Read-only evidence (never overwrite it as fixed-release proof):

- [Audit report](../qa/ceo-seeker-journey-20261222-8fac.md),
  [focus JSON](../qa/ceo-seeker-journey-20261222-8fac/focus-results.json) and
  [reproduction procedure](../qa/ceo-seeker-journey-20261222-8fac/focus-check.md).
- 1280: [opener](../qa/ceo-seeker-journey-20261222-8fac/1280-focus-opener.png),
  [after Escape](../qa/ceo-seeker-journey-20261222-8fac/1280-focus-after-escape.png),
  [next Tab](../qa/ceo-seeker-journey-20261222-8fac/1280-focus-next-tab.png).
- 390: [opener](../qa/ceo-seeker-journey-20261222-8fac/390-focus-opener.png),
  [after Escape](../qa/ceo-seeker-journey-20261222-8fac/390-focus-after-escape.png),
  [next Tab](../qa/ceo-seeker-journey-20261222-8fac/390-focus-next-tab.png).

These are **pre-fix observations only**, not full accessibility certification. The focus probe
did not test 320px, signed-in users, Close-button dismissal or pointer-specific behavior. It
proved no provider-preview, sign-in, send or payment success; mutations were blocked.

Inspected at the docs base (reread on the runtime task branch before editing):

- `client/src/components/goal/GoalDrawer.tsx:40–67`: controlled Radix root, `modal={!desktop}`;
  neither content branch includes a trigger, explicit opener capture or `onCloseAutoFocus`.
- Sole runtime consumer `client/src/pages/explore/AskDrawer.tsx:222`; forwarding
  `ExploreAskDrawer.tsx:40–43`; `Explore.tsx:207–237` opens the lazy drawer and clears the
  selected company after the 200ms close. Inspect the actual cold-lazy path, not just a warm harness.
- `client/src/components/goal/goalComposites.test.tsx:327–335` checks `onOpenChange(false)`
  only; its always-open prop does not prove controlled closure or restored focus.

This locates the investigation boundary, not a complete proven root cause or a prescribed patch.

## 3. Exact owned paths and unchanged contracts

Future runtime edits are initially limited to:

- `client/src/components/goal/GoalDrawer.tsx`: restore close-focus behavior while preserving
  the exported `GoalDrawerProps`, `GoalDrawer`, `DOCKED_DRAWER_QUERY` and `useIsDesktop` contracts.
- `client/src/components/goal/goalComposites.test.tsx`: red-first behavioral regression tests.

Status/evidence ownership only:

- `docs/plans/EXPLORE-drawer-focus-return.md` (this packet).
- `docs/decisions/D-1122.md` (implementation evidence/status, not a policy rewrite).
- `docs/plans/tasks/1383-EXPLORE-drawer-focus-return.json`.
- `docs/plans/assignments.json` (only this row's permitted status/evidence changes).
- `docs/qa/explore-drawer-focus-return/` (new, narrow future proof/capture folder).

The existing audit report and its evidence folder are **read-only references**, not owned paths.
If cold-lazy proof shows the opener must be captured in a caller before GoalDrawer mounts,
stop that expansion, name the exact additional path in the plan and coordinate ownership before
editing it; do not silently broaden `owns`, add a global focus listener or guess a stale opener.

No server, API, route, schema, migration, environment, switch, dependency, provider, price,
money, login, identity, privacy, legal-text, ranking, notification or deployment-setting change.
No draft persistence, analytics provider or new telemetry is needed. Keep existing billing and
sign-in semantics, URL/filter/scroll handling, draft lifecycle and accessible labels unchanged.

## 4. Red-first plan and 10/10 precheck (targets, not passes)

1. Recheck current decisions, duplicates and file holders before runtime work. Add a controlled
   harness with real external opener buttons; keyboard activation changes `open`, and dismissal
   actually removes the content. Run every close case in desktop nonmodal and phone modal modes.
2. First prove the exact-opener assertion red. Test **Escape and Close separately**, waiting
   through cleanup/exit so a callback-only assertion or still-mounted content cannot pass.
3. Cover two different invokers, repeated reopen and a first cold lazy mount. Capture the invoker
   **before Radix autofocus**; a later `document.activeElement` read inside focused content is not
   opener proof. Preserve current initial focus, title/context and phone focus containment.
4. Honor the person's intent on desktop: an outside click/focus that dismisses or moves out of a
   nonmodal drawer keeps the legitimate outside destination. Do not blindly `.focus()` on every
   unmount. Closing must never refocus a stale result, reopen the drawer or create a focus loop.
5. Missing/disconnected opener and direct/deep-link entry use a safe, meaningful existing
   search/list destination, not an exception, `BODY` reset or focus trap. A preserved connected
   outside target is not “missing opener.” Prove fallback behavior rather than assuming it.
6. Preserve URL query/location/company cleanup, browser navigation, selected-row and scroll
   behavior and existing draft retention/clearing. Do not add data writes or alter send/charge rules.
7. Keyboard/screen-reader users keep a visible, named focus destination and usable next Tab;
   inspect the accessibility tree and record the actual assistive-tech coverage, not conformance
   by inference. Supported-language labels retain their existing meaning; no locale-specific
   selector or invented copy. Unaffected referrer/admin surfaces must not acquire focus handlers.
8. At 1280, 390 and 320, retain desktop/nonmodal versus phone/modal behavior, 44px phone controls,
   safe areas, reduced motion and no horizontal overflow. Slow/cold chunk load, offline/lazy-load
   failure, empty results and read errors retain their existing truthful recovery without focus
   theft or a trap. Unwalked language/device/error variants remain explicitly unverified.

## 5. Verification and release acceptance

- Run `pnpm vitest run client/src/components/goal/goalComposites.test.tsx` red then green,
  plus the relevant existing Explore/Ask caller regressions named after inspection in the runtime
  plan. No mocked callback, source-text pin or static screenshot alone proves focus continuity.
- Full applicable gate: `pnpm check`, `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`,
  `LANG=en_US.UTF-8 pnpm vitest run` and `pnpm build`; exact-head required CI must pass.
- On the real built server/browser path, reproduce both Escape and Close at **1280×900**,
  **390×844** and **320px** (320 is new acceptance, not a claimed baseline). Exercise cold first
  load, warm reopen, multiple invokers, desktop outside intent and fallback. Preserve a comparable
  pre-fix run at 320 if reproducing it is possible; state any unavailable live-result baseline.
- Complete the seeker journey **signed in through the approved QA path**, as well as signed out,
  on desktop and phone before marking done. Use only approved QA identities; no credentials in
  artifacts. Use the QA marker and prevent unrelated mutations; stop before send, upload, code
  delivery, messaging, checkout or payment. Do not use canned replies for the focus step under test.
- Store scripts, focus observations and 1280/390/320 before/after screenshots under
  `docs/qa/explore-drawer-focus-return/`, paired with the exact component path. Record DOM focus
  identity, dialog hidden/unmounted state, forward Tab destination, URL/filter/draft/scroll state,
  media mode, viewport, browser and mutation guard. A changed live catalog must be identified
  honestly; do not silently substitute a fabricated Sarvam result.
- After protected landing, verify the **baked live web SHA** and API readiness/its own commit,
  then run the same canonical path and capture after-proof on that release. An upload or an API
  SHA alone does not establish which drawer code the browser ran. Required CI and live proof
  remain separate. No calendar hold or second release word is introduced.

**Metric:** exact connected-opener restoration and forward-Tab continuity for every recorded
close/media/invoker/reopen case, with zero outside-focus theft and unchanged journey state.
Baseline Escape restoration: **0/2 observed viewport cases**. The target is every eligible
recorded case, not a production conversion claim. No conversion/revenue effect was measured;
there is no money-path change. Record failed and unwalked cases, not only successful ones.

D-442/D-443/D-528 scores require their actual journey evidence: **no 10/10, Gauge 8/8 or
Agent 4/4 is established by registration or a focused test**. This work repairs a keyboard
interaction, not agent API parity or the whole platform's accessibility.

## 6. Overlap and handoff

The primary's queue, decision files and fetched origin-ref registration/subject scan found no
exact GoalDrawer focus-return repair. Referrer custom-dialog inert/focus and conversation inline
focus are separate boundaries. #4683 universal acceptance, #4713 ask names,
`ASK-usable-while-signin`, `P1-ask-link-reachability-line` and company touch-target work do not
register this repair. An earlier scan saw 89 open PR titles, but later shared GraphQL **and** REST
quota exhaustion prevented exhaustive current PR metadata/file checks. **Overlap clearance is
incomplete:** the builder rechecks it before editing, preserving concurrent ownership.

`todo` — D-1122 registration, 22 Dec 2026. No runtime row claimed by this docs session.
Remaining: red/green runtime proof, full gate, signed-in/browser/error-state acceptance,
exact-head CI, protected landing and exact-release canonical verification. No owner question
is raised for restoring the already-required focus behavior.
