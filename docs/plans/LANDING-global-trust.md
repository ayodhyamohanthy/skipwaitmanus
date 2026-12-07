# LANDING-global-trust: an honest global landing with two clear next steps

| Field | Contract |
| --- | --- |
| Status | Ready implementation packet; production implementation and acceptance unverified |
| Authority | Dec 7 owner-approved global landing addendum in `docs/DECISIONS.md`; checked through D-478 |
| Task / branch | `LANDING-global-trust` / `agent/queue/global-trust-landing` |
| Tier / lane / size | 2 / `landing-global-trust` / M, one bounded presentation slice |
| Version / order | Existing landing refinement, ordinary open-work FIFO; append under `ROADMAP`, no Base/v1 promotion or new version gate |
| Dependencies | None: required landing/search primitives are already merged; file overlap is not an output dependency (D-314) |
| Inspected source | `b0ed2ff157766d469a22ff30ee37d94598e0ec65`, 2026-12-07; refresh current main and ownership before implementation |
| Growth | L1 demand-to-supply and L4 employee request-inbox |

## 1. Person, outcome and limits

Human: a first-time seeker wants reliable access without spam or hidden fees;
a referrer wants control, relevant requests and protection of their reputation.
The first five seconds should explain private job-referral requests and offer the
right action. Search before sign-in lowers effort (Fogg Behavior Model,
`docs/PSYCHOLOGY.md`, “Effort is the enemy”); voluntary referring preserves autonomy
(Ryan & Deci 2000, the following row). Both people should thank us after seeing
exactly how the service works.

The owner reviewed the global concept and approved implementation. Preserve its
Instrument Sans, white/ink brand, large headline “Get referred by people who work
at”, authentic changing company wordmarks, decorative dotted globe and clear search.
The aspiration to become #1 is a goal, never an unsupported public ranking claim.
The concept is design direction, not proof of live behavior or a new authority to
change payments, privacy, identity, fairness, flags, legal text or provider settings.

Binding: D-153 says “promise only what works”; D-443 requires public pages readable
“without our JavaScript”; D-437 requires proof for “any user”, “any device” and
“any location”. D-438 supplies the slow-network budget below. D-477 retains Goal
tokens and separate search/shell work. D-478 private scoring remains off. The Dec 7
addendum supersedes only the older D-449 landing presentation. D-200/D-202 registration
precedes production implementation; ordinary claims, FIFO and protected CI remain.

## 2. Current contracts and integration

- `Home.tsx` / `HomeView` selects the mounted desktop `GoalLandingV9` or phone
  `GoalMobileLanding`; retain signed-in routing and `MOBILE_LANDING_V2` behavior.
- `GoalLandingV9.tsx` / `SearchCTA` and `GoalMobileLanding.tsx` use a real GET form
  to `/explore`, with `q`, and preserve typed input/focus across prerender boot.
  `GoalLandingV9` also restores the snapshot scroll position. Preserve these contracts
  and the universal-search title/company/job-link wording on the integration head.
- This inspected base uses `HeroLogoSlot.tsx` and `CompanyLogoGrid.tsx`, with shared
  `LANDING_COMPANIES` and `LANDING_COMPANIES_NOTE`. Reuse the existing implementation;
  if the integration head calls it `CompanyLogoHeadline`, update the exact owned path
  before editing rather than creating a second rotator. Do not change company assets
  or suggest that a listed company supplies employees or endorses SkipWait.
- `LandingProofSections.tsx` is shared with `goal/how-it-works/GoalHowItWorks.tsx`;
  `LandingFaq.tsx` supplies `HOME_FAQ` to the phone, shared proof and prerender JSON-LD.
  Use landing-only content/components so `/how-it-works` keeps its existing contract.
- `scripts/prerender-public-pages.tsx` / `landingMarkup` builds the initial HTML;
  React, no-JS facts, visible FAQ and FAQ JSON-LD must agree after the change.
