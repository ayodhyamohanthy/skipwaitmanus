# START-sample-role-label (D-785) — capture proof

Synthetic local captures of `/start` with a saved draft and a stale `skipwait-job-source = "sample"`
flag in storage (the flag the old paste handoff wrote). Fictional fixtures only; every API response
is intercepted by `capture.mjs`; no account, provider or production write.

Reproduce from the repository root:

```bash
env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/start-sample-role-label/capture.mjs
```

| Capture | Viewport | Draft line | "From Sample role" | "Clear and start new" | Overflow |
|---|---|---|---|---|---|
| `start-draft-1280.png` | 1280×900 | `Draft saved on this device · 5m ago` | absent | present | none |
| `start-draft-390.png` | 390×844 | `Draft saved on this device · 5m ago` | absent | present | none |

`manifest.json` records the assertions: the draft line keeps the age, never says "From Sample role"
even with the stale flag present, "Clear and start new" stays, no horizontal overflow, no unmocked
API call, no page or console error.

Unverified here: signed-in live identity, actual server/storage/catalog lookup, screen-reader/axe
audit, non-English and real-device journeys.
