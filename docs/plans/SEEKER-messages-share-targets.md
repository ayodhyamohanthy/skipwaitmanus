# SEEKER-messages-share-targets: four controls on /messages and /share are below the 44 px phone target rule

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9980.md) · `agent/queue/seeker-messages-share-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** On a phone, a signed-in seeker's chat list says "Referral-request conversations stay in My requests", but the link is a 16 px text line. On the share page, the **X** share button is 40 px wide, and the two lines at the bottom ("See who you already know at companies on SkipWait", "Back to my requests") are 40 px and 16 px tall. All four are below the owner's measured 44x44 phone-target rule.

## Evidence (29 Dec 2026; origin/main `e87d23250`; local Vite probe of origin/main with `VITE_COMPANY_TYPEAHEAD=true` and Playwright-mocked `/api/*` at 390x844, 320x568 and 1280x900 signed in; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target is at least 44x44 CSS px, including chips, icon buttons, the currency toggle and anything inside a list row; the check measures each target's box on the route.
- **`/messages` list view — `My requests` link is 16 px tall.** `client/src/pages/goal/messages/GoalMessages.tsx:283` renders `... Referral-request conversations stay in <Link href="/requests" className="text-g-ink underline underline-offset-[3px] hover:no-underline">My requests</Link>.` in the list view (every signed-in seeker, empty or not). At 390x844 the inline link wraps: fragments **18.8x16** and **52.7x16** (union 304.9x36 across the line break); at 320x568 **74.3x16**; at 1280x900 the same two 16 px fragments. `::after` content is `none`; no `min-h-11`, no `g-hit`.
- **`/share` — the X share button is 40x44.** `client/src/pages/goal/seeker-small/GoalShareHub.tsx:152` renders `<GoalButton variant="ghost" disabledReason={link ? undefined : "Link unavailable"} onClick={() => share("x")}>X</GoalButton>`; the default `size="md"` is `h-(--g-control-h) px-[14px]` (`client/src/components/goal/GoalButton.tsx:28`), phone height `max-gdesk:h-11` (`:54`), no minimum width. Measured **40x44** at 390x844 and 320x568, 40x40 at 1280x900; `::after` content `none`. The sibling Facebook/LinkedIn/Telegram/Medium buttons are wider than 44 and pass.
- **`/share` — `See who you already know at companies on SkipWait` is 40 px tall.** `GoalShareHub.tsx:159` (`WARM_PATH_FINDER_ENABLED` is true, `shared/clientRouteFlags.ts:5`): a bare inline `<Link href="/warm-paths" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">`, measured **261.6x40** at 390x844 (two 16 px line fragments), **243.3x40** at 320x568 (two fragments), 318.8x16 at 1280x900; `::after` content `none`.
- **`/share` — `Back to my requests` is 16 px tall.** `GoalShareHub.tsx:160`: bare inline `<Link href="/requests" className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">`, measured **122.2x16** at 390x844, 320x568 and 1280x900; `::after` content `none`.
- **Why the probe, not the live build.** Live web/API `c9ebfc765` predates 224c9883b (PR #6678, `fix(css): keep the inlined critical block inside @layer base`); on live `/explore` the unlayered critical block drops utilities (it measured `Clear` 39.2 wide and `Filters` 42.1 wide, which on fixed main are 66x48 and 72.1x44 and pass). These readings are on origin/main `e87d23250`, which carries the layer fix.
- **Not covered** (29 Dec 2026, origin/main `e87d23250`; `docs/plans/rows/`, `docs/decisions/` and the changed files of the open pull requests checked): `ASK-touch-targets` (D-1092) is `/ask`; `SEEKER-touch-targets` (D-1193) is `/explore` demand links, `/jobs` Roles, cookie Privacy, `/pricing` and `/sign-in` links; `RADAR-inline-link-targets` (D-6400) is `/radar`; `SEEKER-conversation-message-field` (row 2109, done) is the `/conversation/:id` field; `MESSAGES-follow-control` (D-1954, open PR #6436) is the unmounted follow control on `/messages`; PR #4866 edits `GoalShareHub.tsx` for the supply-reward removal only; no row, packet, decision or open PR names `GoalMessages.tsx:283` or `GoalShareHub.tsx:152,159,160`.

## What to build (`owns`)

`client/src/pages/goal/messages/GoalMessages.tsx`, `client/src/pages/goal/messages/messagesGoal.test.tsx`, `client/src/pages/goal/seeker-small/GoalShareHub.tsx`, `client/src/pages/goal/seeker-small/shareHubGoal.test.tsx`, this packet and its row file.

- `GoalMessages.tsx:283`: give the `My requests` link a 44 px phone target — for example `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`, or `g-hit` proving a 44 px high hit box — keeping href `/requests`, the sentence's text and the 20 px desktop box.
- `GoalShareHub.tsx:152`: give the `X` `GoalButton` a 44 px phone minimum width — `className="max-gdesk:min-w-11"` — keeping the label, `disabledReason`, `share("x")` and the 40 px desktop box.
- `GoalShareHub.tsx:159-160`: give both links a 44 px phone target (`max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` or `g-hit`), keeping hrefs, copy and desktop boxes.
- Red-first pins in `messagesGoal.test.tsx` (the `My requests` link carries the phone class or `g-hit`) and `shareHubGoal.test.tsx` (the `X` button carries `max-gdesk:min-w-11`; both links carry the phone class or `g-hit`); each fails before and passes after; the existing cases stay green.
- **Not in scope:** no change to copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no new interactive wrapper.

## 10/10 precheck (D-437)

- **Truth (D-153):** labels, hrefs, roles and copy are unchanged; only the phone hit boxes grow.
- **Any entry path and device:** signed in and signed out on `/messages` and `/share` at 390, 320 and 1280; the empty, error and loading states of both pages keep their behaviour.
- **Accessibility and phone rules:** the `My requests` link keeps its link role and name, the `X` button keeps its accessible name and disabled reason, both bottom links keep their labels; no new interactive wrapper; no horizontal overflow at 320, 360 or 390 (measured 0 on the unaffected layout).
- **Empty, error, offline:** the "No chats yet", thread list error/loading, share link error and unavailable states are unchanged; no state added.

## Acceptance

- Red-first pins in `messagesGoal.test.tsx` and `shareHubGoal.test.tsx` fail before and pass after; both files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the two test files, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844, 320x568 and 1280x900 on `/messages` and `/share`: the `My requests` link has a 44 px phone hit box, the `X` button is at least 44 px wide on phones, both bottom links have a 44 px phone hit box; 1280 boxes unchanged (40 px X, 16 px links); overflow 0.
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `e87d23250`: `client/src/pages/goal/messages/GoalMessages.tsx:283`; `client/src/pages/goal/seeker-small/GoalShareHub.tsx:152,159,160`; `client/src/components/goal/GoalButton.tsx:28,54`; `shared/clientRouteFlags.ts:5`; `client/src/index.css:426,493-494`; `docs/design/DEVICE_PRINCIPLES.md:31-33`.
- Local Vite probe of origin/main `e87d23250` with `VITE_COMPANY_TYPEAHEAD=true` and `VITE_APP_ID=skipwait`, Playwright routes mocking `/api/trpc/auth.me` (seeker id 41), `/api/dev-auth/session` (`signedIn: true`), `/api/personal-invites/me` and the other `/api/*` calls, at 390x844, 320x568 and 1280x900: `/messages` `My requests` fragments 18.8x16 and 52.7x16 at 390 (74.3x16 at 320); `/share` X 40x44, `See who you already know at companies on SkipWait` 261.6x40 and `Back to my requests` 122.2x16 at 390; 1280 X 40x40, links 16 px; overflow 0 at all widths.
- Related rows and decisions: D-9980, D-1350, D-1368, D-1193, D-6400, D-1092, D-9700, D-1540, D-1954, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- SEEKER-messages-share-targets: done — 5679205c1 — DeepSeek V4.1 Flash 1214 · f14a — 2026-12-29 — branch agent/queue/seeker-messages-share-targets; `GoalMessages.tsx:283` "My requests" link and `GoalShareHub.tsx:159-160` both bottom links now carry `g-hit`; `GoalShareHub.tsx:152` X `GoalButton` carries `max-gdesk:min-w-11`; red-first pins in `messagesGoal.test.tsx` and `shareHubGoal.test.tsx` (48 tests pass); local readback 390x844/320x568/1280x900: `My requests` eff 44 px high (320 77.7x44, 390 319.7x44), X 44x44 at 390/320 and 40x40 at 1280, warm-paths link 274.2x44/182.9x44/332.5x44 and Back link 128.5x44 at all widths, document scrollWidth equals viewport (overflow 0); `tsc --noEmit`, `design-token-audit.mjs`, `lint-deploy-migrations.sh`, `check-deploy-triggers.mjs` pass; full gate in exact-head CI.
