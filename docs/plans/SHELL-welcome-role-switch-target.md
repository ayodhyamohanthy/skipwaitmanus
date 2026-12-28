# SHELL-welcome-role-switch-target: the signed-in welcome line's Go to asking / Go to referring link is 20 px tall on a phone, under the 44x44 target rule

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1337.md) · `agent/queue/shell-welcome-role-switch-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A two-role person signs in on a phone and lands on `/referrer?request=<id>` (or any page). The shell shows its one-time welcome line: `Welcome, Rao. You're signed in as job seeker and referrer at Acme. Go to asking ×`. The `Go to asking` link — the one way back to the asking side from this line — is a 20 px-tall text link with no 44 px hit box, so on a phone it is easy to miss; the dismiss `×` beside it already carries `g-hit`, and the rule is every interactive target at least 44x44 CSS px (`docs/design/DEVICE_PRINCIPLES.md` §1 rule 2).

## Evidence (27 Dec 2026; main `f8479906a`; fixture harness at 390x844 and 320x568)

- **Rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 — every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route. `GoalButton` is `max-gdesk:h-11` (`GoalButton.tsx`); `GoalTextInput` is `max-gdesk:h-12` (`GoalField.tsx`); the welcome banner's dismiss `×` carries `g-hit` (`client/src/components/goal/SignedInWelcome.tsx:66-71`).
- **The link.** `client/src/components/goal/SignedInWelcome.tsx:57-63` — `<a href={switchLink.href} data-testid="welcome-role-switch" className="ml-2 font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">{switchLink.label}</a>`. No `g-hit`, no `min-h-11`, no padding. `roleSwitchFor(true, "/referrer?request=9")` returns `{ href: "/explore", label: "Go to asking" }` (`SignedInAs.tsx:92-101`). The line is one per tab per user (`signedInWelcome.ts`), shown on the first landing after sign-in.
- **Measured** on the repo's fictional fixture `design/goal-ui/captures/refer-review-phone/fixtures/claimed-review__pending.json` rendered at `/referrer?request=9` in a fresh context (first landing, so the welcome line shows), after `document.fonts.ready`:
  - 390x844: `[data-testid="welcome-role-switch"]` box `90.9x20` px at `top 93, bottom 113`; href `/explore`; no `g-hit` and no `::after` hit expansion; no horizontal overflow; the only target under 44x44 on the page apart from the 16x16 inputs inside `min-h-11` labels (the exception D-1311 recorded).
  - 320x568: `90.9x20` px at `top 117, bottom 137`; href `/explore`; same.
- **Not covered.** D-1311 (`REFER-conversation-touch-targets`) packet explicitly records this shell "Go to asking" link (`SignedInWelcome.tsx:57-63`, measured `92.5x18`) as out of scope; board (1,619 rows on main `f8479906a`) and open pull requests checked 27 Dec 2026 18:5x IST show no row, task row, decision, packet or open pull request naming it.

## What to build (`owns`)

- **`client/src/components/goal/SignedInWelcome.tsx`** — give the `welcome-role-switch` link at `:57-63` a 44px phone hit box (`g-hit`, as the sibling inline links use, or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center`), keeping the label, href, copy and desktop look unchanged. Do not change the welcome copy, the dismiss button or `roleSwitchFor`.
- **`client/src/components/goal/signedInWelcome.test.tsx`** (red first) — the switch link carries the phone hit class beside the existing href/label assertions.
- **`docs/plans/SHELL-welcome-role-switch-target.md`** and its row file **`docs/plans/rows/1620-SHELL-welcome-role-switch-target.json`** — row state only.

Not in scope: the welcome line's copy or role logic, `AccountMenu`, the sign-in flows, any API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Any referrer, any device:** on a phone at 390 and 320 the `welcome-role-switch` link's box or hit area is at least 44x44 and tappable; desktop 1280 layout and appearance are unchanged; the link's label and href are unchanged.
- **Keyboard and screen reader:** the link keeps its name, order and href; no new control or focus stop.
- **Truth (D-153):** no copy change; the link says the same thing.
- **Failures stay honest:** no new state; the welcome line still shows once per tab per user and is dismissible as before.

## Acceptance

- Red-first: the new class assertion fails before the change and passes after; `pnpm vitest run client/src/components/goal/signedInWelcome.test.tsx` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Measured readback after the change (fixture harness at 390x844 and 320x568, fresh context): `[data-testid="welcome-role-switch"]` measures at least 44 px in both dimensions (or its `g-hit` hit area is 44x44 with `elementFromPoint` at the expanded box edge hitting the link); 320 shows no horizontal overflow; desktop 1280 boxes unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/components/goal/SignedInWelcome.tsx:57-63,66-71`; `client/src/components/goal/SignedInAs.tsx:92-101`; `client/src/lib/signedInWelcome.ts`.
- Fixture harness: `design/goal-ui/captures/refer-review-phone/fixtures/claimed-review__pending.json` at `/referrer?request=9`, measured 27 Dec 2026 at 390x844 and 320x568.
- `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; D-1311 (`REFER-conversation-touch-targets`, which leaves this link out of scope), D-1303, D-1310, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- SHELL-welcome-role-switch-target: done — 90b7d1d97 — ZCode DeepSeek · 893d — 2026-12-27 — branch agent/queue/shell-welcome-role-switch-target. Added `g-hit` to the welcome role-switch link (`SignedInWelcome.tsx:57-63`), keeping label, href, copy and desktop box unchanged. Fixture-harness measurement (`/referrer?request=9`, fresh context): 390x844 box 90.9x20 with `::after` hit area 90.9x44 and elementFromPoint hitting the link at center and all four edges, horizontal overflow 0; 320x568 hit area 90.9x44, overflow 0; 1280 box 90.9x20 unchanged. Red-first `signedInWelcome.test.tsx`: new g-hit assertion failed on main, 9/9 pass after; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 33,832 passed / 7 failed (3 known macOS git-hook/path scripts, 3 server tests pass 826/826 alone, `decisionIdAssign` fails on main's pending decision files), 70 skipped; required CI pending.
