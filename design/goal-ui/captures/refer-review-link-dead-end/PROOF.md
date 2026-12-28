# REFER-review-link-dead-end (D-952) — capture proof

Synthetic local captures of the goal `/email-review/:linkToken` error state at 1280×900 and
390×844 from the production build (`pnpm build`). Fictional fixtures only; every API response is
intercepted by `capture.mjs`; no account, provider or production write.

Reproduce from the repository root:

```bash
pnpm build
node design/goal-ui/captures/refer-review-link-dead-end/capture.mjs
```

| Capture | Viewport | Link answer | Heading | Server reason | Next step | Try again | Overflow |
|---|---|---|---|---|---|---|---|
| `error-invalid-1280.png` | 1280×900 | `400` | Review link unavailable | This private review link is invalid | `/inbox` | yes | none |
| `error-invalid-390.png` | 390×844 | `400` | Review link unavailable | This private review link is invalid | `/inbox` | yes | none |
| `error-unavailable-1280.png` | 1280×900 | `409` | Review link unavailable | This private review link is unavailable | `/inbox` | yes | none |
| `error-unavailable-390.png` | 390×844 | `409` | Review link unavailable | This private review link is unavailable | `/inbox` | yes | none |

`manifest.json` records the assertions: the exact server reason is shown, the
**Open My Company Inbox** link points to `/inbox`, **Try again** stays for transient retries, no
horizontal overflow, no page error and no unmocked API call. The signed-in reader is a fictional
identity answered by the intercepted `/api/trpc/auth.me`; the review-link read is answered with
the server's real `400`/`409` messages (`server/privateReferralRoutes.ts:1825,1839`).

Unverified here: signed-in live identity, the live readback after deploy, screen-reader/axe audit,
non-English and real-device journeys.
