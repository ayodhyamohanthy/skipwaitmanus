# EXPLORE-claim-row-separator: on a phone the company page's claim row leaves its "·" separator dangling at the end of the first line

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-43000.md) · `agent/queue/explore-claim-row-separator` · no dependencies. Implementation needs a separate assignment.

**Human:** On every company page on a phone, the row under the "Ask for a referral" step reads "Company dashboard. ·" on the first line and "Work at <Company>? Verify your work email" on the second: the dot that joins the two links is left stranded after the period. On desktop the same row is one line and the dot reads right.

## Evidence (30 Dec 2026; origin/main `508e36cb77`; live https://skipwait.me web+API `e7f576759b28caf147235d9c57e721cbe34d68a5`, signed out, phone viewport 393x852 and desktop 1280x800; code read)

- **The row.** `client/src/pages/ExploreCompany.tsx:246` renders the claim row when `!openingOnly && import.meta.env.VITE_COMPANY_CLAIM === "true"`; `client/src/pages/ExploreCompany.tsx:246` is identical on the live build and on main (`git diff e7f576759b28 508e36cb77 -- client/src/pages/ExploreCompany.tsx` is empty). The container is `mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-g-meta text-g-ink-3` with three flex children: `<span><Link href="/company/claim" …>Company dashboard</Link>.</span>`, `<span aria-hidden="true">·</span>`, and `<ReferrerVerifyLink …>Work at {company.name}? Verify your work email</ReferrerVerifyLink>`. Both links carry `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:min-w-11 max-gdesk:items-center` (the 44 px phone targets D-1475 added).
- **Measured at 393x852 — /explore/cloudflare.** "Company dashboard." x 16-146.2, y 490-534 (44 px target); "·" x 158.2-159.7, y 502-522 (same line as the first span); "Work at Cloudflare? Verify your work email" x 16-274.1, y 538-582 (the next line).
- **Measured at 393x852 — /explore/stripe.** "Company dashboard." x 16-146.2, y 490-534; "·" x 158.2-160, y 502-522; "Work at Stripe? Verify your work email" x 16-247, y 538-582.
- **Measured at 1280x800 — /explore/cloudflare.** All three on one line at y 418: "Company dashboard." x 272-402, "·" x 414-416, "Work at Cloudflare? Verify your work email" x 428-686.
- **Why it wraps.** Phone content width is 361 px (393 minus 2x16 padding); the two links plus the separator and its two 12 px gaps need about 438 px for Cloudflare and about 406 px for Stripe, so `flex-wrap` keeps the first link and the 1.5 px dot on line 1 and moves the second link to line 2. `--breakpoint-gdesk: 40.0625rem` (641 px) (`client/src/index.css:396`) is the repo's phone boundary, already the breakpoint both links' `max-gdesk:` classes use.
- **Not covered** (30 Dec 2026, origin/main `508e36cb77`; `docs/plans/rows/`, `docs/decisions/` searched for claim row, separator, middle dot and Company dashboard, and the open pull requests' files listed): `EXPLORE-company-touch-targets` (D-1475, done) gave the two links their 44 px phone targets; `COMPANY-claim-referrer-path` (D-825, done) added the work-email link beside the claim link and the claim page's referrer path; `EXPLORE-role-filter-targets` (D-2600, done) covered the Filter roles input and Clear filter; no row, packet or decision names the separator or this wrap. Open PR #6922 (`EXPLORE-company-drawer-back`) touches `ExploreCompany.tsx` for the drawer's Back handling, not this row.

## What to build (`owns`)

`client/src/pages/ExploreCompany.tsx`, `client/src/pages/explore/companyTouchTargets.test.tsx`, this packet and its row file.

- In `ExploreCompany.tsx:246`, add `max-gdesk:hidden` to the separator span `<span aria-hidden="true">·</span>` (keep `aria-hidden` and the character). Below 641 px the separator is hidden and the two links read as two rows, "Company dashboard." and "Work at …", with no stray dot; at gdesk and wider the row is unchanged and the separator stays between the links on one line.
- Keep both links' hrefs, labels, order, events and `max-gdesk:` 44 px phone targets exactly as they are.
- Red-first tests in `client/src/pages/explore/companyTouchTargets.test.tsx`: find the claim row from the "Company dashboard" link (`dashboard.closest("div")`), find the separator span (the `aria-hidden` element whose text is "·"), and assert it carries `max-gdesk:hidden` and has no bare `hidden` class (so the desktop separator stays); fails before (the span has no class) and passes after; every existing claim-row assertion in that file stays green.
- **Not in scope:** no change to the two links' labels, destinations, ordering, touch targets or events; no change to the claim page, the demand lines or any other row; no copy, route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no sentence, count or claim changes; only the separator's visibility on phone widths.
- **Any entry path and device:** signed out and signed in on any company page at 320, 360, 390/393 and 1280; the two links stay reachable, ordered and unchanged; the signed-in label ("Review referral requests") stays as it is.
- **Accessibility and phone rules:** the separator stays `aria-hidden`; no link loses its 44 px phone target; no horizontal overflow at 320/360/390.
- **Empty, error, offline:** the row is independent of the page's data states; no state renders differently than today except the hidden dot on phone widths.

## Acceptance

- Red-first tests in `client/src/pages/explore/companyTouchTargets.test.tsx` fail before and pass after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 320x568 on `/explore/cloudflare` and `/explore/stripe`: the claim row reads "Company dashboard." on the first line and "Work at …" on the second with no separator character visible; at 1280x900 the separator stays between the two links on one line; overflow 0.
- No copy, route, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `508e36cb77`: `client/src/pages/ExploreCompany.tsx:246`; `client/src/index.css:396` (gdesk 641 px); `client/src/pages/explore/companyTouchTargets.test.tsx:105,113`.
- Live https://skipwait.me (web+API `e7f576759b28caf147235d9c57e721cbe34d68a5`) at 393x852 and 1280x800, Playwright signed out: `/explore/cloudflare` — phone children rects x 16-146.2 y 490-534, x 158.2-159.7 y 502-522, x 16-274.1 y 538-582; desktop all at y 418 (x 272-402, 414-416, 428-686); `/explore/stripe` — phone x 16-146.2 y 490-534, x 158.2-160 y 502-522, x 16-247 y 538-582.
- Related rows and decisions: D-43000, D-1475, D-825, D-2600, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- EXPLORE-claim-row-separator: in progress — DeepSeek · 6c10 (took over from Codex GPT-6 · e327) — 2026-12-30 — branch `agent/queue/explore-claim-row-separator`: `18da257b11` adds `max-gdesk:hidden` to the separator span and the pin in `companyTouchTargets.test.tsx`; verified red-first (2 signed-out/verified separator cases fail at pre-change `4654671585`, 8 passed; 10/10 at head), `pnpm check`, `design-token-audit`, migration lint, deploy triggers and `pnpm build` pass (built CSS carries `.max-gdesk\:hidden` inside `@media not all and (min-width:40.0625rem)`); local Playwright readback at 390x844 and 320x568 on `/explore/cloudflare` and `/explore/stripe` shows the separator `display:none` with the links on two rows and overflow 0, and at 1280x900 the separator visible on one line; BrowserStack and live proof unverified.


- EXPLORE-claim-row-separator: verification re-sync — Kimi k3.1 pro · 6381 — 2026-12-30 — PR #6994 merged as `188239bef`; main `client/src/pages/ExploreCompany.tsx:325` carries `max-gdesk:hidden` on the separator span and `companyTouchTargets.test.tsx` pins it; live web still serves `5d2525f44f9dd5716166c449b6a430e77be0f814` (meta git-commit on `/explore/cloudflare`, before `188239bef`), so the live acceptance legs at 390x844, 320x568 and 1280x900 (and BrowserStack) are unverified; row stays `todo` on fresh carrier `agent/queue/explore-claim-row-separator-20261230`.
- EXPLORE-claim-row-separator: done — DeepSeek V4.1 Flash · f4f0 — 2026-12-30 — branch `agent/queue/explore-claim-row-separator-20261230` — verification re-sync of the merged `max-gdesk:hidden` fix. Evidence — live web+API `d0ecec37f0a58f2685625084c70e936def36ca86` (meta git-commit and `/api/health/ready` match) contains `188239bef`; live Playwright readback on `/explore/cloudflare` and `/explore/stripe` at 320x568, 360x844 and 390x844 shows the separator `display:none`, both links on two rows with 44 px targets (x 16, y 490/538 at 390) and overflow 0, and at 1280x900 the separator `display:block` between the links on one line with overflow 0; `client/src/pages/explore/companyTouchTargets.test.tsx` 10/10, `pnpm check`, `node scripts/design-token-audit.mjs` and `queueJsonCanonical --check` pass. No copy, route, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change. BrowserStack not run on this verification-only re-sync; live viewport readback is the proof.
