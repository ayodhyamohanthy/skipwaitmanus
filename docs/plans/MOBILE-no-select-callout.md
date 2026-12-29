# MOBILE-no-select-callout: no text selection or long-press callout on controls and rows

Owner, 23 Dec 2026: "We need to follow mobile app design principles pwa principles and everything ...
Because mobile is one thing which most of the things break." `docs/MOBILE-PWA-STANDARD.md` item 16
records the pass condition, and its 23 Dec 2026 build check records this item as partly failing.

## Measured, 30 Dec 2026 (origin/main `c870fd8138`)

- `docs/MOBILE-PWA-STANDARD.md:98-101` (item 16, "No web-page tells"):

  > Pass: no text selection or long-press callout on controls and rows
  > (`user-select` off on chrome, prose stays selectable), no hover-only affordance, no 300 ms tap
  > delay, and no rubber-band scroll that reveals the page background. A long-press that pops the
  > browser's selection menu on a row is the clearest tell that this is a page and not an app.

  `:121-122` records the item partly failing on 23 Dec 2026: "`overscroll-behavior-y: contain` is
  set (`index.css:35`); `user-select` and callout behaviour are set nowhere, so long-press selection
  on rows is unverified and probably present."
- `client/src/index.css:36` sets `-webkit-tap-highlight-color: transparent` on `button, a, input,
  textarea, select`, `:37` sets `touch-action: manipulation` on `button, a`, and `:44` sets
  `::selection`; no `user-select` or `-webkit-touch-callout` declaration exists anywhere in
  `client/src` or `client/index.html`.
- Tailwind `select-none` appears 34 times across 16 non-test client files — mostly
  `client/src/components/ui/*` (calendar, command, context-menu, dropdown-menu, label, menubar,
  scroll-area, select, slider) plus `AccountMenu.tsx`, `CookieConsent.tsx`, `GoalButton.tsx` (the
  primary commit only), `InstallBar.tsx`, `Handoff.tsx`, `ReferrerSampleRows.tsx` (decorative) and
  `WarmButton.tsx`; the shared `client/src/components/ui/button.tsx` has none.
- `client/src` non-test files contain 246 `<button` and 234 `<a ` openings, so plain buttons, links,
  list rows and chips give the browser's selection and callout menu on a phone long-press.

## The change

- `client/src/index.css`: add one shared rule for chrome and controls — `button`, `a`,
  `[role="button"]`, `[role="link"]`, `[role="tab"]`, `[role="menuitem"]`, `[role="option"]`,
  `summary` — setting `-webkit-user-select: none; user-select: none; -webkit-touch-callout: none`,
  and cover the landing scope (`.sw-landing :where(button,a,summary)`). Keep `input`, `textarea`,
  `select`, `[contenteditable]` and prose (`p`, headings, list text) selectable so reading and
  copy-paste still work; typing is unchanged.
- Red-first pins in `server/mobilePwaAudit.test.ts`: the stylesheet has a `user-select: none` rule
  covering buttons and links; carries `-webkit-touch-callout: none` on the same scope; includes
  the landing scope; and does not set `user-select: none` on `body`, `input` or `textarea`.
  (Before the change: no `user-select` or callout declaration exists in `client/src/index.css`.)

Rules:

- No other colour, token, copy, layout, route, API, server, schema, migration, switch, environment
  key, dependency, price, money, login rule, identity, privacy, legal text or ranking-order change.
- Keep every existing assertion in `server/mobilePwaAudit.test.ts` green.

## Acceptance

- On a phone (390 width, touch), long-pressing a button, a link, a list row and a chip across `/`,
  `/explore`, `/ask`, `/referrer` and `/settings` shows no text selection and no browser callout
  menu; prose paragraphs and text fields stay selectable.
- No layout shift or horizontal overflow at 320/390/1280; typing and copy-paste in inputs unchanged.
- Red-first test fails before and passes after; no visual, copy or behaviour change on any page
  beyond the selection and callout suppression.

## Out of scope

The `:active` press state (D-34000, `MOBILE-press-feedback`), hover-only affordances, rubber-band
scroll, the dark-mode hold, and every other `MOBILE-PWA-STANDARD.md` item.

## Status

- MOBILE-no-select-callout: registered by the CEO review (D-41000), 30 Dec 2026 — row
  `docs/plans/rows/41000-MOBILE-no-select-callout.json`, `status: todo`, `syncedTo: D-41000`.
- MOBILE-no-select-callout: done — 8b3dd12e56 — DeepSeek · 0d4e — 2026-12-30 — branch `agent/queue/mobile-no-select-callout`: shared `client/src/index.css` rule sets `-webkit-user-select: none; user-select: none; -webkit-touch-callout: none` on `button, a, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], summary` and `.sw-landing :where(button, a, summary)`, leaving inputs, editable text and prose selectable; red-first pin in `server/mobilePwaAudit.test.ts` failed before (`rule` empty) and passes after (6/6); `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass and the built CSS carries the rule; phone readback pending deploy.
