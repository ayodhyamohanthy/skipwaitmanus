# Meanwhile release preflight — December 7, 2026

Official task `SEEKER-meanwhile-release`; session `GPT-6.1 Sol · 831f`.
Takeover `c7ce16584` preserves the existing carrier and all prior commits. Current
main baseline: `00c8584a8c8d9cb2d3d2b6684090a07fd0387d56`.

**Release not activated.** `MEANWHILE_ENABLED=false`. Neither this report, a
fixture screenshot nor a passing QA unit test is enabled canonical acceptance.

## Actual public readback

[Sanitized observed responses](public-readback.json) retain request paths,
statuses, selected public fields and the captured server dates. The observed
window is **2026-12-06 23:43:16–23:46:11 UTC**; it is not a Sentry watch.

- Canonical `/api/health/ready` returned 200/ready and the API commit above.
  Homepage `git-commit` matched that same SHA.
- `/api/companies/wipro/similar?q=engineer&loc=India` returned 404 with
  `Cache-Control: no-store`: expected off-state evidence, not an empty on-state.
- Exact-industry/shared-function metadata plus public detail presence identified
  only these possible alternatives: Pinterest → skipwait.me;
  Wipro/Infosys/Cognizant → TCS.
- `/api/jobs/results?q=TCS` and `?q=skipwait` both returned 200 with `total: 0`,
  `jobs: []` and no next page in the observed snapshots. The results predicate
  includes company name (`server/jobExplorerStore.ts:48–52`), so those reads cover
  the respective names, not titles alone. Their India/Remote filtered reads also
  returned zero. This says nothing about real-world vacancies or source-row
  existence.
- Public `referrerPresence: present` does not prove current capacity. Paused/full
  employees can still establish presence. Public results also omit source fetch
  times and do not enforce Meanwhile's one-hour freshness gate.

No qualifying live company/job pair was proven. No provider refresh, seeding,
industry change, employee creation or business write was used to manufacture one.
Individual company-detail `Date` headers were not retained; the JSON records the
ordering bounds rather than inventing timestamps.

## Actual visual limit

A fresh WebKit tab rendered canonical `/explore`, signed out, at 1355×768. It
exposed company links and the search. Subsequent viewport/click operations became
unresponsive; fresh Chromium and company-page WebKit opens timed out, including
the final bounded `/explore/wipro` attempt at 1280×900. Tool issues were reported.
These are **tool failures, not demonstrated product failures**.

No new company-page screenshot, 320/390/1280 visual acceptance, original-action
reachability, keyboard result or signed-in proof was captured. The existing
`../../meanwhile/` fixtures remain explicitly `fixtureOnly: true`; the desktop image
also predates the current shell. They are not promoted to live proof.

## Executable canonical QA path

The existing Live QA modes do not assert Meanwhile-specific behavior. This
release adds `mode=meanwhile` to `.github/workflows/live-qa.yml` and the strict
helper/runner in `scripts/liveQaMeanwhile.mjs` and
`scripts/live-qa-meanwhile.mjs`.

```sh
gh workflow run live-qa.yml --ref <release-branch> -f mode=meanwhile -f roles=seeker
```

The manual mode uses the existing seeker secret only inside Actions and the
fixed canonical origin. It refuses off-state, missing/empty eligible-pair,
malformed/stale/future/private or metadata-mismatched success evidence before
browser sign-in. Real responses, not injected successful payloads, drive the
success and filter checks. The visitor/demo-seeker × 320/390/1280 matrix records
success, title, location, empty, alternative navigation and explicitly simulated
optional-network error/offline cases, with the original action retained,
screenshots and accessible trees. Identity and separate web/API release stability
are required. It submits no business request, document, payment or contact.
Ordinary page GET behavior is unchanged; no explicit refresh or seed is invoked
by the preflight helper. A complete UI matrix still does not certify Sentry.

## Remaining release conditions

1. Real eligible same-industry/shared-function supply with qualifying fresh
   open jobs, without manufacturing records or weakening predicates. An
   authenticated `/api/admin/companies` read can establish current capacity;
   source existence/provider/fetch time requires an authorized SELECT-only
   diagnostic where no existing public read exposes it.
2. The packet's complete preflight, protected verification deployment and actual
   on-state canonical signed-out/signed-in journeys, including the language,
   keyboard/screen-reader and optional-failure checks.
3. A genuine **24-hour enabled-release** interval on both explicitly selected
   Sentry projects, with expected frontend/API releases, absolute UTC start/end,
   results and rollback decision. It has not started; no clean day is claimed.

Sentry read access was already established by the current-main execution ruling;
it is not reported as an absent CLI/account capability. The release row stays
`todo`, its carrier and dependency stay intact, and no activation PR is approved
by this checkpoint. Focused local checks and required CI belong to the PR's
observed run evidence, not an unsupported claim here.