- Integrate the merged company-logo, benefit, rotating-logo and universal-search work
  (#2270, #2275, #2284, #2277); stale registry statuses do not authorize redoing it.
  `STORY-trust-landing` is complete. `SEARCH-dual-bar-chips` remains a separate scope.
  Preserve `OFFER-claim-button-shell` (#2229) behavior and placement if present,
  including suppression, consent-bar clearance and the single black primary action.
  `OPS-og-image-v2` (#2289) owns metadata/image work; this task does not need
  `client/index.html`. Recheck overlaps at integration; no invented hold or waiver.

## 3. Target behavior and truthful copy

1. Keep one black **Search** commit, an accessible field labelled for the current
   universal search, and “Explore before signing in.” Keep a clearly visible
   **I can refer at my company** link using `referrerSignInHref()` in React and its
   same real work-email destination in initial HTML. Both actions precede artwork
   on phones, including short 320px viewports with consent controls present.
2. Use a self-hosted dotted globe derived from Natural Earth public-domain land
   geometry (https://www.naturalearthdata.com/about/terms-of-use/). Record exact
   dataset/version, source URL, derivation and licence in the asset README. It is
   decorative (`aria-hidden`, no interaction), with no pins, pulses, people,
   country counts or activity/coverage/partnership implication. No geolocation.
3. Restrained CSS transform/opacity motion only; reserve artwork and logo geometry
   so primary controls do not move. Honor reduced motion and saveData; pause hidden
   or offscreen animation. Supply an accessible manual pause for motion lasting
   over five seconds, including the logo cycle. Initial HTML without JavaScript
   must be static or have a working pause control, never an unpausable loop.
4. Replace unsupported landing proof with a short explanation and FAQ using the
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

Keep the existing company-logo qualifier visible. Publish no new statistical claim;
existing research figures must retain their source, date and limits if retained,
or be omitted from the new landing-only explanation. Never present research as
SkipWait outcomes. Keep pricing/help/privacy links and existing locale/language and
analytics consent. No query, email, résumé, company choice or private data in new
analytics payloads.

## 4. Exact implementation ownership

Use these paths only; reread them and their current callers before edits. Existing
exports remain compatible; new components are presentation-only, about 200 lines,
with no API, persistence or authentication contract changes.

- `client/src/pages/GoalLandingV9.tsx`
- `client/src/pages/goal/home/GoalMobileLanding.tsx`
- `client/src/pages/goal/home/HeroLogoSlot.tsx`
- `client/src/pages/goal/home/CompanyLogoGrid.tsx`
- New `client/src/pages/goal/home/GlobalLandingHero.tsx`, `LandingGlobe.tsx` and
  `GlobalLandingTrust.tsx`: shared visual composition, controlled decorative art,
  and landing-only explanation/FAQ. Share content with prerender rather than
  copying independently maintained sentences or duplicating the logo rotator.
- `shared/landingContent.ts`: additive typed landing-only copy; keep existing
  non-landing exports/defaults compatible. Import money lines; never fork them.
- `scripts/prerender-public-pages.tsx`: initial HTML, the same FAQ JSON-LD and
  boot handoff; preserve public-route output and escaping outside the landing.
- `client/src/index.css`: scoped landing motion only, existing `--g-*` tokens;
  no global reskin, font, library, video or WebGL overhead.
- New `client/public/brand/landing/globe.svg` (idle-fetched after first paint, injected as inline vector shapes: never an LCP candidate, never in the critical path) and `client/public/brand/landing/README.md`.
- Existing tests: `client/src/pages/GoalLandingV9.test.tsx`,
  `client/src/pages/landingMobileChoice.test.tsx`,
  `client/src/pages/home.snapshotParity.test.tsx`,
  `client/src/pages/homeSignedIn.goal.test.tsx`,
  `client/src/pages/landingEarlyReveal.test.tsx`,
  `client/src/pages/goal/home/companyLogoGrid.test.tsx`,
  `scripts/prerenderPublicPages.test.ts`, `scripts/prerenderOutput.test.ts`.
- New focused contracts: `shared/landingGlobalTrust.test.ts` and
  `client/src/pages/goal/home/globalLanding.test.tsx`.
- `e2e/mobile-v2-release.e2e.ts`: its desktop-landing capture names the hero's one black commit, which
  the approved concept renames to "Search".
- Documentation: this packet, `docs/plans/assignments.json`, `docs/DECISIONS.md`,
  `docs/PRD.md`, `docs/BRIEF.md`, `docs/KIT_V4_BUILD_PLAN.md`.

Read only: `Home.tsx`, `GoalLanding.tsx`, `goal/home/LandingFaq.tsx`,
`goal/how-it-works/LandingProofSections.tsx`, `goal/how-it-works/GoalHowItWorks.tsx`,
`client/src/lib/referrerSignIn.ts`, `shared/moneyCopy.ts`, the current search and
privacy/auth contracts, `DESIGN.md`, `docs/POSITIONING.md`, `docs/MAGIC_GAUGE.md` and
`docs/AGENT_READY.md`. Keep `/how-it-works` defaults and shared helpers untouched.
If exact integration paths or a necessary contract differ, update this packet and
ownership before editing; do not expand opportunistically. No migrations, new
flags, environment keys, provider configuration, dependencies or legal edits.

## 5. Implementation and verification

1. Refresh the assigned branch against current main and record overlap resolution.
   Capture the existing landing baseline before changes: desktop/phone, cold-cache
   slow-network timings and existing conversion measurements where available.
2. Add focused regression assertions for both audience actions, one primary commit,
   no-JS/React/JSON-LD parity, current money/privacy facts, query/focus/scroll retention
   and motion control. Red-first for actual contract defects; never weaken unrelated
   tests or remove existing search, authentication or privacy assertions.
3. Implement the shared composition/art and landing-only trust content, keeping
   search and auth destinations intact. Update prerender in the same coherent slice.
   Validate and commit coherent changes under normal repository rules.
4. Run `pnpm check`, `node scripts/design-token-audit.mjs`, the affected tests above
   with `pnpm vitest run <exact paths>`, and `pnpm build` including prerender. Run
   `GoalLanding.test.tsx`, `loginRule.test.tsx`, `signIn.test.tsx` and existing
   `/how-it-works` coverage as unchanged controls. Inspect built HTML without JS;
   a source-only assertion is not proof of rendered usability.
5. Complete the checks below, required CI on the integrated merge result and normal
   protected merge/release gates. Record exact canonical web/API identities, actual
   browser evidence and remaining limits before marking the task done. No live-money
   QA, fabricated release score or substituted fixture journey.

## 6. 10/10 acceptance precheck (all proof pending)

- [ ] First five seconds: product and next action understood; seeker searches
  before login and referrer finds the work-email path. First meaningful result is
  possible within 30 seconds without an invented success or promised employee read.
- [ ] Initial HTML/no-JS is readable and actionable; current React facts and visible
  FAQ match JSON-LD. Agents use the same public GET search and accessible links;
  no new action bypasses a user's existing auth/grant.
- [ ] Keyboard order, visible focus, screen-reader names, one understandable h1,
  zoom/string expansion, manual pause, reduced motion/saveData and hidden/offscreen
  pause work. Motion never blocks a control; unsupported emulation is unverified.
- [ ] At 320/390/768/1024/1280/1440 widths: no horizontal overflow or collisions;
  both audience paths remain above artwork on phones, consent and any early-bird
  control remain usable, and loading/rotating art causes no primary layout shift.
- [ ] Empty search, zero results, degraded/error and offline entry/retry preserve
  the current honest search flow and typed query. Delayed mount keeps input, focus
  and scroll; no false success. Existing locale/language and consent behavior work.
- [ ] Signed-in seeker and referrer each complete their actual intended journey at
  1280 and 390 using authorized QA identities; screenshot the key states. Keep
  anonymous entry, direct links, back navigation and signed-in home routing correct.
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

## Status

2026-12-07: owner direction and ready packet registered locally; one unclaimed
`todo` row appended, synced to D-478. Runtime, browser/performance measurements,
Gauge/Agent ratings, required CI and canonical release acceptance are unverified.
