# SEARCH-try-chips: the `Try: Remote roles` preset searches the word "roles" in Remote, and the landing's presets fill the label instead of applying it (D-758)

| Field | Value |
|---|---|
| Task / tier | `SEARCH-try-chips` / Tier 2 |
| Lane / branch | `search-try-chips` / `agent/queue/search-try-chips` |
| Checked | main `48e1cad6b`, D-758 |

## Why

The `Try:` presets under the search bar on `/explore` and on the landing page are meant to show a
seeker a useful search in one tap (D-477 (1)(b)). Live 19 Dec 2026 (web `1fe9f1173`, API
`8e6aab03b`):

- **`/explore` → `Remote roles`** sets the words to `roles` and the place to `Remote`
  (`shared/landingContent.ts:255-260`, `client/src/pages/Explore.tsx:291-299`). The URL becomes
  `/explore?location=Remote&q=roles`; `GET /api/search?q=roles&loc=Remote&locationDetails=1&typos=1`
  answers `locationResult: {"location":"Remote","state":"none"}` and four jobs in London whose
  titles contain "New Roles" (Databricks); the page says "No matching jobs in Remote right now.
  Here are jobs in other locations." `GET /api/jobs/results?q=roles&loc=Remote` returns `total` 4,
  `locationTotal` 0. None of the four is remote work.
- **Landing → `Remote roles`** fills the input with the literal label `Remote roles`
  (`client/src/pages/goal/home/GlobalLandingHero.tsx:236` calls `bar.change(label)`), and Search
  goes to `/explore?q=Remote+roles` (`useLandingBar.ts:157-159`). `GET /api/search?q=Remote+roles&loc=India&locationDetails=1&locDefault=1&typos=1`
  answers `locationResult: {"location":"roles","state":"none"}` and lists jobs whose titles contain
  "Remote" (Nowadays, TransPerfect, Ennoble Care, Legion Health) — not remote-work filtering. The
  page says "No matching jobs in roles right now." `splitTrailingLocation`
  (`server/locationSearch.ts:34-53`) splits the trailing `roles` because the gazetteer has `Roles`
  as an exact alias of Raleigh, NC (`server/data/gazetteer.json`).
- **Landing → `Engineer in Bengaluru`** also fills the literal label; Search goes to
  `/explore?q=Engineer+in+Bengaluru`, and the server splits `Bengaluru` as the place and `Engineer`
  as the words, so the results happen to work, but the location field still says `India` and the
  alert says "Sign in to save “Engineer in Bengaluru” in India".
- The real remote-work search already exists: `GET /api/jobs/results?workMode=remote` returns
  `total` 4548, and `/jobs?workMode=remote` is the Work mode filter on the jobs page.

## What to build (`owns`)

1. **`Remote roles` opens the real remote-work search** from both places: navigate to
   `/jobs?workMode=remote` (the existing Work mode filter) instead of `q=roles&location=Remote` or
   `q=Remote roles`. Keep the chip label `Remote roles` and the other three presets.
2. **The landing's presets apply the preset, not the label**: `GlobalLandingHero.tsx` should use
   the same preset data as `/explore` (`SEARCH_TRY_CHIPS`): `Wipro` → `/explore?q=Wipro`, `Stripe`
   → `/explore?q=Stripe`, `Engineer in Bengaluru` → `/explore?q=Engineer&location=Bengaluru`,
   `Remote roles` → `/jobs?workMode=remote`. Typing in the landing bar and pressing Search stays
   as it is.
