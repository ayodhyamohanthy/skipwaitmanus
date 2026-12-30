# RADAR-request-link-company-door: /radar's "Request a referral" opens /ask with no company

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9100.md) · `agent/queue/radar-request-link-company-door` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in seeker opens `/radar` and taps **Request a referral** on a company card (for example Stripe). Instead of the request form for that company, they land on `/ask?company=stripe`, a generic "Get referred." form with no company named — no "Only verified Stripe employees can see it", no Stripe placeholder — and if they have an older saved ask draft, the form can name that draft's company instead. The card's other link ("Open Stripe") uses the company page, whose own ask door (`/explore/stripe?open=1`) already opens the Stripe request drawer.

## Evidence (28 Dec 2026, origin/main `44ef364a5`; live https://skipwait.me probes at 1280x900; code read)

- **The link.** `client/src/pages/goal/radar/GoalRadar.tsx:109-110` (`TargetCard`): `"Open {target.name}"` → `<Link href={`/explore/${target.slug}`} …>`; beside it `"Request a referral"` → `<Link href={`/ask?company=${encodeURIComponent(target.slug)}`} className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Request a referral</Link>`.
- **`/ask` never reads `company`.** `client/src/pages/Ask.tsx:69-83`: the company is `prefill?.companySlug ?? (prefill?.targetRoleUrl.trim() ? null : draft?.companySlug)` (`:78`) resolved against the directory, or the company a pasted job link's domain matches (`urlCompany`, `:89-107`). `useAskComposer` parses only `fast`/`referCompany`/`referAlias` (`useAskComposer.tsx:379`, `fastTrackAskFields`) and `post`/`job` (`parseOpportunityAskSearch`, `shared/companyOpportunities.ts:104-113`). `readAskPrefill` reads only `?jobUrl=` from the address (`shared/extensionHandoff.ts:43-48`) plus the stored prefill, and a company-only prefill is rejected by `askPrefillSchema` because `hasDraft` does not count `companySlug` (`client/src/lib/askPrefill.ts:42-44`). No `client/src` file reads `?company=` on `/ask`.
- **Live probe.** 28 Dec 2026: `https://skipwait.me/ask?company=stripe` (1280x900, signed out) → `h1` "Get referred.", body has no "Stripe" and no "Only verified … employees can see it", job-link placeholder "Paste the job posting link…"; `?company=wipro` the same. `https://skipwait.me/explore/stripe?open=1` (1280x900) → the company ask drawer opens: "Request a referral | Stripe | Only verified Stripe employees can see it | Request now · goes to Stripe employees as they join | …", page `h1` "How to get a referral at Stripe".
- **The door already exists.** `client/src/pages/ExploreCompany.tsx:126-132` sets `initialDrawerOpen` when `params.has("open") || params.has("post")`, rendering `CompanyAskDrawer` (`:196-198`) with that company; `client/src/pages/explore/CompanySeoLoading.tsx:38` builds the same `/explore/<slug>?open=1` link for a directory company.
- **Why it matters.** The page's header says "Companies you chose, what is new there, and how you can reach them." (`GoalRadar.tsx`), and every radar target is a directory company (server `seekerRadarRoutes.ts` resolves targets from the directory), so every card has a company page and door. The card's action drops the company; and with an older account ask draft present, `Ask.tsx:78` falls back to `draft?.companySlug`, so the form can name a different company than the card tapped (against D-1162, the chosen link decides the company).
- **Not covered** (28 Dec 2026, origin/main `44ef364a5`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): rows naming `/radar` are `RADAR-seeker-home` (D-552, done), `A11Y-appshell-one-main` (D-1273, done), `SHELL-signin-cta-return` (D-1349, done), `QUALITY-signed-in-routes-identity` (done) and `RADAR-inline-link-targets` (D-6400, `todo` — the same link's `className` for the 44px phone hit area only; its packet changes no `href` and no route). open pull request #6656 builds row 6400: it edits the same `GoalRadar.tsx:110` line's `className` only (`g-hit`) and appends one class-name test to `radar.test.tsx`, keeping `href` at `/ask?company=${encodeURIComponent(target.slug)}`, so it does not cover the destination. No open pull request touches `Ask.tsx`, `useAskComposer.tsx` or `askPrefill.ts`.

## What to build (`owns`)

`client/src/pages/goal/radar/GoalRadar.tsx`, `client/src/pages/goal/radar/radar.test.tsx`, this packet and its row file.

- In `GoalRadar.tsx:110`, change the `Request a referral` link on each `TargetCard` to the company's own ask door: `<Link href={`/explore/${target.slug}?open=1`} …>Request a referral</Link>`. Keep the label, the `className` (row 6400's build in PR #6656 adds `g-hit` on the same line; keep that class when merging main), the `Open {target.name}` link, every other link and the layout unchanged.
- Red-first test in `client/src/pages/goal/radar/radar.test.tsx`: with the existing radar fixture, both cards' "Request a referral" links carry `href` `/explore/cedar-labs?open=1` and `/explore/northwind?open=1`, and no link on the page has an `href` beginning `/ask?company=` — fails before (today `/ask?company=cedar-labs` / `/ask?company=northwind`), passes after; the existing radar cases (signed-out CTA, `since` send and store, coverage/sources/roles/request state, error) stay green.
- **Not in scope:** no change to `/ask`, `useAskComposer`, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text, ranking order or `/radar` copy, data and other links; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the card's action opens the request form for the company the card names; the form shows "Get referred at <Company>." and the verified-employee line from the same door the company page uses.
- **Any seeker, any device, any entry path:** `/radar` at 390x844 and 1280x900, with one or many targets, signed in; the link works while signed out too because `/explore/<slug>?open=1` carries its own sign-in return (`client/src/pages/goal/sign-in/seekerReturnTo.ts`).
- **Accessibility and phone rules:** the link keeps its label, role and (from row 6400) 44px phone hit area; the drawer's dialog semantics and focus are the company page's existing ones.
- **Empty, error, offline:** unchanged; the link only changes destination.

## Acceptance

- Red-first pin in `client/src/pages/goal/radar/radar.test.tsx` fails before (both links are `/ask?company=…`) and passes after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/radar/radar.test.tsx` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 and 1280x900: `/radar`'s "Request a referral" opens `/explore/<slug>?open=1` and the drawer reads "Get referred at <Company>." / "Only verified <Company> employees can see it"; no link on `/radar` holds `/ask?company=`.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change; no change to `/ask`.

## Sources

- Live probes 28 Dec 2026 at 1280x900: https://skipwait.me/ask?company=stripe, /ask?company=wipro, /explore/stripe?open=1.
- Code on main `44ef364a5`: `client/src/pages/goal/radar/GoalRadar.tsx:109-110`; `client/src/pages/Ask.tsx:69-107`; `client/src/pages/explore/useAskComposer.tsx:379`; `shared/companyOpportunities.ts:104-113`; `client/src/lib/askPrefill.ts:42-44,114`; `shared/extensionHandoff.ts:43-48`; `client/src/pages/ExploreCompany.tsx:126-132,196-198`; `client/src/pages/explore/CompanySeoLoading.tsx:38`; `server/seekerRadarRoutes.ts`.
- Related rows and decisions: D-552, D-6400, D-1162, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- RADAR-request-link-company-door: registered — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 391f — 2026-12-28 — branch docs/ceo-review-radar-request-link-20261228
- RADAR-request-link-company-door: in progress — DeepSeek V4.1 Flash 1214 · d37a — 2026-12-28 — branch agent/queue/radar-request-link-company-door
- RADAR-request-link-company-door: takeover/done — ZCode DeepSeek · e86c — 2026-12-28 — branch agent/queue/radar-request-link-company-door: the earlier lane had already pushed the red-first pin and the fix; finished it by merging origin/main `7b4b3891e` (keeping row 6400's g-hit class) into `3ec2ba58e` and re-running radar.test.tsx 6/6, pnpm check, design-token-audit, migration lint and deploy-triggers. GoalRadar.tsx now links Request a referral at /explore/<slug>?open=1 and no link on /radar holds /ask?company=; required CI and landing follow.
