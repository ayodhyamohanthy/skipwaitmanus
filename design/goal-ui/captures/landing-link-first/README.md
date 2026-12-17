# LANDING-link-first captures (D-508)

The homepage after `LANDING-link-first`: one bar that takes a job link first and searches in Beta, the globe's six cards as links, and the black band told in three drawings and five marks. Packet: `docs/plans/LANDING-link-first.md` §1.

Taken on Dec 11 2026 from the production build of this branch (`vite build`, then `scripts/prerender-public-pages.tsx`), served as static files, in headless Chromium at 1280 by 800, 390 by 664 and 320 by 568. The phone sizes are touch screens. No API was behind the page, so nothing signed-in is shown. These are build captures, not captures of the live site.

File names are `<width>-<motion>-<state>.png`.

| State | What it shows |
|---|---|
| `motion-first-visit` | The first screen as a new visitor meets it, with motion allowed: the wordmark turns and the control reads "Pause motion". The cookie notice is up. |
| `reduced-first-visit` | The same with reduced motion: nothing turns and the control reads "Reduced motion". |
| `reduced-default` | The first screen after the cookie notice is answered. The bar opens on Job link. |
| `reduced-job-link` | A Greenhouse link pasted. The employer's handle from the address finishes the heading as text and comes to the middle of the globe; the six cards step back. No logo: a handle on a shared host proves no employer. |
| `reduced-job-link-own-domain` | A link on stripe.com. Only a link on the company's own domain shows that company's wordmark. |
| `reduced-job-link-board` | A LinkedIn link. A job board's address names no employer, so the heading says "that company" and the globe says "LinkedIn job". |
| `reduced-short-link` | A link shortener is refused, with the reason under the bar. |
| `reduced-search-beta` | Plain words move the bar to Search, which carries BETA and the one Beta line. |
| `reduced-full-page` | The whole page, with one mark and one question open. |
| `reduced-band` | The black band on its own. |
| `1280-reduced-es` | The Spanish landing. |

Measured on the same run:

- The bar's field and its commit end at 558 and 559 of 800 (1280 wide), 617 of 664 (390 wide) and 544 of 568 (320 wide). All three have them on the first screen, and no size scrolls sideways.
- axe (WCAG 2.0, 2.1 and 2.2 A and AA, plus best practices) found no violations in the default, pasted-link and search states at 1280 and 390, with a mark and a question open at all three sizes, or on `/es`.
- Tab walks: home, How it goes, Fair rules, Give a referral, Sign in, the Job link tab, the field, Request a referral, "I can refer at my company", the six company cards ("MongoDB jobs" to "Pinterest jobs"), the five marks, the three questions, then the footer.
- Enter on a pasted Greenhouse link opened `/ask?jobUrl=https%3A%2F%2Fboards.greenhouse.io%2Fstripe%2Fjobs%2F5512345`. The right arrow on the tabs chose Search, and Enter on "product designer" opened `/explore?q=product%20designer`. Enter on the Stripe card opened `/explore/stripe`.

Not captured here: Safari, Firefox, a physical phone, and the live site (checked after the deploy).
