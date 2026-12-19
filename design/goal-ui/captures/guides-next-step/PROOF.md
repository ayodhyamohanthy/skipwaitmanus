# GUIDES-next-step — one localized next step on every public guide (D-150, D-442, D-528)

Collected 18 Dec 2026 (UTC) by `ZCode · 7a9f` for row `GUIDES-next-step` (Tier 3, P2; packet [`docs/plans/QUALITY-ten.md`](../../../../docs/plans/QUALITY-ten.md)). Every public guide now ends with one localized "Your next step" block holding one black commit: the 18 seeker guides (14 English, 2 Hindi, 2 Spanish, 2 Brazilian Portuguese) open `/explore`; the two employee guides open the existing `/refer` door. No product price, money, login, identity or legal-text change.

## 0. D-437 precheck

- **Any user:** a signed-out guide reader in each of the four languages (English, Hindi, Spanish, Brazilian Portuguese); keyboard and screen-reader readers get one `section[aria-labelledby="goal-next-step-heading"]` region with a named primary link, an axe WCAG 2.2 AA scan at 1280 and 390, and a primary-name check.
- **Any device / entry path:** direct clean URL for all 20 guides at 1280×900 and 390×844, served from the built `dist/public` prerender the way Cloudflare Pages serves `<route>.html`; each next-step link was requested and answered 200 (`/explore` and `/refer`).
- **Any location / network:** local built app on a static local server with no external calls; the guides stay fetch-free (`GuidePage` uses `GoalStaticFrame` only; the new test's `fetch` spy records zero calls). No live slow-4G or deployed-release claim is made in this row.
- **Empty, error and offline states:** guides are static, prerendered, fetch-free content with no data dependency; the new block is always present and has no loading/empty state. Existing loading/error behavior is unchanged.
- **Trust and word of mouth:** copy is a plain next action in the guide's language, with no invented counts, urgency or promises. The seeker reads one clear way to find a company; an employee reads the existing policy-first `/refer` door before any work email is asked for.

## 1. What changed

- **`client/src/pages/goal/policy/GoalGuidePage.tsx`**: adds `SEEKER_NEXT_STEP` for each locale and `REFERRER_NEXT_STEP` for `/refer`, selected by `guide.callout` (the two employee guides), and renders one goal next-step region after the FAQ and before related reading. The commit is `<GoalButton variant="primary" touch="large" asChild><a href={…}>…</a></GoalButton>`, so the page has exactly one `[data-g-primary]` inside the region.
- **`client/src/pages/goal/policy/guideNextStep.test.tsx`** (new): pins all 20 guides' exact localized heading, reason, CTA and href, one block, one primary inside it, public-route resolution, zero fetch calls, one `main`/`h1`, and ordering after the FAQ.
- **`scripts/prerenderOutput.test.ts`**: runs the real prerender step and parses every generated guide HTML file with JSDOM: one next-step region, one black commit inside it, localized heading, exact CTA/href, no digits in the block.
- **`client/src/pages/goal/policy/policyText.goal.test.tsx`**: its `guideBody` selector excludes the new next-step region so the prior exact catalog-content assertion still checks only guide sections and FAQ. This is a one-line test adaptation required by the new section.
- **`client/src/pages/GuidePage.tsx`** and **`scripts/prerender-public-pages.tsx`**: unchanged; the prerender already renders `GuidePage` through the same `GoalGuidePage`, so the block appears in both the SPA and the plain-HTML output without a second copy.

### Localized copy and destination

| Guide set | Heading | Reason | CTA | Target |
| --- | --- | --- | --- | --- |
| 14 English seeker guides | Your next step | Find a company you want to join, then send one referral request a verified employee can see. | Find your company | `/explore` |
| 2 English employee guides (`/how-employees-refer-candidates`, `/for-employees`) | Your next step | Check your employer's policy, then see what reaches you and the rules the product runs by before you sign in. | Open the referrer door | `/refer` |
| 2 Hindi guides | आपका अगला कदम | अपनी पसंद की कंपनी खोजें और एक रेफरल अनुरोध भेजें जिसे सत्यापित कर्मचारी देख सके। | अपनी कंपनी खोजें | `/explore` |
| 2 Spanish guides | Tu siguiente paso | Encuentra una empresa que te interese y envía una solicitud de referido que un empleado verificado pueda ver. | Busca tu empresa | `/explore` |
| 2 Brazilian Portuguese guides | Seu próximo passo | Encontre uma empresa que você quer conhecer e envie um pedido de indicação que um funcionário verificado possa ver. | Encontre sua empresa | `/explore` |

## 2. Evidence

| ID | Source | What it proves |
| --- | --- | --- |
| **A1** | Local signed-out Playwright capture on the built app (`pnpm build`, `dist/public`), script [`capture.mjs`](./capture.mjs), raw facts [`results.json`](./results.json), 40 captures in [`captures-20261218/`](./captures-20261218/) | **20 guides × 2 widths = 40 views:** all answered 200; every view had one next-step block, one primary inside it, the exact localized heading/CTA/href, the FAQ heading, one `h1` and one `main`; `/explore` and `/refer` target links each answered 200; **axe WCAG 2.2 AA 0 violations and 0 findings** in all 40 scans; **0 horizontal overflow**; primary-name check **0 problems**; **0 failed requests**, **0 page errors**. The only console line is the local build's `VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth` baseline on every view (not guide-specific). |
| **T1** | Focused Vitest suites on this branch | **9 files, 155 tests pass:** `guideNextStep.test.tsx` (3), `policyText.goal.test.tsx` (25), `policyRetirement.test.tsx` (3), `trustCluster.test.tsx`, `guidesHi.test.ts`, `guidesEs.test.ts`, `guidesPtBr.test.ts`, `goalPagesBoundary.test.ts` — 8 files / 126 tests — plus `scripts/prerenderOutput.test.ts` (29 tests, including the new `GUIDES-next-step` real-prerender check). |
| **P1** | Built plain HTML in `dist/public/*.html` and the real prerender test | Every one of the 20 guide HTML files contains one `<section aria-labelledby="goal-next-step-heading">` with the localized `<h2>`, one `<a data-g-primary="true" href="...">` with the exact CTA, and no digits; the real prerender test runs in `scripts/prerenderOutput.test.ts`. |
| **B1** | Static checks on the branch | `pnpm check` pass; `node scripts/design-token-audit.mjs` OK (666 files, 256 approved tokens, 3 third-party brand tokens); `VITE_APP_ID=skipwait pnpm build` pass; `git diff --check` clean; `node scripts/scope-check.mjs GUIDES-next-step` reports 7 owned paths clean. |

## 3. Route-by-route captures (1280 / 390)

Every route below answered 200 with one next-step block and one black commit; all 40 captures are in [`captures-20261218/`](./captures-20261218/).

| Guide | Locale | Target | 1280 | 390 |
| --- | --- | --- | --- | --- |
| `/job-referral-platforms` | en | `/explore` | [1280](./captures-20261218/job-referral-platforms-1280.png) | [390](./captures-20261218/job-referral-platforms-390.png) |
| `/choosing-a-job-referral-platform` | en | `/explore` | [1280](./captures-20261218/choosing-a-job-referral-platform-1280.png) | [390](./captures-20261218/choosing-a-job-referral-platform-390.png) |
| `/what-is-skipwait` | en | `/explore` | [1280](./captures-20261218/what-is-skipwait-1280.png) | [390](./captures-20261218/what-is-skipwait-390.png) |
| `/skipwait-vs-job-boards` | en | `/explore` | [1280](./captures-20261218/skipwait-vs-job-boards-1280.png) | [390](./captures-20261218/skipwait-vs-job-boards-390.png) |
| `/how-to-apply-for-jobs` | en | `/explore` | [1280](./captures-20261218/how-to-apply-for-jobs-1280.png) | [390](./captures-20261218/how-to-apply-for-jobs-390.png) |
| `/job-applying-platforms` | en | `/explore` | [1280](./captures-20261218/job-applying-platforms-1280.png) | [390](./captures-20261218/job-applying-platforms-390.png) |
| `/referral-request-message-template` | en | `/explore` | [1280](./captures-20261218/referral-request-message-template-1280.png) | [390](./captures-20261218/referral-request-message-template-390.png) |
| `/how-to-ask-for-a-referral` | en | `/explore` | [1280](./captures-20261218/how-to-ask-for-a-referral-1280.png) | [390](./captures-20261218/how-to-ask-for-a-referral-390.png) |
| `/how-to-get-a-referral-without-knowing-anyone` | en | `/explore` | [1280](./captures-20261218/how-to-get-a-referral-without-knowing-anyone-1280.png) | [390](./captures-20261218/how-to-get-a-referral-without-knowing-anyone-390.png) |
| `/linkedin-referral-message-examples` | en | `/explore` | [1280](./captures-20261218/linkedin-referral-message-examples-1280.png) | [390](./captures-20261218/linkedin-referral-message-examples-390.png) |
| `/referral-vs-cold-application` | en | `/explore` | [1280](./captures-20261218/referral-vs-cold-application-1280.png) | [390](./captures-20261218/referral-vs-cold-application-390.png) |
| `/job-referral-platform-india` | en | `/explore` | [1280](./captures-20261218/job-referral-platform-india-1280.png) | [390](./captures-20261218/job-referral-platform-india-390.png) |
| `/how-employees-refer-candidates` | en | `/refer` | [1280](./captures-20261218/how-employees-refer-candidates-1280.png) | [390](./captures-20261218/how-employees-refer-candidates-390.png) |
| `/for-employees` | en | `/refer` | [1280](./captures-20261218/for-employees-1280.png) | [390](./captures-20261218/for-employees-390.png) |
| `/hi/job-referral-kaise-maange` | hi | `/explore` | [1280](./captures-20261218/hi-job-referral-kaise-maange-1280.png) | [390](./captures-20261218/hi-job-referral-kaise-maange-390.png) |
| `/hi/job-referral-platform` | hi | `/explore` | [1280](./captures-20261218/hi-job-referral-platform-1280.png) | [390](./captures-20261218/hi-job-referral-platform-390.png) |
| `/es/como-pedir-un-referido` | es | `/explore` | [1280](./captures-20261218/es-como-pedir-un-referido-1280.png) | [390](./captures-20261218/es-como-pedir-un-referido-390.png) |
| `/es/elegir-plataforma-de-referidos` | es | `/explore` | [1280](./captures-20261218/es-elegir-plataforma-de-referidos-1280.png) | [390](./captures-20261218/es-elegir-plataforma-de-referidos-390.png) |
| `/pt-br/como-pedir-uma-indicacao` | pt-BR | `/explore` | [1280](./captures-20261218/pt-br-como-pedir-uma-indicacao-1280.png) | [390](./captures-20261218/pt-br-como-pedir-uma-indicacao-390.png) |
| `/pt-br/como-escolher-plataforma-de-indicacoes` | pt-BR | `/explore` | [1280](./captures-20261218/pt-br-como-escolher-plataforma-de-indicacoes-1280.png) | [390](./captures-20261218/pt-br-como-escolher-plataforma-de-indicacoes-390.png) |

## 4. Gauge and Agent (D-528, D-442, D-443)

- **Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8** — intent: every guide ends with one clear localized next step (A1, T1); win: the block is visible and its single black commit opens `/explore` or `/refer` in one tap, with the target answering 200 (A1); trust: copy names the real action and invents no counts, urgency or outcomes, and the employee guides keep the policy-first `/refer` door (A1, P1); return: every reader now has a concrete next action instead of only related reading (A1, T1).
- **Agent: read 2 · act 2 = 4/4** — the plain-HTML prerender carries the localized next-step region, an exact `href` and the same single link for crawlers and agents (P1, `scripts/prerenderOutput.test.ts`); no endpoint or agent action changed; the existing read-only guide facts stay in place.
- **Journeys 1280/390:** pass for all 20 guides in A1 (40 captures, 0 failures).
- **True today:** pass for the guide next-step slice; no open row remains for `GUIDES-next-step` after this row is marked done. Existing separate guide findings (`PERF-prerender-remount-lcp` and `HELP-plan-carryover-truth`) are outside this row and remain tracked in `docs/plans/QUALITY-ten.md`.

## 5. What changed and what did not

- Changed: `client/src/pages/goal/policy/GoalGuidePage.tsx`, `client/src/pages/goal/policy/guideNextStep.test.tsx`, `client/src/pages/goal/policy/policyText.goal.test.tsx`, `scripts/prerenderOutput.test.ts`, this proof and its captures; `docs/plans/QUALITY-ten.md` status line and `docs/plans/assignments.json` row status.
- Unchanged: guide prose and FAQ catalogs, legal text, prices, money, sign-in, identity, privacy, switches, dependencies, and environments. No new count or urgency claim is shown.
