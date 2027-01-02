import { runBillingReviewOutbox } from "./billingReviewOutbox";
import { reconcileParkedInvoices } from "./billingReviewReconcile";
import { createDrizzleReconcileStore } from "./billingReviewReconcileStore";
import { createJobCatalogSync } from "./jobSources/sync";
import { createBoardDiscoverySweepJob } from "./boardDiscoveryIntegration";
import { createJobsIndexSweep } from "./jobsIndexSweep";
import { createJobFreshnessWatchdog } from "./jobFreshnessWatchdog";
import { createSourceVisibilityJob } from "./jobSources/sourceVisibility";
import { createJobSourceSeedJob } from "./jobSources/seedJob";
import { createPushNotificationSweep } from "./pushNotificationSweep";
import { createOpenReferralsSweep } from "./openToReferralsSweep";
import { createOutcomeCaptureSweep } from "./outcomeCapture";
import { createAskReconfirmEmailJob } from "./askReconfirmEmail";
import { createReferrerRequestEmailJob } from "./referrerRequestEmail";
import { createCoverageHeldEmailJob } from "./coverageHeldEmail";
import { reconcileOutcomeReferrerNotifications } from "./outcomeReferrerNotify";
import { createGroupPlanJobs } from "./groupPlanRoutes";
// The scheduled jobs the Worker cron runs (contract: shared/scheduledJobs.ts).
// Each window runs at most once (server/scheduledJobRunner.ts); a job's window
// is a whole number of cron periods so every period lands in exactly one.
import { ASK_TTL_DAYS } from "../shared/referral";
import { createAskExpirySweep } from "./askExpirySweep";
import { createNoShowLapseJob } from "./noShowLapseJob";
import { createAskInviteSweep } from "./askInviteSweep";
import { createCoverageDeliverySweep } from "./coverageDeliverySweep";
import { createDailyMoneyCheck } from "./dailyMoneyCheck";
import { createDailyOpsCheck } from "./dailyOpsCheck";
import { createFirstLookRelease } from "./firstLookRelease";
import { createPlanCreditCycleJob } from "./planCreditCycleJob";
import { createReferralTimers } from "./referralTimers";
import { createChargebeePendingReconcile, createSubscriptionPendingReconcile } from "./chargebeePendingReconcile";
import { createDataExportSweep } from "./dataExport";
import { createWorkEmailReverifySweep } from "./workEmailReverifySweep";
import { createWorkEmailOtpPurgeJob } from "./workEmailOtpPurge";
import { createAuthActivityRetention } from "./authActivityRetention";
import { createReviewDeliveryRetry } from "./reviewDeliveryRetry";
import { createAgentAutoSendDigest } from "./agentAutoSendDigest";
import { createDmNotificationDigest } from "./dmNotificationDigest";
import { createPoolReviewEmail } from "./poolReviewEmail";
import { createCareersSiteRefresh } from "./careersSite";
import { createReachRetention } from "./reachRetention";
import { createDefaultCompanySeoRefresh } from "./companySeoRefresh";
import { createSeekerAlertsDigestSweep } from "./seekerJobAlertsSweep";
import { createPrivacyErasureRecoveryTick } from "./privacyErasureRecoveryTick";
import { createReferrerSearchExpiryJob, createReferrerSearchWeeklyNoteJob } from "./referrerSearchRoutes";
import type { JobRunContext, JobRunOutput, ScheduledJobDefinition } from "./scheduledJobRunner";

const MINUTE = 60_000;

/** OUTCOME-referrer-notify-wire (D-556): bounded reconcile batch for missed outcome referrer notices. */
export const OUTCOME_REFERRER_NOTIFY_RECONCILE_LIMIT = 100;

/** GROUP-api (D-413, §6.7): lazy bounded Group Plan jobs; construction reads no database or config. */
const groupPlanJobs = createGroupPlanJobs();

