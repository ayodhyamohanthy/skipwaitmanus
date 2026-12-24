# REVERIFY-enforce-release — confirm-step captures (2026-12-19)

Synthetic proof only: the real production build of `/queue` served on `127.0.0.1:3289`,
with every `/api` response mocked at the network layer by `capture.mjs`. Fictional company
"Example Works" (example.com) and fictional person Asha Rao. No provider, account or DB access.

- `confirm-step-1280.png`, `confirm-step-390.png` — the D-494 renewal step a stale work-email
  password session sees: "Confirm you still work at Example Works." with one next step
  "Email me a confirmation link" and "Use a code instead".
- `confirm-step-sent-1280.png`, `confirm-step-sent-390.png` — after tapping the button, the
  honest one-click status line ("Check your work email for the one-click link...").
- `confirm-code-1280.png`, `confirm-code-390.png` — the existing in-session code step-up for the
  same stale session.
- `manifest.json` — headless run results: all passed, no page errors, no horizontal overflow.

Run: `node design/goal-ui/captures/reverify-enforce-release/capture.mjs http://127.0.0.1:3289`
against a local production build (`NODE_ENV=production`).
