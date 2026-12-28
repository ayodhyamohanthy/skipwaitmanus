# ALERTS-jobs-return local capture proof (D-1164)

Fictional local fixtures only, rendered through the built production bundle (`pnpm build`). No account, provider or production write: every external request is blocked and all `/api/*` answers come from the capture script's fixtures (the only writes are `POST /api/seeker-job-alerts` and the existing language bootstrap `POST /api/account/signup-language`).

## Reproduce

```bash
pnpm build
pnpm exec tsx design/goal-ui/captures/alerts-jobs-return/capture.mjs
```

The script serves `dist/public` on loopback, opens `/jobs?q=engineer&location=India&saveAlert=1` with a signed-in seeker fixture, delays `/api/jobs/results` for 700 ms and the saved-alert GET/POST for 250 ms, and records every write and the page address at POST.

## Observed (Chromium 151.0.7922.34; 1280×800 and 390×844)

- **Arrival:** the navigation request carries `saveAlert=1`. The `/jobs` URL rewrite removes the marker while the loading state is still visible (`?q=engineer&location=India`), with zero POSTs before results arrive.
- **Delayed results + empty saved-alert list:** exactly one `POST /api/seeker-job-alerts` after the results and saved-list answers, carrying `{ query: "engineer", location: "India", workMode: null, companySlug: null }` and one UUID idempotency key. The address at POST is already `?q=engineer&location=India` (marker stripped before the request); "Alert saved. One email a day at most, only when a new job matches." shows with the `/alerts` "Manage alerts" link only after the 201 reply.
- **Reload:** the saved-alert list now contains the created alert; the page shows "You already get alerts for this search." and issues no second POST (still 1 total).
- **States:** loading is announced (`role="status"`, "Loading job results"); the saved confirmation is a `role="status"` line; the search keeps its omitted-filter copy unchanged. No page errors, no unmocked API calls, 0 px horizontal overflow, 0 serious/critical axe findings (WCAG 2.0/2.1/2.2 A/AA) at both widths.
- **Captures:** `saved-{1280,390}.png` (the single save confirmed) and `already-saved-{1280,390}.png` (reload, no duplicate). `results.json` records dimensions, SHA-256 hashes, addresses, writes, overflow and axe results.

## Limits

Fictional local fixtures do not establish signed-in production auth, live catalog coverage, canonical deployment or real-device behaviour; the exact-release desktop and BrowserStack check is recorded in the pull request and `--report` evidence. Rollback is reverting the page handoff in `client/src/pages/jobs/JobsResultsPage.tsx` and `client/src/pages/explore/SaveSearchAlertButton.tsx`, retaining D-922 and existing saved alerts.