export function createOutcomeReferrerNotifyReconcileJob(
  reconcile: typeof reconcileOutcomeReferrerNotifications = reconcileOutcomeReferrerNotifications,
): (context: JobRunContext) => Promise<JobRunOutput> {
  return async () => {
    const result = await reconcile({ limit: OUTCOME_REFERRER_NOTIFY_RECONCILE_LIMIT });
    if (!result.ok) {
      return { processed: 0, failed: 1, firstError: new Error(`outcome referrer notify reconcile ${result.error}`) };
    }
    return { processed: result.processed, failed: result.failed };
  };
}

export const SCHEDULED_JOBS: readonly ScheduledJobDefinition[] = [
  {
    name: "ask-expiry-sweep",
    description: `Closes asks no verified employee claimed within ${ASK_TTL_DAYS} days, freeing the seeker's slot and returning any credit the ask reserved`,
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createAskExpirySweep(),
  },
  {
    name: "ask-invite-expiry",
    description: "Expires BYOR links and reservations, releases waiting asks, and sends one-time notices",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createAskInviteSweep(),
  },
  {
    name: "first-look-release",
    description: "Opens asks written from a post to the rest of the company once the poster's 24-hour first look lapses without a decision",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createFirstLookRelease(),
  },
  {
    name: "plan-credit-cycles",
    description: "Opens monthly plan-credit cycles inside yearly terms and expires carried-over and lapsed plan credits, idempotent per wallet per cycle",
    windowMs: 60 * MINUTE,
    leaseMs: 10 * MINUTE,
    run: createPlanCreditCycleJob(),
  },
  {
    name: "chargebee-pending-reconcile",
    description: "Re-checks Chargebee checkouts still pending after 15 minutes and credits the paid ones the webhook missed; unmatched paid ones go to review with an alert",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createChargebeePendingReconcile(),
  },
  {
    // GO-LIVE-1b ruling 3: a paid pass always activates - the hourly safety net
    // under a missed webhook. Paid pending pass checkouts activate from their
    // provider checkout page; expired unpaid ones are marked cancelled.
    name: "chargebee-subscription-reconcile",
    description: "Re-checks pending pass checkouts older than 10 minutes (up to 3 days) and activates the paid ones the webhook missed; expired unpaid checkouts are marked cancelled",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createSubscriptionPendingReconcile(),
  },
  {
    name: "work-email-reverify-sweep",
    description: "DRY RUN: counts verified referrers past the 90-day re-check; with the password-everyone switch on also sends the D-494 day-25 one-click confirm, once a day",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createWorkEmailReverifySweep(),
  },
  {
    name: "data-export-sweep",
    description: "Builds requested personal-data export ZIPs (size-capped) and drops expired ones after 7 days",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createDataExportSweep(),
  },
  {
    name: "work-email-otp-purge",
    description: "Drops spent and expired work-email OTP codes, receipts and rate limits, and rewrites any legacy plaintext address to its one-way fingerprint",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createWorkEmailOtpPurgeJob(),
  },
  {
    name: "coverage-delivery-retry",
    description: "Offers waiting and held asks to their company's available referrers, oldest first: spends the credit at first visibility (D-034) and holds a creditless ask once (D-047)",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createCoverageDeliverySweep(),
  },
  {
    name: "referral-timers",
    description: "D-038: reminds a referrer 24 h before their 48-hour hold lapses and returns an unclaimed claim or allocation to colleagues; the Referred deadline steps run only when switched on",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createReferralTimers(),
  },
  {
    name: "daily-money-check",
    description: "Read-only daily audit: every wallet against the ledger, one purchase credit per credited payment, parked payments and refunds, stale checkouts; emails the owner any mismatch, never writes",
    windowMs: 24 * 60 * MINUTE,
    leaseMs: 15 * MINUTE,
    run: createDailyMoneyCheck(),
  },
  {
    name: "daily-ops-check",
    description: "Read-only daily audit of stuck review emails, request droughts, exhausted job retries and unused work-email codes. Monday adds job coverage, the D-064 supply reading and wish-demand ranking.",
    windowMs: 24 * 60 * MINUTE,
    leaseMs: 15 * MINUTE,
    run: createDailyOpsCheck(),
  },
  { name: "billing-review-retry", description: "Retries durable billing review notifications; expired ambiguous submissions need operator reconciliation", windowMs: 60 * MINUTE, leaseMs: 5 * MINUTE, run: () => runBillingReviewOutbox() },
  {
    // PAY-invoice-reconcile (owner, 22 Dec 2026): a parked row is a question waiting for an answer, not a verdict.
    // Invoice #1 was parked at 23:21:05Z and the plan it paid for was granted at 00:00:22Z, and nothing ever went back.
    // This sweep answers the question again, resolves only rows whose reason is gone, and records the evidence.
    name: "billing-review-reconcile",
    description: "Re-checks parked billing rows and resolves only those whose reason is gone, recording the evidence that closed each one",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: async () => {
      const outcome = await reconcileParkedInvoices(createDrizzleReconcileStore());
      // processed counts rows this sweep closed; the rows it left parked are items still waiting on a human or a provider
      // read, not failures of the sweep, so they are reported as itemFailures without failing the run.
      return { processed: outcome.resolved, failed: 0, itemFailures: outcome.stayed };
    },
  },
  {
    // JOBS-seed-runs (3 Jan 2027, owner): the seeder had no caller in production - the catalog sweep reached it only
    // through loadSources, and the sweep is what was not happening, so the nine reviewed boards were never inserted and
    // never failed. Six-hourly, idempotent, and it names every entry it is not adding, so the next diagnosis has a line
    // to read instead of an absence.
    name: "job-source-seed",
    description: "Inserts the reviewed job-source boards that have no row yet (idempotent, six-hourly), naming every entry it does not add and why",
    windowMs: 6 * 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createJobSourceSeedJob(),
  },
  {
    // D-174-job-catalog (packet section 5.5): refresh of catalog rows from
    // verified boards. Hourly since SEARCH-jobs-index: each run reads only due
    // boards (every proven board hourly, D-452 (8)), oldest first, one lane a provider, within four minutes
    // (JOBS-catalog-sync-scale, D-503). Does nothing
    // while JOB_CATALOG_ENABLED is false.
    name: "job-catalog-sync",
    description: "Re-reads due verified boards (hourly; failing ones after 20 h; a lane per provider; 4 min a run): writes changed jobs only, closes missing ones, keeps the last good list a day, then marks it failing",
    windowMs: 60 * MINUTE,
    leaseMs: 15 * MINUTE,
    // JOBS-tick-budget (2 Jan 2027): the four-minute lane budget the comment above names, plus the writes it makes after
    // the last lane closes. Declared so the tick does not start this job with less room than it needs.
    expectedMs: 5 * MINUTE,
    run: createJobCatalogSync(),
  },
  {
    // JOBS-freshness-watchdog (D-611): right after the catalog sync, alerts both administrator addresses
    // when the newest open job is over 3 hours old or a source has failed 3 syncs in a row; one alert per
    // condition per UTC day and nothing while JOB_CATALOG_ENABLED is false.
    name: "jobs-freshness-watchdog",
    description: "Alerts the administrators when the newest catalog job is over 3 hours old or a source has failed 3 syncs in a row; one alert per condition per UTC day",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createJobFreshnessWatchdog(),
  },
  {
    // JOBS-source-visibility (owner, 31 Dec 2026): the watchdog above reads the sweep's results, and
    // SYNCABLE_SOURCE_STATUSES excludes `dead` and `unverified`, so a row in either state produced no failure, no
    // error line and no alert - "nothing to report" and "nothing is looking" were the same signal. Magic Patterns
    // failed seventeen times, was marked dead, and the next morning's alert reported a successful sync. This job
    // enumerates the source table by status instead, so it cannot inherit that blind spot: it names every dead and
    // unverified row with its last attempt and next due time, and it fails when any row is past its own clock.
    name: "job-source-visibility",
    description: "Reads companyJobSources by status rather than from the sweep, names every dead or unverified source with its last attempt and next probe, and fails when a source is past its own cadence",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createSourceVisibilityJob(),
  },
  {
    // REL-review-email-retry (D-212): resends referrer review emails left failed,
    // pending or mid-send, up to 5 attempts, then emails the owner once.
    name: "review-delivery-retry",
    description: "Resends referrer review emails that failed, never left pending or died mid-send, with each referrer's existing link, up to 5 attempts; the fifth failure emails the owner",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createReviewDeliveryRetry(),
  },
  {
    // SKIPPY-7 (D-201 (4), D-060): daily digest of auto-sent referral requests.
    name: "agent-auto-send-digest",
    description: "Emails seekers a daily digest of referral requests auto-sent by their assistants, bounded to 100 users per run and keyed by date",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createAgentAutoSendDigest(),
  },
  {
    // FIRSTVISIT-seeker-email-steps (§2.4, D-060): daily digest of unread direct messages from the outbox.
    // Inert while FIRSTVISIT_EMAIL_STEPS_ENABLED is false.
    name: "dm-notification-digest",
    description: "Emails each member at most one daily digest of unread direct messages from the outbox; inert while FIRSTVISIT_EMAIL_STEPS_ENABLED is false",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createDmNotificationDigest(),
  },
  {
    // D-174-pool-nudges part 2 (D-384): the review email for a request delivered from the waiting pool, through
    // the existing claim, at most one per referrer per UTC day (D-060). Does nothing while POOL_NUDGES_ENABLED is false.
    name: "pool-review-email",
    description: "Sends the review email for requests delivered from the waiting pool, oldest first, at most one per referrer per day; failures fall to review-delivery-retry",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createPoolReviewEmail(),
  },
  {
    // ADMIN-activity-log (D-393): sign-in rows in the admin activity log are kept 90 days.
    name: "auth-activity-retention",
    description: "Deletes sign-in rows (auth.* events) from the admin activity log once they are older than 90 days, in bounded batches",
    windowMs: 24 * 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createAuthActivityRetention(),
  },
  {
    // REACH-backend (D-429): receipts past their horizon, searcher witnesses past eight UTC days, counts past 90.
    // Runs whether or not collection is on, so rows written while it was on are still minimized after switch-off.
    name: "reach-telemetry-retention",
    description: "Deletes reach receipts past their admission horizon, daily searcher witnesses older than 8 UTC days and reach counts older than 90 days, 500 rows a batch and 20 batches a run",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createReachRetention(),
  },
  {
    // SEARCH-careers-site-detect (D-432): re-checks recently viewed careers sites.
    name: "careers-site-refresh",
    description: "Re-checks the careers page and job board of companies viewed in the last week before their cached check ages out, at most 10 a run; read-only, honours robots.txt",
    windowMs: 60 * MINUTE,
    leaseMs: 10 * MINUTE,
    run: createCareersSiteRefresh(),
  },
  {
    // SEO-company-backend (D-430/D-537, D-452 (8)): keeps public company SEO copies fresh. Does nothing while
    // COMPANY_SEO_ENABLED is false. BUG-8241 (2 Jan 2027): runs on the :30 sweeps tick inside a 5-minute wall-clock
    // budget, so a slow run neither sits ahead of the remaining main-tick jobs nor gets cut at the Worker's limit.
    name: "company-seo-refresh",
    description: "Refreshes up to 180 company SEO copies a run, 2 at a time and 12 s each inside a 5-minute budget: copies not refreshed for 50 minutes first, then listed companies with none",
    windowMs: 60 * MINUTE,
    // SEO-company-capacity (1 Jan 2027): the batch covers the whole directory inside one validity window. The lease
    // outlasts the run's own 5-minute budget plus in-flight items, so a slow-but-bounded run is never declared
    // abandoned and its work is never thrown away.
    leaseMs: 25 * MINUTE,
    // JOBS-tick-budget (2 Jan 2027): the worst case of one run, for the tick's budget only. BUG-8241's pot stops the
    // run starting new identities at five minutes and an item in flight finishes inside its own 12 s plus the abandon
    // grace, so a run ends in about 5 m 15 s; the extra 20 s covers the queue reads that happen before the first
    // identity. `resumable` is what lets the run record where the pot stopped it (jobRuns.position).
    expectedMs: 5 * MINUTE + 20_000,
    resumable: true,
    run: createDefaultCompanySeoRefresh(),
  },
  {
    // RSEARCH-api (D-460/D-475): opt-in weekly count-only note for verified referrers with new matching opted-in seekers;
    // at most once a week per person, D-060 caps and one-click off; inert while REFERRER_SEARCH_ENABLED is false.
    name: "referrer-search-weekly-note",
    description: "Sends at most one opted-in weekly count-only note to verified referrers with three or more new matching opted-in seekers; no-op while REFERRER_SEARCH_ENABLED is false",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createReferrerSearchWeeklyNoteJob(),
  },
  {
    // RSEARCH-api (D-460/D-475): unanswered interests expire after seven days; bounded oldest-first; inert while off.
    name: "referrer-search-expiry",
    description: "Expires unanswered referrer-search interests after seven days and records the closed state; bounded oldest-first; no-op while REFERRER_SEARCH_ENABLED is false",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createReferrerSearchExpiryJob(),
  },
  {
    // ALERTS-backend (D-060, D-455, D-475): one combined digest per canonical person per UTC day;
    // sits before the two top-tier search sweeps so those remain last. Inert while ALERTS_DIGEST_ENABLED is false.
    name: "seeker-alerts-digest",
    description: "Emails seekers at most one daily digest of newly reachable insiders at watched companies and up to 10 new jobs matching their saved searches; inert while ALERTS_DIGEST_ENABLED is false",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createSeekerAlertsDigestSweep(),
  },
  {
    // PUSH-backend (D-427/D-435): hourly push recovery, expiry and bounded retention; dispatch runs only while enabled.
    // Sits before the two top-tier search sweeps so those remain last.
    name: "push-notification-sweep",
    description: "Recovers due browser push handoffs, expires stale events and subscriptions and purges receipts in bounded batches; runs while the switch is off",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createPushNotificationSweep(),
  },
  {
    // PRIVACY-erasure-recovery (D-436/D-481): purges expired temporary completion addresses (24 h fixed
    // expiry) with a database readback and turns expired sending leases uncertain. Runs while creation is off.
    name: "privacy-erasure-recovery-tick",
    description: "Purges expired temporary erasure completion addresses with a readback and recovers expired dispatch leases as uncertain; bounded oldest-first, runs while erasure completion is off",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createPrivacyErasureRecoveryTick(),
  },
  {
    // OUTCOME-referrer-notify-wire (D-556): hourly reconcile of missed outcome referrer notifications.
    // Sits before the two top-tier search sweeps so those remain last.
    name: "outcome-referrer-notify-reconcile",
    description: "Reconciles missed outcome referrer notifications: re-runs the consent-gated, once-per-event notice for recent shared interview, offer and hire reports, bounded to 100 a run",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createOutcomeReferrerNotifyReconcileJob(),
  },
  {
    // WAIT-reconfirm-email (D-060, D-061, D-631): hourly D-060 pending-action email for an old waiting request
    // at the reconfirm step; at most one per person per UTC day; inert while ASK_RECONFIRM_ENABLED is false.
    name: "ask-reconfirm-email",
    description: "Emails a seeker at most one pending-action notice per UTC day when an old waiting request reaches its reconfirm step; inert while ASK_RECONFIRM_ENABLED is false",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createAskReconfirmEmailJob(),
  },
  {
    // NOTIFY-referrer-request (D-1115): the email that tells a verified referrer a request is waiting. One email
    // per request, never a digest and never a second nudge; the outbox's unique requestId is what enforces it.
    name: "referrer-request-email",
    description: "Emails a verified referrer once when a referral request is waiting for them: one email per request, never a digest, never a second nudge",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createReferrerRequestEmailJob(),
  },
  {
    // ASK-held-email (D-060, D-047): the pending-action email for a waiting request held for credit. One email
    // per request; the D-060 one-a-day cap is shared with the ask-reconfirm and pre-accept question outboxes.
    name: "coverage-held-email",
    description: "Emails a seeker once when their waiting referral request is held for credit because an employee can see it now and they have no credit; one email per request, D-060 daily cap",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createCoverageHeldEmailJob(),
  },
  {
    // GROUP-api (D-413, §6.7): bounded provider reconcile, grant activation retry and activation
    // email outbox. Recovery keeps running while new Group sales are off (D-042).
    name: "group-plan-reconcile",
    description: "Re-reads due Group Plan provider components through settlement, retries failed allocation grants and runs the activation outbox in bounded batches; runs while new Group sales are off",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: groupPlanJobs.reconcile,
  },
  {
    name: "group-plan-activation",
    description: "Retries due paid Group Plan allocation grants in a bounded batch; runs while new Group sales are off",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: groupPlanJobs.activation,
  },
  {
    name: "group-plan-email",
    description: "Sends due Group Plan activation emails from the durable outbox with capped retries and one email per recipient per UTC day; runs while new Group sales are off",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: groupPlanJobs.email,
  },
  {
    // OUTCOME-capture-wire (D-558, D-985): the timed 14/30/60-day one-tap "any news?" prompt after Referred.
    // Sits before the two top-tier search sweeps so those remain last.
    name: "outcome-capture-sweep",
    description: "Sends the timed 14/30/60-day one-tap outcome prompt after Referred, at most one per person per UTC day and stopping at the first reported outcome",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createOutcomeCaptureSweep(),
  },
  {
    name: "no-show-hold-lapse",
    description: "Restores an account whose provisional no-show suspension nobody reviewed inside the 7-day window, so silence never keeps anyone suspended",
    windowMs: 60 * MINUTE,
    leaseMs: 5 * MINUTE,
    run: createNoShowLapseJob(),
  },
  {
    // OPEN-referrals-sweep (D-425 rules 6-7, OPEN-release): closes open interests after 14 days and
    // emails at most one interest notice per seeker per UTC day. Nothing while OPEN_TO_REFERRALS_ENABLED is false.
    name: "open-referrals-sweep",
    description: "Closes open referral interests after 14 days and emails each seeker at most one interest notice per UTC day; nothing while the OPEN switch is off",
    windowMs: 60 * MINUTE,
    leaseMs: 10 * MINUTE,
    run: createOpenReferralsSweep(),
  },
  {
    // SEARCH-board-discovery-integration (D-465): resumes the current UTC-month Common Crawl cursors within
    // bounded monthly/per-scope caps. Does nothing while BOARD_DISCOVERY_ENABLED is false.
    name: "board-discovery-sweep",
    description: "Resumes the current UTC month's Common Crawl board discovery within its monthly request budget, one request at a time and with source backoff",
    windowMs: 60 * MINUTE,
    leaseMs: 10 * MINUTE,
    run: createBoardDiscoverySweepJob(),
  },
  {
    // SEARCH-jobs-index (D-432 (3)): grows the job catalog worldwide in the background, last in the tick so it
    // never delays another job. Does nothing while JOBS_INDEX_ENABLED is false.
    name: "jobs-index-sweep",
    description: "Checks companies for a careers board that proves it is theirs, one request at a time per host; adds each with a verified job source, up to 200, then 1,000, then 5,000 a day as clean runs earn it",
    windowMs: 60 * MINUTE,
    leaseMs: 10 * MINUTE,
    run: createJobsIndexSweep(),
  },
];
