# REFER-workspace-nav-touch-targets: the /referrer workspace nav links and "Your private impact" link are below the 44x44 phone target rule

| Field | Value |
|---|---|
| Task / tier | `REFER-workspace-nav-touch-targets` / Tier 2 |
| Lane / branch | `refer-workspace-nav-touch-targets` / `agent/queue/refer-workspace-nav-touch-targets` |
| Packet | `docs/plans/REFER-workspace-nav-touch-targets.md` |
| Checked | main `0ab169ed0`, D-1092 |
| Depends on | none |

## Why

`docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (owner, 21 Dec 2026) says every interactive target on a
phone is at least 44x44 CSS px, "including chips, icon buttons, the currency toggle and anything
inside a list row", and its check is to measure each target's box on the route and report the count.
The `/referrer` workspace navigation and the link beside it break that rule on a phone:

- `GoalWorkspaceNav` (`client/src/pages/goal/referrer/GoalReferrer.tsx:52-60`) renders the three
  workspace links as `inline-flex h-9` = **36px tall**: Overview **89x36**, Request queue **127x36**,
  Setup & capacity **140x36**.
- The "Your private impact" link beside it (`GoalReferrer.tsx:488`) is **138x20**.

Live 22 Dec 2026 (web `ed5a98ad1`), measured with Playwright on `https://skipwait.me/referrer`
signed out (sign-in dialog closed), `/referrer/impact` and `/referrer?view=setup` at 390x844 and
320x568:

| route / viewport | target | box |
|---|---|---|
| `/referrer`, 390x844 and 320x568 | Overview | 89x36 |
| `/referrer`, 390x844 and 320x568 | Request queue | 127x36 |
| `/referrer`, 390x844 and 320x568 | Setup & capacity | 140x36 |
| `/referrer`, 390x844 and 320x568 | Your private impact | 138x20 |
| `/referrer/impact`, 390x844 | Overview / Request queue / Setup & capacity | 89x36 / 127x36 / 140x36 |
| `/referrer?view=setup`, 390x844 | Overview / Request queue / Setup & capacity | 89x36 / 127x36 / 140x36 |
| `/referrer?view=setup`, 390x844 | Your private impact | 138x20 |

No horizontal overflow on any of them. Code read (main `0ab169ed0`):
`client/src/pages/goal/referrer/GoalReferrer.tsx:52-60` (`GoalWorkspaceNav`, `inline-flex h-9`),
`:488` ("Your private impact", `inline-flex items-center gap-1 text-g-meta`). The repo's 44px
mechanisms are `.g-hit` (`client/src/index.css:473-474`, `--g-touch: 44px`) and `max-gdesk:h-11`
(`client/src/components/goal/GoalButton.tsx:54`).

`REFER-signin-touch-targets` (D-1084, PR #4594) fixed the sign-in dialog's disclosures, text buttons
and close buttons and its packet left the workspace nav to a separate row ("many other targets on
the site are also under 44px (footer links, the workspace nav) ... the rest stay separate rows").
The shared header "Sign in" link (72x20 on `/referrer` and `/verify`,
`client/src/components/goal/GoalAppShell.tsx:63`) is a separate shared-shell row, not this one. No
open row or pull request covers the workspace nav or the "Your private impact" link (board and open
PRs checked 22 Dec 2026).

## What to build (`owns`)

- **`client/src/pages/goal/referrer/GoalReferrer.tsx`**: give the three `GoalWorkspaceNav` links a
  44px phone target (for example `g-hit` or `max-gdesk:h-11`), keeping labels, hrefs,
  `aria-current`, active styling and the desktop 36px box unchanged; give the "Your private impact"
  link a 44px phone target (`g-hit` or `min-h-11 inline-flex items-center`), keeping its label,
  href and desktop layout unchanged.
- **`client/src/pages/goal/referrer/referrerTouchTargets.test.tsx`**: red-first assertions that the
  three workspace nav links and the "Your private impact" link carry the phone target class
  (`g-hit` or `max-gdesk:h-11`), keeping the existing sign-in touch-target tests green.
- **`design/goal-ui/captures/refer-workspace-nav-touch-targets/`**: the 320x568, 390x844 and
  1280x900 captures, the measurement script and `PROOF.md` with the measured target counts.
- **This packet**, **`docs/plans/tasks/1377-REFER-workspace-nav-touch-targets.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on a phone:** the three workspace nav links and the "Your private impact" link are
  at least 44x44 CSS px (box or `g-hit` hit area) on `/referrer`, `/referrer/impact` and
  `/referrer?view=setup` at 320x568 and 390x844; the desktop 1280 layout is unchanged.
- **Truth:** no copy changes; labels, hrefs and `aria-current` stay word for word.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** CSS/classes and tests only; no new dependency, provider, table, key or
  paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first test fails before the classes and passes after; affected referrer suites stay green;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- Captures/measurements at 320x568 and 390x844 of `/referrer` (dialog closed), `/referrer/impact`
  and `/referrer?view=setup` showing the three nav links and "Your private impact" >= 44x44 (box or
  `g-hit`), and a 1280 capture showing the desktop layout unchanged (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 22 Dec 2026 (web `ed5a98ad1`), Playwright on `https://skipwait.me/referrer`,
  `/referrer/impact` and `/referrer?view=setup` at 390x844 and 320x568.
- Code read 22 Dec 2026 (main `0ab169ed0`): `client/src/pages/goal/referrer/GoalReferrer.tsx:52-60,488`;
  `client/src/components/goal/GoalAppShell.tsx:63`; `client/src/index.css:473-474`;
  `client/src/components/goal/GoalButton.tsx:54`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2;
  D-1084, D-437, D-153, D-434, D-200, D-085.

## Status

- REFER-workspace-nav-touch-targets: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-22 — branch agent/queue/refer-workspace-nav-touch-targets.
