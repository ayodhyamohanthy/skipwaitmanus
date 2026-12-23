# REFER-employee-header-signin: the header Sign in on /refer and the employee guides opens the seeker sign-in instead of the work-email referrer sign-in

| Field | Value |
|---|---|
| Task / tier | `REFER-employee-header-signin` / Tier 2 |
| Lane / branch | `refer-employee-header-signin` / `agent/queue/refer-employee-header-signin` |
| Packet | `docs/plans/REFER-employee-header-signin.md` |
| Checked | main `25ea719e0`, D-909 |
| Depends on | none |

## Why

The public static frame (`GoalStaticFrame`) renders a header `Sign in` link hardcoded to `/sign-in` (the
seeker sign-in). That frame wraps the referrer's door `/refer` and the two employee guides
`/for-employees` and `/how-employees-refer-candidates`.

- `client/src/components/goal/GoalStaticFrame.tsx:50-51` — `<a href="/sign-in" ...>Sign in</a>`
  in the header `<nav aria-label="Site">`; the frame has no option to change it.
- `client/src/pages/ReferDoor.tsx:36` — renders `<GoalStaticFrame>` with no referrer sign-in option.
- `client/src/pages/goal/policy/GoalGuidePage.tsx:62` — renders `<GoalStaticFrame chromeLang=...>`;
  the two employee guides carry `callout` (`client/src/content/guides.ts:235,239` and `:412,416`)
  whose action goes to `/refer` (`callout.href: "/refer"`), and the guide's next step is
  `REFERRER_NEXT_STEP` (`GoalGuidePage.tsx:47-52,60`) whose commit goes to `/refer`.
- `client/src/components/refer/PolicyCheck.tsx:73` — the door's one commit correctly uses
  `referrerSignInHref()` (`/sign-in?intent=referrer&returnTo=%2Freferrer-setup`).
- `client/src/pages/goal/sign-in/GoalSignInPage.tsx:86-91` — with no `intent` query, the sign-in page
  defaults to the seeker side (`Find a referral`, personal email or Google) and offers social logins;
  D-030 says referrer-facing surfaces use `referrerSignInHref()` and never offer personal email or
  social login.
- D-511 (`/refer` is the referrer's door before any work email; `PolicyCheck` states referrers never
  see a personal email, social or password option there).

Live 20 Dec 2026 (web `194643ed1`, API `ef668b890`): `GET https://skipwait.me/refer`,
`GET https://skipwait.me/for-employees` and `GET https://skipwait.me/how-employees-refer-candidates`
each serve the header `<nav aria-label="Site">…<a href="/sign-in" …>Sign in</a>` in the prerendered
HTML.

What an employee hits: on the door `/refer`, and on the two guides written for employees, the
header's only sign-in control opens the seeker sign-in (personal email or Google), not the work-email
referrer sign-in, while the page's own commit correctly sends them to `/referrer-setup`. The header
contradicts the door's promise (D-030, D-511) and leaks the referrer-supply funnel at the pages built
to recruit employees (D-064).

