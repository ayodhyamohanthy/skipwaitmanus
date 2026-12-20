# REFER-door-entries (D-948) — capture proof

Synthetic local captures of `/explore/google` and `/explore` at 1280×900 and 390×844 from the
production build (`pnpm build`). Fictional fixtures only; every API response is intercepted by
`capture.mjs`; no account, provider or production write.

Reproduce from the repository root:

```bash
pnpm build
node design/goal-ui/captures/refer-door-entries/capture.mjs
```

| Capture | Viewport | Entry | Link href | Lands on | Policy question | Commit href | Overflow |
|---|---|---|---|---|---|---|---|
| `company-invitation-1280-before.png` / `-after.png` | 1280×900 | `/explore/google` "Work at Google? Verify your work email" | `/refer` | `/refer` | yes | `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` | none |
| `company-invitation-390-before.png` / `-after.png` | 390×844 | same | `/refer` | `/refer` | yes | same | none |
| `shell-give-referral-1280-before.png` / `-after.png` | 1280×900 | `/explore` "Refer" / "Give a referral" | `/refer` | `/refer` | yes | same | none |
| `shell-give-referral-390-before.png` / `-after.png` | 390×844 | `/explore` "Give a referral" | `/refer` | `/refer` | yes | same | none |

`manifest.json` records the assertions: the signed-out link href is `/refer` (never
`/sign-in?intent=referrer`), clicking lands on `/refer` with the employer-policy question
"Does your company let you refer someone you haven’t worked with?", the door's one commit is the
unchanged work-email sign-in `referrerSignInHref()`, no horizontal overflow, no page error and no
unmocked API call (the optional reads — device-auto-prompt availability, outcomes, reply-signal,
careers-site — answer 404 as they do when their switches are off).

Unverified here: signed-in live identity, the live edge-rendered SSR invitation, screen-reader/axe
audit, non-English and real-device journeys, and the live readback after deploy.
