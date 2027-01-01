# ADMIN-supply-counts — capture proof (D-805)

Synthetic local captures of `/admin/flow-health` on the built app with the D-018 baseline panel's
D-064 1+ and 2+ available counts beside the 3+ supply bar. Fictional fixtures only; every API
response is intercepted by `capture.mjs`; no admin session, database row or production request.

Reproduce from the repository root:

```bash
pnpm build && HEAD_SHA=$(git rev-parse --short HEAD) node design/goal-ui/captures/admin-supply-counts/capture.mjs
```

| Capture | Viewport | 3+ sentence | 1+/2+ sentence | Slice note | Overflow |
|---|---|---|---|---|---|
| `admin-flow-health-counts-1280.png` | 1280×900 | `Companies at or above 3 available referrers: 1.` | `Companies with 1 or more: 18 · 2 or more: 3.` | top 12 of 18 | none |
| `admin-flow-health-counts-390.png` | 390×844 | same | same | top 12 of 18 | none |
| `admin-flow-health-legacy-1280.png` | 1280×900 | `Companies at or above 3 available referrers: 3.` | absent | top 12 of 15 | none |
| `admin-flow-health-legacy-390.png` | 390×844 | same | absent | top 12 of 15 | none |

`evidence.json` records the DOM facts: the counts variant renders the 1+/2+ sentence inside the same
note paragraph as the unchanged 3+ sentence (18 companies with 1+, 3 with 2+, 1 with 3+; 12 coverage
rows; no horizontal overflow at 1280 or 390; no page errors; no unmatched API call); the legacy
variant (an older API answer without the new fields) renders the 3+ line only and no 1+/2+ count.

Unverified here: signed-in live admin session and `GET /api/admin/flow-health` readback after deploy
(no admin credentials in this session), screen-reader/axe audit, non-English and real-device journeys.
