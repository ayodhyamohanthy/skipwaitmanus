# REFER-portal-kit captures (D-556)

Local captures of the accepted referrer conversation (`/conversation/9`) with the portal kit inside the
referral packet. Rendered from the production client build (`vite build`, `VITE_APP_ID=skipwait`, served by
`vite preview`) with the API mocked at the network layer by `design/goal-ui/tools/capture-live.mjs` and
`fixture.json` in this folder (fictional people, company and domain only).

- `accepted-1280.png`: 1280×900 full page.
- `accepted-390.png`: 390×844 full page (2× scale). The bottom tab bar is fixed to the viewport, so a
  full-page capture shows it part-way down; on a phone it sits at the bottom of the screen.

What it shows: the four packet fields with their own Copy buttons, then "Copy all details" (one block in
the order referral forms ask, for a referral email or a one-box form), then the honest line that the
seeker's email is not in this request and to ask in the messages below, then the résumé download, the
endorsement note and the single black "Mark as referred" commit that tracks the referral on SkipWait.
Nothing is submitted for the referrer.

Checks: no horizontal overflow reported at either width. The console lines are the unset WorkOS client ID
in a local build and 404s for optional endpoints the fixture does not mock (careers page, outcomes), which
hide their sections as designed.

Live check on the deployed release remains pending until this branch lands and deploys (D-547).
