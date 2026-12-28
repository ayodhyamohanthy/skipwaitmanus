# INVITE-request-controls-targets: the /invite Request-a-company panel's Sign in button and Work function select are 40 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6750.md) · `agent/queue/invite-request-controls-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** On a phone, a seeker who follows "Request a company" from `/explore` to `/invite` gets a panel whose only commit button, **Sign in**, is 40 px tall instead of the 44 px minimum — the sibling "Sign in with work email" button in the other mode is 44 px. After signing in, the request form's **Work function** select is 40 px tall beside a 48 px Company name input and a 44 px Send button.

## Evidence (28 Dec 2026; origin/main `9cfd79d95`; live https://skipwait.me/invite at 390x844, 320x568 and 1280x900 signed out; local Vite probe of origin/main `9cfd79d95` signed in with mocked API at the same viewports; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target is at least 44x44 CSS px, including chips, icon buttons, the currency toggle and anything inside a list row; the check measures each target's box on the route.
- **The page.** `client/src/pages/goal/invite/GoalInvite.tsx` — `SignedOutPanel` (`:33-46`) renders `section[aria-label="Request a company"]` with `h2` "Sign in to send your request." and one commit control at `:41`; `RequestPanel` (`:48-104`) renders the signed-in request form with the Company name `GoalTextInput` (`:89`), the `select#goal-invite-function` Work function select (`:93`) and the `Send company request` `GoalButton` (`:102`).
- **Live, signed out: 74x40.** Headless Chromium on `https://skipwait.me/invite` (web commit `6531094e7dba3c5749c0075d08e690608b68a8c4`), 7 s after `domcontentloaded`: the request panel's `Sign in` button is **74x40** at 390x844, **74x40** at 320x568 and **74x40** at 1280x900; its class is `inline-flex h-(--g-control-h) items-center justify-center gap-2 rounded-g-control bg-g-ink px-[14px] text-g-label text-white` with no `::after` expansion. The rest of the route's targets at 390 are at least 44 px (header Sign in 72x44, Give a referral 92x44, Back to explore 132x44, mode cards 169x171; the cookie Privacy link's `g-hit` ::after box is 60 px tall); `scrollWidth` equals `clientWidth` at all three widths.
- **The sibling is 44 px.** At 390, `/invite?mode=invite` renders the `GoalButton variant="primary"` link "Sign in with work email" at **183x44** (`GoalInvite.tsx:42`): `GoalButton` adds `max-gdesk:h-11` for its default touch (`client/src/components/goal/GoalButton.tsx:49`) on top of `h-(--g-control-h)` (`:28`). The request-mode branch at `:41` uses a raw `SignInButton` and carries only `h-(--g-control-h)`, so on a phone it keeps the desktop 40 px (`client/src/index.css:426`: `--g-control-h: 40px; --g-control-h-phone: 48px; --g-touch: 44px`).
- **Signed in, local probe: select 308x40.** Vite dev server from origin/main `9cfd79d95` with Playwright routes mocking `/api/trpc/auth.me` (signed in, id 11), `/api/companies` and other `/api/*` calls: at 390x844 the request form renders the Company name input **308x48**, the Work function select **308x40** and the `Send company request` button **185x44**; at 320x568 the select is **238x40** (input 238x48); at 1280x900 the select is 590x40 (desktop 40 px by design). The select class is `h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-white px-3 text-g-body text-g-ink outline-none focus:border-g-ink` (`GoalInvite.tsx:93`) — no `max-gdesk:h-12`, while `GoalTextInput` carries `h-(--g-control-h) … max-gdesk:h-12` (`client/src/components/goal/GoalField.tsx:56`) and D-1364 gave the referrer setup selects `max-gdesk:h-12`. `scrollWidth` equals `clientWidth` at every width.
- **Not covered** (28 Dec 2026, origin/main `9cfd79d95`; `docs/plans/rows/`, `docs/decisions/` and the changed files of the open pull requests checked): D-1364 (`REFER-setup-controls-targets`) fixed the `/invite?mode=invite` "Back to referrer home" link and the referrer setup selects, not the request-mode Sign in button or the request form's Work function select; D-1470 (`REFER-invite-copy-target`) fixed the invite-mode copy icon button; D-1506 (`INVITE-listed-company-send-noop`) changed the listed-company tap; D-1636 (`REFER-invite-mode-shell-entry`) and D-2001 (`INVITE-request-mode-signin-return`) changed the invite-mode shell and the mode toggle return; no row, packet, decision or open PR names `GoalInvite.tsx:41`, `GoalInvite.tsx:93`, the request-mode Sign in target or the request form's select height.

## What to build (`owns`)

`client/src/pages/goal/invite/GoalInvite.tsx`, `client/src/pages/goal/invite/goalInvite.test.tsx`, this packet and its row file.

- Give the signed-out request panel's `Sign in` button (`GoalInvite.tsx:41`) a 44 px phone box: for example add `max-gdesk:min-h-11` to its className, or wrap a `GoalButton variant="primary"` in `SignInButton` the way `GoalProfile.tsx:119` and `GoalAlerts.tsx:154` do (then let the `goalInvite.test.tsx` `SignInButton` mock adopt the GoalButton child as the real `SignInButton` does, `client/src/_core/auth.tsx:239-259`); keep the button role, the name `Sign in` and the same sign-in action/return URL.
- Give the request form's `Work function` select (`GoalInvite.tsx:93`) `max-gdesk:h-12`, matching `GoalTextInput` (`GoalField.tsx:56`) and the selects D-1364 fixed; keep its id, aria-label, options, value and onChange.
- Red-first pins in `client/src/pages/goal/invite/goalInvite.test.tsx`: signed out, the request panel's `Sign in` carries the phone class (`max-gdesk:min-h-11`, or the GoalButton's `max-gdesk:h-11`); signed in, `getByLabelText("Work function")` carries `max-gdesk:h-12`; both fail before and pass after; existing `goalInvite.test.tsx` cases (Sign in role/name/return URL, mode switch, D-1364 back-link pins, D-1470 copy pin) stay green.
- **Not in scope:** no change to copy, routes, the invite-mode branch, the API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; desktop boxes stay as designed (`--g-control-h` 40 px at 1280).

