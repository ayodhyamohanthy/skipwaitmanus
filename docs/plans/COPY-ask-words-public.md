# COPY-ask-words-public: public pages stop calling the referral request an "ask" (D-791)

| Field | Value |
|---|---|
| Task / tier | `COPY-ask-words-public` / Tier 2 |
| Lane / branch | `copy-ask-words-public` / `agent/queue/copy-ask-words-public` |
| Packet | `docs/plans/COPY-ask-words-public.md` |
| Checked | main `10f3c7f78`, D-791 |
| Depends on | none |

## Why

D-173/D-180 make the user-facing object a **referral request** and forbid the noun "ask" on
user-facing surfaces ("ask" stays an internal word; verbs such as "ask for a referral" stay).
The completed sweeps left the noun "ask" on public pages that no open row covers:

- `/sign-in?passkeys=manage&intent=referrer` (the passkey management view with the referrer
  intent, `GoalSignIn`; live chunk `assets/SignIn-Cey3rX5s.js`): referrer sub "You choose every
  ask." (`client/src/pages/GoalSignIn.tsx:133`). The seeker sub "Sign in to send your ask - or
  keep exploring first, no account needed." (`:131`) is in the same component but unreachable on
  the live routes: `SignIn.tsx` renders `GoalSignIn` only for `passkeys=manage`, and the seeker
  branch returns `PasskeyManagement`; the default `/sign-in` page (`GoalSignInPage`) has no noun
  "ask". Both subs are fixed as copy.
- `/guidelines` (live chunk `assets/Guidelines-BPF7QEmQ.js`): "Don't send identical asks in
  bulk or follow up more than once if there's no reply." (`client/src/pages/Guidelines.tsx:41`).
- `/ask` (live chunk `assets/Ask-vR8iwj9v.js`): "The employee who posted this role sees your
  ask first, for 48 hours. After that, other verified referrers at the company can pick it
  up." (`client/src/pages/Ask.tsx:250`).
- `/ask` composer (live chunk `assets/useAskComposer-krmVrF_C.js`): "Pricing this ask…",
  "We could not price this ask", "Add your resume before sending this ask.", "We could not
  send this ask" and "We could not save your ask before opening credits. Your ask is still
  here. Try again." (`client/src/pages/explore/useAskComposer.tsx:645,649,766,857,933,970,1026`).

Live evidence, 20 Dec 2026 (web `88412eeff`, API `11510de60`): the four chunks above carry
those strings. `COPY-referral-words` (D-554) owns `Explore.tsx`, `PinnedWorkPicker.tsx`,
`GoalSkippy.tsx`, `PlansKitSections.tsx`, `format.ts` and `mcpTools.ts` only;
`COPY-credit-words-pages` (D-787) owns `/developers`, `/employer` and the guides only;
`FIRSTVISIT-polish` (done) owned `Ask.tsx` for its sent copy. No open row or pull request
covers these strings.

## What to build

1. `client/src/pages/GoalSignIn.tsx:131,133`: seeker sub → "Sign in to send your referral
   request - or keep exploring first, no account needed."; referrer sub → "You choose every
   referral request."
2. `client/src/pages/Guidelines.tsx:41`: "Don't send identical referral requests in bulk or
   follow up more than once if there's no reply."
3. `client/src/pages/Ask.tsx:250`: "The employee who posted this role sees your referral
   request first, for 48 hours. After that, other verified referrers at the company can pick
   it up."
4. `client/src/pages/explore/useAskComposer.tsx`: "Pricing this referral request…", "We could
   not price this referral request", "Add your resume before sending this referral request.",
   "We could not send this referral request", and "We could not save your referral request
   before opening plans. Your referral request is still here. Try again." (the last line's
   "credits" also becomes "plans", matching D-173; the destination is the plans page).
5. Keep verbs that describe asking ("Ask for a referral", "ask about") and internal
   identifiers (`ask`, `/ask`, `ask_send`, `active="asks"`) unchanged. No page gains the word
   "credit" (D-173).
6. Red-first pins: `client/src/pages/signIn.test.tsx` / `signInGoal.test.tsx` /
   `GoalSignIn.test.tsx` for the two sign-in subs; `client/src/pages/policyPages.test.tsx`
   for the guidelines line; `client/src/pages/ask.test.tsx:203` for the first-look line;
   `client/src/pages/explore/ask.costQuote.test.tsx`, `jobAsk.test.tsx` and
   `coverageNeutral.test.tsx` for the composer price/send lines.
7. No schema, migration, switch, env key, dependency, price, money, legal-text, login,
   identity, privacy, route or behaviour change. The policy pages' owner-approved legal text
   stays untouched.

## Acceptance

- The four live chunks after deploy contain no noun "ask" in the strings above; the sign-in,
  guidelines and ask pages read "referral request" where they said "ask".
- Red-first tests fail on the old nouns and pass after the change; focused tests, `pnpm check`,
  token audit, migration lint, deploy triggers and `pnpm build` pass.
- 1280/390 captures of `/sign-in`, `/guidelines` and `/ask` in
  `design/goal-ui/captures/copy-ask-words-public/`; live readback after deploy.
- No change to money, login, privacy, identity, routes, prices or switches.

## Never

- Do not change the legal pages' owner-approved text.
- Do not rename internal identifiers, routes or the "Ask for a referral" action.
- Do not touch the files owned by `COPY-referral-words` or `COPY-credit-words-pages`.

## Status

- COPY-ask-words-public: built — new-provider-19/deepseekv4.1-flash-1214 · 2680 — 2026-12-20 — branch agent/queue/copy-ask-words-public — copy changed in GoalSignIn.tsx, Guidelines.tsx, Ask.tsx and useAskComposer.tsx; red-first pins in 6 test files; focused 101/101, pnpm check, token audit, migration lint, deploy triggers and pnpm build pass; full vitest 25,877 passed with 4 unrelated failures (3 known macOS script flakes + referrerStepUp load flake, passes alone); 8 synthetic 1280/390 captures in design/goal-ui/captures/copy-ask-words-public/; required CI and live readback follow the PR.
- 20 Dec 2026: registered by CEO review D-791 (new-provider-19/deepseekv4.1-flash-1214 · 2680)
  under D-173, D-180, D-153, D-554, D-588, D-787, D-434, D-200, D-085.
- 20 Dec 2026: build note — the live referrer sub renders on `/sign-in?passkeys=manage&intent=referrer`
  (`SignIn.tsx` renders `GoalSignIn` only for `passkeys=manage`; the seeker branch returns
  `PasskeyManagement`, so the seeker sub is dead copy; the default `/sign-in` renders
  `GoalSignInPage`, which has no noun "ask"). The captures use `/sign-in` (default) and
  `/sign-in?passkeys=manage&intent=referrer`; the seeker sub is pinned by `GoalSignIn.test.tsx`.
