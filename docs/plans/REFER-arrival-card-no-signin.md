# REFER-arrival-card-no-signin: on an arrival link, choosing No still leaves the arrival card's Accept and Pass sign-in links

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3500000.md) · `agent/queue/refer-arrival-card-no-signin` · no dependencies. Implementation needs a separate assignment.

**Human:** An employee who opens the referral-request email's link (`/refer?company=...&request=...`) is asked whether their company lets them refer someone they have not worked with. Choosing **No** tells them "Then pass. Your policy wins." and hides the header **Sign in** and the policy commit **Continue with work email** — but the arrival card's **Accept** and **Pass** buttons stay visible, both still opening `/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D<n>`. D-1131 says No removes every sign-in control on `/refer`; on the arrival link two remain.

## Evidence (30 Dec 2026 ~18:38-18:50 UTC (31 Dec IST); origin/main `7eccbc65ab8017f6fefc83f383edaf0f6926e0b0`; live API `1ed4b6f67c9475f54cd9c4914297e81b31214664`, web `fbc1e2438ebfff950be619bfcb58a65f3e85f1f3`, builtAt `2026-12-30T18:28:22.662Z`; live Playwright probes at 390x844 and 1280x840, signed out)

| Door URL (signed out) | After choosing No: sign-in links left in the document |
|---|---|
| `/refer` (control, both widths) | none — header **Sign in** and **Continue with work email** are gone (D-1131) |
| `/refer?company=Acme.com&request=123&role=Designer&location=Pune&employment=Full-time&posted=2026-12-29` (both widths) | **Accept** and **Pass**, both `href="/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123"` |

On the arrival link the initial page carries the header **Sign in**, the policy commit **Continue with work email**, and the arrival card's **Accept** and **Pass**; after choosing **No**, only the first two disappear (the frame's `hideSignIn` and `PolicyCheck`'s `passInstead` branch), and the two card links stay visible and keep the work-email sign-in they opened before the answer. The arrival content (role, place, closed slot, note) stays unchanged by design.

