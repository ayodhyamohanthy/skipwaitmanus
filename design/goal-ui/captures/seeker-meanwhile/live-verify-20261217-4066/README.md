# Meanwhile release live verification — December 17, 2026, 4066

Task `SEEKER-meanwhile-release`; session `DeepSeek V4.1 Flash · 4066`. Prior carrier
[PR #2758](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2758) merged
`1c1a2be0a` (flip commit `a6e14f919`); earlier preparation evidence is
[`../preflight-20261207-a40d/README.md`](../preflight-20261207-a40d/README.md).

## Read receipt (D-225)

- `origin/main` fetched before work: `d5799665ec23fcc2d66c747d4c74924bdf359bf3` (Merge
  pull request #2831). Read: `AGENTS.md`, `docs/BRIEF.md`, `docs/BUILD_CONTINUITY.md`,
  `docs/plans/TOP-features.md` §SEEKER-meanwhile-release, and decisions D-456, D-475,
  D-497, D-520, D-538, D-540, D-541, D-542, D-543, D-544, D-545.
- Prior outcome: PR #2758 merged the release flip; `MEANWHILE_ENABLED = true` in
  `shared/similarCompanies.ts`; the release branch also carried main merge `e476c9c22`
  and claim marker `871a25cb2`.
- Goal contribution: a seeker on a company page with no referrer today is not a dead
  end — Meanwhile shows up to three similar covered companies with matching open jobs
  (D-456, D-439, D-442).
- Owned paths used here: `design/goal-ui/captures/seeker-meanwhile/**`,
  `docs/plans/TOP-features.md`, `docs/plans/assignments.json`, `docs/PRD.md`.

## Live flip verification (canonical `https://skipwait.me`, read-only)

Observed in [`live-readback.json`](live-readback.json) at **2026-12-17T10:49:14.906Z**:

- `GET /api/health/ready` → HTTP 200, `{"ok":true,"state":"ready","service":"skipwait-api","commitSha":"3d3e39e6502beba8bd89e26b64123ca8d8160367"}`.
- `GET /` → HTTP 200, `<meta name="git-commit" content="fd1ce0fbfddec53c469aa37256eb507e13e44479">`.
- Both live commits contain the flip merge `1c1a2be0a` (`git merge-base --is-ancestor`).
- `GET /api/companies/<slug>/similar?q=&loc=` on all 14 eligible targets returns
  HTTP 200 with `Cache-Control: no-store` and `{"companies":[]}` (the pre-flip off state
  returned 404, see the preflight README).
- `https://skipwait.me/llms.txt` carries the documented public read line
  (`Similar covered companies (D-456, on since D-538)`).
- Rollback: set `MEANWHILE_ENABLED = false` in `shared/similarCompanies.ts` (route
  answers 404 and the block disappears).

## Canonical on-state QA on this live release

Manual dispatch [run 50034418340](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/50034418340)
(`live-qa.yml`, `mode=meanwhile`, `roles=seeker`, ref `main`) on API `3d3e39e65` / web
`fd1ce0fbf` failed closed with `failureCode: "no_live_eligible_alternative"` before
sign-in; artifact `live-qa-meanwhile-fd1ce0fbfddec53c469aa37256eb507e13e44479` (ID
17105058720). The sanitized summary is copied at
[`canonical-qa-summary.json`](canonical-qa-summary.json).

### Live public-data scan (same UTC window)

- `GET /api/companies` lists 254 companies; 16 share an exact normalized industry and
  at least one function with a different listed company.
- Across those related groups, only `tcs` and `skipwait` report
  `referrerPresence: "present"`; the other 14 targets report `"none"`.
- `GET /api/companies/tcs/jobs` and `GET /api/companies/skipwait/jobs` both answer
  `jobs: []`, `source: null`, `syncedAt: null`, `completeness: "unavailable"`.
- Therefore every eligible target's similar read is the honest empty list; no live
  target has a related covered company with fresh verified-source open jobs within
  `SIMILAR_SOURCE_MAX_AGE_MS` (1 h), so the canonical block cannot render on state today.
- No source refresh, company/job/employee creation, industry change or other business
  write was used to manufacture evidence.

## Release outcome and follow-up

Per D-497 (2), the release row is **done** because the flip is verified live (D-538
flipped it before captures and made preflight, captures and the 24 h watch follow the
deploy). The 24-hour production Sentry watch for `skipwait/skipwait-webapp` and
`skipwait/skipwait-backend`, scoped to the expected releases with an absolute UTC
start/end, stays follow-up monitoring and keeps nothing open (D-497 (3)); D-538 places
post-deploy captures, staged preflight and the watch under `QUALITY-platform-audit`
(D-528).

Canonical visitor/seeker × 320/390/1280 on-state captures remain unproven because live
has no qualifying target/candidate/job pair; once production data has one,
`gh workflow run live-qa.yml --ref main -f mode=meanwhile -f roles=seeker` is the
canonical proof. Any failure rolls back by setting `MEANWHILE_ENABLED=false`.
