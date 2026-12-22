# FIT-packet captures (D-553)

Local captures of the claimed review card (`/referrer?request=9`) with the FitPacket, rendered from the
production build (`pnpm build`, `VITE_APP_ID=skipwait`) with the API mocked at the network layer by
`design/goal-ui/tools/capture-live.mjs` and `fixture.json` in this folder (fictional data only).

- `review-1280.png` — 1280×900 full page.
- `review-390.png` — 390×844 full page (2× scale).

The fixture shows a pending request from a seeker whose stated profile field is Engineering for a
Senior Backend Engineer role: the packet lists what SkipWait checked (account email, official role
link, resume PDF 240 KB, note 15 words), what the seeker stated (note, resume claim, self-reported
profile field), the deterministic "Same field: Engineering" comparison, the no-score note and the
vouch note. No seeker name, email or file name appears before acceptance.

Checks: no horizontal overflow reported by the capture tool at either width; the existing vouch test
(`goalReferrer.vouch.test.tsx`) and the new `FitPacket.test.tsx` pass.

Live check on the deployed release remains pending until this branch lands and deploys (D-547).
