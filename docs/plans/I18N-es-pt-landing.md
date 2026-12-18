# I18N-es-pt-landing — Spanish + Portuguese (Brazil) landing and language registry

The plan to take skipwait.me's landing to Spanish and Portuguese (Brazil), building on the
existing D-093 language catalogue and the shipped es / pt-BR guides, so a visitor arriving from
a Spanish or Portuguese search sees the whole first touch in their language.

## North star

The es and pt-BR guides are live. The landing is the next surface those visitors hit, and today
it is English only. This wave adds `/es` and `/pt-br` landing twins and registers both languages
in the D-093 registry (hidden until a fluent human review), without touching sign-in, the
catalogue, or any product surface beyond the landing.

## Principles (unchanged)

- Copy discipline: brand "skipwait.me", product facts only, sourced numbers only, no rivals, no
  "best", no speed promises, referral wording.
- D-365: no owner name in shipped files.
- D-063: the full credit rule stays in the FAQ copy.
- No i18next. The D-093 catalogue (`shared/i18n/*`) is untouched; landing locales follow the
  guides twin-file pattern (`shared/guidesEs.ts` / `shared/guidesPtBr.ts`).
- Sign-in stays founder-locked: no sign-in page, pin, or auth copy is translated.
- English is the source of truth. Translated copy reads native from the first draft: proper
  diacritics and phrasing, not mechanical translation.
- The English landing must not change: structure, copy, snapshot parity, and performance all
  stay pinned by the existing suites.

## Shipped end state

- `/es` serves the landing in Spanish (es), `/pt-br` in Brazilian Portuguese (pt-BR), same
  design system, each with the founder-approved landing layout, desktop and mobile.
- The home cluster is live in `shared/hreflang.ts`: `/` (en, x-default), `/es`, `/pt-br`,
  declared on all three pages, one table driving `<html lang>`, hreflang links, and visible twin
  links.
- Sitemap, `functions/_middleware.ts` known routes, `shared/publicRoutes.ts` (with `lang`),
  `llms.txt`, `llms-full.txt`, and prerendered nested HTML all cover `/es` and `/pt-br`.
- `shared/languages.ts` registers `es` and `pt` (primary subtag per the capture rule; endonym
  "Português (Brasil)") with `reviewed: false`, so both stay hidden from the picker until a
  fluent human review is recorded. The `reviewed: true` flip is a separate later commit, only
  after that review.
- Parity, orphan floor (≥3 inbound sources per new route), route-policy, and prerender guards
  stay green.

## Waves (one PR each, same row)

1. **Foundation (PR A).** Registry: `shared/languages.ts` adds `es` and `pt`
   (`reviewed: false`, hidden) with `shared/languages.test.ts` coverage.
   `shared/landingContent.ts` gains the `LandingContent` shape and a `LANDING_EN` singleton
   assembled from the existing named exports — no named export changes, so English bytes are
   unchanged by construction, pinned by `shared/landingContent.test.ts`. No new routes, no
   translated copy.
2. **Spanish landing (PR B).** `shared/landingContentEs.ts` full translated twin and the
   resolver `shared/landingLocales.ts` (`landingContentFor(code)`, English fallback for any
   code without a registered twin). `/es` route wired through App/seo/goalSurfaces/middleware/
   prerender, home cluster gains `{ en: "/", es: "/es" }`, sitemap + llms entries, route-count
   pins bumped in the same PR, captures. Gated on an independent native-level reviewer pass of
   the Spanish copy.
3. **Portuguese landing (PR C).** Same shape: `shared/landingContentPtBr.ts`, `/pt-br`, home
   cluster gains `{ en: "/", ptBr: "/pt-br" }`, same gates. Independent native-level reviewer
   pass of the Portuguese copy.

`/how-it-works`, Terms/Privacy and every signed-in surface stay English in this wave.

A landing PR merges only on exact-head green CI plus the independent reviewer's pass relayed by
the coordinator, per the standing merge boundary.

## Copy authority

- English source: `shared/landingContent.ts` on main. The twins translate meaning, not
  word-for-word; facts, numbers, and the FAQ credit rule carry over unchanged.
- Terminology stays consistent with the shipped guides: referral = "referido" (es) /
  "indicação" (pt-BR); referrer phrased naturally ("quien refiere" / "quem indica"), never a
  coined word.
