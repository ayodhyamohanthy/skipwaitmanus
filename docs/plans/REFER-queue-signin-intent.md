# REFER-queue-signin-intent: the referral queue keeps the referrer work-email sign-in

Status: done — 5aff62f12 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 5dea — 2026-12-19 — branch agent/queue/refer-queue-signin-intent (D-708). `MyCompanyInbox.tsx`: the signed-out queue action "Use company email" is now a real link to `referrerSignInHref("/queue")` (`/sign-in?intent=referrer&returnTo=%2Fqueue`, work-email form, Give a referral selected, returns to `/queue`); the signed-in unverified "Add work email" action now calls `go("/verify")` instead of `go("/sign-in")` (button role kept so `myCompanyInbox.serverAccess.test.tsx` stays green). Copy, labels, layout unchanged; no new sign-in path, no personal/social login and no step before the work-email code (D-030/D-081/D-511). No schema, migration, route, API shape, switch, env key, dependency, price, money, login, identity, privacy or legal-text change. Proof: the two focused tests in `myCompanyInbox.goalReview.test.tsx` failed on the old actions and pass after (20/20); `myCompanyInbox.serverAccess.test.tsx` 20, `loginRule.test.tsx` + `signIn.test.tsx` green (50/50 together); `pnpm check` 0, `pnpm build` 0, token audit OK, migration lint OK, deploy triggers OK, scope-check 4 owned paths; full local vitest 24,817 passed / 59 skipped / 6 failed in 5 files outside this diff (3 known local macOS script-process files, 2 existing parallel flakes in `seekerAgentRequests.test.ts`, `atsReferralProof` under load). Live readback at 1280/390 after deploy remains pending; this PR is the release (revert one line to roll back).
Registered by CEO review D-708 (D-085, D-434) from the live referrer journey review, 2026-12-19.
Focus: the referrer journey (sign-in, review, accept) on desktop and phone, starting at the referral queue.

## Finding (live, 19 Dec 2026; live web and API `e57f015d5957204503d55dc3de16c2491cfe1bec`)

A referrer who lands on the referral queue (`/queue`) while signed out clicks its only action,
**Use company email**, and lands on `/sign-in` with **no referrer intent**: at 1280 the page opens with the
**Find a referral** card selected (`aria-pressed="true"`), the personal-email/Google form ("Use your personal
email or Google", placeholder `you@example.com`), and the "Give a referral" card unselected; at 390 it asks
"What brings you here?" again. The return path to `/queue` is lost, so after signing in the referrer does not
come back to the queue. The button promises a company email; the page it opens offers a personal one.

The intended destination already exists and works on live: `referrerSignInHref("/queue")` →
`/sign-in?intent=referrer&returnTo=%2Fqueue` opens with **Give a referral** selected
(`aria-pressed="true"`), the work-email field (`you@company.com`), no personal email and no social login.

The same signed-in-but-unverified queue state has the same gap: its only action, **Add work email**, calls
`go("/sign-in")` instead of opening `/verify` (the work-email verification page every other referrer surface
links to: `GoalReferrerHome.tsx:140,255`, `GoalReferrerSetup.tsx:215`, `AccountSection.tsx:43,141`). Going to
`/sign-in` while signed in does not verify a work email.

## Source

- `client/src/pages/MyCompanyInbox.tsx:295` (signed-out queue):
  `action={{ label: "Use company email", onClick: () => go("/sign-in") }}`
- `client/src/pages/MyCompanyInbox.tsx:305` (signed-in, unverified queue):
  `action={{ label: "Add work email", onClick: () => go("/sign-in") }}`
- `client/src/lib/referrerSignIn.ts`: `referrerSignInHref(returnTo)` builds
  `/sign-in?intent=referrer&returnTo=<safe path>`; every other referrer-facing "Sign in" uses it (D-030).
- `client/src/pages/myCompanyInbox.goalReview.test.tsx:346-353` pins the current wrong destination
  (`expect(go).toHaveBeenCalledWith("/sign-in")`).

No open row, open pull request or issue covers this gap (checked `docs/plans/assignments.json` and open PRs
for `MyCompanyInbox`, `intent=referrer`, `/queue` sign-in on 19 Dec 2026; PR #3474 covers the separate
`/email-review` dead end).

## Fix

- Signed-out queue action: use the referrer sign-in link `referrerSignInHref("/queue")` (a link styled as the
  action, or `go(referrerSignInHref("/queue"))`), so `/sign-in?intent=referrer&returnTo=%2Fqueue` opens the
  work-email form with Give a referral selected and returns to `/queue`.
- Unverified queue action: link to `/verify` (Next `<Link href="/verify">`), like every other referrer
  verification prompt.
- Keep the copy and layout unchanged: same titles, bodies, labels ("Use company email", "Add work email"),
  same empty states, same queue page. No new sign-in path, no personal email or social login on any
  referrer surface (D-030/D-081), no step added before the work-email code (D-511).

## Owns

`client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/myCompanyInbox.goalReview.test.tsx`,
`docs/plans/REFER-queue-signin-intent.md`, `docs/plans/assignments.json`.

## Acceptance

- Focusing tests in `client/src/pages/myCompanyInbox.goalReview.test.tsx`: the signed-out action targets
  `/sign-in?intent=referrer&returnTo=%2Fqueue` (the `referrerSignInHref("/queue")` value) and makes no
  private inbox request; a signed-in unverified queue test shows the "Add work email" action targets
  `/verify`; existing queue tests stay green; `client/src/pages/loginRule.test.tsx` and `signIn.test.tsx`
  stay green.
- `pnpm check`, focused Vitest files, `pnpm build`; exact-head required CI.
- Live readback after release: signed-out `/queue` at 1280 and 390 → "Use company email" → `/sign-in?intent=referrer&returnTo=%2Fqueue`
  with "Give a referral" selected and `you@company.com`; Gauge 8/8 with captures and the `Gauge:` line; Human
  line ("friction removed; the button's promise matches the page").
- No schema, migration, route, API shape, switch, env key, dependency, price, money, login, identity,
  privacy or legal-text change. Rollback: one-line revert.

## Why now

A referrer arriving from a referral email or a link reaches `/queue` first. Sending them to the seeker
sign-in defaults costs the first 30 seconds and makes the work-email-only rule look broken; the fix is a
two-line route to the flows that already exist. Growth loop L4.
