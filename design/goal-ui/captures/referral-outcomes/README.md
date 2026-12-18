# Referral outcomes captures (OUTCOME-tracking release, D-426/D-497)

The released `REFERRAL_OUTCOMES_ENABLED = true` switch renders the private outcome
panel in both moved conversation pages and the optional factual counts line on the
company page. Setting the switch to `false` is the one-line rollback: every outcome
route answers 404 and both components render nothing and fetch nothing.

## Release captures

`capture.mjs` previews the production bundle on a loopback server with every API
answered by fictional local fixtures (no production account, no provider, no write).
It produces 21 captures at 1280, 390 and 320 across seven states: returned company
counts, below-threshold company page without the line, seeker ready panel, seeker
update sheet, seeker load error, referrer ready panel and referrer sheet without
public company-count consent.

```bash
pnpm build && node design/goal-ui/captures/referral-outcomes/capture.mjs
```

See `PROOF.md` for the inspected results and measured metrics, and `proof.json` for
raw per-capture values. `live-verify-20261217/` holds the canonical exact-SHA live
readback and manual `referral-outcomes` Live QA summary (run 50134516216) after the
release deployed. The manual live QA mode `referral-outcomes` writes redacted
off/on boundary captures and `live-qa/referral-outcomes/summary.json` through
`.github/workflows/live-qa.yml`.
