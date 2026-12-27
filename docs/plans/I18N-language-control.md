# I18N-language-control: the live locale landings carry no way to change language

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** Decision [D-PENDING-i18n-language-control](../decisions/D-PENDING-i18n-language-control.md) (id assigned at landing, D-1275) · `agent/queue/i18n-language-control` · no dependencies. Implementation needs a separate assignment.

**Human:** A Spanish- or Portuguese-speaking seeker arrives on `/es` or `/pt-br` from a search result or a shared link. The page is in their language, but there is no visible control to reach the English site, the other locale, or any translated guide — the relationship exists in the page head for crawlers (`hreflang`), not for the person reading it. They should be able to see the site in another language in one tap, without losing their place, and a reader on an English page should be able to find the Spanish and Portuguese twins. (Uncertainty reduction and lower effort, `docs/PSYCHOLOGY.md`.)

## Evidence (27 Dec 2026; live web `91dc60d58`, 390x844, signed out, fresh context)

Live browser read (Playwright, 390x844, fresh context, no stored locale):

| route | `html lang` | `select` | language control | visible links |
|---|---|---|---|---|
| `/` | `en` | 0 | none | no language link (How it goes, Fair rules, Explore companies, Browse roles) |
| `/es` | `en` | 0 | none | Spanish landing links only (Planes, Puedo referir…, Qué es skipwait.me, …) |
| `/pt-br` | `en` | 0 | none | Portuguese landing links only |
| `/hi/job-referral-kaise-maange` | `hi` | 0 | not a switcher | `Read this guide in English`, `Leer en español`, `Ler em português` |

