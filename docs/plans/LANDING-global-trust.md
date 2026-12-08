# LANDING-global-trust: an honest global landing with two clear next steps

| Field | Contract |
| --- | --- |
| Status | See the single continuation status line below; local progress is recorded in §7, acceptance remains incomplete |
| Authority | Dec 7 approval preserved at `2fa251e721e1b3f95578804b2002881a139abcc3`, later exact-concept correction in PR #2321; reconciled in `docs/DECISIONS.md`, checked through D-478 |
| Task / branch | `LANDING-global-trust` / `agent/queue/global-trust-landing-acceptance-20261207` (claimed at `7bb6763b3`) |
| Tier / lane / size | 2 / `landing-global-trust` / M, one bounded presentation slice |
| Version / order | Existing `ROADMAP` row and FIFO position retained; no Base/v1 promotion or new version gate |
| Dependencies | None: required landing/search primitives are already merged; file overlap is not an output dependency (D-314) |
| Inspected source | Continuation `06b773238d875a8bceb59cdabe3a0ecff1e9c240`, 2026-12-07; includes main `7b3f60e91` and the `9fbaeace8` test repair. Frozen runtime/build proof names `d7eb43bc4`, not this merge's baked identity |
| Growth | L1 demand-to-supply and L4 employee request-inbox |

## 1. Person, outcome and limits

Human: a first-time seeker wants reliable access without spam or hidden fees;
a referrer wants control, relevant requests and protection of their reputation.
The first five seconds should explain private job-referral requests and offer the
right action. Search before sign-in lowers effort (Fogg Behavior Model,
`docs/PSYCHOLOGY.md`, “Effort is the enemy”); voluntary referring preserves autonomy
(Ryan & Deci 2000, the following row). Both people should thank us after seeing
exactly how the service works.

