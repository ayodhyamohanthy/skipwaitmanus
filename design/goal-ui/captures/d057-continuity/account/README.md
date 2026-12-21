# D-057 continuity UI local browser proof

Fictional accounts and companies only (`ada@fixture.example`, `Acme Fixture`, `ada.fixture@example.org`).
No provider, account or production write; every external request is blocked and every `/api` call is
answered locally over the built bundle.

The committed switches stay off (`REFERRER_CONTINUITY_ENABLED = false`,
`REFERRER_EMPLOYMENT_CHANGE_ENABLED = false`). For this capture only they were set true in a local build,
never committed; activation and its own proof belong to `D-057-referrer-continuity.release` and `.employment-release`.

## Reproduce

```sh
# temporarily set both flags true in shared/referrerContinuity.ts, then:
pnpm build
node design/goal-ui/captures/d057-continuity/account/capture.mjs
# restore shared/referrerContinuity.ts before committing
```

## Observed

- Chromium 151.0.7922.34, 21 cases / 21 captures at 1280×800, 390×844 and 320×640/320×568-style viewports.
- `account-absent`: `/settings?section=account` chooses **Keep your referral record** as the one next step,
  shows `Personal login · Not added yet`, the private record `5 referrals accepted · 2 marked referred`,
  and exactly one black primary. Zero horizontal overflow, zero serious/critical axe WCAG 2.2 AA findings.
- `personal-sheet`, `personal-sent`: the sheet fits 320×640 and 390×844 (inside viewport bounds), keeps the
  email field labelled and autocomplete-enabled, and shows the check-your-email step after a password link
  request. Only `POST /api/account/referrer-continuity/personal/password/start` is sent.
- `google-return`: `/settings#purpose=continuity-link&result=proven` selects the Account section, strips the
  fragment before network/render (`window.location.hash === ""`, no `purpose=continuity-link` in the DOM),
  recovers the owner-bound operation and opens the same-account confirmation step.
- `password-link`: `/reset-password#purpose=continuity-link&intent=…&token=…` clears the fragment before
  render, never renders the fictional token and makes **no** request to `/api/auth/password/*`; explicit
  submit posts `personal/password/confirm` and shows **Personal login added**.
- `account-linked-employer` / `employment-sheet`: with the employment switch on, a linked account gets one
  primary **Update your work email**; the sheet shows the current verified company and the old-company
  hand-back consequence before any change. With the switch off no employment control is mounted.
- `impact-gap`: `/referrer/impact` in a gap shows the private record `7 · 3` without unlocking the active
  impact actions or inbox.
- Every case: 0 page errors (the local-build `VITE_WORKOS_CLIENT_ID is not set` warning is filtered), 0
  unmocked fixture calls, 0 horizontal overflow. `local-proof.json` records the request lines and capture hashes.

## Limits

Local rendering does not establish real WorkOS/Google/inbox behaviour, MySQL contention or production data.
The 24 h Sentry watch and live activation remain release evidence.
