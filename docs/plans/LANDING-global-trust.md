# LANDING-global-trust: an honest global landing with two clear next steps

| Field | Contract |
| --- | --- |
| Status | in progress — GPT-6.1 Sol · f4ca; PR #2321 merged, remaining repair and acceptance unverified |
| Authority | Dec 7 approval preserved at `2fa251e721e1b3f95578804b2002881a139abcc3`, later exact-concept correction in PR #2321; reconciled in `docs/DECISIONS.md`, checked through D-478 |
| Task / branch | `LANDING-global-trust` / `agent/queue/global-trust-landing-acceptance-20261207` (claimed at `7bb6763b3`) |
| Tier / lane / size | 2 / `landing-global-trust` / M, one bounded presentation slice |
| Version / order | Existing `ROADMAP` row and FIFO position retained; no Base/v1 promotion or new version gate |
| Dependencies | None: required landing/search primitives are already merged; file overlap is not an output dependency (D-314) |
| Inspected source | Merged main `628ede1f847fb6669bc6476ab944428ba486398e`, 2026-12-07; refresh current main and ownership before an ordinary implementation claim |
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

- `Home.tsx` / `HomeView` currently selects desktop `GoalLandingV9` or phone
  `GoalMobileLanding`; replace breakpoint remounting with one shared responsive
  landing tree so query and focus survive 1280→390→1280. Retain signed-in routing,
  existing `MOBILE_LANDING_V2` semantics and delayed-mount query/focus/scroll handoff.
- `GlobalLandingHero.tsx` owns the shared header, hero, Search form and motion
  control. Keep one real GET search to `/explore` with `q`. Import the existing
  `SEARCH_QUERY_MAX` from `shared/search.ts` rather than the current local 120 cap;
  preserve the approved visible placeholder and give the control an accessible
  name describing company, job title and job-link search.
- Reuse `HeroLogoSlot.tsx`, preserve wordmark geometry and its illustrative/no
  endorsement qualifier. Existing ownership of `CompanyLogoGrid.tsx` and its test
  is retained for provenance, not an instruction to recreate the removed grid.
- `LandingProofSections.tsx` is shared with `goal/how-it-works/GoalHowItWorks.tsx`;
  `LandingFaq.tsx` supplies `HOME_FAQ` to the phone, shared proof and prerender JSON-LD.
  Keep `/how-it-works` and the existing FAQ contract; repair landing-only copy in
  `GLOBAL_LANDING` without restoring the removed proof composition.
- `scripts/prerender-public-pages.tsx` / `landingMarkup` builds the initial HTML;
  React, no-JS facts, visible FAQ and FAQ JSON-LD must agree after the change. Initial
  phone HTML must expose its visible h1 and correct labels/anchors, with unique
  content and SVG IDs rather than a hidden desktop target.