No open row or pull request covers it: `REFER-password-signin-landing` (D-903) is the `/referrer`
password landing, `REFER-verify-company-search` (D-887) is the company picker, `REFER-home-public-ref`
(D-879) is the home ref, `REFER-door` (D-511) is the door's content and commit, and the other open
referrer rows cover other surfaces (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`client/src/components/goal/GoalStaticFrame.tsx`**: add an optional `signInHref?: string` prop
  (default `"/sign-in"`) and use it for the header's `Sign in` link; keep every other nav/footer
  link, the label and the fetch-free construction unchanged.
- **`client/src/pages/ReferDoor.tsx`**: pass `signInHref={referrerSignInHref()}` to `GoalStaticFrame`
  so the header's `Sign in` opens the work-email referrer sign-in.
- **`client/src/pages/goal/policy/GoalGuidePage.tsx`**: when `guide.callout` is set (the two employee
  guides `/for-employees` and `/how-employees-refer-candidates`), pass `signInHref={referrerSignInHref()}`;
  every other guide keeps the default `/sign-in`.
- **Tests (red first)**:
  - `client/src/components/goal/goalStaticFrame.test.tsx`: the default header `Sign in` keeps
    `href="/sign-in"`; with `signInHref={referrerSignInHref()}` the header renders the referrer href
    (`/sign-in?intent=referrer&returnTo=%2Freferrer-setup`) and no plain `href="/sign-in"`.
  - `client/src/pages/referDoor.test.tsx`: the door's header `Sign in` link is `referrerSignInHref()`.
  - a guide test (e.g. `client/src/pages/goal/policy/guideNextStep.test.tsx` or new): the employee
    guides' header `Sign in` is `referrerSignInHref()`; a seeker guide (e.g.
    `/how-to-ask-for-a-referral`) keeps `/sign-in`.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep the door's policy question, the callout, the next-step block, the door's commit href, the
`/sign-in` page, and every other static page's header unchanged. No server, API shape, schema,
migration, switch, environment key, dependency, price, money, login-policy, identity, privacy, legal
or ranking-order change (restores D-030 on these three pages).

## 10/10 precheck (D-437)

- **Any employee arriving at `/refer`, `/for-employees` or `/how-employees-refer-candidates`:** the
  header `Sign in` and the page's commit both lead to the same work-email sign-in.
- **Truth and login rule:** the header on referrer-facing pages uses `referrerSignInHref()`; no
  personal email or social login is offered from these pages; all other static pages keep their
  generic sign-in link.
- **No dead ends:** the link works from prerendered HTML and after hydration; the accessible name
  stays "Sign in"; 1280/390 unchanged in layout.
- **Failure stays honest:** no new fetch or state; the static frame stays fetch-free.
- **No new cost or risk:** one optional prop and two call sites; no provider, dependency, table, key
  or paid service.

## Acceptance

- Red-first `client/src/components/goal/goalStaticFrame.test.tsx`, `client/src/pages/referDoor.test.tsx`
  and the guide test; affected suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live readback at 1280/390 of `/refer`, `/for-employees` and
  `/how-employees-refer-candidates` shows the header `Sign in` href is
  `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`, and a seeker guide (e.g.
  `/how-to-ask-for-a-referral`) keeps `/sign-in`.
- No schema, migration, switch, environment key, dependency, price, money, login-policy, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 20 Dec 2026 (web `194643ed1`, API `ef668b890`): `GET /refer` and `GET /for-employees`,
  `GET /how-employees-refer-candidates` HTML header `<a href="/sign-in">Sign in</a>`.
- Code read 20 Dec 2026 (main `25ea719e0`): `client/src/components/goal/GoalStaticFrame.tsx:50-51`;
  `client/src/pages/ReferDoor.tsx:36`; `client/src/pages/goal/policy/GoalGuidePage.tsx:47-62,69-72`;
  `client/src/content/guides.ts:235,239,412,416`; `client/src/components/refer/PolicyCheck.tsx:73`;
  `client/src/pages/goal/sign-in/GoalSignInPage.tsx:86-91`.
- D-030, D-064, D-153, D-508, D-511, D-437, D-434, D-200, D-085.

## Status

- REFER-employee-header-signin: done — f95ba0132 — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-20 — branch agent/queue/refer-employee-header-signin. Built: `GoalStaticFrame` takes an optional `signInHref` (default `/sign-in`); `ReferDoor` passes `referrerSignInHref()`; `GoalGuidePage` passes `referrerSignInHref()` when `guide.callout` is set (the two employee guides) and keeps the default elsewhere. Red-first tests in `goalStaticFrame.test.tsx`, `referDoor.test.tsx` and `guideNextStep.test.tsx`; focused 3 files 19/19; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` green; full local vitest 27,689 passed / 70 skipped with 6 unrelated flakes (3 macOS script tests + 3 parallel-load server tests) passing alone.