The owner reviewed the global concept and approved implementation. The later
exact-concept owner instruction `phonemsg-01M97J2Q9XFY5KK7KECC1V6PGC`, recorded in
[PR #2321](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2321),
governs the header, hero, story band, motion and responsive presentation. Preserve
black/white, embedded Instrument Sans, the two-line “Get referred by” / “people who
work at” heading, stable brand wordmark and reserved company-wordmark geometry,
decorative dotted globe and clear search. The concept removes the landing photo
band, company logo grid, proof sections and sourced Ashby hero line; do not restore
them. Existing `/how-it-works`, crawler-linked company pages and metadata retain
their separate contracts. The continuation repairs the named defects within that
concept; it does not commission a new landing composition.
The aspiration to become #1 is a goal, never an unsupported public ranking claim.
The concept is design direction, not proof of live behavior or a new authority to
change payments, privacy, identity, fairness, flags, legal text or provider settings.

Binding: D-153 says “promise only what works”; D-443 requires public pages readable
“without our JavaScript”; D-437 requires proof for “any user”, “any device” and
“any location”. D-438 supplies the slow-network budget below. D-477 retains Goal
tokens and separate search/shell work. D-478 private scoring remains off. The Dec 7
addendum and later exact-concept correction supersede only the older D-449 landing
presentation. D-200/D-202 and D-373 (6) permit this docs-only continuation recovery;
ordinary claims, FIFO and protected CI remain. Registration is not an implementation
claim or proof that the already-deployed landing passes its acceptance.

## 2. Current contracts and integration

- `Home.tsx` / `HomeView` keeps one persistent `GoalLandingV9` responsive tree;
  its `phoneLanding` prop preserves `MOBILE_LANDING_V2` affordances and compatibility.
  Signed-in routing stays intact. Delayed mount restores query/focus/scroll and
  numeric selection offsets, then clears selection globals and resets focus/scroll.
  Selection direction and uninterrupted immediate handoff are not promised by the proof.
- `GlobalLandingHero.tsx` owns the shared header, hero, Search form and motion
  control. React and initial HTML use one real GET search to `/explore` with `q`,
  the shared 200-character `SEARCH_QUERY_MAX` and an accessible name describing
  company, job title and job-link search; the approved visible placeholder remains.
- Reuse `HeroLogoSlot.tsx`, preserve wordmark geometry and its illustrative/no
  endorsement qualifier. Existing ownership of `CompanyLogoGrid.tsx` and its test
  is retained for provenance, not an instruction to recreate the removed grid.
- English `GlobalLandingFaq` keeps the eight `GLOBAL_LANDING.faq` entries as the
  unchanged source for React, initial HTML and FAQ JSON-LD; do not substitute
  `LANDING_EN.homeFaq`. The landed Spanish `/es` and Brazilian Portuguese `/pt-br`
  integrations use their existing localized `homeFaq` fallbacks, with FAQ JSON-LD
  taking the exact same `global.faq ?? homeFaq` array as each visible FAQ.
  Preserve these existing locale routes; this task invents neither route.
  `LandingFaq.tsx` / `HOME_FAQ` and `/how-it-works` copy/defaults stay unchanged;
  the shared footer has only the narrow Startup Fame sizing exception in §4.
- `scripts/prerender-public-pages.tsx` / `landingSnapshot` builds one responsive
  initial tree, h1, labelled native search and mirror script, with unique content/SVG
  IDs and resolved labels. The existing mobile flag gates phone-only compact offer
  and consent-bar slots. Selection-only events mirror numeric offsets before mount.
- Integrate the merged company-logo, benefit, rotating-logo and universal-search work
  (#2270, #2275, #2284, #2277); stale registry statuses do not authorize redoing it.
  `STORY-trust-landing` is complete. `SEARCH-dual-bar-chips` remains a separate scope.
  Preserve `OFFER-claim-button-shell` (#2229) behavior and placement if present,
  including suppression, consent-bar clearance and the single black primary action.
  `OPS-og-image-v2` (#2289) retains metadata/image work. Ownership of `client/index.html`
  and `client/src/main.tsx` remains bounded to reveal/font work: source now requests
  the existing self-hosted `SW Instrument Sans` 400/500 weights, retaining the 1800ms
  fallback, canonical-snapshot/signed-in-hint guards, non-landing boot behavior and
  assets. Official cold action/LCP budgets fail (§7); continuous cold interaction
  remains unverified. No auth/session refactor.
- `scripts/live-qa-signed-in.mjs` now includes canonical `/`→own-home checks for the
  authorized demo seeker and referrer at 1280/390 through the existing navigate
  workflow and screenshots. `scripts/liveQaSignedIn.test.ts` fixture checks pass;
  actual canonical signed-in journeys remain pending.
  D-373/D-374 keep credentials in Actions: no new workflow input, secret transport,
  auth method, email, referral-request send or spend is authorized.

## 3. Target behavior and truthful copy

1. Keep one black **Search** commit, an accessible field labelled for the current
   universal search, and “Explore before signing in.” Keep a clearly visible
   **I can refer at my company** link using `referrerSignInHref()` in React and its
   same real work-email destination in initial HTML. Both actions precede artwork
   on phones, including short 320px viewports with consent controls present. This
   does not add a full initial-viewport containment gate at 320×568. At 1280×720,
   both actions must fit and remain usable; fix consent/action collisions at 1024
   and 1280 with a bounded layout/clearance repair, preserving offer and consent controls.
2. Use a self-hosted dotted globe derived from Natural Earth public-domain land
   geometry (https://www.naturalearthdata.com/about/terms-of-use/). Record exact
   dataset/version, source URL, derivation and licence in the asset README. It is
   decorative (`aria-hidden`, no interaction), with no pins, pulses, people,
   country counts or activity/coverage/partnership implication. No geolocation.
3. Restrained CSS transform/opacity motion only; reserve artwork and logo geometry
   so primary controls do not move. Honor reduced motion and saveData; pause hidden
   or offscreen animation. Supply an accessible manual pause for motion lasting
   over five seconds, including the logo cycle. Changing reduced motion after load
   must stop motion and update the control state, without overriding manual pause.
   Initial HTML without JavaScript
   must be static or have a working pause control, never an unpausable loop.
4. Correct only the existing story/FAQ facts within the exact concept using the
   following limits, checked against the integration head before writing copy.

| Topic | Allowed fact and boundary |
| --- | --- |
| Verification | A work-email code proves control of that address. Review is authorized for the target company; do not claim employment/background checks or employer endorsement. |
| Privacy | Each reviewing employee sees the seeker's name and résumé only after **their own acceptance** and while access remains authorized. Claiming alone grants neither. Do not imply data is hidden from its owner or authorized operations. |
| Choice | Employees decide whether to help, may pass, receive no SkipWait payment and should follow their employer's official referral rules. Do not claim every legacy acceptance enforces an ethics checkbox. |
| Cost | Use current `shared/moneyCopy.ts` and the existing banded allowance wording. Allowance is used at first eligible visibility; uncovered requests wait without spend. Keep existing refund, decline, withdrawal and reconfirmation qualifications; do not invent a free-send or refund promise. |
| Progress | Participants record request/referral progress; it is not independently employer-verified. Requested, accepted and Referred remain distinct. |
| Outcomes | No guaranteed human read, referral, interview or job; no vetted-candidate claim, fake testimonial/count, outcome-rate claim or synthetic social proof. |
| Unreleased work | Do not advertise coach, résumé/autofill suggestions or two-sided scoring while off; this task activates none of them. |

Keep the hero's existing company-logo qualifier visible. Publish no new statistical claim;
existing research figures must retain their source, date and limits if retained,
or remain on their existing `/how-it-works` surface. Never present research as
SkipWait outcomes. Keep pricing/help/privacy links and existing locale/language and
analytics consent. No query, email, résumé, company choice or private data in new
analytics payloads.

## 4. Exact implementation ownership

Use these paths only; reread them and their current callers before edits. Existing
exports remain compatible; new components are presentation-only, about 200 lines,
with no API, persistence or authentication contract changes.

- `client/src/pages/GoalLandingV9.tsx`
- `client/src/pages/goal/home/GoalMobileLanding.tsx`
- `client/src/pages/Home.tsx`: the shared responsive landing tree only; preserve signed-in home routing.
- `client/src/components/CookieConsent.tsx`: consent/action clearance only; preserve consent choices, persistence and analytics behavior.
- `client/src/pages/goal/how-it-works/LandingProofSections.tsx`: narrow exception
  for the existing Startup Fame image only: add `className="h-[54px] w-[171px]"`
  to reserve its existing dimensions and prevent footer-height changes from hiding
  consent at the same scroll position. Preserve image attributes, loading/decoding,
  artwork, links, wording, StartupBase and all `/how-it-works` copy/defaults.
- `client/index.html`, `client/src/main.tsx`: the bounded critical reveal/font repair described in §2, preserving existing boot guards and assets.
- `client/src/lib/device.ts`, `client/src/lib/device.test.ts`: retain the canonical document language (including existing `es` / `pt-BR` prerenders), default unset/invalid language to English and keep `deviceLocale` for Intl; preserve signatures and existing i18n persistence / `sw:language`.
- `client/src/pages/goal/home/HeroLogoSlot.tsx`
- `client/src/pages/goal/home/CompanyLogoGrid.tsx`: retained legacy ownership only, no grid restoration.
- Existing `client/src/pages/goal/home/GlobalLandingHero.tsx`, `LandingGlobe.tsx`
  and `GlobalLandingTrust.tsx`: the concept's shared composition, decorative art,
  story band and named repairs. Share content with prerender; no second rotator.
- `shared/landingContent.ts`: scoped typed landing copy; keep existing
  non-landing exports/defaults compatible. Import money lines; never fork them.
- `scripts/prerender-public-pages.tsx`: initial HTML, the same FAQ JSON-LD and
  boot handoff; mirror only `class="h-[54px] w-[171px]"` on the existing Startup
  Fame image for the §4 consent repair. Preserve other public-route output and escaping.
- `scripts/live-qa-signed-in.mjs`, `scripts/liveQaSignedIn.test.ts`: the canonical `/`→own-home checks in §2 only, through existing navigate/capture contracts.
- `.github/workflows/live-qa.yml`, `scripts/liveQaWorkflows.test.ts`: shared-job
  manual-`navigate` checkout correction and focused contracts in §7, implemented
  and locally validated, uncommitted at this checkpoint. The already-owned
  `scripts/liveQaSignedIn.test.ts` correction removes only the obsolete whole-file
  `ref: main` assertion and its title's `main` word; journey fixtures are preserved.
- `client/src/index.css`: scoped landing geometry/motion and existing font wiring
  only, existing `--g-*` tokens; no global reskin or new font/library/video/WebGL.
- Existing `client/public/brand/landing/globe.svg` (idle-fetched after first paint, injected as inline vector shapes: never an LCP candidate, never in the critical path) and `client/public/brand/landing/README.md`.
- Existing tests: `client/src/pages/GoalLandingV9.test.tsx`,
  `client/src/bootLandingEarlyReveal.test.ts`, `client/src/bootSnapshotReveal.test.ts`,
  `client/src/pages/landingMobileChoice.test.tsx`,
  `client/src/pages/home.snapshotParity.test.tsx`,
  `client/src/pages/homeSignedIn.goal.test.tsx`,
  `client/src/pages/landingEarlyReveal.test.tsx`,
  retained `client/src/pages/goal/home/companyLogoGrid.test.tsx` ownership (absent on the inspected head; do not recreate the grid),
  `scripts/prerenderPublicPages.test.ts`, `scripts/prerenderOutput.test.ts`.
- Existing focused contracts: `shared/landingGlobalTrust.test.ts` and
  `client/src/pages/goal/home/globalLanding.test.tsx`.
- `scripts/productCopyGuard.mjs` and `scripts/productCopyGuard.test.ts`: narrowly
  repair the product-copy acceptance scanner's false positive on a standalone
  guarantee question whose associated landing FAQ explicitly denies the outcome.
  Preserve all approved product copy; no runtime or dependency change.
- `client/src/pages/goal/how-it-works/landingFooterBadges.test.tsx`: existing focused
  Startup Fame React/snapshot sizing regression; run unchanged for this repair.
- `e2e/mobile-v2-release.e2e.ts`: its desktop-landing capture names the hero's one black commit, which
  the approved concept renames to "Search".
- Documentation: this packet, `docs/plans/assignments.json`, `docs/plans/GOAL_UI_COVERAGE.md`, `docs/DECISIONS.md`,
  `docs/PRD.md`, `docs/BRIEF.md`, `docs/KIT_V4_BUILD_PLAN.md`,
  `docs/plans/OPS-live-qa-runner.md` (the registered checkout exception only).

Read only: `GoalLanding.tsx`, `goal/home/LandingFaq.tsx`,
`goal/how-it-works/GoalHowItWorks.tsx`,
`client/src/lib/referrerSignIn.ts`, `shared/moneyCopy.ts`, `shared/search.ts`, the current search and
privacy/auth contracts, `DESIGN.md`, `docs/POSITIONING.md`, `docs/MAGIC_GAUGE.md` and
`docs/AGENT_READY.md`. Keep `/how-it-works` copy/defaults and shared helpers untouched;
the footer exception above permits only the existing Startup Fame image's two sizing classes.
If exact integration paths or a necessary contract differ, update this packet and
ownership before editing; do not expand opportunistically. No migrations, new
flags, environment keys, provider configuration, dependencies or legal edits.

## 5. Implementation and verification

1. Continue the existing claim/carrier and preserve #2321, current main, incoming SEO
   rulings/I18N work and prior evidence. Record overlap resolution. Capture
   desktop/phone and repeat cold-cache baseline measurements with verified throttle
   conditions; the prior local timings in §7 are not acceptance.
2. Add focused regression assertions for both audience actions, one primary commit,
   no-JS/React/JSON-LD parity, current money/privacy facts, query/focus/scroll retention
   and motion control. Red-first for actual contract defects; never weaken unrelated
   tests or remove existing search, authentication or privacy assertions.
3. Repair the named responsive, semantic, clearance, motion, copy and boot defects
   within the exact concept, keeping search and auth destinations intact. Update
   prerender and the existing signed-in navigation proof in the same bounded slice.
   Validate and commit coherent changes under normal repository rules.
4. Run `pnpm check`, `node scripts/design-token-audit.mjs`, the affected tests above
   with `pnpm vitest run <exact paths>`, and `pnpm build` including prerender. Run
   `GoalLanding.test.tsx`, `loginRule.test.tsx`, `signIn.test.tsx` and existing
   `/how-it-works` coverage as unchanged controls. Inspect built HTML without JS;
   a source-only assertion is not proof of rendered usability.
5. Run the extended existing navigate workflow for canonical `/`→own-home evidence
   with both demo roles at 1280/390; its fixture pass cannot prove actual journeys.
   Complete the checks below, required CI on the integrated merge result and normal
   protected merge/release gates. Record exact canonical web/API identities, actual
   browser evidence and remaining limits before marking the task done. No live-money
   QA, fabricated release score or substituted fixture journey.

## 6. 10/10 acceptance precheck (completion proof pending)

- [ ] First five seconds: product and next action understood; seeker searches
  before login and referrer finds the work-email path. First meaningful result is
  possible within 30 seconds without an invented success or promised employee read.
- [ ] Initial HTML/no-JS is readable and actionable; current React facts and visible
  FAQ match JSON-LD. Agents use the same public GET search and accessible links;
  no new action bypasses a user's existing auth/grant.
- [ ] Keyboard order, visible focus, screen-reader names, one understandable h1,
   unique label/anchor/SVG IDs, zoom/string expansion, manual pause, initial and
   changed reduced motion/saveData and hidden/offscreen pause work. Motion never
   blocks a control; unsupported emulation is unverified.
- [ ] At 320/390/768/1024/1280/1440 widths: no horizontal overflow or collisions;
  both audience paths remain above artwork on phones, consent and any early-bird
  control remain usable, and loading/rotating art causes no primary layout shift.
- [ ] Empty search, zero results, degraded/error and offline entry/retry preserve
   the current honest search flow and typed query. Delayed mount keeps input, focus
   and scroll; responsive transitions keep query/focus in one shared tree. Existing
   locale/language and consent behavior work; no false success or wrong boot snapshot.
- [ ] Signed-in seeker and referrer each complete their actual intended journey at
   1280 and 390 using authorized QA identities; screenshot canonical `/`→their own
   home and key states through existing Actions credentials. Keep anonymous entry,
   direct links, back navigation and signed-in home routing correct.
- [ ] Slow 4G at 390: 150ms latency, 1.6Mbps down, 750kbps up, 4x CPU; LCP <=4.0s
  and usable primary commit <=5.0s (`QUALITY-ten-gaps.md`, D-438). Compare repeated
  cold runs with the original baseline under the same conditions; no regression.
  Own globe art <=30KB gzip, no new font/lib/video/WebGL. Browser measurements are
  mandatory: asset filesize alone proves neither LCP nor readiness.
- [ ] No fake people, counts, employment/endorsement/coverage claims, guaranteed
  reads/outcomes or off-feature marketing. Trust copy passes the §3 fact limits.
- [ ] Actual `Human:`, `Gauge: intent n · win n · trust n · return n = n/8` and
  `Agent: read n · act n = n/4` lines cite test/journey evidence; do not prefill 8/8
  or 4/4. Any unsupported acceptance remains unverified and prevents a release/done claim.

Measure landing-to-search, landing-to-work-email start and completed thoughtful
requests with existing consent-respecting instrumentation. Preserve paid sends,
checkout paths and offer visibility; no allowance or paid-send reduction is intended.
Record paid sends per landing-originated completed request alongside conversion at
7 days, then 28 days; review immediately on evidence of lost offer/checkout access
or a paid-send drop, and report insufficient volume rather than claiming uplift.

## 7. December 7 continuation recovery and read receipt

Registration and baseline history, before the continuation claim (retained):

Read: the existing row/packet, approval preserved in git object
`2fa251e721e1b3f95578804b2002881a139abcc3`, PR #2321's later exact-concept
correction, current entry/continuity/collaboration rules and register through D-478,
plus the owning boot, landing, prerender and live-QA source/test boundaries. The
later correction controls presentation; earlier general trust guidance supplies
truthfulness limits, not a mandate to restore removed sections.

PR #2321 merged at `2026-12-07T07:16:27Z`, final head
`1309959223062258ccc5236733dbdc81cae12b9f`, merge
`628ede1f847fb6669bc6476ab944428ba486398e`. Its merged carrier cannot carry the
remaining acceptance. Under D-200/D-202, `queue-gate.mjs`'s docs-only rule and
`BUILD_CONTINUITY.md` checklist 13 / D-373 (6), correct this existing row's packet,
tier 2, `todo`, checked D-478 and fresh branch
`agent/queue/global-trust-landing-acceptance-20261207`. Preserve task ID, FIFO
position, lane, version, dependencies and existing ownership; add only §4's named
repair/proof paths. The fresh carrier was absent locally and on origin when checked
and is not created by this registration. No claim, verdict or done status is supplied.

Supplied canonical receipt at `2026-12-07T07:55:06.820Z`: web and API returned
HTTP 200 identifying `628ede1f`, with API ready. [Main CI 47770505108](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47770505108),
[Pages deploy 47770504976](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47770504976)
and [API deploy 47770505005](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47770505005)
succeeded. These establish the deployed baseline, not repaired browser/journey or
performance acceptance. The existing local baseline on `628ede1f`, started
`2026-12-07T07:55:22.333791Z`, exited 0: 6 files / 46 tests passed with:

```sh
pnpm vitest run client/src/pages/goal/home/globalLanding.test.tsx client/src/pages/landingMobileChoice.test.tsx client/src/pages/home.snapshotParity.test.tsx client/src/bootLandingEarlyReveal.test.ts client/src/bootSnapshotReveal.test.ts shared/landingGlobalTrust.test.ts
```

That is prior baseline evidence, not a new runtime test pass from this docs change.
The completed anonymous local probe still found breakpoint query/focus loss, the
120-character cap, initial phone h1/duplicate-ID defects, desktop consent/action
collisions and changed reduced-motion failure. Delayed-mount handoff and phone
actions-before-art checks passed in that probe; preserve them as controls. Its
frontend-source comparison informs the merged baseline, not built-byte identity.
The reported boot/font cause requires source diagnosis and post-repair proof.

| Local performance observation | Recorded values (ms) | Limit |
| --- | --- | --- |
| Candidate Search-ready predicate | 17922.3 / 12975.5 / 7245.7 | Sampled visible/enabled/in-viewport/hit-testable control, not API latency or completed search; all exceed the 5000ms action budget. |
| Candidate LCP | 17804 / 14376 / null | Two observed values exceed the 4000ms LCP budget; null is missing evidence, never zero. |

The retained script/report confirm the configured conditions: 390×844, DPR 1,
mobile/touch, 150ms latency, 200,000 B/s down, 93,750 B/s up, 4× CPU, fresh contexts,
disabled cache and blocked service workers. Instrumented local sampling may affect
timing; CPU attribution remains unproven. Null baseline LCP prevents a valid paired
LCP comparison. No proven improvement, regression or compliant Slow 4G result is
claimed. Retain §6's
390px, 150ms, 1.6Mbps down, 750kbps up, 4× CPU, LCP ≤4s, usable action ≤5s and
art ≤30KB gzip budgets; repeat comparable cold runs and canonical audience journeys.
Source repairs, full applicable runtime checks, exact required CI, new canonical
acceptance, Gauge/Agent evidence and the remaining release gates are still owed.

### Claimed continuation checkpoint — 2026-12-07

Holder: `GPT-6.1 Sol · f4ca`, branch
`agent/queue/global-trust-landing-acceptance-20261207`, claim HEAD
`7bb6763b3187ea36212b57dc299a8d670ec4b77e`. Its parent and the observed local
`origin/main` are registration merge `7ed5ab278aaa5091d61a06a718c05245f3609d4f`
([PR #2325](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2325)).
The continuation inherits the approval preserved at `2fa251e7` and PR #2321's later
exact concept, merged as `628ede1f`; their local git records were inspected.
The goal remains a clear, truthful entry for seekers and voluntary referrers
within that concept, supporting L1/L4.

Read for this checkpoint: inherited `AGENTS.md`, `COLLABORATION.md`,
`docs/BRIEF.md`, `docs/PRD.md`, `docs/BUILD_CONTINUITY.md`, this packet,
`docs/DECISIONS.md` D-474–D-478 and its December 7 continuation/acceptance
addendum, plus the original December 7 approval addendum preserved at `2fa251e7`.
This worker's edit scope is this packet only; no new decision or product ruling
is made. The supplied deployment, probe and 46-test results above remain dated
historical evidence; live CI, release identities and runtime behavior were not
rechecked by this checkpoint.

Repairs identified at that historical claim checkpoint, not reproduced anew then:

- Keep query/focus through 1280→390→1280 in one responsive tree, preserving the
  delayed-mount query/focus/scroll handoff; replace the local 120-character cap with
  `SEARCH_QUERY_MAX` and supply the universal-search accessible name.
- Expose the initial phone h1 and correct labels/anchors with unique content/SVG
  IDs; clear desktop consent/action collisions at 1024/1280, preserving offer and
  consent controls; honor reduced-motion changes after load and manual pause.
- Correct landing-only privacy copy to each reviewer's own acceptance and ongoing
  authorization; import current money copy with all §3 qualifications. Diagnose the
  reported `Instrument Sans` / `SW Instrument Sans` and hidden-root/font wait at
  the bounded boot boundary before claiming a cause or repair.

Acceptance owed at that historical checkpoint: the §5 focused regressions and unchanged controls,
typecheck/token audit/build/prerender, rendered no-JS/React/JSON-LD parity and the
full accessibility/responsive/error/offline checks; existing demo navigate-runner
canonical `/`→own-home proof for both roles at 1280/390 with screenshots;
comparable repeated cold Slow 4G measurements against the unchanged budgets;
integrated required CI, protected release and exact canonical web/API identities;
and evidence-backed Human/Gauge/Agent results. The existing §6 10/10 plan is
unchanged and its completion evidence remains pending. No acceptance box or score
is advanced by this documentation checkpoint.

### Factual progress checkpoint — 2026-12-07, acceptance incomplete

Draft [PR #2340](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2340) retains
the same task, holder, FIFO position, tier/lane, dependency-free carrier, ownership
and D-478 sync. Current source `06b773238d875a8bceb59cdabe3a0ecff1e9c240` includes
docs-only main `7b3f60e91`; incoming SEO rulings and I18N work are preserved. This
records existing implementation/evidence, not new approval or completed acceptance.

- Local slices: `65e48960f` passed 103 prerender/landing controls after retained red
  runs; `41fb9e133` passed 70 QA-runner fixtures, not canonical signed-in journeys.
  Typed FAQ integration `2bc835c4aca0899b1a359bb55555e6d34948ab06` passed 19 focused
  controls before and after; no failing runtime test is invented for that type repair.
  `d7eb43bc4e5a42e11fec6f8af29e3aabc9c2c032` geometry passed 32 landing + 9 consent +
  31 shell controls (72), with 11 new red-first failures retained in local
  `landing-geometry-20261207-P05oNX/`. Consent lifecycle observers clean up and are
  variant-aware; bar targets are at least 44px. Source geometry/motion changes alone
  do not establish complete rendered acceptance.
- Integrated local proof at `d7eb43bc4`: 298 tests in 22 files and build including
  prerender passed; scoped token, whitespace, scope/integrity, deploy/migration and
  syntax checks passed. Initial `pnpm check` failed TS7016 in a new test; the single
  test-only fix `9fbaeace8fc1d817c8739b9080163ca39779ecdc` executes the exact generated
  mirror in the existing Vitest DOM iframe, preserving all 60 assertions. Its 14 tests
  and `pnpm check` passed. The `06b773238` merge preserves that runtime/test tree;
  these receipts are not a newly baked build or required CI pass for the merge.
  Draft CI typecheck/build are green; all exact-head required CI remains unproved.
- Frozen `d7eb43bc4` build manifest records 423 files and index SHA-256
  `15b0d3ef15b7d0a9b9d95b9411c97cf6837e8470c37370f981d6e42259fd8ffd`.
  Built HTML has no duplicate IDs or dangling labels. Globe bytes are unchanged:
  53,739 raw / 21,192 default-gzip bytes, below the 30KB gzip asset budget; this proves
  neither LCP nor action timing. The README now identifies retained local,
  unversioned `geometry.py` / `globe-geometry.json`; original execution receipt remains
  unverified. No library/font, environment/flag, migration, provider/settings,
  legal or money change is supplied.
- First browser matrix: 405 records across 36 named scenarios, not 405 assertions.
  All 82 failures depend on the confirmed external probe `nameOf` bug (empty button
  `labels` NodeList). An exact-role query independently found each action once with
  its actual visible text; one external helper expression was corrected and syntax
  passed. Retain the failed historical report; no failures are retroactively passed.
  Separately, 52 inspection states showed zero overflow or
  duplicate IDs, 28 motion observations matched expectations, and 19 consent choices
  plus four keyboard/reload/new-tab scenarios stored the expected choices. The report
  has zero page/scenario/HTTP errors but retains 60 existing `startupfa.me/badge` ORB
  network failures and 40 fixture missing-WorkOS-`CLIENT_ID` warnings; these remain
  unresolved/unverified, not a blanket console/network pass.
- Corrected-label fresh matrix completed with 405 records, exit 1 / `execution-errors`.
  The 26 Search-label assertion failures cleared in the fresh run, but five
  `both-consent-choices-usable` failures remain for `Essential only` at 390×844:
  `react-navigation-390`, `dynamic-motion-390`, `save-data-390`, `initial-reduced`
  and `initial-saver`. After `scrollIntoView`, the 44px-high button measured
  top 811.703125 / bottom 855.703125, 11.703125px below the viewport. Primary
  reproduction/source audit must establish product versus probe responsibility;
  neither classification nor a consent pass is established. One
  `no-js-navigation-1440` scenario timed out waiting 15s for full load despite the
  exact referrer sign-in URL and DOMContentLoaded being observed; it remains under
  review, not passed. The fresh report has zero page errors, 63 request failures,
  two expected fixture API 503 records and 44 console records retained for review.
  Expectations were unchanged; the corrected matrix is not a pass.
- Primary visually inspected `022-react-1280x720-consent-present.png` and
  `007-react-390x844-consent-present.png`: both actions are clear in those states.
  `003-react-320x568-consent-present-320-referrer-scrolled.png` supports action-before-art,
  not full initial-viewport containment at 320. Native hidden-tab/zoom, physical devices
  and assistive technology remain unverified; Save-Data evidence is synthetic.
  Settled query/focus and numeric offsets 6–17 restore and clean up; immediate handoff
  continuity and selection direction are not established.
- Official unchanged `measure-cold-loads-low-overhead.mjs` comparison completed six
  identity-verified loads, alternating three baseline and three candidate samples.
  Profile: 390×844, DPR 1, mobile/touch, 150ms latency, 200000 B/s down, 93750 B/s up,
  4× CPU, fresh contexts/cache disabled, service workers blocked, 20s observation
  window. Only the first candidate was CDP-traced; tracing has overhead.
  Baseline `d4f64b7e3e5f8fd375c1aa155500717c71344c15` median Search-ready was
  12,094.1ms and LCP 14,916ms. Candidate
  `d7eb43bc4e5a42e11fec6f8af29e3aabc9c2c032` Search-ready samples were
  [8,369.7, 7,848.2, 12,971.8]ms (median 8,369.7ms); LCP samples were
  [15,648, 7,844, 15,168]ms (median 15,168ms). Every candidate fails both the
  ≤5s usable-action and ≤4s LCP budgets, blocking release. Observed median readiness
  was 3,724.4ms lower and LCP 252ms higher; three local samples per version establish
  neither statistical significance nor causality. Search-ready is an observation
  upper bound, not exercised typing/submission or continuing responsiveness. In the
  first candidate a 5,262ms long task began after readiness. All six loads had CLS 0
  and zero page/request/HTTP errors. Host load averages before were
  537.94 / 641.81 / 611.67 and after 708.91 / 983.86 / 761.18: observed context only,
  with no causal attribution or budget waiver. Root trace and consent audits remain
  read-only before any further source repair; this checkpoint supplies no boot fix.

Subsequent authorized narrow mirror checkpoint (2026-12-07):
`LANDING_HERO_MIRROR_SCRIPT` removes the eager `sc()` scroll read while retaining
immediate input/focus/selection/scroll listeners; initial capture uses an animation
frame, `readystatechange` and `pageshow`, with the existing connected-node guard
preventing callbacks from repopulating consumed scroll state after replacement.
Executed iframe regressions went from 5 failures / 36 passes to 41 passes across
the same three focused files; original assertions remain unchanged. Logs are
`landing-mirror-scroll-06b773238-red.log` and
`landing-mirror-scroll-06b773238-green.log` under the local evidence root below.
Sequential `pnpm check` and `pnpm build` both exited 0; preflight, check, build,
exit receipts and artifact provenance are retained in
`landing-mirror-validation-4f05128fe-XIALfY/`. Emitted HTML identifies `4f05128fe`,
but the build includes uncommitted mirror edits and is neither a pristine `4f`
artifact nor frozen. Fresh performance measurements have not run; no 1,470ms
saving or speed-budget pass is claimed, and the failed release gates remain.

Local evidence root (not versioned):
`/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/`.
Receipts: `landing-f4ca-integrated-d7eb43bc4-20261207T102941Z-ol_id3gi/results.compact.json`,
`home-snapshot-parity.ri30gF/` (typecheck log/exit), and
`landing-frozen-d7eb43bc4-i86t86r_/manifest.json`. Browser report/screenshots are in
`landing-verification-20261207/repair-d7eb43bc4-20261207T1105/` (`report.json`).
Corrected matrix:
`landing-verification-20261207/repair-d7eb43bc4-labels-20261207T1125/report.json`.
Cold reports:
`landing-verification-20261207/cold-low-overhead-d7eb43bc4-20261207-1120/report.json`
and `report.md` in that same directory; sibling host receipt:
`landing-verification-20261207/cold-low-overhead-d7eb43bc4-20261207-1120.host.json`.

Provisional assessment only, not a ship score: `Gauge: intent 2 · win 1 · trust 2 ·
return 1 = 6/8`; `Agent: read 2 · act 1 = 3/4`. Native search, accessible entry and
shared trust/FAQ facts support intent/trust/read; complete search outcomes, return
behavior and authenticated agent action remain unproved. The §6 checklist remains
wholly unchecked. Failed official cold budgets block release; the corrected matrix's
five consent failures and one navigation timeout remain unresolved. Extension and
cold-interaction checks, native gaps, canonical role QA, exact-head required CI,
protected release and canonical web/API identities remain pending. No compliant
Slow 4G result, activation, readiness or completion is claimed.

### Authorized consent-repair integration checkpoint — 2026-12-07

At HEAD `48e26457450a1c0fd7bcbca8690d246b0cddd4d0`, integrating
`636ccfc982e68c71b68301d636fd4708818900d5`, the primary authorized only the
existing Startup Fame image's matching `h-[54px] w-[171px]` classes in React and
initial HTML. The supplied probe observed an 18px footer-height change at the same
scroll position hiding consent; its retained source regression is
`landing-badge-48e264574-4ZXH64/red.log` (one failed, two passed), not a compile failure.
This checkpoint updates ownership before source work and preserves prior merge
resolutions, the incoming RSEARCH done row, English's eight-entry FAQ source,
Spanish's localized fallback and `/how-it-works` copy/defaults. No new landing
route, visual design, image, StartupBase change or consent behavior is authorized.

Authorized source integration proof: **PASSED** bounded precommit validation:
407 tests across 32 files; typecheck, token audit, build including prerender and
scoped diff check each exited 0. Receipt in the local evidence root above:
`landing-bounded-validation-20261207-irf5megs/results.compact.json`.
Fresh focused command, after the ownership update and before/after the two class
additions: `pnpm vitest run client/src/pages/goal/how-it-works/landingFooterBadges.test.tsx --reporter=verbose`.
Red exited 1 (one failed, two passed), specifically the missing React `h-[54px]`
class assertion at test line 46, with no compile failure. Green exited 0 (all
three passed). Evidence lives outside the repository under
`landing-badge-integration-20261207-bhzv2uin/` in the local evidence root above:
`red.log`, `red.json`, `green.log`, `green.json` and `validation.json`.
Scoped `git diff --check` exited 0. Assignment JSON parsed and retained every
other byte, adding only the two named ownership paths; the test SHA-256 remains
`38075cf04374d8f44b0b2d63c03e282586f9b25a961da9e6983ea897d753f2ee`.
Each source differs only by its one image-class insertion; the Git index, HEAD
and MERGE_HEAD remain unchanged. Later broader integrated checks **PASSED** on
HEAD `48e26457450a1c0fd7bcbca8690d246b0cddd4d0` plus the uncommitted merged sources
and badge classes. The artifact bakes `48e26457450a1c0fd7bcbca8690d246b0cddd4d0`;
it is not clean-SHA, performance, canonical or CI acceptance. Browser/consent
acceptance and all existing release gates remain pending; these passes are no
completion or release claim.

### Portuguese home integration checkpoint — 2026-12-07

At clean HEAD `188f3e57526899afd676693cbd4902091b49216b`, the authorized native
no-commit merge integrates only fetched main
`8e143c4486e6db9c004854631de3c76289c47234`. The prerender import/body conflicts
retain the shared persistent landing tree, deferred mirror, native GET search,
200-character cap, numeric selection handoff and existing badge attributes/classes.
The incoming Portuguese home and all other upstream changes are preserved.
English uses its eight global FAQ entries; Spanish and Portuguese use their three
existing localized entries, with the visible FAQ and JSON-LD sharing the same
`global.faq ?? homeFaq` source. The added emitted-output regression covers all
three locales and preserves the original English and `/how-it-works` controls.

The four bounded validation commands passed: the focused suite passed **414 tests
across 33 files**, and `pnpm check`, the token audit and `pnpm build` each exited 0.
Exact commands, durations and raw logs are retained under
`landing-ptbr-integration-koi0dpup/` in the local evidence root above.

Both external verifier reports remain **failed**, and artifact identity remains
unaccepted. The original verifier expected directory-index locale files instead of
the existing flat `es.html` / `pt-br.html` output and expected a full SHA where this
dirty local build emitted `188f3e575`. Its failed report is
`landing-verification-20261207/built-locales-188f3e575-ptbr-24e4e78e46924f559f469c71f075a95b.json`.
The separately reviewed flat-path copy changed only the two file mappings and a
comment. It passed **118 of 121 assertions**, including exact ordered visible FAQ
and JSON-LD parity at **8 / 3 / 3**, native search, the single landing tree/h1,
badge dimensions, language and hreflang. Its three failures were exclusively the
full-SHA expectation versus the emitted short `188f3e575` metadata, one per locale.
Its failed report is
`landing-verification-20261207/built-locales-flat-188f3e575-ptbr-294fb5ddf98046da82c6ebf5a5fbcc5a.json`;
the command log/receipt and script diff are in `landing-ptbr-integration-koi0dpup/`.
The original `results.compact.json` outcome remains `failed`.

These source checks support the bounded integration checkpoint, not artifact
acceptance. Full-SHA verification stays strict; the existing local metadata default
and build configuration remain under investigation. The build used uncommitted
`8e143c4486e6db9c004854631de3c76289c47234` integration sources on HEAD
`188f3e57526899afd676693cbd4902091b49216b`; its short metadata does not establish
clean artifact identity. A clean postcommit full-SHA build, strict flat-path
verification, artifact freeze, browser/performance acceptance, canonical journeys,
exact-head CI and release acceptance remain pending. All existing release gates
remain unchanged.

### Browser/performance acceptance checkpoint — 2026-12-07

This is a factual evidence checkpoint only. It does not change the candidate frozen
artifact already recorded above, establish acceptance, or make a release claim.

- The badge geometry diagnostic completed with exit 0, eight cases, all
  `firstVerdict: true` and `laterVerdict: true`, no page errors, and the full
  candidate SHA. This is geometry diagnostic evidence only; external badge delivery
  and performance contribution remain unverified. Receipt:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-badge-20261207T143648Z-41751.receipt.json`;
  log:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-badge-20261207T143648Z-41751.log`.
- The corrected browser matrix recorded 36 scenarios and 405 checks, with zero
  `contractFailures`, `scenarioErrors`, `pageErrors` or `httpErrors`; its result was
  `checked-contracts-passed-with-unverified-gaps`, and the wrapper exited 3. The
  unverified gaps include native hidden-tab visibility because `document.hidden`
  was unavailable, external badge request review and fixture limitations, and the
  real Save-Data/native-zoom scope. Native external `startupfa.me` ORB
  request-review remains retained. Receipt:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-matrix-20261207T144003Z-56119.receipt.json`;
  log:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-matrix-20261207T144003Z-56119.log`;
  report:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-matrix-20261207T144003Z-56119/report.json`.
- The separate extension check recorded 44 checks and result `contract-failures`,
  with one contract failure: scenario
  `extension-keyboard-back-language` received an unexpected 503 from
  `GET /api/company-demand`; the response body was unavailable after the bounded
  5000ms read and fixture identity was unverified. The external badge fixture,
  language control, true 200% native zoom, empty/error/offline search states and
  console review remain unverified. This remains failed; no retry is claimed.
  Receipt:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-extension-20261207T145019Z-13180.receipt.json`;
  log:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-extension-20261207T145019Z-13180.log`;
  report:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-extension-20261207T145019Z-13180/report.json`.
- The unchanged official cold comparison exited 0: all six runs completed,
  `fullRunSet: true`, identity was verified, and page, failed-request and HTTP
  error counts were zero. Baseline LCP samples were `[null, null, null]` and
  candidate LCP samples `[null, null, 9128]`; baseline usable-primary samples were
  `[null, null, null]` and candidate samples `[null, 9970.5, 9199.600000023842]`.
  Therefore no complete LCP or usable-primary median exists, while the observed
  candidate readiness values exceeded 5s. CLS was zero for both builds. Complete
  medians were: long-task count baseline 20 / candidate 17 (-15%); total duration
  13936.3ms / 15983.1ms (+14.6868%); blocking 13386.3ms / 15233.1ms
  (+13.7962%); largest task 8615ms / 8200ms (-4.817%); and font finish
  8101.3ms / 7822.1ms (-3.446%). The official method supplies no speed
  acceptance, causal claim or field-performance claim; missing LCP is unavailable
  evidence, not zero. Receipt:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-cold-20261207T150436Z-70313.receipt.json`;
  log:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-cold-20261207T150436Z-70313.log`;
  report:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-cold-20261207T150436Z-70313/report.json`.
- The cold interaction diagnostic wrapper exited 1 with `execution-error`: usable
  native Search timed out after 15000ms. `failedChecks[]` was empty, but the
  external badge evidence was fixture-only and remains unverified. This supplies
  no performance or INP claim. Receipt:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-interaction-20261207T151914Z-79893.receipt.json`;
  log:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-interaction-20261207T151914Z-79893.log`;
  report:
  `/private/var/folders/59/_4xyfhys6v57h36gwg4r7xf40000gn/T/opencode/landing-verification-20261207/931eb1942-interaction-20261207T151914Z-79893/report.json`.

### Current-main integration checkpoint — 2026-12-07

Fetched and integrated `origin/main` at `eb91c673784d6f6d55c1655677cd8580dc59e4a7`
as merge commit `bef9d126d4ad133b47f23dfc9c33711134a5e177`, preserving the landing
branch and all incoming main changes. This includes reviewed Spanish/Portuguese
language selection, the locale/SEO work and the regional Pages asset-hash repair
(PR #2354); the preceding regional-404 report in the I18N packet remains history.
Main's CI run [47859841580](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47859841580)
is green on `eb91c673`. The latest numbered decision remains D-478; the incoming
decision receipts did not change this task's scope. At that checkpoint, the merge
head was local and its required CI and release proof were pending.

The earlier PR head `809ffbd3edee2cea5756e5f927fd0261f3237fa2` failed unit shard 1
in [run 47856414284](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47856414284),
with a reproducible product-copy-guard false positive at
`shared/landingContent.ts:301`: the English FAQ asks whether sending guarantees a
result, while its answer explicitly says no. This is acceptance-tool behavior, not
a reason to alter approved copy. The focused scanner regression suite passed 1 file/8
tests after the narrow fix; approved landing FAQ copy is unchanged. Exact
integrated-head validation was pending at that checkpoint.

### Acceptance-tool and scroll-mirror checkpoint — 2026-12-07

The productCopyGuard focused suite passed 1 file/8 tests, and the snapshot parity
focused suite passed 1 file/20 tests. Only the prerender mirror's unconditional initial
`requestAnimationFrame` was removed; the scroll, `readystatechange` and `pageshow`
handlers remain. This establishes no performance improvement or browser restoration
claim. The exact build/cold rerun remains pending.

The release-blocking cold budgets and incomplete browser acceptance remain
unchanged. No browser checkpoint above advances the §6 boxes, canonical journeys,
required CI, release identity or activation.

### Latest-main integration — 2026-12-07

Previously fetched `origin/main` at `67f112bbbca305a9f14f983dd460abf5ad96f635`; its required CI
run [47869356512](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47869356512)
is green. The intervening main change is the separate SHARE-storage contract/query
work; no landing source overlap or new landing-affecting decision was found (register
through D-478). Integrated it without conflict as `98f84d60a531e7f88ee78e4663f216a72ab41209`.
The combined copy-guard and snapshot-parity suites passed 28 tests just before this
merge. Later integrated source validation passed **34 files / 422 tests**, `pnpm check`
and the token audit, all exit 0. Only documentation changed during those checks;
this proves source validation, not a clean-SHA artifact or performance acceptance.
Receipt in the evidence root:
`latest-main-98f84-receipt-20261207T20261207T171020Z.json`.
Required CI on `98f84d60a` also passed in
[run 47873832308](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47873832308).

The subsequent docs checkpoint `df5737d2ee` failed unit shard 3 in
[run 47876936239](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47876936239):
the brief was 10,416 bytes against the 10,240-byte cap. Commit
`d95d84f785c81ca8536ab0ba8f132853ea493d22` repairs that line to a 10,000-byte brief;
its preceding focused brief check passed 56 tests, exit 0, recorded in
`df5737d2ee-brief-size-20261207T172843Z-6090e2f7.receipt.json`.
CI on the isolated `d95d84f785` head was uninspected at that checkpoint; the
current-head readback below supersedes that uncertainty. The earlier CI failure
and original repair receipt remain retained.

Main `faf5a29c84a9e3c81bbcda09db9996b458e248f0` is now integrated in committed,
pushed merge `7278d4cec7accbb90e18a1dfab29f8721d453bda`, with parents
`d95d84f785c81ca8536ab0ba8f132853ea493d22` and `faf5a29c84`. All seven incoming
Group-provider paths are byte-preserved, with no landing overlap. Focused checks
passed **5 files / 298 tests**, including Group provider/events and
brief/copy/snapshot contracts, with source/index unchanged before/after. Receipt:
`focused-vitest-20261207T173915561483Z-c1b545f2f4b04fd4aa73e3f9aa79367d/receipt.json`.
The preceding docs reconciliation passed **5 files / 90 tests**, receipt
`docs-status-reconciliation-lz3n642e/focused-docs-contracts-final-evtfs009/receipt.json`;
integrated `pnpm check` exited 0, receipt
`docs-status-reconciliation-lz3n642e/group-integrated-typecheck-zm9bql3f/receipt.json`.
Those preceding checks do not certify this new docs/registry patch; its next
commit requires its own CI.

CI [47885224663](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47885224663)
succeeded on `7278d4cec7` (14 contexts: 12 passed, 2 skipped). Main CI
[47876895479](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47876895479)
succeeded on `faf5a29c84` (17 contexts: 15 passed, 2 skipped); pagination was
complete at `2026-12-07T18:16:42Z`. Later primary API readbacks resolve the
required-check uncertainty. Effective
`GET /repos/ayodhyamohanthy/skipwaitmanus/rules/branches/main` returned HTTP 200
at `2026-12-07T18:29:53Z`: four unique required contexts, `typecheck`,
`unit + component + route tests`, `production build` and `e2e journeys`, all bound
to integration 15368 with strict up-to-date policy. At `2026-12-07T18:32:02Z`, all
four checks were `completed`/`success` on exact head
`7278d4cec7accbb90e18a1dfab29f8721d453bda`, app ID 15368 (`github-actions`);
PR #2340 was draft, `CLEAN`/`MERGEABLE`, base `faf5a29c84`. This qualifies the four
required checks on that head only. The next docs commit is uncovered; no bypass,
shipping clearance or browser/release acceptance follows.

Fresh exact-SHA build receipt `fresh7278-status90-a1/build-receipt.json` has
`passed=true`, exit 0, clean `7278d4cec7` identity before/after, Node 22.23.2 and
pnpm 10.34.7. Keep `fresh7278/build-receipt.json` unchanged: `passed=false` from
its 30-second git-status timeout despite build exit 0. The replacement 90-second
status wrapper's 10 fixtures / 15 scenarios passed, proving the wrapper rather
than application acceptance. Strict
`built-locales-flat-7278-status90-a1.json` passed 121 controls across 3 routes,
zero failures/errors, clean SHA and `allowDirty=false`.
`frozen-7278-status90-a1/result.json` passed as a frozen local artifact on
`7278d4cec7`: independent copies have equal inventories of 425 files / 16
directories / 6,178,719 bytes. Globe gzip is 21,192 bytes, within the unchanged
30,000-byte art budget. `acceptanceQualified=false` remains in force.

The official cold comparison **completed**, exit 0, at
`2026-12-07T18:25:59Z` (`cold-7278-status90-a1.guard.json`);
primary review of `cold-7278-status90-a1/report.json` is complete. All six samples
are numeric, identity/HTTP 200/gzip/preflight checks pass, `error=null`, and the
comparison is complete. The actual values in milliseconds are:

| Version | LCP samples | LCP median | Usable-primary samples | Usable median |
|---|---|---|---|---|
| Candidate `7278d4cec7` | 6596, 6880, 6152 | 6596 | 6940.6, 7623.8, 8004.8 | 7623.8 |
| Local baseline | 11668, 15064, 17368 | 15064 | 10102.6, 15112.6, 14732.3 | 14732.3 |

**Absolute performance FAIL:** 0/3 candidate samples meet LCP ≤4,000ms and 0/3
meet usable-primary ≤5,000ms. The faster local baseline comparison supplies no
attribution or acceptance. Candidate trace 1 completed at 7.5MB without data loss,
but has no JS samples. The host snapshot records 12 CPUs and load 216; it is
context, not a budget exception. The guard's `acceptanceQualified=false` remains
in force.

Reviewed `interaction-7278-page-a1/report.json` and `run.jsonl`: exit 1,
`execution-error`, browser close timeout after 3,000ms during cleanup,
`fatalError=null`. Readiness was 6,713.2ms browser / 6,774.1ms host: **FAIL** against
5,000ms. Programmatic fill, exact input preserved before Enter and keyboard client
route to `/explore?q=cold%20interaction%20check` passed their recorded checks.
No native GET request/new document occurred; physical typing, field INP,
destination functionality and continuity across mount remain unproved. The
`interaction-7278-page-a1.group-cleanup.json` receipt records
`membersObserved: []` for that owned group only, not absence of detached
descendants. This anonymous local fixture diagnostic supplies no browser,
canonical or signed-in acceptance.

The latest historical matrix remains 405 checks with zero contract/scenario/page/HTTP
errors and genuine native hidden-tab, native 200% zoom, real Save-Data, external-badge
and request-review gaps. Earlier failed matrices and extension receipts remain
retained. The frozen cold candidate's observed LCP 9,128ms and action readiness
9,970.5 / 9,199.6ms exceed the unchanged budgets, with no complete three-sample
LCP/readiness medians. The original cold interaction diagnostic timed out waiting
15s for usable native Search; it does not establish an observer-error root cause.
At that historical checkpoint the additive `Page.enable` hypothesis was prepared
but unrun; the later page-enabled diagnostic is recorded above. Primary inspection of
the local anonymous fixture found `GET` auth returning null, other API requests
returning local 503 and no API forwarding; source inspection does not retroactively
verify the earlier unreadable 503 body. These historical performance, interaction
and native gaps remain open; the reviewed fresh cold run fails both absolute
budgets. Canonical public HTTP readback at `2026-12-07T18:19:08Z`–`18:19:12Z`
returned 200 with web `67f112bbbca305a9f14f983dd460abf5ad96f635` and API ready
200 on `faf5a29c84a9e3c81bbcda09db9996b458e248f0`. Candidate `7278d4cec7` is
not deployed. Browser acceptance, canonical `/`→own-home journeys and
exact web/API release acceptance remain pending; draft PR #2340 stays blocked.

Historical registration, December 7, before implementation: the shared job in
`.github/workflows/live-qa.yml` hardcoded checkout of `main`, so dispatching this
branch could not execute its added `/`→own-home navigation checks. Baseline automatic
runs 47873432042 (success) and 47873260669 (failed) have artifact names implying web
`67f112bbb`; their logs/artifacts are uninspected and do not qualify candidate
journeys. That docs/registry checkpoint registered the execution boundary **before
code**, adding exactly `.github/workflows/live-qa.yml`,
`scripts/liveQaWorkflows.test.ts` and `docs/plans/OPS-live-qa-runner.md` to this
row's ownership. `scripts/liveQaSignedIn.test.ts` was already owned; its checkout
assertion correction remained narrowly scoped. The registered shared `live-qa`
job checkout expression was:

```yaml
ref: ${{ github.event_name == 'workflow_dispatch' && inputs.mode == 'navigate' && github.sha || 'main' }}
```

Explicit manual `navigate` uses the immutable runner SHA; automatic runs and
manual `journeys`/`passkey` retain `main`. Runner SHA identifies the probe source,
separately from the canonical live web/API identities it must record. Other jobs,
inputs, permissions, secrets, auth and commands stay unchanged. Registration
itself changed no workflow or test source; local implementation is recorded below.

Ownership/provenance audit at `2026-12-07T18:09:44Z`: the five other workflow rows
are `QA-seeker-journey-live`, `SEEKER-meanwhile-release`, `SHARE-qa`, `PUSH-qa`
and `OUTCOME-qa`. PR #2183 head `741d68cc4ef76f5367a6df138fea14e332a7d76e`
merged as `9a7cde3ae23591786758e649b1843bcc1835b0c2`; PR #2295 head
`a96ba5e1f9c2c912368f3bb6e277e6d8a23de4e4` merged as
`cae466245844ff24798b779ecb70a1ae2324d12e`. Both are in main/head. Against main
`faf5a29c84` at that audit, the workflow and `scripts/liveQaWorkflows.test.ts` matched; the
already-committed `scripts/liveQaSignedIn.test.ts` branch delta is +202/−19, and
its journey fixtures must be preserved. All three paths had zero uncommitted
delta before that registration. The checkout at line 50 then used `main`, originating
at `25f056fe`.
Unpublished same-hunk ownership/agreement is **unknown**, not unowned. D-309/D-314
allow this isolated overlap; preserve others' changes and recheck before
integration. The signed-in test also overlaps `SEO-company-pages`; the in-review
`OPS-faq-privacy` row's broad `scripts/` ownership covers both tests, not the
workflow. Keep the signed-in test correction limited to the obsolete assertion/title.
Preserve task ID, FIFO position,
carrier, tier, lane, dependencies, registry `todo` and `syncedTo: D-478`.

10/10 intent for this correction: the authorized seeker and referrer each enter
canonical `/` and reach their own home, read-only, at desktop 1280 and phone 390;
the evidence records runner and exact live web/API identities separately and
preserves privacy and credential boundaries. Human: Fogg ability and uncertainty
clarity (`docs/PSYCHOLOGY.md`) make the next step and the proof limits explicit.
Current auth, pricing and legal rules remain authoritative. That registration
preceded implementation under existing scope, without new approval or decision ID.

The product-copy guard false positive is fixed and its regression is included in
the 8-test suite; no landing copy changed. The initial scroll-mirror rAF removal is
in commit `9b1c25e63`, with the acceptance-tool fix in `b1cde78db`; no measured
performance gain or browser scroll-restoration result is claimed.

### Local checkout implementation checkpoint — 2026-12-07

The registered correction is **implemented and locally validated, uncommitted at
this checkpoint** on HEAD `b37c1cf7af2c3f3beea98ca3d198b2dbc7bda804`. Only the
shared job's checkout line changes to the expression above. Explicit manual
`navigate` uses immutable `github.sha`; automatic runs and every other shared-job
mode retain `main`. All five other jobs are byte-preserved, as are inputs,
permissions, secrets, auth and commands. Runner SHA identifies probe source
separately from the live web/API identities; it does not prove deployment.

Focused contracts cover scoped extraction/expression evaluation, every shared-job
mode, automatic-trigger traps, fallback, malformed syntax and unchanged jobs.
The signed-in test removes only the obsolete global `ref: main` assertion and its
title's `main` word; existing +202/−19 journey fixtures are preserved. Red first:
56 passed / 2 failed, then the identical tests passed **4 files / 243 tests**
after the checkout fix. Strict helper TypeScript and root `pnpm check` passed;
the latter took 78.341s with Node 22.23.2 / pnpm 10.34.7. Source hashes, logs and
preservation checks are retained beneath the local evidence parent in
`checkout-b37c1cf7a-rlqgg24_/checkout-b37c1cf7a-a1.final.receipt.json`.

Supplied primary readback at `2026-12-07T18:53:39Z` reports all four required
checks completed/success on exact `b37c1cf7af2c3f3beea98ca3d198b2dbc7bda804`,
app 15368 (`github-actions`), CI
[47894493583](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47894493583).
Those checks precede these uncommitted changes; the implementation commit requires
its own CI. PR #2340 remains draft, `BEHIND`/`MERGEABLE`; main
`f8ef9af5ae617bd540ab97df6739e0642f9e1313` is not integrated. The frozen
`7278d4cec7` artifact is unchanged, `acceptanceQualified=false`; its median LCP
6596ms / usable 7623.8ms still fail both absolute budgets. No dispatch, browser
acceptance, canonical `/`→own-home journey, activation or release proof is added.

### Current-main integration and locale-boot registration — 2026-12-08

Prepared the non-rebase merge of `b34b0e8062cc5516a6c12784ca04b37095a8b634` into
`eef52650a50199562d6bc8d5106bf21ff92a109d`, preserving both decision-register additions
and registry changes; the existing landing carrier, `todo`, D-478 and prior ownership remain.
Registered only `client/src/lib/device.ts` and `client/src/lib/device.test.ts` in §4
and `owns` before source work: retain canonical document language or English for
unset/invalid values, keep `deviceLocale` for Intl, and leave persisted i18n /
`sw:language` unchanged. This docs step edits no source and supplies no runtime,
locale, performance, canonical or CI acceptance proof.

### Locale-boot repair and canonical navigation proof — 2026-12-08

`GPT-6.1 Sol · df55` continues #2340 from official takeover `2cb246f1d9`, integrating
main `2241271122` without dropping either registry change. Boot now canonicalizes
the existing document language instead of forcing English; invalid/missing values
fall back to English, while the browser locale remains separate for Intl. No
persisted language choice, consent, authentication, money or visual concept changes.
Post-edit device/language-sync/language-consent verification passed **3 files / 25
tests** with `--maxWorkers=1 --pool=threads`; the registry and token audit passed.
The ordinary forks run could not start workers; root check and production build
timed out under host contention, so neither is claimed green.

[Canonical navigate run 48012765027](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48012765027)
passed using runner `2cb246f1d9`, with web/API both `f8ef9af5ae617bd540ab97df6739e0642f9e1313`.
Downloaded summary and inspected home captures prove HTTP 200, seeker `/`→`/explore`
and referrer `/`→`/referrer-home` at 1280/390, without root-route errors or overflow.
This is deployed-baseline navigation, not candidate deployment or complete landing
acceptance. The unchanged inherited E2E failure is the separately owned
[0137 prerequisite #2366](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366).
Recorded Slow-4G failures and remaining candidate/browser/canonical release gates
still prevent ready/merge/done; no performance improvement or ship score is claimed.

## Status

LANDING-global-trust: make green — GPT-6.1 Sol · df55 — 2026-12-08 — retained draft PR #2340; locale-boot repair passes 25 focused tests, registry/token audit pass, canonical baseline navigation [48012765027](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48012765027) passes both roles at 1280/390; production build, exact CI, performance and candidate release acceptance remain unverified/failed.

Historical registration status before claim:

2026-12-07: existing row corrected to `todo` on a fresh uncreated acceptance carrier, synced through D-478; PR #2321's merged/deployed baseline and prior 46-test pass are recorded in §7, while repairs, signed-in/browser/performance acceptance and completion remain unverified.
