# AUTH-reset-two-emails: every password reset sends two emails by construction (D-745)

| Field | Value |
|---|---|
| Task / tier | `AUTH-reset-two-emails` / Tier 2 |
| Lane / branch | `auth-reset-two-emails` / `agent/queue/auth-reset-two-emails` |
| Follows | `AUTH-reset-link-preflight` (D-643, PR #3486; not yet on main — ordering only, no queue dependency) |
| Tracked issue | #3458 (open, 19 Dec 2026; its second fault) |
| Checked | main `74c5f70e3`, D-745 |

## Why

Issue #3458 records two independent faults from one password reset. The first — the page preflights
the retired `GET /api/auth/password/reset/verify` — is the row `AUTH-reset-link-preflight` (D-643,
PR #3486). The second has no row and is not fixed by it.

`POST /api/auth/password/forgot` (`server/passwordResetRoutes.ts:26-35`) answers before any WorkOS
work and defers `startPasswordReset` (`:35`), which calls `requestWorkosPasswordReset`
(`server/passwordLinks.ts:38`). That calls WorkOS `client.createPasswordReset({ email })` (`:49`) —
WorkOS sends its own reset email as part of that call — and then SkipWait emails its own link through
its sender (`:54`, `passwordLinkEmail(purpose, passwordResetLink(origin, token.data))`, pointing at
`https://skipwait.me/reset-password`).

So every reset request sends two emails. Because the WorkOS dashboard's Password reset URL is not set,
the WorkOS email points at its hosted page and the founder's WorkOS link ended at a sign-in screen.
Sentry `BACKEND-37` is SkipWait's own capture noticing exactly this: `server/passwordLinks.ts:50`
checks `resetUrlPointsHome(reset.passwordResetUrl, origin)` (`:31`) and reports
`reset_url_misconfigured`. It is a correct warning, not the cause.

The issue's recorded fix is the owner's dashboard config: set the WorkOS Password reset URL to
`https://skipwait.me/reset-password` and switch off WorkOS's own password-reset email, which turns
two emails into one and makes any WorkOS-sent mail point at a working page. Rollback is setting the
URL back to unset and re-enabling the email. It is the owner's dashboard change (D-434), not code,
and the issue says it should be made only after the code fix is live, with delivery, failure
handling and rollback proven.

## What to build (`owns`)

- After `AUTH-reset-link-preflight` lands and is live: the owner sets the WorkOS dashboard Password
  reset URL to `https://skipwait.me/reset-password` and switches off WorkOS's own password-reset
  email (the dashboard is the owner's account and device, D-434).
- Then prove on a controlled seeker account with an inbox we can read: one reset request sends
  exactly one email; its link opens `/reset-password` and the form; a reused, expired or consumed
  token still shows the honest expired panel; a failed request sends no wrong or extra email; the
  rollback (URL unset, email re-enabled) restores today's behaviour.
- Record the delivered email count, the link target, and the disappearance of the Sentry
  `reset_url_misconfigured` capture in this packet's Status line. If the proof shows any code change
  is needed in `server/passwordResetRoutes.ts` or `server/passwordLinks.ts`, stop and report before
  changing them.
- **This packet**: the config step's status and proof.
- **`docs/plans/assignments.json`**: row state only.

No new code, dependency, switch, schema, migration, price, money, login-rule, identity, privacy or
legal-text change. The first fault (`AUTH-reset-link-preflight`) is a separate row and is unchanged.

## 10/10 precheck (D-437)

- **A person resetting their password** gets one email from SkipWait with one working link to
  `/reset-password`; a reused or expired token is still told honestly after they submit; a failure
  sends no misleading email.
- **Truth:** the email count and the link's target are what the person sees; nothing claims a
  delivery that did not happen.
- **The owner's dashboard step** is reversible in one action (URL back to unset, email re-enabled).
- **Money and privacy:** no price, credit, plan or consent change; no email points a person to a
  hosted page that signs them in somewhere else.

## Acceptance

- After `AUTH-reset-link-preflight` is live: the owner's dashboard change, then one controlled reset
  on a readable inbox shows exactly one email, one working link, the honest expired panel on a reused
  token, no email on a failed request, the `reset_url_misconfigured` capture gone, and the rollback
  restoring today's two-email behaviour; numbers and links in this packet's Status line.
- Required CI green on this docs pull request head, merged with the latest main.
- No code, switch, schema, migration, dependency, money, login, identity, privacy or legal-text
  change.

## Sources

- Issue #3458 (open, 19 Dec 2026; its "Two emails by construction" fault and its "The config step,
  recorded so it is not lost").
- `server/passwordLinks.ts:25,31,38,49,50,54`; `server/passwordResetRoutes.ts:26,35`; Sentry
  `BACKEND-37` (`reset_url_misconfigured`).
- D-643 (`AUTH-reset-link-preflight`, PR #3486); D-745, D-049, D-030, D-434, D-437.

## Status

- 19 Dec 2026: registered by CEO review D-745 (Kimi k3.1 pro · 6381) under D-200; docs-only carrier,
  status `owner` — waits for `AUTH-reset-link-preflight` (D-643, PR #3486) to land live and for the
  owner's WorkOS dashboard change and its proof.
- AUTH-reset-two-emails: in progress — Claude Code · 8972 — 2026-12-19 — branch
  agent/queue/auth-reset-two-emails — built ahead of the owner hold (D-399): the packet decides no code
  and nothing else can be built before the dashboard step, so this carrier and `syncedTo` are the only
  changes. Question for the owner (D-434): after `AUTH-reset-link-preflight` is live, please set the
  WorkOS dashboard Password reset URL to `https://skipwait.me/reset-password` and switch off WorkOS's
  own password-reset email, then reply with the date it was done and which controlled seeker account
  and readable inbox the proof may use (do not put an address in this public repo); the row stays
  `owner` until then.
