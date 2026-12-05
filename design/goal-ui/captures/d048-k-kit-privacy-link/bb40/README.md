# Privacy account-controls link: preserved bb40 handoff

Handoff prepared **December 6, 2026**, GPT-6.1 Sol · bb40, on side branch
`agent/session/bb40-privacy-link-handoff`. Local verification below was run
**December 5, 2026**, against baseline
`8224048631b00f95d359cff16793d6e73a06e199`, then on
`agent/queue/d048-k-kit-privacy-link`. This work is **not landed** and bb40
is **not the current task holder**: the primary reports the claim lapsed and
the official task is now held by GPT-6.1 Sol · b4b3. This handoff neither
reassigns the task nor authorizes source repair. No commit, push, picker,
sign-in, email, payment or production action was performed by this worker.

## Scope and intent

The privacy reader wants predictable account controls and fears losing control
of their data. Keeping the same named link and destination reduces uncertainty
(Hirsh, Mar & Peterson 2012, as recorded in `docs/PSYCHOLOGY.md`). No new
telemetry is needed for the unchanged navigation.

The reference is the existing `GoalButton` and `DESIGN.md`: Instrument Sans,
ink outline, 6px radius and 44px phone target. The only runtime changes are
the import and wrapper in `TrustPrivacy.tsx`; no legal string, link child,
export, API, dependency, shared primitive or layout changed. The ratchet loses
only that page's allowance. All three existing test cases and every prior
assertion remain; the second case gains semantic/link/goal-style checks.

10/10 precheck: readable policy and real semantic link on every viewport;
keyboard focus and Enter; guest access to Settings and its existing sign-in
gate; no overflow; no changed disclosure, destination or invented success.
Offline/error behavior remains the existing anchor/navigation behavior, not
a new mutation. Actual offline and supported-language journeys were not run.

## Commands and results

- `node --version`: `v22.23.2`; `pnpm --version`: `10.34.7`.
- `pnpm install --frozen-lockfile`: exit 0, 1,146 packages reused, zero
  downloaded, no manifest/lockfile change. Existing ignored-build-script
  warnings were retained; no approval or package addition was made.
- `pnpm build`, before and after: exit 0, including prerender and postbuild.
  Existing unset-public-env,
  chunk-size, annotation and JSON-import warnings remain.
- Red first: `pnpm vitest run client/src/pages/trustPrivacy.test.tsx`:
  exit 1, 1 failed / 2 passed, expected missing `goal-button` test id on the
  unchanged Kit source.
- Focused final: `pnpm vitest run client/src/pages/trustPrivacy.test.tsx
  client/src/pages/goal/policy/policyText.goal.test.tsx
  client/src/pages/goal/policy/policyRetirement.test.tsx
  client/src/test/goalDesignRatchet.test.ts
  client/src/components/goal/goalAtoms.test.tsx`: exit 0, 5 files / 66 tests.
- `pnpm check`: final exit 0. The first attempt
  exceeded a 120-second shell timeout. A retry found the added Testing Library
  query's unsupported `exact` option; removing that option preserves the string
  name's default exact match. The final compiler result supersedes that retry.
- `node scripts/design-token-audit.mjs`,
  `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`: each exit 0.
- December 6 handoff guards rerun only the source/evidence comparison,
  source-freeze checks, proof scan and whitespace check. December 5 build,
  compiler, tests and browser journeys were not rerun or relabelled.
- Full local suite was not run. Required CI, protected landing, canonical
  release, signed-in journeys and Sentry acceptance remain unverified.

Some shell relay requests timed out after starting their commands. Their
completed saved output confirmed the build, compiler and focused-test exit
codes; no uncertain command was blindly duplicated.

## Browser evidence

`capture.mjs` starts and stops its own loopback static server and Chromium,
serves the real production build/prerender with the normal client entry, and
uses clean contexts with service workers blocked. No service was contacted:
external requests are blocked; API requests are fulfilled locally. Existing
Playwright 1.62.1 and cached Chromium were used without a browser install.

`before-*` and `after-*` preserve full-page, section-09 viewport and keyboard
focus PNGs at **1280×900, 390×844, 320×664**. `*-browser.json` holds exact
bounds, fonts, links, nine headings, text, errors and interception evidence.
The worker visually inspected all three after section captures: readable,
no clipping and no horizontal overflow. Primary inspection remains separate.

All six before/after article-text SHA-256 values are identical:
`9cf1987ceb545e730a9a9d7f982704825565735849151b192707eeb966ee435d`.
The actual control remains an `A` to `/settings`, without an enclosing button
or `data-g-primary`. Before: 187.65625×46px, 18px radius and Kit shadow.
After: 176.609375×40px desktop, 176.609375×44px phone, 6px radius,
`rgb(10, 10, 10)` border. Document widths equal the three viewport widths.

Both before/after capture passes used a generic local HTTP-401 auth response;
their identical known auth console errors are preserved rather than hidden.
The navigation pass uses the real tRPC anonymous-null envelope and proves
both Enter and pointer click reach Settings at every size. Selecting Privacy
shows the real sign-in link returning to `/settings?section=privacy`.
`navigation-*-guest-settings.png` and `navigation-browser.json` record this.
There are no page exceptions. Missing local WorkOS client-id console messages
remain; the navigation pass has no tRPC transform/HTTP-401 error.

**Known pre-existing focus mismatch:** focus is visible and keyboard-operable,
but the global stylesheet computes the same blue 3px outline before and after
(`oklch(0.452 0.313 264.05)`), rather than the goal ink ring. The after control
has no shadow. No shared CSS or primitive was changed in this bounded task;
do not claim the ink-focus criterion passed.

**Diagnosis and proposed future remedy, not implemented:** the unlayered
`client/src/index.css:173` applies `outline: 3px solid var(--primary)` to
focused links. The ink ring at `client/src/index.css:327` requires a
`.g-scope` ancestor. `GoalStaticFrame` does not provide that scope, so its
Privacy link retains the global outline. The smallest proposed local fix is
adding `className="focus-visible:outline-none! focus-visible:shadow-g-focus"`
to this page's `GoalButton`. The current holder must verify the compiled
outline, ink shadow, keyboard behavior and clipping in a real browser before
claiming that remedy works. No focus fix or separate defect row is created
by this handoff.

`source-parity.json` verifies the candidate is byte-identical to the original
after exactly the approved import/wrapper replacements and that the JSON
ratchet change is exactly the single TrustPrivacy removal. `baseline.json`
records the immutable source HEAD and SHA-256; `compare.mjs` reads the original
source using `git show` at that exact SHA, without publishing another legal
source copy. `receipt.json` retains the browser comparisons and image hashes.

Raw command logs and the original `baseline-source.txt` were moved without
discarding evidence into a unique private directory under the Git common
directory's `agent-handoffs` folder. Its manifest records file hashes and
sizes; the absolute custody path is kept in the private handoff only. This
README preserves concise command/results publicly. The generated proof scan
found no credential-shaped token; the only email in retained rendered-policy
evidence is the site's existing public support address. The final guard receipt
records the retained-file count, byte size, scan results and frozen-source hashes.
