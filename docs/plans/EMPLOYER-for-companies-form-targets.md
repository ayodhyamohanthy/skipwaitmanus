# EMPLOYER-for-companies-form-targets: the /for-companies demo form controls are 40px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6200.md) · `agent/queue/employer-for-companies-form-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** An employer on a phone opens `/for-companies` and scrolls to **Book a 20-minute demo**. The three fields — **Work email**, **Company**, **Team size** — are 40px tall, below the 44px minimum, while the **Request a demo** button 4px below them is 48px. The owner's device rule says every interactive target is at least 44x44 CSS px.

## Evidence (28 Dec 2026, origin/main `22e3c08b7`; live page; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2: "Every interactive target at least 44x44, including chips, icon buttons, the currency toggle and anything inside a list row. Check: measure each target's box on the route; every one is >= 44x44 CSS px."
- **The three controls.** `client/src/pages/goal/for-companies/GoalForCompanies.tsx:51` defines `const INPUT = "h-(--g-control-h) w-full border border-g-hairline bg-g-surface px-3 text-g-small text-g-ink";`, used by the Work email input (`:112`), the Company input (`:115`) and the Team size select (`:118`) inside `<form id="demo" aria-label="Book a demo">` (`:111-123`). `--g-control-h` is 40px (`client/src/index.css:426`: `--g-control-h: 40px; --g-control-h-phone: 48px; --g-touch: 44px`).
- **Sibling goal controls already meet 44px at 48px on phones.** `GoalTextInput` adds `max-gdesk:h-12` (`client/src/components/goal/GoalField.tsx:56`); `GoalButton` is `max-gdesk:h-12` for `touch="large"` and `max-gdesk:h-11` otherwise (`client/src/components/goal/GoalButton.tsx:54`); the form's submit "Request a demo" is `touch="large"` (`GoalForCompanies.tsx:122`), so the button is 48px while the three fields above it are 40px.
- **Measured live.** Headless Chromium, fresh context signed out, 28 Dec 2026, `https://skipwait.me/for-companies` HTTP 200 with no horizontal overflow at any width:
  - 390x844: `input` "you@company.com" 316x40, `input` "Company name" 316x40, `select` "1–200 201–2,000 2,000+" 316x40; none has `g-hit` or a `::after` expansion.
  - 320x780: the three controls are 246x40 each.
  - 1280x900: the three controls are 686x40 each (the desktop box, unchanged by the fix).
