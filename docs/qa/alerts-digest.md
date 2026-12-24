# Seeker job & referrer-arrival digest release proof (ALERTS-referrer-joins, D-455/D-475)

Session: `new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · cb6f`, branch `agent/queue/alerts-referrer-joins`.
Switch: `ALERTS_DIGEST_ENABLED = true` in `shared/seekerJobAlerts.ts`; `false` is the one-line rollback under which
every alert route answers 404 and the hourly `seeker-alerts-digest` sweep does nothing. All four build children
(`ALERTS-contracts`, `-migration`, `-backend`, `-ui`) were already on `main`.

## The seeker moment (D-434, D-454)

- **Who and when:** a job seeker who searched a role in a city or a company with no reachable insider wants to be told
  only when something real opens up, not spammed with "we miss you" nudges.
- **Want, fear, expect:** first to know when a verified insider joins a watched company or a matching careers-site job
  appears; fears inbox spam, stale matches and their own employer learning their search; expects one concise email,
  at most one a day, and silence in one tap without signing in.
- **Human:** a seeker returns on a real event (a new verified insider or a new matching open job), not a manufactured
  streak. Uncertainty reduction (Hirsh, Mar & Peterson 2012) and the hook loop on real value (Eyal 2014; Duhigg 2012)
  are honoured only through the capped cadence (D-060): one combined digest per canonical person per UTC day, zero
  items = zero email, own-employer domains excluded across every alias, and an RFC 8058 signed one-click unsubscribe
  that never logs the person in or leaks the token. They would thank us seeing how it works: every line names the real
  company or job, and "Turn off these alerts" works from any mailbox.
- **Loop (D-087):** L6 (saved progress / return on a real match) and L1 (new matched jobs and insider coverage).

## Local proof on the release commit

All proof uses fiction: fictional people, companies, domains and jobs; no provider email is sent and no production
host or address is contacted.

1. **Focused tests.** `shared/seekerJobAlerts.test.ts` (55) and `server/seekerJobAlerts.test.ts` (30) pass (85/85);
   `server/scheduledJobsContract.test.ts` and `server/privacyErasureSteps.test.ts` also pass with them (4 files, 125
   tests), and the six affected client suites pass 122/122. The shared pin now expects the released value (`true`) and
   the server suite keeps the explicit-false rollback path (`enabled: () => false`) plus a default-seam test that
   would fail on the old `false` value. The client suites keep their mock seam and cover both the rollback
   (`flags.on = false`) and the released on value. The released switch also mounts the alert offer in
   `UniversalSearchResults`, so `client/src/pages/explore/universalSearch.test.tsx` wraps those result renders in a
   query provider, answers the saved-search read with an empty list and asserts the released job-title alert offer
   (29/29).
2. **Composed MySQL release e2e** — `e2e/seeker-job-alerts-release.e2e.ts` (1 passed, 14.6 s) on guarded local
   MySQL 8.0.46 (`127.0.0.1:3306`), isolated schema `skipwait_alerts_cb6f` prepared with
   `node scripts/e2e-server.mjs prepare` from base `01a4d956b2cb9e9132dec3761f1b7a45b12292be` (94 deploy migrations
   applied once, replay 0). Shipped code with no switch or store override:
   - the real early feature gate (`seekerJobAlertsFeatureGateMiddleware`, before the JSON parser) admits the routes
     because the released constant is true;
   - `POST /api/seeker-job-alerts` creates a saved search (201), the same `idempotencyKey` replays (200, same id), and
     `GET` lists it from MySQL under the caller's canonical person; a second person's search is stored separately;
   - the real `createSeekerAlertsDigestSweep()` (default enabled seam, real `getDb`, captured email provider) sends one
     combined email for the day: subject `1 new job match and 1 watched company with a verified insider`, both a
     watched company where a verified insider became reachable and a matching verified-catalog job, with
     `List-Unsubscribe: <https://skipwait.test/api/seeker-alerts/unsubscribe?token=…>` and
     `List-Unsubscribe-Post: List-Unsubscribe=One-Click`; the `seekerAlertDigestReceipts` row is `sent` with
     `itemCount = 2`, the alert's `lastMatchedJobId` advances to the job, and the watch's `notifiedAt` advances;
     the second person with zero matching items gets **zero email and zero receipt**;
   - a newer matching job indexed later the same UTC day sends **nothing** (one digest per person per day); the next
     UTC day sends **only** the new job once, never the old one, with its own receipt;
   - RFC 8058 `POST` with the signed token from the email answers `200 {"unsubscribed":true}` with
     `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow, noarchive`;
     MySQL shows the seeker's saved search and watched company paused, the other person's rows untouched; a repeat
     `POST` answers 200 idempotently; `GET` shows the plain confirmation page; a new matching job on a later day sends
     nothing after unsubscribe.
3. **Local signed-in browser captures** — `design/goal-ui/captures/alerts-digest/capture.mjs` on the built production
   bundle (`ALERTS_DIGEST_ENABLED = true` in the bundle), loopback preview, every `/api` reply fictional and mocked,
   Chromium at 1280×900, 390×844 and 320×700. Nine captures cover the Saved alerts view: three saved searches
   (watching, watching for new jobs, paused), the empty state and the recoverable error state, each beside the
   existing watched-company list. Every screen has 0 px horizontal overflow; all six pause/resume/delete controls on
   the saved-search rows measure 44×44 px at 390 and 320; axe-core WCAG 2 A/AA/2.2 AA scans report **0** violations in
   every captured state; no unexpected API calls or console errors (the local build's known missing
   `VITE_WORKOS_CLIENT_ID` notice and the intentional error-state query log are the only allowlisted lines). Raw
   metrics: `design/goal-ui/captures/alerts-digest/proof.json`; results: `PROOF.md` beside it.
4. **Not run here:** production deploy/dispatch, real email-provider delivery, and the exact-SHA canonical live check.
   The production migration `0147_seeker_job_alerts.sql` number and local MySQL apply-twice proof belong to
   `ALERTS-migration`; canonical deployment applies pending migrations under the release gate and is verified live
   after merge.

## Honest scores for the affected seeker surface

Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8. Intent: the Saved alerts view opens on what the seeker is watching
and why it will only arrive on a real match; "Alert me" appears only on job-title searches and names any filter it
cannot keep. Win: one tap saves a search, the composed MySQL proof shows the real combined email with company and job
links, and every row shows its state in words. Trust: one email per person per UTC day, zero items = zero email,
own-employer domains excluded, private no-store rows, signed one-click unsubscribe that needs no login and is
idempotent. Return: a new verified insider or a new matching open job is the real event that brings the seeker back.

Agent: read 0 · act 1 = 1/4. Read: the alert endpoints are not yet documented in `client/public/llms.txt` and no
public JSON route exposes a person's private saved searches. Act: the typed, Zod-validated `/api/seeker-job-alerts`
CRUD envelope and signed unsubscribe are session-owned and idempotent, reachable by any agent that holds the person's
own session, but they are not yet mapped into the separate agent-grant surface (documented gap, not a claim of full
agent parity).

## Rollback

Set `ALERTS_DIGEST_ENABLED = false` in `shared/seekerJobAlerts.ts` and deploy. Every `/api/seeker-job-alerts` and
`/api/seeker-alerts/unsubscribe` request answers 404 at the early gate before identity, body or storage work, and the
hourly sweep returns `skipped: "alerts digest disabled"` without reading MySQL or sending email. Stored searches,
watches, receipts and audit rows are retained; no charge, credit or sign-in path is touched. The 24-hour Sentry watch
follows the flip as monitoring (D-497) and keeps nothing open.