3. **Guard the location split against common job-search words**: add `roles`, `jobs`, `openings`,
   `careers`, `hiring`, `vacancies`, `positions` to the words `splitTrailingLocation` never splits
   as a trailing place (like `TITLE_WORDS` in `server/locationSearch.ts:31`), so a typed
   "Remote roles" is not split into Raleigh. Keep real place splits working ("Engineer in
   Bengaluru" → query `Engineer`, location `Bengaluru`; "Raleigh" and "in Raleigh" still split).
4. **Tests (red first):** `/explore` clicking `Remote roles` navigates to `/jobs?workMode=remote`
   (update the existing expectation at `client/src/pages/explore.test.tsx:953-955`); the landing
   chips navigate to the preset URLs above; `splitTrailingLocation("Remote roles")` returns null;
   `splitTrailingLocation("Engineer in Bengaluru")` still returns `{ query: "Engineer", location:
   "Bengaluru" }`; `splitTrailingLocation("Raleigh")` / `"in Raleigh"` still split.
5. **Captures at 1280 and 390:** `/explore` after clicking `Remote roles` (remote jobs list),
   landing after clicking `Remote roles` and `Engineer in Bengaluru`, in
   `design/goal-ui/captures/search-try-chips/`.

No schema, migration, switch, env key, dependency, price, money, login, identity, privacy or
legal-text change.

Owns: `shared/landingContent.ts`, `shared/landingContent.test.ts`,
`client/src/pages/Explore.tsx`, `client/src/pages/explore.test.tsx`,
`client/src/pages/goal/home/GlobalLandingHero.tsx`,
`client/src/pages/goal/home/heroIslandWidgets.tsx`,
`client/src/pages/goal/home/heroIsland.test.tsx`,
`client/src/pages/goal/home/globalLanding.test.tsx`,
`client/src/pages/goal/home/useLandingBar.ts`,
`client/src/pages/goal/home/landingBar.test.tsx`, `server/locationSearch.ts`,
`server/locationSearch.test.ts`, `docs/plans/SEARCH-try-chips.md`,
`docs/plans/assignments.json`.

## 10/10 precheck (D-437)

- **A person tapping `Remote roles`** sees remote jobs, not jobs whose title says "New Roles" in
  London or a "no matching jobs in roles" sentence.
- **A person tapping `Engineer in Bengaluru`** lands on Engineer jobs in Bengaluru with the place
  field showing Bengaluru.
- **Truth:** the chip names what the search does; no count or availability claim is added (D-176).
- **Reversible:** one shared preset list, one landing handler and one word guard; no schema or
  switch.

## Acceptance

- Live signed-out `/explore` and `/` at 1280 and 390: `Remote roles` opens `/jobs?workMode=remote`
  with remote jobs; `Engineer in Bengaluru` opens `/explore?q=Engineer&location=Bengaluru` with
  the place field showing Bengaluru; `Wipro` and `Stripe` still open their company searches.
- `GET /api/search?q=Remote+roles&loc=India&locationDetails=1&locDefault=1` no longer answers
  `locationResult.location: "roles"`; `splitTrailingLocation` tests cover the guard and the real
  place splits.
- Focused tests pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build`
  pass; 1280/390 captures in `design/goal-ui/captures/search-try-chips/`.
- No schema, migration, switch, env key, dependency, price, money, login-rule, identity, privacy
  or legal-text change.

## Status

- SEARCH-try-chips: owns widened — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — added `client/src/pages/GoalLandingV9.test.tsx` and `design/goal-ui/captures/search-try-chips/**` to owns: the landing preset change updates the existing Try: preset assertion in `GoalLandingV9.test.tsx`, and the packet acceptance requires 1280/390 captures in `design/goal-ui/captures/search-try-chips/`; no runtime change.
- SEARCH-try-chips: in progress — DeepSeek V4.1 Flash 1214 · f67f — 2026-12-19 — branch agent/queue/search-try-chips. Built: `SEARCH_TRY_CHIPS` carries each preset destination; `/explore` `Remote roles` navigates to `/jobs?workMode=remote`; the landing presets open their destination (`Wipro`/`Stripe` → `/explore?q=…`, `Engineer in Bengaluru` → `/explore?q=Engineer&location=Bengaluru`, `Remote roles` → `/jobs?workMode=remote`); `splitTrailingLocation` never splits `roles`, `jobs`, `openings`, `careers`, `hiring`, `vacancies` or `positions` as a trailing place. Tests: `server/locationSearch.test.ts`, `shared/landingContent.test.ts`, `client/src/pages/explore.test.tsx`, `client/src/pages/goal/home/landingBar.test.tsx`, `client/src/pages/GoalLandingV9.test.tsx` — 5 files / 124 tests pass; `pnpm check` passes; 1280/390 captures in `design/goal-ui/captures/search-try-chips/` (manifest.json). PR #3669 open with auto-merge armed; exact-head CI, landing and live readback remain unverified.
- SEARCH-try-chips: in progress — ZCode · e3f9 — 2026-12-28 — branch agent/queue/search-try-chips-20261228 — building the landing-island preset leg: the live signed-out `/` serves the prerendered `#sw-hero-island` and React never renders `LandingHero` there, so no `Try:` presets appear after typing; adding the island slot (`#sw-island-try-chips`) and widget mount. Owns widened to `client/src/pages/goal/home/heroIslandWidgets.tsx` and `client/src/pages/goal/home/heroIsland.test.tsx`.
- SEARCH-try-chips: verification — ZCode DeepSeek V4.1 Flash 14 · 2805 — 2026-12-28 — PR #3669 merged (65f91bf0f, 19 Dec 2026); live signed-out check on production (fresh Chrome contexts, 1280x900 and 390x844) and the five focused test files on main 2dd31f0b5. PASSED: `/explore` `Remote roles` → `/jobs?loc=India&workMode=remote`, the page lists remote jobs (390x844: "Showing jobs in India first … 264 in India · 6,829 across all locations", Work mode Remote (6829), cards mark Remote); `/explore` `Engineer in Bengaluru` → `/explore?location=Bengaluru&q=Engineer` with the "Your location" field showing Bengaluru; `/explore` `Wipro` and `Stripe` → `/explore?q=Wipro` and `/explore?q=Stripe` (the place stays as the seeker set it); `GET /api/search?q=Remote+roles&loc=India&locationDetails=1&locDefault=1` answers `locationResult {location: "Remote", state: "matched"}` (no longer "roles"); focused tests `server/locationSearch.test.ts`, `shared/landingContent.test.ts`, `client/src/pages/explore.test.tsx`, `client/src/pages/goal/home/landingBar.test.tsx`, `client/src/pages/GoalLandingV9.test.tsx` — 5 files / 704 tests pass on main; the merged PR carries the six 1280/390 captures in `design/goal-ui/captures/search-try-chips/`. NOT VERIFIED (remaining leg): the landing presets on the live signed-out `/` at 1280x900 and 390x844 — the live page renders the prerendered hero island (`#sw-hero-island`), React renders no `LandingHero`, no `Try:` preset group appears after typing (`[data-testid="landing-try-chips"]` absent), and typing "Remote roles" + Search goes to `/explore?q=Remote+roles&location=India` (the island form's GET), not `/jobs?workMode=remote`; the chips only exist in the non-island render after a client-side return to `/`. Row stays `todo`, branch moved to the fresh carrier `agent/queue/search-try-chips-20261228` (D-1209) so the next session builds the landing-island preset leg instead of repeating this verification.
- SEARCH-try-chips: done — DeepSeek V4.1 Flash 1214 · 268d — 2026-12-28 — branch agent/queue/search-try-chips-20261228 (merged main 5b8204967): the prerendered landing island now carries the `#sw-island-try-chips` slot (`LandingHero island`), and `heroIslandWidgets` mounts `IslandTryChips` into it from the same `SEARCH_TRY_CHIPS` list — the four presets appear only while the island bar holds search words (never a job link) and open each preset destination (`Remote roles` → `/jobs?workMode=remote`, `Engineer in Bengaluru` → `/explore?q=Engineer&location=Bengaluru`, `Wipro`/`Stripe` → `/explore?q=…`). Red-first `heroIsland.test.tsx`: 3 new tests failed before (no slot, no chips, no navigation) and 8/8 pass after; focused `heroIsland`, `landingBar`, `globalLanding`, `GoalLandingV9`, `landingContent`, `locationSearch` 6 files / 655 tests pass; `scripts/prerenderOutput.test.ts` 56/56 pass; capture script injects the same `landingIsland()` markup into the dev document and its six 1280/390 captures pass with the island present and no React hero over it (`design/goal-ui/captures/search-try-chips/manifest.json`); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI and live readback on the deployed release pending (unverified).
