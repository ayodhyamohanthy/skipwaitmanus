# D-057 Find continuity nudge local browser proof

Fictional account and company only (`ada@fixture.example`, `Acme Fixture`). No provider, account
or production write; every external request is blocked and every `/api` call is answered locally
over the built bundle.

The committed switch stays off (`REFERRER_CONTINUITY_ENABLED = false`). For this capture only it
was set true in a local build, never committed; activation and its own proof belong to
`D-057-referrer-continuity.release`.

## Reproduce

```sh
# temporarily set REFERRER_CONTINUITY_ENABLED true in shared/referrerContinuity.ts, then:
pnpm build
node design/goal-ui/captures/d057-continuity/find/capture.mjs
# restore shared/referrerContinuity.ts before committing
```

## Observed

- Chromium 151.0.7922.34, 23 cases / 23 captures at 1280×800, 390×844 and 320×568.
- `explore-nudge`: `/explore` shows the inline nudge above the page (`Keep your job search and referral
  record with you`, one black `Add a personal login`, quiet `Not now`), one nudge and one black primary
  inside the nudge; 0 horizontal overflow, 0 serious/critical axe findings in the nudge and in `main`
  (the pre-existing `BestBets` empty-state link at `BestBets.tsx:62` is excluded from the page-level
  axe pass and unchanged here).
- `explore-sheet`: clicking `Add a personal login` (Enter on the focused control at 320) opens the real
  `PersonalLoginSheet`; the sheet fits each viewport, keeps `/explore?q=engineer` unchanged, sends no
  request on open, and Escape closes it and restores focus to `Add a personal login`.
- `explore-dismissed`: `Not now` removes the nudge and stores the session-local dismissal for user 7.
- `explore-error`: a failed continuity read shows `We couldn't check your personal login` /
  `Search still works. Nothing was changed.` with retry and `Not now`, never a linking action or a
  false absence claim; the page stays usable.
- `explore-offline`: a quiet offline notice shows with no button and no linking action; the page stays usable.
- `jobs-nudge`, `wall-nudge`: `/jobs` and `/wall` mount the nudge once (including phone `/jobs` with
  the app shell), at 1280, 390 and 320.
- `explore-linked`, `explore-seeker`: a linked personal login and an ordinary seeker with no referrer
  employment or history see no nudge.
- Every case: 0 page errors (the local-build `VITE_WORKOS_CLIENT_ID is not set` warning is filtered;
  the error case allows only its own 503/ContinuityApiError console lines), 0 unmocked fixture calls,
  0 horizontal overflow. `local-proof.json` records the request lines and capture hashes.

## Limits

Local rendering does not establish real WorkOS/Google/inbox behaviour, MySQL contention or production
data. The 24 h Sentry watch and live activation remain release evidence.
