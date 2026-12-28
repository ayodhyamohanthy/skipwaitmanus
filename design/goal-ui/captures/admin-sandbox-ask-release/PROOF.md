# ADMIN-sandbox-ask-release (D-801) — capture proof

Synthetic local captures of `/admin/users/7/support` with the admin support view's "Try this in
the sandbox" control: enabled when the request has a job link, disabled with the truthful no-link
reason when it has none. Fictional fixtures only; every API response is intercepted by
`capture.mjs`; no account, provider or production write.

Reproduce from the repository root:

```bash
env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/admin-sandbox-ask-release/capture.mjs
```

| Capture | Viewport | "Try this in the sandbox" | Disabled reason | Stale QA-sandbox-requests sentence | Overflow |
|---|---|---|---|---|---|
| `admin-sandbox-enabled-1280.png` | 1280×900 | enabled | absent | absent | none |
| `admin-sandbox-enabled-390.png` | 390×844 | enabled | absent | absent | none |
| `admin-sandbox-no-link-1280.png` | 1280×900 | disabled | `This request has no job link to open.` | absent | none |
| `admin-sandbox-no-link-390.png` | 390×844 | disabled | `This request has no job link to open.` | absent | none |

`manifest.json` records the assertions: the control is enabled with a job link and disabled without
one, the truthful no-link reason shows only in the no-link state, the stale "Sandbox requests arrive
with QA-sandbox-requests" sentence appears nowhere, no horizontal overflow, no unmocked API call, no
page or console error.

Unverified here: signed-in live admin session, actual server/database lookup, screen-reader/axe
audit, non-English and real-device journeys.
