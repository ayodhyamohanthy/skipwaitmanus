# COMPANY-presence-empty-source (D-818) — capture proof

Synthetic local captures of `/explore/example-works` at 1280×900 and 390×844 from the production build
(`pnpm build`). Fictional fixtures only; every API response is intercepted by `capture.mjs`; no account,
provider or production write.

Reproduce from the repository root:

```bash
pnpm build
node design/goal-ui/captures/company-presence-empty-source/capture.mjs
```

| Capture | Viewport | Scenario | Presence line | Explainer | Share prompt | Overflow |
|---|---|---|---|---|---|---|
| `empty-none-1280.png` | 1280×900 | `state: "empty"`, `presence: "none"` | `Request now · goes to Example Works employees as they join` | yes | `Know someone at Example Works? …` + Copy company link | none |
| `empty-none-390.png` | 390×844 | `state: "empty"`, `presence: "none"` | same | yes | same | none |
| `empty-present-1280.png` | 1280×900 | `state: "empty"`, `presence: "present"` | `Verified referrers have joined` | no | no | none |
| `empty-present-390.png` | 390×844 | `state: "empty"`, `presence: "present"` | same | no | no | none |

`manifest.json` records the assertions: the presence line, explainer and share prompt are visible after
hydration on the empty-state page, no horizontal overflow, no unexpected API call (the four optional
reads — outcomes, reply-signal, careers-site, device-auto-prompt availability — answer 404 as they do
when their switches are off), and no page error.

Unverified here: signed-in live identity, actual server/storage/catalog lookup, screen-reader/axe audit,
non-English and real-device journeys, and the live readback after deploy.
