# REFER-appshell-signin-nesting: the AppShell signed-out Sign in is a button nested inside a link

| Field | Value |
|---|---|
| Task / tier | `REFER-appshell-signin-nesting` / Tier 2 |
| Lane / branch | `refer-appshell-signin-nesting` / `agent/queue/refer-appshell-signin-nesting` |
| Packet | `docs/plans/REFER-appshell-signin-nesting.md` |
| Depends on | none |
| Checked | main `35010f472`, D-1206 |

## Why

The referrer journey's signed-out entry uses `AppShell`, whose account control renders
`<Link href={onReferrerSurface ? referDoorHref() : "/sign-in"}><GoalButton variant="ghost" size="sm">Sign in</GoalButton></Link>`
(`client/src/components/AppShell.tsx:68-72`). `GoalButton` renders a native `<button>` unless
`asChild` is set (`client/src/components/goal/GoalButton.tsx:39-45`), so the DOM is an `<a href>`
with a `<button>` descendant. HTML forbids interactive content inside `<a href>`; the repo already
names this class as invalid HTML, React DOM errors and unreachable axe `nested-interactive`
failures (`client/src/_core/auth.tsx:237-239`), and `UI-messages-signin-button` fixed the same
pattern on the released signed-out messages screen.

Live 24 Dec 2026 (web `83e303ed2`), Playwright on `https://skipwait.me/referrer` signed out:

| viewport | visible sign-in control | anchor | Tab order |
|---|---|---|---|
| 1280x840 | `button[data-testid="goal-button"]` 72x36 inside `a[href="/refer?returnTo=%2Freferrer-setup"]` | 72x36 | `button:More` → `a:Sign in` → `button:Sign in` |
| 390x844 | `button[data-testid="goal-button"]` 72x44 inside the same `a[href]` | 72x20 | `a:Skip to main content` → `a:Sign in` → `button:Sign in` → `a:Give a referral Work email only` |
| 320x568 | `button[data-testid="goal-button"]` 72x44 inside the same `a[href]` | 72x20 | same as 390 |

`document.querySelectorAll('a[href] button').length` is 2 on `/referrer` at every width (one
visible control and its hidden shell duplicate). The same nested control is in the DOM on
`/referrer`, `/referrer/impact`, `/referrer-home`, `/verify`, `/referrer-setup` and `/settings`
(6 of the 25 routes wrapped by `AppShell` in `client/src/App.tsx`: `/verify`, `/alerts`,
`/onboarding`, `/profile`, `/work`, `/referrer-home`, `/invite`, `/referrer-setup`, `/safety`,
`/help`, `/landed`, `/report`, `/suggest-company`, `/assistants`, `/agents`, `/approve`, `/radar`,
`/referral-proof`, `/verified-history`, `/inbox`, `/settings`, `/referrer`, `/referrer/impact`,
`/plans`, `/billing`).

Code read main `35010f472`:
- `client/src/components/AppShell.tsx:68-72` — the nested `Link` + `GoalButton` menu;
- `client/src/components/goal/GoalButton.tsx:39-45` — `const Comp = asChild ? Slot : "button"`;
- `client/src/components/appShell.test.tsx:119-141` — existing tests check the Sign in link's
  role and `href` only, never that the control is one focusable element;
- `client/src/_core/auth.tsx:237-239` — the repo's own note that nesting interactive elements is
  invalid HTML and causes unreachable axe `nested-interactive` failures;
- `client/src/App.tsx` — the 25 AppShell-wrapped routes listed above.

No open row or pull request covers the nesting (board and open PRs checked 24 Dec 2026):
`REFER-appshell-door` (done) changed only the href to the employer-policy door on referrer
surfaces; `REFER-workspace-nav-touch-targets` (done) changed only the workspace nav links'
hit areas; `UI-messages-signin-button` (done) fixed the same nesting on the messages screen
only.

## What to build (`owns`)

