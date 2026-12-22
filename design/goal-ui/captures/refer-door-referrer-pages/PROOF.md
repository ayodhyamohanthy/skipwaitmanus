# REFER-door-referrer-pages (D-973) — capture proof

Synthetic local captures of `/referrer`, `/verify`, `/post-opportunity`, the landing footer and
`/how-it-works` at 1280×900 and 390×844 from the production build (`pnpm build`). Fictional
fixtures only; every API response is intercepted by `capture.mjs`; no account, provider or
production write.

Reproduce from the repository root:

```bash
pnpm build
node design/goal-ui/captures/refer-door-referrer-pages/capture.mjs
```

| Capture | Viewport | Signed-out entry | Link href | Lands on | Policy question | Commit href | Overflow |
|---|---|---|---|---|---|---|---|
| `referrer-signed-out-1280-before.png` / `-after.png` | 1280×900 | `/referrer` (no dialog) | `/refer?returnTo=%2Freferrer` | `/refer` | yes | `/sign-in?intent=referrer&returnTo=%2Freferrer` | none |
| `referrer-signed-out-390-before.png` / `-after.png` | 390×844 | same | same | `/refer` | yes | same | none |
| `verify-signed-out-1280-before.png` / `-after.png` | 1280×900 | `/verify` "Sign in with work email" | `/refer?returnTo=%2Fverify` | `/refer` | yes | `/sign-in?intent=referrer&returnTo=%2Fverify` | none |
| `verify-signed-out-390-before.png` / `-after.png` | 390×844 | same | same | `/refer` | yes | same | none |
| `post-opportunity-signed-out-1280-before.png` / `-after.png` | 1280×900 | `/post-opportunity` "Verify work email" | `/refer?returnTo=%2Fpost-opportunity` | `/refer` | yes | `/sign-in?intent=referrer&returnTo=%2Fpost-opportunity` | none |
| `post-opportunity-signed-out-390-before.png` / `-after.png` | 390×844 | same | same | `/refer` | yes | same | none |
| `landing-footer-1280.png` / `-390.png` | 1280×900 / 390×844 | landing footer "Join as a referrer" | `/refer` | — | — | — | none |
| `how-it-works-1280.png` / `-390.png` | 1280×900 / 390×844 | `/how-it-works` "Join as a referrer" | `/refer` | — | — | — | none |

`manifest.json` records the assertions: `/referrer` opens no sign-in dialog (`dialogBeforeClick: 0`)
and its next step links `/refer?returnTo=%2Freferrer`; `/verify` and `/post-opportunity` signed-out
CTAs link `/refer?returnTo=%2Fverify` and `/refer?returnTo=%2Fpost-opportunity`; clicking lands on
`/refer` with the employer-policy question "Does your company let you refer someone you haven’t
worked with?"; the door's one commit is the unchanged work-email sign-in `referrerSignInHref()`
carrying the same `returnTo`; the landing footer and `/how-it-works` "Join as a referrer" links are
`/refer`; no horizontal overflow, no page error and no unmocked API call (the optional reads —
device-auto-prompt availability, careers-site, public-proof — answer 404 as they do when their
switches are off).

Unverified here: signed-in live identity, the live edge-rendered SSR pages, screen-reader/axe
audit, non-English and real-device journeys, and the live readback after deploy.
