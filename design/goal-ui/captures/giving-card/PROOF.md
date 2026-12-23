# GIVING-card captures (D-557)

Local goal-UI captures rendered from the production build (`pnpm build`, `VITE_APP_ID=skipwait`) with the API
mocked at the network layer by `design/goal-ui/tools/capture-live.mjs`. Fictional data only.

- `giving-card-1280.png` and `giving-card-390.png` — `/referrer/impact` with `fixture.json`: the opt-in
  giving-card controls, preview counts (`Referred 30 · 12 interviews · 5 hired`), each count labelled
  verified/reported, the proof line, the never-ranked line and the LinkedIn share line.
- `giving-link-1280.png` and `giving-link-390.png` — the referrer's own link `/refer/acme/asia` with
  `link-fixture.json`: the public giving record shows on the link only because the referrer opted in.

The capture tool reported no horizontal overflow at 1280 or 390. The `GivingCard`, `GivingCardSettings`,
`GivingCardPublic`, `GivingCardBesideName` and `GivingCardShareLine` states are covered by
`client/src/components/giving-card/givingCard.test.tsx` (loading, empty/zero, error, offline, non-opted-in
404 and linked-beside-name). The beside-name placement is mounted on the moved seeker conversation and
reads the signed-in seeker's own request endpoint.

Live check on the deployed release remains pending until this branch lands and deploys (D-547).