- **`client/src/components/AppShell.tsx:68-72`**: render the signed-out Sign in as one
  interactive element, e.g. `<GoalButton asChild variant="ghost" size="sm"><Link href={onReferrerSurface ? referDoorHref() : "/sign-in"}>Sign in</Link></GoalButton>` (or a styled `Link`
  with the same classes). Keep the same href (`referDoorHref()` on referrer surfaces,
  `/sign-in` elsewhere), label, phone 44px target (`max-gdesk:h-11`), desktop size and focus
  style. The DOM must contain no `button` inside the Sign in link and no link inside a button.
- **`client/src/components/appShell.test.tsx`**: add red-first assertions that for signed-out
  `AppShell` renders the Sign in control has no nested `button` or `a` descendant and is a
  single focusable control, keeping the existing href assertions (`appShell.test.tsx:119-141`).
- **`design/goal-ui/captures/refer-appshell-signin-nesting/`**: captures and a Tab-order run at
  1280, 390 and 320 on `/referrer` (plus `/referrer-home`, `/referrer-setup`,
  `/referrer/impact`, `/verify`, `/settings`) showing one `Sign in` focus stop and the same
  visible layout as today.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head
  (D-082).
- Live checks at 1280, 390 and 320: `/referrer`, `/referrer-home`, `/referrer-setup`,
  `/referrer/impact`, `/verify` and `/settings` signed out show no `a[href] button` match, and
  one Tab stop for Sign in (desktop and phone), with the href unchanged
  (`/refer?returnTo=%2Freferrer-setup` on referrer surfaces, `/sign-in` elsewhere).
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any signed-out visitor (keyboard, screen reader, phone, desktop):** one Sign in control, one
  focus stop, same visible layout, same destination — the employer-policy door on referrer
  surfaces and `/sign-in` elsewhere.
- **Truth and privacy:** copy, href and sign-in method unchanged; no personal data or provider
  change.
- **Empty, error and offline states:** unaffected; the sign-in control is present on every
  signed-out render, as today.
- **Trust:** valid HTML with one interactive element per action, matching the bar the shell
  already states in `auth.tsx`.

## Out of scope

Changing the sign-in method, the employer-policy door href, the workspace nav or any seeker
surface; copy, pricing, money, login, identity, privacy, legal text, schema, migration, switch,
environment key or dependency changes.

## Status

- Registered by CEO review (D-085; D-515 stand-in), 24 Dec 2026, main `35010f472`, live web
  `83e303ed2`; build pending.
- in progress — new-provider-19/deepseekv4.1-flash-1214 · e410 — 2026-12-24 — branch agent/queue/refer-appshell-signin-nesting
- REFER-appshell-signin-nesting: done — 2eaef64b5 — verified 2026-12-28 (verification re-sync, D-986) by new-provider-12/deepseek/deepseek-v4.1-flash-1214 · 7cf1 — PR #5313 merged as `2eaef64b50ac35abdd3e8ddc9e1c7996ef6f6133` (ancestor of main and live web/API `ec9e09781`); `AppShell.tsx` renders the signed-out Sign in as one `<a data-testid="goal-button">` (`GoalButton asChild` + `Link`). Live signed-out Playwright on https://skipwait.me at 1280x840, 390x844 and 320x568 over `/referrer`, `/referrer-home`, `/referrer-setup`, `/referrer/impact`, `/verify`, `/settings`: 18/18 pass — 0 `a[href] button`, 0 `button a[href]`, one visible Sign in with 0 nested interactive descendants, exactly one "Sign in" Tab stop (71.6x36 desktop, 71.6x44 phone). Hrefs: `/referrer`, `/referrer-setup`, `/verify` keep `/refer?returnTo=%2Freferrer-setup`; `/referrer-home` and `/referrer/impact` carry their own page (REFER-page-header-return, D-1375) and `/settings` carries `/sign-in?returnTo=%2Fsettings` (SHELL-appshell-signin-return, D-1322), both newer decisions, pinned in `appShell.test.tsx` (39/39 pass on main). The old `capture.mjs` href expectations for those three routes are superseded by D-1375/D-1322; the nesting acceptance passes on all six routes.