- **On the page's money step.** The demo request is the page's single black commit (`GoalForCompanies.tsx:11-13`: "One black commit: the demo request"), inside the `GoalNextStep` "Book a 20-minute demo" (`:110`); the three controls are the only fields an employer fills before clicking Request a demo.
- **Existing tests do not pin control height.** `client/src/pages/goal/for-companies/forCompanies.goal.test.tsx` pins the labels, mailto behaviour, plan sourcing, fairness wording and the employer door, but no class or height assertion on the three controls; its render pattern (`renderPage(<ForCompanies />)` and `screen.getByLabelText("Work email")`) supports a red-first class pin.
- **D-1121 (2) inline-link exception respected.** D-1121 left inline prose links alone under WCAG 2.5.8, naming `/for-companies` "Claim your company page"; this finding therefore names only the three form controls, not the "Open an employer account" (`:92`) or "Claim your company page" (`:126`) prose links.
- **Not covered** (28 Dec 2026, origin/main `22e3c08b7`; `docs/plans/rows/`, `docs/plans/`, `docs/decisions/` and every open pull request's touched-file list checked): no open row, packet, decision or PR names these controls or changes `GoalForCompanies.tsx`. The 26 row files that mention `/for-companies` are done build/retirement rows (`0123` employer brands, `0652` D-048-p3 build, `0659` kit retirement, others); no open row owns `GoalForCompanies.tsx`.

## What to build (`owns`)

`client/src/pages/goal/for-companies/GoalForCompanies.tsx`, `client/src/pages/goal/for-companies/forCompanies.goal.test.tsx`, this packet and its row file.

- `GoalForCompanies.tsx:51`: add `max-gdesk:h-12` to `INPUT` so the Work email, Company and Team size controls are 48px tall on phones, the same phone override `GoalTextInput` uses (`GoalField.tsx:56`), keeping the 40px desktop box:
  `const INPUT = "h-(--g-control-h) max-gdesk:h-12 w-full border border-g-hairline bg-g-surface px-3 text-g-small text-g-ink";`
- Keep every other class, the labels, ids, field order, sizes and form behaviour unchanged.
- Red-first test in `client/src/pages/goal/for-companies/forCompanies.goal.test.tsx`: render the page and assert the three controls (`#goal-for-companies-email`, `#goal-for-companies-company`, `#goal-for-companies-size`) each carry `max-gdesk:h-12` in their class list (fails before the change); keep every existing test in the file green.
- **Not in scope:** inline prose links stay as D-1121 (2) left them ("Open an employer account" `:92`, "Claim your company page" `:126`); no change to routes, copy, prices, plan cards, fairness wording, hrefs, the `VITE_COMPANY_CLAIM` condition, the demo mailto behaviour, API, server, schema, migration, switch, environment key, dependency, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** visual only; no copy, price or promise changes.
- **Any entry path and account:** `/for-companies` signed in and signed out at 320, 390 and 1280; the form, labels and submit keep their behaviour except the controls' phone height.
- **Accessibility and phone rules:** the three controls are at least 44x44 on a phone (48px tall), no horizontal overflow at 320 or 390, focus ring unaffected, desktop 1280 unchanged at 40px.
- **Privacy:** no new read, link parameter or personal data.

## Acceptance

- Red-first test in `forCompanies.goal.test.tsx` fails before (no `max-gdesk:h-12` on the three controls) and passes after; the other tests in the file stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/goal/for-companies/forCompanies.goal.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Measured boxes at 390 and 320 show the three controls at least 44px tall, 1280 unchanged, and no horizontal overflow.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `22e3c08b7`: `client/src/pages/goal/for-companies/GoalForCompanies.tsx:11-13,51,92,110-126`; `client/src/components/goal/GoalField.tsx:56`; `client/src/components/goal/GoalButton.tsx:54`; `client/src/index.css:426`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; `client/src/pages/goal/for-companies/forCompanies.goal.test.tsx`.
- Live: `https://skipwait.me/for-companies` at 390x844, 320x780 and 1280x900, 28 Dec 2026.
- D-1121, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- EMPLOYER-for-companies-form-targets: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 804d built it (`7bf041f79`: `GoalForCompanies.tsx:51` `INPUT` + `max-gdesk:h-12`; `forCompanies.goal.test.tsx` class pin) — takeover new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 391f, 2026-12-28: merged main `2c345498d`; focused vitest 10/10, `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass; built-page measurement 390x844 and 320x780: the three controls 48px tall (316/246 wide), 1280x900: 40px unchanged, no horizontal overflow; required CI and landing pending — branch `agent/queue/employer-for-companies-form-targets`
- EMPLOYER-for-companies-form-targets: done — aa81f8d34 — DeepSeek v4.1 Flash · 7dc0 — 2026-12-29 — verification re-sync (D-986) of PR #6694 (head 45195b8ba, checks all pass: typecheck, unit tests, e2e journeys, production build, CodeQL; merged `aa81f8d34`): merged code at `GoalForCompanies.tsx:51` carries `max-gdesk:h-12` on `INPUT` and `forCompanies.goal.test.tsx:163-171` pins `#goal-for-companies-email/-company/-size`; red-first re-proved on the merged tree (removing `max-gdesk:h-12` from `INPUT` fails the pin 1 failed | 9 passed; restored, 10/10 pass; Node 22.21.1); local Vite+Playwright Chromium probe at 390x844 and 320x780: three controls 48px tall (316/246 wide), 1280x900: 40px (686 wide), no horizontal overflow; live web meta and `/api/health/ready` both `ecee0351b0` (descends from `aa81f8d34`): live Playwright probe 390x844 316x48 each, 320x780 246x48 each, 1280x900 686x40 each, `scrollWidth` == `innerWidth` at all three; diff touches only `GoalForCompanies.tsx`, `forCompanies.goal.test.tsx`, this packet and its row file (no server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change); headless Chromium Playwright, not a BrowserStack device session — branch `agent/architect/employer-for-companies-form-targets`