- **Where the answer is not passed.** `client/src/pages/ReferDoor.tsx:42` owns `answer`; `:50` passes `hideSignIn={answer === "no"}` to `GoalStaticFrame`; `:70` renders `<ReferralRequestCard arrival={arrival} />` with no answer, so the card cannot react to No.
- **Where the links are built.** `client/src/components/refer/ReferralRequestCard.tsx:23` computes `nextStep = referrerSignInHref(... referDoorSignInReturnTo(window.location.search))`; `:38` and `:41` render the **Accept** and **Pass** anchors with `href={nextStep}` on every answer.
- **What D-1131 requires.** D-1131: "On `/refer`, an employee who answers No to the employer-policy question must not be offered sign-in anywhere on the page"; the row's contract says "Render no sign-in control, not a CSS-hidden link or an undefined href that defaults to seeker sign-in" and its proof list says "removes every sign-in href, accessible action and keyboard target across the document, including Site". Its live proof and `client/src/pages/referDoor.test.tsx:101-125` render a door with no arrival query, so the arrival variant was never in the pinned set.
- **What the leak costs.** The arrival link is the referral-request email's own link, which shows the candidate's role on the door (REFER-door-arrival, D-1269). An employee whose policy says no — told "Then pass. Your policy wins." — still sees two active buttons to the same work-email sign-in on that page, which is the second invitation D-1131 exists to remove.
- **No test pins it.** `client/src/pages/referDoor.test.tsx:262-309` covers the arrival card's content and `returnTo` hrefs on the initial state only; `:101-125` covers No without arrival params. No test clicks No on an arrival link.
- **Not covered** (30 Dec 2026, origin/main `7eccbc65ab`; `docs/plans/rows/`, `docs/decisions/` and the open pull requests' files checked): D-1131 / `REFER-policy-no-signin` (done) removed the header Sign in and the policy commit for No on a plain `/refer` and pinned "every sign-in href" there; D-1269 / `REFER-door-arrival-return` (done) fixed only the arrival links' `returnTo`; D-973/D-1375/D-1322 cover other entries' return targets; open PRs touching `ReferDoor.tsx` or `ReferralRequestCard.tsx`: none; no row, packet, decision, PR or open issue names Accept/Pass on an arrival link under No.

## What to build (`owns`)

`client/src/pages/ReferDoor.tsx`, `client/src/components/refer/ReferralRequestCard.tsx`, `client/src/pages/referDoor.test.tsx`, this packet and its row file.

- **`client/src/pages/ReferDoor.tsx`** — pass the door answer to the arrival card (`<ReferralRequestCard arrival={arrival} hideActions={answer === "no"} />` or a typed `answer` prop), keeping the single `answer` owner and the existing `hideSignIn` and `PolicyCheck` behaviour.
- **`client/src/components/refer/ReferralRequestCard.tsx`** — while the answer is No, render no sign-in control in the card: no Accept or Pass anchor (not a CSS-hidden link and not an undefined href). Keep the card's content (role, meta, closed slot, actions note) and its `nextStep` / `returnTo` rule for every other answer; a switch back to Yes or Not sure restores both links unchanged.
- **Red-first tests in `client/src/pages/referDoor.test.tsx`:** on an arrival link (`?company=Acme.com&request=123&...`), the initial links are all present; clicking No leaves no `a[href*="/sign-in"]` in the whole document (Accept and Pass included), the arrival content is still shown, and a keyboard change back to Yes restores both links with the same `returnTo`; add the arrival variant to the existing No→Yes/Not-sure check; keep `:101-125` and the arrival tests green.
- **This packet** and its row file.

**Not in scope:** the arrival content or copy (`REFER_DOOR.arrival`), the card's `returnTo`/arrival parsing (`referDoorSignInReturnTo`, D-1269), the header Sign in and the policy commit behaviour (D-1131), `GoalStaticFrame`/`PublicHeader`, the other answers, the login rule (work-email only, D-030/D-494), or any route, API, server, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any visitor, any device:** on an arrival link, No removes every sign-in control across the document (header, commit, Accept, Pass), keeps the guidance and arrival content, and switching to Yes/Not sure restores every link.
- **Truth (D-153):** the guidance "Then pass. Your policy wins." is no longer contradicted by two live sign-in buttons; no copy change.
- **Privacy:** no candidate note, name or resume is revealed; no fetch added; arrival params handling unchanged.
- **Empty, error, offline:** no new runtime state, fetch or error path; non-arrival `/refer` is unchanged.

## Acceptance

- Red-first `client/src/pages/referDoor.test.tsx` (the arrival No case fails before and passes after), `client/src/components/goal/goalStaticFrame.test.tsx` and `client/src/pages/loginRule.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/pages/referDoor.test.tsx` and `client/src/pages/loginRule.test.tsx`, `pnpm build`, and required CI on the exact head pass (D-082).
- Readback once released at 390, 1280 and 320, signed out: on an arrival link choosing No leaves no sign-in href across the document; Yes/Not sure keep the Accept and Pass links with the same `returnTo`; a plain `/refer` No state is unchanged.
- No change to the arrival content/copy, `nextStep`/`returnTo`, header Sign in/commit behaviour, `GoalStaticFrame`, other answers, the login rule, account access, routes, API, server, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `7eccbc65ab`: `client/src/pages/ReferDoor.tsx:42,50,70`; `client/src/components/refer/ReferralRequestCard.tsx:23,38,41`; `client/src/pages/referDoor.test.tsx:101-125,262-309`.
- Live probes, 30 Dec 2026 ~18:38-18:50 UTC, 390x844 and 1280x840, signed out: table above; live API `1ed4b6f67c9475f54cd9c4914297e81b31214664`, web `fbc1e2438ebfff950be619bfcb58a65f3e85f1f3` (builtAt `2026-12-30T18:28:22.662Z`).
- Decisions: D-3500000, D-1131, D-508 (5), D-511, D-1269, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-arrival-card-no-signin: in progress — DeepSeek · f0c1 — 2026-12-31 — branch agent/queue/refer-arrival-card-no-signin
- REFER-arrival-card-no-signin: done — eda94951fa — DeepSeek · 4f99 — 2026-12-31 — verify on branch agent/architect/refer-arrival-card-no-signin; PR #7284 (`agent/queue/refer-arrival-card-no-signin`) merged as `eda94951fa8b11dde9d1d72426732c5a40d66cf4` with every check green. Merged code verified on main `331118ed27` (contains `eda94951fa`): `ReferDoor.tsx:72` passes `hideActions={answer === "no"}` to `ReferralRequestCard`; `ReferralRequestCard.tsx:24,40-49` unmounts both anchors while `hideActions` and keeps the card content, restoring both links for Yes/Not sure; focused vitest `referDoor.test.tsx` (23) + `loginRule.test.tsx` (12) + `goalStaticFrame.test.tsx` (8) pass 43/43. Live readback PASSED: live API and web both `eda94951fa8b11dde9d1d72426732c5a40d66cf4` (web builtAt `2026-12-30T21:11:14.498Z`, run 52839108375); signed-out live Playwright probe 21:12 UTC at 390x844, 1280x840 and 320x568 on `/refer?company=Acme.com&request=123&role=Designer&location=Pune&employment=Full-time&posted=2026-12-29`: initial Sign in, commit, Accept and Pass all `href=/sign-in?intent=referrer&returnTo=%2Freferrer%3Frequest%3D123`; clicking No leaves 0 `a[href*="/sign-in"]`, 0 `intent=referrer` links and 0 sign-in keyboard targets while the arrival content stays (h1 "A candidate asked for a referral at Acme.com.", role Designer, meta "Pune · Full-time · Posted 2026-12-29", closed slot, actions note) and "Then pass. Your policy wins." shows; keyboard Yes restores all four links with the same `returnTo`; plain `/refer` No control 0 sign-in links; no console or page errors.
