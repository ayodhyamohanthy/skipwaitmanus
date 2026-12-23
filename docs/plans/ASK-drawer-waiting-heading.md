# ASK-drawer-waiting-heading: the company-page ask drawer says a waiting request was "sent to" the company

| Field | Value |
|---|---|
| Task / tier | `ASK-drawer-waiting-heading` / Tier 2 |
| Lane / branch | `ask-drawer-waiting-heading` / `agent/queue/ask-drawer-waiting-heading` |
| Packet | `docs/plans/ASK-drawer-waiting-heading.md` |
| Checked | main `2fc7beec7`, D-1040 |
| Depends on | none |

## Why

At a company with no verified referrer, the request waits in the company's pool and no employee can see it
yet. The `/ask` page says so honestly: its sent heading is `Referral request saved for {company}.` when
`sent.waitingForCoverage` is true (`client/src/pages/Ask.tsx:132`). The company-page ask drawer says the
opposite: its title is `Referral request sent` and its heading is `Referral request sent to {company}.`
unconditionally (`client/src/pages/explore/AskDrawer.tsx:226,229`), while the detail line directly below
says `It's waiting in {company}'s pool for verified employees who join, so nothing was spent.`
(`client/src/pages/explore/useAskComposer.tsx:217-220`).

The company page is the path seekers take at the companies where supply is missing:

- `GET https://skipwait.me/api/search?q=wipro` answers `referrerPresence: "none"` for `wipro` (live
  22 Dec 2026, web `5851a8095`).
- The live company page's primary action `Ask for a referral` is
  `href="/explore/wipro?open=1"` (`shared/companySeoHtml.ts:126` `companySeoRedirectPath(identity, { open: "1" })`;
  live `GET https://skipwait.me/explore/wipro` 200).
- `client/src/pages/ExploreCompany.tsx:124` reads `params.has("open")` and `:193` mounts
  `<CompanyAskDrawer ... open={drawerOpen} ...>`, which renders `AskDrawer` (`CompanyAskDrawer.tsx`).
- The live web `5851a8095` serves `assets/CompanyAskDrawer-CSrLQGTX.js` → `assets/useAskComposer-B37e3WlA.js`,
  whose sent state renders `"Referral request sent to " + company + "."` with no `waitingForCoverage` branch.

So a seeker who asks at a company with no referrer from its company page is told their request was sent to
Wipro while no Wipro employee can see it. D-439 (1) says the seeker is told the request goes to that
company's employees as they join; D-153 (frozen) says names and CTAs promise only what works today. The
existing drawer test pins the wrong copy: `client/src/pages/explore/askDrawer.invite.test.tsx:76` asserts
`Referral request sent to Wipro.` for a fixture with `waitingForCoverage: true` (`:29`).

No open row or pull request covers it (board and open PRs checked 22 Dec 2026): `REFER-coverage-invite-sender`
(D-1004, open PR #4322) is the missing coverage-invite sender; `REFER-invite-claim-next-step` (D-1010, open
PR #4302) is the `/r/:token` claim dead end; `ASK-usable-while-signin` is the cold-start form; `ASK-drawer-refund-phone`
(done) is the phone refund sentence.

## What to build (`owns`)

- **`client/src/pages/explore/AskDrawer.tsx`**: when `sent.waitingForCoverage` is true, use the waiting
  wording already used on `/ask` — title `Referral request saved` and heading
  `Referral request saved for {sent.company}.` — and keep `Referral request sent` /
  `Referral request sent to {sent.company}.` for a request that reached employees. Keep the detail line,
  `SentInviteOffer`, `RequestShareSheet`, the footer `Track this request` link and every other state
  unchanged.
- **`client/src/pages/explore/askDrawer.invite.test.tsx`** (or a focused sibling): red-first checks that a
  waiting sent view shows the saved heading and title and no `Referral request sent to`, and that a
  delivered sent view still shows `Referral request sent to Wipro.`; keep the existing invite-offer and
  share tests green.
- **This packet** and **`docs/plans/tasks/1359-ASK-drawer-waiting-heading.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Seeker at a company with no referrer** sends from the company page and reads `Referral request saved for
  Wipro.` with the waiting detail and the invite offer; a seeker at a covered company still reads
  `Referral request sent to Wipro.`
- **Any entry path and audience:** the company page (`/explore/<slug>?open=1`), the directory drawer and the
  `/ask` page; 1280, 390 and 320; keyboard and screen-reader names stay on every control; loading, error,
  offline and empty states still work.
- **Truth and privacy:** the heading matches the detail line and the `/ask` page; no price, money, login,
  identity or legal-text change; no request is sent before sign-in.
- **No new cost or risk:** copy only; no schema, migration, route, filter, ranking-order, switch, key,
  dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first tests fail before the fix and pass after; affected ask, drawer, invite and share suites stay
  green; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- Live check on desktop and phone after deploy: a waiting request sent from `/explore/wipro?open=1` shows
  `Referral request saved for Wipro.` and a covered-company send still shows `Referral request sent to ...`
  (D-547).
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528).

## Sources

- Code read 22 Dec 2026 (main `2fc7beec7`): `client/src/pages/explore/AskDrawer.tsx:226,229`;
  `client/src/pages/Ask.tsx:132`; `client/src/pages/explore/useAskComposer.tsx:202,217-220`;
  `client/src/pages/ExploreCompany.tsx:124,193`; `client/src/pages/explore/CompanyAskDrawer.tsx`;
  `shared/companySeoHtml.ts:126`; `client/src/pages/explore/askDrawer.invite.test.tsx:29,76`.
- Live 22 Dec 2026 (web `5851a8095`, API `709cceb70`): `GET https://skipwait.me/explore/wipro` 200 with
  `data-company-seo-primary` `href="/explore/wipro?open=1"`; `GET https://skipwait.me/api/search?q=wipro`
  `referrerPresence: "none"`; live chunk `assets/useAskComposer-B37e3WlA.js` renders
  `"Referral request sent to " + company + "."` unconditionally.
- D-064, D-439, D-153, D-437, D-434, D-200, D-085.

## Status

- ASK-drawer-waiting-heading: done — a81eddf4c — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-22 — branch agent/queue/ask-drawer-waiting-heading. `client/src/pages/explore/AskDrawer.tsx` now uses the saved wording when `sent.waitingForCoverage` is true (title `Referral request saved`, heading `Referral request saved for {sent.company}.`) and keeps `Referral request sent` / `Referral request sent to {sent.company}.` for a delivered request; detail line, `SentInviteOffer`, `RequestShareSheet`, `Track this request` and every other state unchanged. Red-first `client/src/pages/explore/askDrawer.invite.test.tsx` failed on the old waiting copy before the change and passes 2/2 after; related ask/drawer suites 170/172 (the one failure, `jobAsk.test.tsx` BUG-3729 expectedCost, also fails on main and is unrelated). `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` green; required CI on the exact head pending. Live check after deploy pending.