- Integrate the merged company-logo, benefit, rotating-logo and universal-search work
  (#2270, #2275, #2284, #2277); stale registry statuses do not authorize redoing it.
  `STORY-trust-landing` is complete. `SEARCH-dual-bar-chips` remains a separate scope.
  Preserve `OFFER-claim-button-shell` (#2229) behavior and placement if present,
  including suppression, consent-bar clearance and the single black primary action.
  `OPS-og-image-v2` (#2289) retains metadata/image work. Ownership of `client/index.html`
  and `client/src/main.tsx` is added only for the critical reveal/font boundary:
   inspect the reported `Instrument Sans` / `SW Instrument Sans` mismatch and hidden
  root/font wait, verify resolved font families/URLs and request timing, then repair
  the source if reproduced. Preserve canonical-snapshot and signed-in-hint guards,
  non-landing boot behavior and existing font assets; no auth/session refactor.
- `scripts/live-qa-signed-in.mjs` currently navigates portal routes, not canonical
  `/`. Add only `/`→own-home checks for the authorized demo seeker and referrer at
  1280/390 through the existing navigate workflow and screenshot artifacts, with
  `scripts/liveQaSignedIn.test.ts`. Inspect their current contracts before edits.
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
- `client/index.html`, `client/src/main.tsx`: the bounded critical reveal/font repair described in §2, preserving existing boot guards and assets.
- `client/src/pages/goal/home/HeroLogoSlot.tsx`
- `client/src/pages/goal/home/CompanyLogoGrid.tsx`: retained legacy ownership only, no grid restoration.
- Existing `client/src/pages/goal/home/GlobalLandingHero.tsx`, `LandingGlobe.tsx`
  and `GlobalLandingTrust.tsx`: the concept's shared composition, decorative art,
  story band and named repairs. Share content with prerender; no second rotator.
- `shared/landingContent.ts`: scoped typed landing copy; keep existing
  non-landing exports/defaults compatible. Import money lines; never fork them.
- `scripts/prerender-public-pages.tsx`: initial HTML, the same FAQ JSON-LD and
  boot handoff; preserve public-route output and escaping outside the landing.
- `scripts/live-qa-signed-in.mjs`, `scripts/liveQaSignedIn.test.ts`: the canonical `/`→own-home checks in §2 only, through existing navigate/capture contracts.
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
- `e2e/mobile-v2-release.e2e.ts`: its desktop-landing capture names the hero's one black commit, which
  the approved concept renames to "Search".
- Documentation: this packet, `docs/plans/assignments.json`, `docs/plans/GOAL_UI_COVERAGE.md`, `docs/DECISIONS.md`,
  `docs/PRD.md`, `docs/BRIEF.md`, `docs/KIT_V4_BUILD_PLAN.md`.

Read only: `GoalLanding.tsx`, `goal/home/LandingFaq.tsx`,
`goal/how-it-works/LandingProofSections.tsx`, `goal/how-it-works/GoalHowItWorks.tsx`,
`client/src/lib/referrerSignIn.ts`, `shared/moneyCopy.ts`, `shared/search.ts`, the current search and
privacy/auth contracts, `DESIGN.md`, `docs/POSITIONING.md`, `docs/MAGIC_GAUGE.md` and
`docs/AGENT_READY.md`. Keep `/how-it-works` defaults and shared helpers untouched.
If exact integration paths or a necessary contract differ, update this packet and
ownership before editing; do not expand opportunistically. No migrations, new
flags, environment keys, provider configuration, dependencies or legal edits.

## 5. Implementation and verification

1. After this registration lands, use an ordinary picker claim on the fresh carrier,
   refresh current main and record overlap resolution. Preserve #2321 and existing
   evidence. Capture desktop/phone and repeat cold-cache baseline measurements with
   verified throttle conditions; the prior local timings in §7 are not acceptance.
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
5. Run the existing navigate workflow for canonical `/`→own-home evidence with both
   demo roles at 1280/390; the current runner's portal-only captures cannot prove it.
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

Remaining repairs from the packet and historical probe, not reproduced anew here:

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

Acceptance still owed: the §5 focused regressions and unchanged controls,
typecheck/token audit/build/prerender, rendered no-JS/React/JSON-LD parity and the
full accessibility/responsive/error/offline checks; existing demo navigate-runner
canonical `/`→own-home proof for both roles at 1280/390 with screenshots;
comparable repeated cold Slow 4G measurements against the unchanged budgets;
integrated required CI, protected release and exact canonical web/API identities;
and evidence-backed Human/Gauge/Agent results. The existing §6 10/10 plan is
unchanged and its completion evidence remains pending. No acceptance box or score
is advanced by this documentation checkpoint.

## Status

LANDING-global-trust: in progress — GPT-6.1 Sol · f4ca — 2026-12-07 — branch agent/queue/global-trust-landing-acceptance-20261207

Historical registration status before claim:

2026-12-07: existing row corrected to `todo` on a fresh uncreated acceptance carrier, synced through D-478; PR #2321's merged/deployed baseline and prior 46-test pass are recorded in §7, while repairs, signed-in/browser/performance acceptance and completion remain unverified.
