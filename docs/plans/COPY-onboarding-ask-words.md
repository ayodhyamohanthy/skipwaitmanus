# COPY-onboarding-ask-words: the /onboarding resume step calls the referral request an "ask"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-5400.md) · `agent/queue/copy-onboarding-ask-words` · no dependencies. Implementation needs a separate assignment.

**Human:** A new seeker goes through `/onboarding` and opens **Add your resume**. The two sentences on that step call the referral request an "ask" — "after they accept your ask" and "before your first ask" — while the rest of the page (step 3) already says "referral requests". D-180 makes referral the only user-facing word.

## Evidence (28 Dec 2026, origin/main `f36fbbb06`; live page; code read)

- **The rule.** `docs/BRIEF.md:18` (D-173, D-180): "Referral-only words (D-173, D-180): no page says 'credit(s)' or the noun 'ask'; requested, accepted and submitted stay distinct." D-180 (owner, Oct 24 2026): "User-facing surfaces, seeker and referrer, use referral vocabulary; the ask/referral split (waiting queue, first look, pools) is internal routing only." Verbs such as "Ask for a referral" and the page's h1 "Get ready to ask for a referral." stay allowed.
- **The two lines.** `client/src/pages/goal/onboarding/GoalOnboarding.tsx:178` (step 2, "Add your resume"): `<p className="mt-1 text-g-meta text-g-ink-2">Private. Shared only with a referrer after they accept your ask.</p>`; `:202` (the same editor's closing hint): `<p className="mt-3 text-g-meta text-g-ink-3">No resume yet? Done skips it. You can add it before your first ask.</p>`. The same page's step 3 already uses the public noun at `:206` ("referral requests with a work link stand out").
- **Reachable on the live page.** `/onboarding` is routed at `client/src/App.tsx:237-239` to `ProfileSetup`, which renders `GoalOnboarding` (`client/src/pages/ProfileSetup.tsx:2-5`). Live readback 28 Dec 2026: `https://skipwait.me/onboarding` in headless Chromium (fresh context, signed out, 1280x900 and 390x844); one click on the checklist row "Add Resume" rendered body text including "Private. Shared only with a referrer after they accept your ask." and "No resume yet? Done skips it. You can add it before your first ask." at both widths.
- **Existing tests do not pin the old strings.** `client/src/pages/onboardingGoal.test.tsx` and `client/src/pages/profileSetup.test.tsx` pin only the h1 "Get ready to ask for a referral." (`onboardingGoal.test.tsx:56`, `profileSetup.test.tsx:64`); no assertion names "accept your ask" or "before your first ask". `onboardingGoal.test.tsx:115-127` shows the "Add Resume" checklist-row click pattern a red-first pin can follow.
- **Not covered** (28 Dec 2026, origin/main `f36fbbb06`; `docs/plans/rows/`, `docs/decisions/` and open pull request files checked): no row, packet, decision or open PR names these two lines or changes `GoalOnboarding.tsx` for copy. Open PR #4852 touches `GoalOnboarding.tsx` only for the 44px chip focus ring. Rows `1720` (`SEEKER-onboarding-settings-targets`), `1664` (`ONBOARDING-signin-answers-lost`), `0888` (`QA-onboarding-a11y`) and `0905` (`AUTOFILL-ui`) cover touch targets, draft restore, a11y and autofill on this page; `0409` (`D-180-referral-words`) is done and did not touch these strings.

## What to build (`owns`)

`client/src/pages/goal/onboarding/GoalOnboarding.tsx`, `client/src/pages/onboardingGoal.test.tsx`, `scripts/prerender-public-pages.tsx`, `scripts/prerenderPublicPages.test.ts`, this packet and its row file.

- `GoalOnboarding.tsx:178`: replace "Private. Shared only with a referrer after they accept your ask." with "Private. Shared only with a referrer after they accept your referral request."
- `GoalOnboarding.tsx:202`: replace "No resume yet? Done skips it. You can add it before your first ask." with "No resume yet? Done skips it. You can add it before your first referral request."
- `scripts/prerender-public-pages.tsx:567` (added during the build, 28 Dec 2026, ZCode DeepSeek · 18b2): the no-JS `/onboarding` entry snapshot still says "(private, shared only with a referrer after they accept your ask)" — the same D-180 drift on the same page; replace "after they accept your ask" with "after they accept your referral request", keeping every other word, and pin it in `scripts/prerenderPublicPages.test.ts`.
- Keep every other word, class name, markup structure and behaviour on both lines and every other line of the file; "Get ready to ask for a referral." and "You are ready to ask." use the verb and stay unchanged.
- Red-first test in `client/src/pages/onboardingGoal.test.tsx`: render signed in, click the "Add Resume" checklist row, assert both new sentences are shown and neither "accept your ask" nor "before your first ask" appears (fails before the copy change); keep every existing onboarding case green.
- **Not in scope:** no change to routes, server, API, schema, migration, switches, environment keys, dependencies, prices, money, login rules, identity, privacy, legal text or ranking order; no change to internal identifiers or the verb "ask".

## 10/10 precheck (D-437)

- **Truth (D-153):** the two sentences keep the same privacy fact and the same "Done skips it" fact, with the public word "referral request".
- **Any entry path and account:** `/onboarding` signed in and signed out at 320, 390 and 1280; step 2 and the checklist unchanged otherwise.
- **Accessibility and phone rules:** no new or changed control, role or target size; only text inside existing paragraphs changes.
- **Privacy:** no new read, link parameter or personal data.

## Acceptance

- Red-first test in `client/src/pages/onboardingGoal.test.tsx` fails before (the old sentences render) and passes after; the other onboarding cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/onboardingGoal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `f36fbbb06`: `client/src/pages/goal/onboarding/GoalOnboarding.tsx:178,202,206`; `client/src/App.tsx:237-239`; `client/src/pages/ProfileSetup.tsx:2-5`; `client/src/pages/onboardingGoal.test.tsx:56,115-127`; `client/src/pages/profileSetup.test.tsx:64`; `docs/BRIEF.md:18`.
- Live: `https://skipwait.me/onboarding` at 1280x900 and 390x844, 28 Dec 2026.
- D-180, D-173, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- COPY-onboarding-ask-words: in progress — ZCode DeepSeek · 18b2 — 2026-12-28 — branch agent/queue/copy-onboarding-ask-words
- COPY-onboarding-ask-words: done — 3a01aae5f — ZCode DeepSeek · 18b2 — 2026-12-28 — branch agent/queue/copy-onboarding-ask-words; GoalOnboarding.tsx:178,202 and the no-JS `/onboarding` snapshot now say "referral request" (D-180); red-first onboardingGoal pin failed 1/14 before and passed 14/14 after, snapshot pin failed before and 57/57 across prerenderPublicPages + onboardingGoal after; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers, `pnpm build` and queueJsonCanonical --check pass on the branch merged with origin/main; built `dist/public/onboarding.html` and GoalOnboarding bundle carry the new wording with 0 old ask phrases; live readback after deploy unverified.