- Issue [#5837](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5837) (open, 26 Dec 2026 22:19Z, measured on web `33b0e6b00`, same viewport) reports the same: `/es` 0 language controls, `/pt-br` 0, `/` 0, and the two guide controls are twin links, not a switcher. It records a second defect — `html lang` resetting to `en` on `/es` and `/pt-br` — as a separate owner's and out of scope for this row.

Code read on main `eb807b900`:

- `shared/hreflang.ts:7-30` — `HI_TWINS`, `ES_TWINS`, `PT_BR_TWINS`; the landing cluster entries are `{ en: "/", es: "/es" }` and `{ en: "/", ptBr: "/pt-br" }`, plus the guide twins (`/how-to-ask-for-a-referral` ↔ `/es/como-pedir-un-referido`, `/pt-br/como-pedir-uma-indicacao`, `/hi/job-referral-kaise-maange`, and the platform-choice pair). `hreflangFor(path)` (`:47-60`) returns the en/hi/es/pt-BR/x-default entries; `scripts/prerender-public-pages.tsx` and `client/src/lib/seo.ts` emit them.
- `client/src/pages/goal/policy/GoalGuidePage.tsx:60,79-81` — the only visible sideways navigation: filters `hreflangFor(route.route)` to the twin entries and renders one link per language, with `hrefLang` and `lang`.
- `client/src/pages/LocalizedLanding.tsx:8-16` — renders `<Home />` inside `LandingLocaleProvider`/`LandingContentProvider`; no language control. `client/src/pages/goal/home/LandingBar.tsx` has no language link.
- `client/src/components/goal/GoalLanguagePicker.tsx:42-45` — returns `null` while `selectableLanguages().length < 2` ("unreviewed languages stay hidden", D-093). `shared/i18n/catalog.ts:10-12,189-191` — visibility is governed by `reviewed` in `shared/languages.ts`; es/pt/hi are registered hidden until a human review is recorded (`I18N-es-pt-landing`, `I18N-hindi`); `FIRSTVISIT-language-switch` (done) keeps the setting offering only translated languages or hidden.

**Not covered.** The board (`docs/plans/assignments.json` on `eb807b900`) and open pull requests checked 27 Dec 2026 show no row or pull request for a language control or issue #5837. `I18N-es-pt-landing` built the landing twins and their hreflang cluster (done); `I18N-hindi` is the unreviewed Hindi catalogue (owner); `FIRSTVISIT-language-switch` keeps the app setting honest (done).

## What to build (`owns`)

- **`shared/hreflang.ts`** — add a pure `languageLinksFor(path)` (name is a recommendation) that returns, for the current route, the links a person may take: the route's own translated twins from `hreflangFor(path)` (endonym + path + language code, no flags), and for the live languages whose twins do not exist for this route, that language's landing (`/`, `/es`, `/pt-br`). A route with no cluster still offers the landing links; the function never invents a path.
- **`client/src/components/goal/GoalLanguageLinks.tsx`** — one small, accessible control (a `nav` with an accessible name such as `Language`; each link uses the language's endonym and carries its own `lang` and `hrefLang`; no flags, D-093; reachable by keyboard and at 390/1280 without sideways scroll). The same control on every landing and guide; on guides it replaces the bespoke twin line.
- **`client/src/pages/LocalizedLanding.tsx`, `client/src/pages/goal/home/LandingBar.tsx`, `client/src/pages/goal/policy/GoalGuidePage.tsx`** — render the control: the two locale landings, the English landing's top bar, and the guide page; no other surface changes.
- **Tests (red first):** `shared/hreflang.test.ts` pins `languageLinksFor("/es")`, `languageLinksFor("/")`, `languageLinksFor("/how-to-ask-for-a-referral")` and a route with no twin; `client/src/components/goal/goalLanguageLinks.test.tsx` asserts the control is absent with one language, lists only twins for a clustered route, falls back to the language's landing for an unclustered route, has an accessible name, and sets `lang` on endonyms; landing page tests assert `/es` renders a link to `/` and `/` renders `/es` and `/pt-br`.
- **Docs:** `docs/plans/I18N-language-control.md`, `docs/plans/tasks/1485-I18N-language-control.json`, `docs/plans/assignments.json` — row state only.

**Design notes (recommended, not prescriptive).** Keep the cluster table in `shared/hreflang.ts` as the one source of truth; the control must not hard-code a second copy of the twin map. Do not render a control with one option (nothing to choose); do not show an unreviewed app language. The route-aware landing shapes are the two the issue names: a switcher that offers only the languages the current route exists in (giving the language's landing when there is no twin), or a translation-coverage step first; this row takes the first shape because the translations that exist are the landing twins and the guide twins.

**Not in scope:** the `html lang` resetting to `en` on `/es` and `/pt-br` (separate defect named in #5837), the D-093 `reviewed` gate (`GoalLanguagePicker`, `shared/languages.ts`), new translations, the `I18N-hindi` owner row, and any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, any entry:** a reader on `/es` or `/pt-br` can reach English, the other locale and the translated guides in one tap; a reader on `/` can reach `/es` and `/pt-br`; a reader on a guide sees the same control with the same accessible name.
- **Any device and language:** endonyms in their own script (`lang` attribute), no flags; works at 390 and 1280, keyboard reachable; the control adds no horizontal scroll.
- **Truth (D-153):** every link resolves to a page that exists in that language today; no link to an unreviewed or missing translation.
- **Empty, error, offline:** the control is static links from the route table; no network call, no error state; with one language it renders nothing.
- **Trust:** the choice is a plain link, no redirect or forced language, so the reader keeps the URL they asked for (`shared/hreflang.ts:5` "No IP redirect").

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check` and the focused tests (`shared/hreflang.test.ts`, `client/src/components/goal/goalLanguageLinks.test.tsx`, the landing/guide tests touched) pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live readback after release at 390 and 1280: `/`, `/es` and `/pt-br` each render a visible language link; `/es` links to `/` and `/pt-br` (or to the latter's landing) and `/` links to `/es` and `/pt-br`; `/hi/job-referral-kaise-maange` keeps its three language links through the same control; no link points to a missing route.
- One control, one source: the guide's bespoke twin link line is replaced by the shared component (or kept with a test that both agree), and `pnpm check` passes.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live browser read 27 Dec 2026 ~09:51 IST, 390x844, signed out, fresh context, on live web `91dc60d58`; issue #5837 (26 Dec 2026 22:19Z, web `33b0e6b00`).
- `shared/hreflang.ts:5-60`; `client/src/pages/goal/policy/GoalGuidePage.tsx:60,79-81`; `client/src/pages/LocalizedLanding.tsx:8-16`; `client/src/pages/goal/home/LandingBar.tsx`; `client/src/components/goal/GoalLanguagePicker.tsx:42-45`; `shared/i18n/catalog.ts:10-12,189-191`.
- D-093, D-430, D-437, D-153, D-434, D-200, D-085.

## Status

- I18N-language-control: todo — registered by CEO review (decision file `D-PENDING-i18n-language-control.md`, 27 Dec 2026) — DeepSeek V4.1 Flash 1214 · 9fe8 — no implementation yet.