- Meta titles/descriptions stay within the pixel-tested envelopes (title ≤ 60 chars,
  description ≤ 160 chars).
- Figures keep their existing source line (Jobvite) and href.

## Architecture constraints

- No new runtime dependencies. Latin script: no new fonts (Instrument Sans already ships the
  needed diacritics).
- No IP redirect: every visitor gets the URL they asked for.
- Terms/Privacy stay English; visible twin links note that where a localized page links to them
  (same convention as the guides).
- Prices, counts, and company names stay data, not translated strings.
- Snapshot parity: `home.snapshotParity.test.tsx` keeps passing on `/`; locale landings reuse
  the same render paths so the parity guarantee extends by construction.

## Verification (each landing PR)

- Static: prerendered nested output for `/es` or `/pt-br` under `client/dist/`, with the correct
  `<html lang>`, self-canonical, and full home-cluster hreflang set in the emitted head.
- Suites: `scripts/i18n-coverage.mjs`, public-routes, sitemap, hreflang, middleware, prerender,
  parity, orphan-floor, and route-policy suites all green; hard-coded route counts bumped in the
  same PR.
- Renders: 390px and 1280px screenshots of the locale landing from the production build,
  including hero, steps, compare, FAQ, and footer; decorative art and LCP budget unchanged from
  main on the same rig.
- Live after deploy: both locale URLs return 200 with the correct `<html lang>`, canonical and
  hreflang cluster in live HTML, sitemap and llms.txt entries live.

## Explicitly not goals

- i18next or any new i18n dependency; changes to the D-093 catalogue or its CI pin beyond what
  the registry entries require.
- Sign-in, auth, pins, or any signed-in product surface in es/pt.
- Exposing es/pt in the language picker (stays hidden until the recorded fluent review).
- Search Console inspection or indexing requests (SEO-10, separate agent).
- Redesign, motion, or English landing copy changes.
- Translated Terms/Privacy.

## Live verification log

### 2026-12-07 - registry flip merge 01abb017 (es/pt visible)

- Deploy Web + Deploy API green; `/api/health/ready` commitSha flipped to the merge SHA at ~15:10 UTC.
- BLOCKER (open): Cloudflare Pages regional propagation gap. The SIN colo 404s
  `/assets/seo-Bsqtiwmc.js` (cf-cache-status MISS, branded text/html 404) while PDX serves it
  200 (REVALIDATED). Lazy-loaded routes (`/explore` verified) fail to boot in the SIN region:
  `Cannot read properties of undefined (reading 'default')` followed by
  `Failed to fetch dynamically imported module: /assets/seo-Bsqtiwmc.js`. Service-worker shell
  cache (`skipwait-shell-01abb0176`) unregistered and retested; not SW-related. First seen
  15:11 UTC, still failing at 15:52 IST-log time. Language-picker live verification (English /
  espanol / Portugues (Brasil); hi hidden) is blocked on this. Not a code defect: the chunk set
  is consistent with the deployed HTML; curl from another region fetches every chunk 200.

### 2026-12-07 - incident response: regional chunk 404 fix

- CF cache purge unavailable: no vault token carries zone cache-purge permission for
  skipwait.me (all four tokens get 10000 on purge_cache; zone-read works).
- Deploy Web rerun of 01abb017 (run 47843769762 attempt 2, success) did NOT repair SIN:
  Pages skips re-upload of objects whose content hash it already knows, so redeploying the
  same commit never re-pushes the missing object. LESSON: after a regional propagation gap,
  the fix is a commit that changes the chunk content hashes, not a redeploy.
- Rollback refused by the repo release gate: rerun of a6e02fa's Deploy Web run failed at
  "Require green CI on this exact commit" - superseded: Web already serves 01abb017 (newer);
  the gate only releases main's newest commit. Rollback via rerun is not a route.
- Fix: this PR bumps `SEO_ASSET_BUILD` in client/src/lib/seo.ts (owned by this row). The
  seo chunk re-hashes, and because importing chunks embed imported chunk hashes, the whole
  lazy graph re-hashes and Pages uploads a full fresh asset set. Post-deploy: re-verify the
  seo chunk 200 + lazy routes boot from more than one region (SIN and PDX) before calling a
  web deploy good.
