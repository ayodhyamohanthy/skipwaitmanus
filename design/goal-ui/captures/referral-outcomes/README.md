# Referral outcomes captures (OUTCOME-qa, D-426)

The shared `REFERRAL_OUTCOMES_ENABLED = false` switch stays off until the retained
release row flips it. The outcome panel therefore renders nothing on the live site,
so no enabled-state pixels exist to capture yet; none are fabricated here.

When the switch is on in a sandbox or released build, capture and inspect at 1280,
390 and 320 (keyboard focus, loading, empty, save, correct, remove, conflict, error,
offline, blocked permission/count states, hidden partner, below-threshold company
line, and the company page with jobs/request actions intact) into this folder. The
manual live QA mode `referral-outcomes` writes redacted off-state page captures and
`live-qa/referral-outcomes/summary.json` through `.github/workflows/live-qa.yml`.