## 10/10 precheck (D-437)

- **Truth (D-153):** labels, copy, roles and sign-in destination are unchanged; the two controls just meet the 44 px phone box.
- **Any entry path and device:** signed out and signed in on `/invite` (request mode) at 390, 320 and 1280; the sibling invite mode and every other control keep their sizes and behaviour.
- **Accessibility and phone rules:** the button keeps its `button` role and name `Sign in`, the select keeps its label "Work function" and options; no new interactive wrapper; no horizontal overflow at 320, 360 or 390.
- **Empty, error, offline:** the directory error sentence, the request error alert and the listed-company sentence are unchanged; no state added.

## Acceptance

- Red-first pins in `client/src/pages/goal/invite/goalInvite.test.tsx` fail before (no phone class on the Sign in button, no `max-gdesk:h-12` on the select) and pass after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/goal/invite/goalInvite.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844, 320x568 and 1280x900 on `/invite` signed out and signed in: the Sign in button is at least 74x44 on phones, the Work function select at least 238x44 on phones, the Company name input and Send button unchanged, 1280 boxes unchanged (40 px), overflow 0.
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `9cfd79d95`: `client/src/pages/goal/invite/GoalInvite.tsx:33-46` (Sign in at `:41`), `:93` (Work function select); `client/src/components/goal/GoalButton.tsx:28,49`; `client/src/components/goal/GoalField.tsx:56`; `client/src/_core/auth.tsx:239-259`; `client/src/index.css:426`; `client/src/pages/goal/invite/goalInvite.test.tsx:14-26,284-304`.
- Live probe 28 Dec 2026 on `https://skipwait.me/invite` (web commit `6531094e7d`) at 390x844, 320x568, 1280x900 signed out (Sign in 74x40 at all three).
- Local Vite probe of origin/main `9cfd79d95` at 390x844, 320x568, 1280x900 signed in with mocked `/api/*` (select 308x40 / 238x40 / 590x40; input 308x48 / 238x48; Send 185x44).
- Related rows and decisions: D-6750, D-1364, D-1470, D-1506, D-1636, D-2001, D-1350, D-1368, D-1193, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- INVITE-request-controls-targets: todo — registered by CEO review, DeepSeek V4.1 Flash · e99c, 28 Dec 2026 — Sign in phone box and Work function select height only.
- INVITE-request-controls-targets: in progress — ZCode DeepSeek · ac1b — 2026-12-28 — branch agent/queue/invite-request-controls-targets
