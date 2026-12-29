---
id: D-PENDING
date: 2026-12-29
status: active
affects: NO-SHOW-ban, SAFETY-report-reasons
---
**A filed no-show report alerts the operator with the report id, the reason, both accounts and a working queue link, and /report offers the missed-call reason in the words the call panel already uses.**

**(1) Why.** Filing a no-show report suspends the reported account at once and the queue at `GET /api/admin/safety-reports` is only ever read by someone who opens it; `noShowLapseJob` then lifts an unreviewed hold at 7 days. Silence therefore released people. The notice existed (commit 449f6e12) and went to the operational mailbox the product already uses (`sendAdminAlertEmail` → `ayodhya@skipwait.me`, copies `ayodhya@mail.instinct.com` and `admin@skipwait.me`), but it carried the reference and the two user ids only: no report id, no reason, no names, and its "queue" pointer was `/admin/safety`, which is not a route in the app (the reviewer's queue is `/admin-review`). An ops alert whose link 404s is a pointer to go and look somewhere else.

**(2) The alert.** `formatNoShowFiledNotice` now opens with the report id and reference, states the reason (`NO_SHOW_REASON`), names the reporter and the reported account (name plus id, falling back to the id alone when an account has no name), keeps both attendance statements as recorded, and closes with the absolute queue URL from `safetyQueueUrl()` - `PUBLIC_BASE_URL`, then `WORKOS_REDIRECT_URI`, then `https://skipwait.me`, plus `/admin-review`. Best effort is unchanged: a filing that cannot send the notice still files, because the queue holds the report.

**(3) The reason.** `/report` offered six reasons and none of them was a missed call, so a seeker who went looking there rather than at the call panel could not find the path. `Report a missed call` is added to `REPORT_REASONS` (client) and to `SAFETY_REPORT_REASONS` (server validation), worded exactly as the call panel's button words it, with a hint that points at the call panel. Filing it from `/report` puts a queue row with that reason; it does not start the ladder, because the ladder needs a confirmed call and only the call panel has one.

**(4) What this does not change.** No money, login, identity or privacy surface. The 7-day lapse behaviour is untouched in this change: it stays the backstop it is. No new provider or paid service - the same transactional mailer (ZeptoMail) and the same operational recipient list.

**(5) Proof.** `server/noShowService.test.ts` asserts the formatted notice carries every field; `server/noShowRoutes.test.ts` drives `POST /api/safety-reports/no-show` through the real route and service with only the store stubbed and asserts the notice the operator receives on the filing path. The report is not filed against a real person: the store is a fixture.

**(6) Open gap, recorded so it is not dropped.** The alert is best effort by design, so a mail outage leaves the report in the queue with only the `safety_report.no_show_filed` activity row to show for it; `sendAdminAlertEmail` also mirrors to Sentry when Sentry is active, which is the existing behaviour rather than something added here.
