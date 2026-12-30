# REFER-alerts-referrer-gate: the signed-out `/alerts` gate has no work-email path, and its empty next step sends a referrer to Explore companies

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2900000.md) · row `docs/plans/rows/2900000-REFER-alerts-referrer-gate.json` · branch `agent/queue/refer-alerts-referrer-gate`.

**Human:** a referrer opening their alerts — on a new device, after their session expired, or after a quiet week — is treated like a job seeker: the only sign-in action lands on the shared sign-in page with the personal-email/Google form selected at 1280, and when nothing is unread, "Your next step" offers **Explore companies** (the seeker's page) with a sentence written for seekers. The Inbox was given the work-email path and a role-aware empty state; `/alerts` was not.

## Evidence (30 Dec 2026; origin/main `fbc1e2438e`; live API `6745e7a567`, web `42454bf71d`)

- **`/alerts` is a referrer surface.** `client/src/pages/goal/alerts/GoalAlerts.tsx` reads the referrer verdict (`:113` `const access = useReferrerAccess();`) and routes a verified referrer's alerts by it (`:114-118`: referral/message → `/inbox`, the weekly Find-candidates note → `/referrer/find-candidates`), renders `GoalWorkEmailStepUp` for a `code_required` referrer (`:184`), and `/alerts` sits in the shell nav and `AlertsTabBadge`.
- **The signed-out / session-expired screen** (`AlertsSignedOut`, `GoalAlerts.tsx:33-45`) renders one action at `:42`: `<SignInButton><GoalButton variant="primary" asChild><button type="button">Sign in</button></GoalButton></SignInButton>`. `SignInButton` calls `openSignIn()` (`client/src/_core/auth.tsx:245-262`), which navigates to `signInPagePath(returnTo ?? window.location.href, origin)` (`:99-105`); `signInPagePath` (`shared/authReturnTo.ts:47-50`) returns `/sign-in?returnTo=…` with no `intent`. `if (!isSignedIn || sessionExpired) return <AlertsSignedOut />;` (`GoalAlerts.tsx:180`) means a 401 from the notifications read (`AlertsSessionExpiredError`, `:170`) lands on the same screen.
- **Live, 30 Dec 2026 (`https://skipwait.me`, API `6745e7a5672786eda5bf76f079957145a4bb7ee0`, web `42454bf71d44a64673b6dadcd80efdc34e3463f7`).** Signed-out `/alerts` at 390 × 844 and 1280 × 900 answers 200; the visible controls are `Sign in -> /sign-in?returnTo=%2Falerts` plus the page's `Sign in` button — no `/refer` link, no `you@company.com` work-email path, no `Use a passkey`. `/sign-in?returnTo=%2Falerts` at 1280 × 900 shows "Sign in to find or give a referral." with **Find a referral / I am looking for a job** selected and "Use your personal email or Google. … Email me a sign-in link … Continue with Google … More ways to sign in"; at 390 × 844 it asks "What brings you here?".
- **The sibling gates are already fixed (D-716).** `REFER-inbox-conversation-signin` (row 1157, done, `1c94383f3`): `GoalInbox.tsx:148-163` keeps `Sign in` for the asking side, adds "Give referrals? You can sign in with your work email" (`referDoorHref("/inbox")`, `:158`) and the `ReferrerPasskeySignInLink` (`:161`); `ConversationSignInGate` uses the work-email sign-in for `returnPath === "/inbox"`. `client/src/pages/loginRule.test.tsx:187-197` pins both files. `GoalAlerts.tsx` is in no pin and still imports `SignInButton` (`:4`).
- **The empty next step** (`GoalAlerts.tsx:226-231`): with the list loaded and nothing unread it renders "You are all caught up." / "No notifications yet.", the seeker-framed body "This is only for things that need you: a referrer replying to one of your requests, a request changing state, or a message. Nothing is sent to bring you back on a quiet day." (`:229`) and the primary `Explore companies` link to `/explore` (`:230`); `access.status` is not consulted. `FIRSTVISIT-inbox-alerts` (row 0119, done, `a45081d23`) gave the Inbox the role-aware empty state ("Review new requests" → `/queue`); `/alerts` did not get one.
- **Tests pin today's behaviour.** `client/src/pages/alertsGoal.test.tsx:17` mocks `useReferrerAccess` to `{ status: "verified" }` for every case; `:152-158` asserts the `Explore companies` link under that verified access; `:161-165` (`gates alerts behind sign-in`) asserts only the `Sign in` button.
- **Not covered:** D-716 (`/inbox`, `/conversation/:id`); FIRSTVISIT-inbox-alerts (D-440, Inbox role-aware empty state and the withdrawn-alert plain state); ALERTS-referrer-status-destination (D-6000, alert destination routing); REFER-journey-touch-targets (D-1350) and ALERTS-inline-buttons-target (D-3701), target sizes; ALERTS-badge-error-overwrite (D-2410), shared-query error overwrite; open PR #7241 (`REFER-signin-role-door`, D-1800000) owns `GoalSignInPage.tsx` only and does not name `/alerts` or `GoalAlerts.tsx`.

## What to build (`owns`)

`client/src/pages/goal/alerts/GoalAlerts.tsx`, `client/src/pages/alertsGoal.test.tsx`, `client/src/pages/loginRule.test.tsx`, this packet and `docs/plans/rows/2900000-REFER-alerts-referrer-gate.json`.

1. **Signed-out and session-expired gate (`AlertsSignedOut`, `GoalAlerts.tsx:33-45`)** — keep the primary `Sign in` and add the referrer work-email path exactly as `GoalInbox.tsx:155-163` does: a `referDoorHref("/alerts")` link ("Give referrals? You can sign in with your work email", the shared inline-link class) and `ReferrerPasskeySignInLink returnTo="/alerts" primary={false}` (lazy import as `GoalInbox.tsx:38`). Never leave `openSignIn()` as the gate's only door; the existing `Sign in` stays the one primary.
2. **Empty next step (`GoalAlerts.tsx:226-231`)** — when `access.status === "verified"`, render a role-aware next step (a heading and body about the alerts list being clear for their company's referral requests, and a primary link to `/queue` labelled as `GoalInbox.tsx:74` / `GoalReferrerHome` already label it, e.g. "Review new requests" → `/queue`), with no `Explore companies` link and no seeker-framed body; an unverified reader keeps today's block and copy unchanged; a `checking`/`error` verdict keeps today's block (never the referrer CTA on an unknown verdict).
3. **Tests** — `client/src/pages/alertsGoal.test.tsx`: make the referrer verdict per-test so the seeker empty-state case runs as `unverified`; red-first cases: signed-out `/alerts` exposes the `referDoorHref("/alerts")` link and the passkey link beside `Sign in`; a verified referrer with nothing unread gets the `/queue` next step and no `Explore companies`; a verified referrer with unread alerts is unchanged; an unverified reader keeps "Explore companies". `client/src/pages/loginRule.test.tsx:187-197`: extend the D-716 pin to `GoalAlerts.tsx` (contains `referDoorHref("/alerts")` and `ReferrerPasskeySignInLink`, no hosted AuthKit page). Keep every other alerts test green.
4. **This packet and its row file.**

**Not in scope:** `client/src/pages/goal/sign-in/GoalSignInPage.tsx` (PR #7241 / D-1800000 owns the `/sign-in` role choice), the signed-in alerts routing, the saved-alerts tabs, the server, API shape, routes, schema, migration, switches, environment keys, dependencies, prices, money, login rule, identity, privacy, legal text and ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the signed-out `/alerts` gate offers the same work-email door path `/inbox` offers; a verified referrer's empty state is about their queue, never the seeker's Explore page.
- **Any reader:** both widths keep the seeker's `Sign in`; the referrer path is a link (works without JS only where rendered) and the passkey button renders only when the server enables it; copy stays readable and no new state affects a signed-in referrer with unread alerts.
- **Privacy and truth:** no copy, price, legal or privacy sentence changes beyond the two states; the `/refer` door (D-508 (5)) stays before the work email.
- **Empty, error, offline:** the empty state changes only for a verified referrer; an unknown verdict keeps today's block; no new request.
- **No new cost or risk:** one client file and its tests; no runtime, data or provider change.

## Acceptance

- Red-first `client/src/pages/alertsGoal.test.tsx`; `client/src/pages/loginRule.test.tsx` green; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass; required CI on the exact head (D-082).
- Live readback once released: signed-out `/alerts` at 390 and 1280 shows the `Give referrals? You can sign in with your work email` link → `/refer?returnTo=%2Falerts` and the passkey link when enabled; a verified referrer with nothing unread sees the `/queue` next step; a seeker with nothing unread still sees `Explore companies`.
- No change to `GoalSignInPage.tsx`, the signed-in alerts routing, the saved-alerts tabs, server, API, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order. Rollback: one-line revert.

## Sources

- Code on origin/main `fbc1e2438e`: `client/src/pages/goal/alerts/GoalAlerts.tsx:4,33-45,113-118,170,180,184,226-231`; `client/src/pages/alertsGoal.test.tsx:17,152-165`; `client/src/pages/loginRule.test.tsx:187-197`; `client/src/pages/goal/inbox/GoalInbox.tsx:38,148-163,74`; `client/src/_core/auth.tsx:99-105,245-262`; `shared/authReturnTo.ts:47-50`.
- Live probes, 30 Dec 2026 ~17:50–18:05 UTC: `GET https://skipwait.me/alerts` and `/sign-in?returnTo=%2Falerts` at 390 × 844 and 1280 × 900 (Playwright visible controls and body text); `GET https://skipwait.me/api/health/ready` commit `6745e7a5672786eda5bf76f079957145a4bb7ee0`; `GET https://skipwait.me/build-info.json` targetSha `42454bf71d44a64673b6dadcd80efdc34e3463f7`.
- Decisions: D-716, D-6000, D-1350, D-3701, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-alerts-referrer-gate: in progress — DeepSeek · 46d6 — 2026-12-31 — branch agent/queue/refer-alerts-referrer-gate
