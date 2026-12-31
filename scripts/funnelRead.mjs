#!/usr/bin/env node
/**
 * FUNNEL-read (30 Dec 2026): who makes the referral requests, and where an ask dies.
 *
 * Read-only by construction, not by convention:
 *   - the statements below are the only statements this file can send. There is no argument, no
 *     environment value and no dispatch input that becomes SQL;
 *   - every statement is asserted to start with SELECT (or WITH) before it is sent, so a future
 *     edit that pastes a write in here fails before it reaches the server;
 *   - they run inside `START TRANSACTION READ ONLY`, so the server itself refuses a write even if
 *     one got past the two guards above.
 *
 * The output is counts and classifications only. No email address, no name and no per-account row
 * ever reaches the log: classification happens in SQL, and a domain is printed only when it carries
 * at least DOMAIN_FLOOR accounts, so a single account cannot be read out of a domain count.
 *
 * It is meant to be run twice - once before a change and once after - so every line is a stable
 * `key value` pair and the blocks are printed in a fixed order. Run it with:
 *   DATABASE_URL=... node scripts/funnelRead.mjs
 * or dispatch `.github/workflows/db-read.yml`.
 */
import { pathToFileURL } from "node:url";

/** A domain needs at least this many accounts before its count is printed. */
const DOMAIN_FLOOR = 3;
const WINDOW_DAYS = 7;

/**
 * Who an account is, from the account itself, compared as the exact domain rather than with a LIKE
 * pattern: `_` is a single-character wildcard in LIKE, and `'%@skipwait.me'` needs "@skipwait"
 * immediately before the domain, so it does not match "@reviewer.skipwait.me" - which is exactly the
 * mistake this file made on its first run and printed as "external".
 */
const DOMAIN = "SUBSTRING_INDEX(u.email, '@', -1)";

/** Our own addresses. A reviewer identity sits on a subdomain of ours, so it is named separately. */
export const OUR_DOMAINS = ["skipwait.me", "reviewer.skipwait.me", "mail.instinct.com", "instinct.com"];

/**
 * The owner's own addresses on a public mail domain, by local part only. An "external" account is
 * external to the product, not necessarily a stranger, so the read separates the two - and it counts
 * them rather than naming them, because a local part is an identity.
 */
export const OWNER_LOCAL_PARTS = ["ayodhyarammohanthy"];

export const CLASS_OF = `CASE
    WHEN u.email IS NULL OR u.email = '' THEN 'no-email'
    WHEN ${DOMAIN} = 'reviewer.skipwait.me' THEN 'reviewer-identity'
    WHEN ${DOMAIN} = 'skipwait.me' THEN 'our-domain'
    WHEN ${DOMAIN} IN ('mail.instinct.com', 'instinct.com') THEN 'instinct-agent'
    ELSE 'external'
  END`;

/** The same classification, as a predicate for "a person who is not us". */
export const EXTERNAL = `(u.email IS NOT NULL AND u.email <> ''
    AND ${DOMAIN} NOT IN ('skipwait.me', 'reviewer.skipwait.me', 'mail.instinct.com', 'instinct.com'))`;

/** Every transition a referrer (never the seeker) made, with its first timestamp. */
const REFERRER_ACTION = `SELECT e.referralRequestId AS requestId, MIN(e.createdAt) AS firstAt
    FROM referralTransitionEvents e
    JOIN referralRequests r2 ON r2.id = e.referralRequestId
    WHERE e.actorUserId <> r2.jobSeekerId
    GROUP BY e.referralRequestId`;

export const REQUIRED_COLUMNS = {
  referralRequests: ["id", "jobSeekerId", "referrerId", "status", "createdAt", "coverageVisibleAt", "declineRuleIndex"],
  referralTransitionEvents: ["referralRequestId", "actorUserId", "action", "createdAt"],
  referralRequestPasses: ["referralRequestId", "reason", "reasonCode", "createdAt"],
  users: ["id", "email", "loginMethod", "createdAt"],
  profiles: ["userId", "workEmailDomain", "workEmailVerifiedAt"],
  jobs: ["id", "company"],
  companies: ["id", "name"],
  companyDomains: ["companyId", "domain"],
  companyJobSources: ["id", "companyId", "provider", "boardToken", "status", "etag", "lastCount", "consecutiveNotFound", "lastFetchedAt", "lastFailure"],
  catalogJobs: ["id", "companyId", "sourceId", "closedAt", "lastSeenAt"],
};

/** [label, statement]. Order is the printed order. */
const FUNNEL = [
  ["requests.total", `SELECT COUNT(*) AS n, MIN(createdAt) AS first, MAX(createdAt) AS last FROM referralRequests`],
  ["requests.by_status", `SELECT status AS k, COUNT(*) AS n FROM referralRequests GROUP BY status ORDER BY status`],
  ["requests.by_class", `SELECT ${CLASS_OF} AS k, COUNT(*) AS n
    FROM referralRequests r LEFT JOIN users u ON u.id = r.jobSeekerId
    GROUP BY k ORDER BY k`],
  ["requests.by_class.window", `SELECT ${CLASS_OF} AS k, COUNT(*) AS n
    FROM referralRequests r LEFT JOIN users u ON u.id = r.jobSeekerId
    WHERE r.createdAt >= NOW() - INTERVAL ${WINDOW_DAYS} DAY
    GROUP BY k ORDER BY k`],
  ["requests.by_login_method", `SELECT COALESCE(u.loginMethod, '(none)') AS k, COUNT(*) AS n
    FROM referralRequests r LEFT JOIN users u ON u.id = r.jobSeekerId
    GROUP BY k ORDER BY n DESC, k`],
  ["requests.external_domains", `SELECT SUBSTRING_INDEX(u.email, '@', -1) AS k, COUNT(*) AS n
    FROM referralRequests r JOIN users u ON u.id = r.jobSeekerId
    WHERE ${EXTERNAL}
    GROUP BY k ORDER BY n DESC, k`],
  ["external.reach", `SELECT
      COUNT(*) AS requests,
      SUM(CASE WHEN r.referrerId IS NOT NULL THEN 1 ELSE 0 END) AS assigned_referrer,
      SUM(CASE WHEN r.coverageVisibleAt IS NOT NULL THEN 1 ELSE 0 END) AS became_visible_to_referrers,
      SUM(CASE WHEN t.firstAt IS NOT NULL THEN 1 ELSE 0 END) AS a_referrer_acted
    FROM referralRequests r
    LEFT JOIN users u ON u.id = r.jobSeekerId
    LEFT JOIN (${REFERRER_ACTION}) t ON t.requestId = r.id
    WHERE ${EXTERNAL}`],
  ["external.time_to_first_referrer_action", `SELECT
      COUNT(*) AS requests,
      ROUND(AVG(TIMESTAMPDIFF(HOUR, r.createdAt, t.firstAt)), 1) AS avg_hours,
      SUM(CASE WHEN TIMESTAMPDIFF(HOUR, r.createdAt, t.firstAt) <= 24 THEN 1 ELSE 0 END) AS within_24h,
      SUM(CASE WHEN TIMESTAMPDIFF(HOUR, r.createdAt, t.firstAt) <= 72 THEN 1 ELSE 0 END) AS within_72h
    FROM referralRequests r
    JOIN users u ON u.id = r.jobSeekerId
    JOIN (${REFERRER_ACTION}) t ON t.requestId = r.id
    WHERE ${EXTERNAL}`],
  ["external.status_split", `SELECT r.status AS k, COUNT(*) AS n
    FROM referralRequests r JOIN users u ON u.id = r.jobSeekerId
    WHERE ${EXTERNAL}
    GROUP BY k ORDER BY n DESC, k`],
  ["withdraw.by_class", `SELECT ${CLASS_OF} AS k, COUNT(*) AS withdrawn,
      ROUND(AVG(TIMESTAMPDIFF(HOUR, r.createdAt, w.at)), 1) AS avg_hours_to_withdraw,
      SUM(CASE WHEN TIMESTAMPDIFF(HOUR, r.createdAt, w.at) <= 24 THEN 1 ELSE 0 END) AS within_24h,
      SUM(CASE WHEN TIMESTAMPDIFF(HOUR, r.createdAt, w.at) <= 72 THEN 1 ELSE 0 END) AS within_72h,
      SUM(CASE WHEN t.firstAt IS NOT NULL AND t.firstAt <= w.at THEN 1 ELSE 0 END) AS referrer_acted_before_withdraw
    FROM referralRequests r
    LEFT JOIN users u ON u.id = r.jobSeekerId
    JOIN (SELECT referralRequestId AS requestId, MIN(createdAt) AS at FROM referralTransitionEvents
          WHERE action = 'withdraw' GROUP BY referralRequestId) w ON w.requestId = r.id
    LEFT JOIN (${REFERRER_ACTION}) t ON t.requestId = r.id
    GROUP BY k ORDER BY k`],
  ["transitions.by_action", `SELECT action AS k, COUNT(*) AS n,
      SUM(CASE WHEN referenceId IS NOT NULL THEN 1 ELSE 0 END) AS with_reference
    FROM referralTransitionEvents GROUP BY k ORDER BY n DESC, k`],
  ["passes.by_reason", `SELECT reason AS k, COALESCE(reasonCode, '(none)') AS code, COUNT(*) AS n
    FROM referralRequestPasses GROUP BY k, code ORDER BY k, code`],
  ["declines.by_rule", `SELECT COALESCE(CAST(declineRuleIndex AS CHAR), '(none)') AS k, COUNT(*) AS n
    FROM referralRequests WHERE status = 'declined' GROUP BY k ORDER BY n DESC, k`],
  // FUNNEL-external-is-whose (30 Dec 2026): "external" means external to the product, which is not the
  // same as a stranger. Counts only: distinct accounts, and how many of the requests came from the
  // owner's own addresses on a public mail domain.
  ["external.whose", `SELECT
      COUNT(*) AS requests,
      COUNT(DISTINCT SUBSTRING_INDEX(u.email, '@', 1)) AS distinct_accounts,
      SUM(CASE WHEN SUBSTRING_INDEX(u.email, '@', 1) IN (${OWNER_LOCAL_PARTS.map(part => `'${part}'`).join(",")}) THEN 1 ELSE 0 END) AS owner_requests,
      SUM(CASE WHEN SUBSTRING_INDEX(u.email, '@', 1) NOT IN (${OWNER_LOCAL_PARTS.map(part => `'${part}'`).join(",")}) THEN 1 ELSE 0 END) AS other_requests
    FROM referralRequests r JOIN users u ON u.id = r.jobSeekerId
    WHERE ${EXTERNAL}`],
  // FUNNEL-transitions-exceed-population (30 Dec 2026): 425 step_back transitions against 762 requests
  // is more transitions than the population can hold if each request steps back once. This says which:
  // transitions per action, the distinct requests they touch, and the most any one request carries.
  // FUNNEL-external-accounts (30 Dec 2026): how the external accounts were created. A QA persona and a
  // stranger look identical by local part; they do not look identical by sign-up route and date.
  ["external.account_origin", `SELECT COALESCE(u.loginMethod, '(none)') AS k,
      COUNT(DISTINCT u.id) AS accounts,
      COUNT(*) AS requests,
      MIN(u.createdAt) AS first_account_created,
      MAX(u.createdAt) AS last_account_created
    FROM referralRequests r JOIN users u ON u.id = r.jobSeekerId
    WHERE ${EXTERNAL}
    GROUP BY k ORDER BY requests DESC, k`],
  // FUNNEL-status-without-transition (30 Dec 2026): three of the fourteen external asks read approved or
  // intro_made with no referrer transition behind them. Two explanations, and the row says which: a status
  // set at insert (updatedAt equal to createdAt, i.e. seeded) or a route that writes status without
  // recording a transition. If it is the second, every funnel number computed from the transition log is
  // a partial history and the log itself is the bug.
  ["external.status_provenance", `SELECT r.status AS k, COUNT(*) AS requests,
      SUM(CASE WHEN t.n IS NULL THEN 1 ELSE 0 END) AS no_transition_at_all,
      SUM(CASE WHEN r.updatedAt = r.createdAt THEN 1 ELSE 0 END) AS never_updated_after_insert,
      SUM(CASE WHEN r.updatedAt > r.createdAt THEN 1 ELSE 0 END) AS updated_after_insert
    FROM referralRequests r
    JOIN users u ON u.id = r.jobSeekerId
    LEFT JOIN (SELECT referralRequestId, COUNT(*) AS n FROM referralTransitionEvents GROUP BY referralRequestId) t
      ON t.referralRequestId = r.id
    WHERE ${EXTERNAL} AND r.status IN ('approved', 'intro_made', 'closed')
    GROUP BY k ORDER BY k`],
  // FUNNEL-transition-table-start (30 Dec 2026): drizzle/0058_referral_transition_cas.sql, which creates the
  // transition table, landed 2026-09-18T15:20Z. A status written before that date cannot have a transition row
  // and is not evidence of a bypass; a status written after it and still missing its transition is. This splits
  // the two, because the difference decides whether there is a bug to fix or a caveat to carry.
  ["external.status_timeline", `SELECT CONCAT(r.status, '/', CASE
        WHEN r.createdAt < '2026-09-18 15:20:12' THEN 'before_transition_table'
        ELSE 'after_transition_table' END) AS k,
      COUNT(*) AS n, MIN(r.createdAt) AS first_created, MAX(r.createdAt) AS last_created
    FROM referralRequests r JOIN users u ON u.id = r.jobSeekerId
    WHERE ${EXTERNAL} AND r.status IN ('approved', 'intro_made', 'closed')
    GROUP BY k ORDER BY k`],
  ["transitions.per_request", `SELECT action AS k, COUNT(*) AS transitions,
      COUNT(DISTINCT referralRequestId) AS requests,
      ROUND(COUNT(*) / COUNT(DISTINCT referralRequestId), 2) AS per_request
    FROM referralTransitionEvents GROUP BY k ORDER BY transitions DESC, k`],
  ["transitions.max_per_request", `SELECT action AS k, MAX(n) AS most_on_one_request
    FROM (SELECT referralRequestId, action, COUNT(*) AS n FROM referralTransitionEvents GROUP BY referralRequestId, action) t
    GROUP BY k ORDER BY most_on_one_request DESC, k`],
];
/**
 * RADANCY-empty-parse (30 Dec 2026): did the empty-parse bug already delete a board's postings?
 *
 * A radancy reader that parses zero rows from a page reporting 585 returns success with an empty list,
 * publishes it as a whole-board read, and closes every posting that board had. These two statements say
 * whether that has already happened to Intuit. Read-only like everything else here.
 *
 * How to read them: an `etag` of `page:<n>` with n past 39, or a non-zero `closed` with `last_closed` at
 * or near the source's last sync, means the empty parse already closed that board's postings. A non-zero
 * `open_now` means the postings survived and the zero is a serving filter instead.
 */
const RADANCY_EMPTY_PARSE = [
  ["radancy.source_row", `SELECT id, companyId, provider, boardToken, status, etag, lastCount,
      consecutiveNotFound, lastFetchedAt, updatedAt, lastFailure
    FROM companyJobSources
    WHERE provider = 'radancy' AND boardToken = 'jobs.intuit.com'`],
  ["radancy.postings", `SELECT COUNT(*) AS postings,
      SUM(closedAt IS NULL) AS open_now,
      SUM(closedAt IS NOT NULL) AS closed,
      MIN(closedAt) AS first_closed,
      MAX(closedAt) AS last_closed,
      MAX(lastSeenAt) AS last_seen
    FROM catalogJobs
    WHERE sourceId = (SELECT id FROM companyJobSources
      WHERE provider = 'radancy' AND boardToken = 'jobs.intuit.com')`],
];

/**
 * FUNNEL-external-window (30 Dec 2026): three external asks were approved on 30-31 August, one reached
 * intro_made, and nothing from outside the product has moved since the transition log began on 18
 * September. Two explanations: nobody outside had a referrer to reach (supply), or the ask path stopped
 * carrying an external ask to one (plumbing). These statements separate them.
 *
 * The link is the product's own: a request names a job, the job names a company, the company's domains
 * come from companyDomains, and a verified referrer is a profile whose work email is on one of those
 * domains with a verification time. "Then" is the request's own createdAt, so the question is what was
 * true when the ask was made, not what is true now.
 *
 * Counts and classifications only. A company is never named, and a domain count is only printed at or
 * above DOMAIN_FLOOR.
 */
const VERIFIED_AT_REQUEST = `EXISTS (
      SELECT 1 FROM profiles p
      JOIN companyDomains d ON d.domain = p.workEmailDomain
      WHERE d.companyId = c.id AND p.workEmailVerifiedAt IS NOT NULL
        AND p.workEmailVerifiedAt <= r.createdAt)`;

const EXTERNAL_WINDOW = [
  // Supply over time: when verified referrers arrived. A supply story has a curve here; a plumbing
  // story has supply and no activity.
  ["supply.verified_by_month", `SELECT DATE_FORMAT(p.workEmailVerifiedAt, '%Y-%m') AS k,
      COUNT(*) AS verified_profiles,
      COUNT(DISTINCT p.workEmailDomain) AS domains
    FROM profiles p WHERE p.workEmailVerifiedAt IS NOT NULL
    GROUP BY k ORDER BY k`],
  ["supply.verified_now", `SELECT COUNT(*) AS verified_profiles,
      COUNT(DISTINCT workEmailDomain) AS domains,
      SUM(CASE WHEN workEmailVerifiedAt >= NOW() - INTERVAL 30 DAY THEN 1 ELSE 0 END) AS verified_last_30d
    FROM profiles WHERE workEmailVerifiedAt IS NOT NULL`],
  // The decision statement: for each month of external asks, how many landed at a company that already
  // had a verified referrer, and how many were ever visible to one.
  ["external.month_supply", `SELECT DATE_FORMAT(r.createdAt, '%Y-%m') AS k,
      COUNT(*) AS requests,
      SUM(CASE WHEN r.referrerId IS NOT NULL THEN 1 ELSE 0 END) AS assigned_referrer,
      SUM(CASE WHEN r.coverageVisibleAt IS NOT NULL THEN 1 ELSE 0 END) AS became_visible,
      SUM(CASE WHEN ${VERIFIED_AT_REQUEST} THEN 1 ELSE 0 END) AS company_had_verified_referrer_then,
      SUM(CASE WHEN c.id IS NULL THEN 1 ELSE 0 END) AS company_not_in_directory
    FROM referralRequests r
    JOIN users u ON u.id = r.jobSeekerId
    LEFT JOIN jobs j ON j.id = r.jobId
    LEFT JOIN companies c ON c.name = j.company
    WHERE ${EXTERNAL}
    GROUP BY k ORDER BY k`],
  // The same question for every ask, so the external line can be read against the general one.
  ["all.month_supply", `SELECT DATE_FORMAT(r.createdAt, '%Y-%m') AS k,
      COUNT(*) AS requests,
      SUM(CASE WHEN r.coverageVisibleAt IS NOT NULL THEN 1 ELSE 0 END) AS became_visible,
      SUM(CASE WHEN ${VERIFIED_AT_REQUEST} THEN 1 ELSE 0 END) AS company_had_verified_referrer_then
    FROM referralRequests r
    LEFT JOIN jobs j ON j.id = r.jobId
    LEFT JOIN companies c ON c.name = j.company
    GROUP BY k ORDER BY k`],
  // The August window itself, at day resolution, because "30-31 August" is the claim being explained.
  ["external.august_window", `SELECT DATE(r.createdAt) AS k,
      COUNT(*) AS requests,
      SUM(CASE WHEN r.status IN ('approved','intro_made','closed') THEN 1 ELSE 0 END) AS reached_approval,
      SUM(CASE WHEN r.referrerId IS NOT NULL THEN 1 ELSE 0 END) AS assigned_referrer,
      SUM(CASE WHEN r.coverageVisibleAt IS NOT NULL THEN 1 ELSE 0 END) AS became_visible,
      SUM(CASE WHEN ${VERIFIED_AT_REQUEST} THEN 1 ELSE 0 END) AS company_had_verified_referrer_then
    FROM referralRequests r
    JOIN users u ON u.id = r.jobSeekerId
    LEFT JOIN jobs j ON j.id = r.jobId
    LEFT JOIN companies c ON c.name = j.company
    WHERE ${EXTERNAL} AND r.createdAt >= '2026-08-25 00:00:00' AND r.createdAt < '2026-09-08 00:00:00'
    GROUP BY k ORDER BY k`],
  // Is the queue path alive now? A referrer acting in the last 30 days means the path carries asks; the
  // absence of external activity then is supply, not a broken route.
  ["transitions.recent_by_action", `SELECT action AS k, COUNT(*) AS n,
      COUNT(DISTINCT referralRequestId) AS requests, MAX(createdAt) AS last_at
    FROM referralTransitionEvents WHERE createdAt >= NOW() - INTERVAL 30 DAY
    GROUP BY k ORDER BY n DESC, k`],
  // And the coverage step that has to happen before any referrer can see an ask: when asks last became
  // visible to referrers at all.
  ["coverage.visible_by_month", `SELECT DATE_FORMAT(coverageVisibleAt, '%Y-%m') AS k,
      COUNT(*) AS requests
    FROM referralRequests WHERE coverageVisibleAt IS NOT NULL
    GROUP BY k ORDER BY k`],
];

/** Every group runs on every dispatch. There is no way to ask for one, so nothing selects a statement. */
export const GROUPS = [
  { name: "funnel", statements: FUNNEL },
  { name: "radancy-empty-parse", statements: RADANCY_EMPTY_PARSE },
  { name: "external-window", statements: EXTERNAL_WINDOW },
];

/** The flat list, for the guards that assert what may be sent. */
/**
 * ASK-read-31Dec (31 Dec 2026): two questions that could not be answered from outside the database.
 *
 *   1. The Intuit source row: whether a 26-hour-stale verified source has a recent updatedAt with a
 *      failure on it (the refusal path writing failures without ageing the row out) or an updatedAt as
 *      old as its last read (nothing has selected it at all, which is a defect in the sweep's queue).
 *   2. The referral window around 2026-12-30T20:18:37Z: a person was told "API 500: We could not send
 *      this referral request". If a referralRequests row exists in that window the person was told it
 *      failed while it existed; if none does, the creation rolled back as intended.
 *
 * Counts, statuses and one source row. No account row, no email, no name - the referral read is a
 * count and a status breakdown, never a row per person.
 */
export const GROUPS_READ_31DEC_G = [
  {
    name: "workday.slug_mapping",
    statements: [
      // Does each workday row hang off the company row the slug resolves to? The page answered source null for three
      // tenants whose rows exist, so the mapping is the first thing to rule out.
      ["workday.row_company", `SELECT s.id AS sourceId, s.boardToken AS boardToken, s.companyId AS companyId,
          c.slug AS companySlug, c.name AS companyName, s.status AS status, s.lastFetchedAt AS lastFetchedAt,
          s.lastCount AS lastCount, s.consecutiveRefusals AS consecutiveRefusals
        FROM companyJobSources s LEFT JOIN companies c ON c.id = s.companyId
        WHERE s.provider = 'workday' ORDER BY s.id`],
      // Every companies row whose slug is one of the three, so a duplicate company row shows up rather than hiding.
      ["workday.company_rows", `SELECT c.id AS id, c.slug AS slug, c.name AS name,
          (SELECT COUNT(*) FROM companyJobSources s WHERE s.companyId = c.id) AS sources
        FROM companies c WHERE c.slug IN ('crowdstrike','visa','samsung','expedia','genpact','salesforce','postman')
        ORDER BY c.slug, c.id`],
    ],
  },
];
export const GROUPS_READ_31DEC_F = [
  {
    name: "workday.throttle_detail",
    statements: [
      // The Workday boards and whether a throttle is current or historical: lastAttemptAt/lastCount say what the
      // sweep last got, consecutiveRefusals says whether it is still being turned away.
      ["workday.boards_now", `SELECT s.id AS id, s.boardToken AS boardToken, s.status AS status,
          s.lastFetchedAt AS lastFetchedAt, s.lastAttemptAt AS lastAttemptAt, s.lastCount AS lastCount,
          s.consecutiveRefusals AS consecutiveRefusals, LEFT(COALESCE(s.lastFailure,'(null)'), 60) AS lastFailure
        FROM companyJobSources s WHERE s.provider = 'workday' ORDER BY s.id`],
      // Live catalog count per board: catalogJobs carries sourceId, so the join is on the source row, not the company
      // (the first version joined on j.companyId and failed with "Unknown column 'c.id'").
      ["workday.live_postings", `SELECT s.id AS id, s.boardToken AS boardToken, s.lastCount AS boardReportedTotal,
          (SELECT COUNT(*) FROM catalogJobs j WHERE j.sourceId = s.id AND j.closedAt IS NULL) AS liveInCatalog
        FROM companyJobSources s WHERE s.provider = 'workday' ORDER BY s.id`],
    ],
  },
];
export const GROUPS_READ_31DEC_E = [
  {
    name: "sweep.attempt_record",
    statements: [
      // JOBS-refusal-record (#7472, merged c460f7d52): do the two attempt columns exist on the served schema, and did
      // the sweep write them? lastAttemptAt moves on any answer; consecutiveRefusals counts refusals in a row.
      ["sweep.intuit_attempt", `SELECT s.id AS id, s.status AS status, s.lastFetchedAt AS lastFetchedAt,
          s.updatedAt AS updatedAt, s.lastCount AS lastCount, s.lastAttemptAt AS lastAttemptAt,
          s.consecutiveRefusals AS consecutiveRefusals, LEFT(COALESCE(s.lastFailure,'(null)'), 90) AS lastFailure
        FROM companyJobSources s WHERE s.id = 787`],
      ["sweep.attempts_written", `SELECT COUNT(*) AS boards,
          COALESCE(SUM(s.lastAttemptAt IS NOT NULL), 0) AS withAttempt,
          COALESCE(SUM(s.consecutiveRefusals > 0), 0) AS withRefusals,
          MAX(s.lastAttemptAt) AS newestAttempt
        FROM companyJobSources s WHERE s.status IN ('verified','failing')`],
      ["sweep.attempts_by_provider", `SELECT s.provider AS provider, COUNT(*) AS boards,
          COALESCE(SUM(s.lastAttemptAt IS NOT NULL), 0) AS withAttempt,
          COALESCE(SUM(s.consecutiveRefusals > 0), 0) AS withRefusals
        FROM companyJobSources s WHERE s.status IN ('verified','failing')
        GROUP BY s.provider ORDER BY withRefusals DESC`],
    ],
  },
];
export const GROUPS_READ_31DEC_D = [
  {
    name: "sweep.short_run_shape",
    statements: [
      // A run that processed 324 boards and one that processed 753, by provider: which provider's boards are missing
      // from the short hour. lastFetchedAt only moves when a read publishes, so a provider absent here was not read
      // successfully in that hour at all.
      ["sweep.provider_by_hour", `SELECT CASE
            WHEN s.lastFetchedAt >= '2026-12-31 03:00:25' AND s.lastFetchedAt < '2026-12-31 04:00:25' THEN 'short_0300_324'
            WHEN s.lastFetchedAt >= '2026-12-31 09:00:25' AND s.lastFetchedAt < '2026-12-31 10:00:25' THEN 'healthy_0900_753'
            WHEN s.lastFetchedAt >= '2026-12-30 20:00:28' AND s.lastFetchedAt < '2026-12-30 21:00:28' THEN 'short_2000_315'
            ELSE NULL END AS hourBucket,
          s.provider AS provider, COUNT(*) AS boards
        FROM companyJobSources s
        WHERE s.lastFetchedAt >= '2026-12-30 20:00:28' AND s.lastFetchedAt < '2026-12-31 10:00:25'
          AND (s.lastFetchedAt < '2026-12-30 21:00:28'
            OR (s.lastFetchedAt >= '2026-12-31 03:00:25' AND s.lastFetchedAt < '2026-12-31 04:00:25')
            OR (s.lastFetchedAt >= '2026-12-31 09:00:25' AND s.lastFetchedAt < '2026-12-31 10:00:25'))
        GROUP BY hourBucket, s.provider
        ORDER BY hourBucket, boards DESC`],
      ["sweep.reads_per_hour", `SELECT DATE_FORMAT(s.lastFetchedAt, '%Y-%m-%d %H') AS hourUtc, COUNT(*) AS boardsRead
        FROM companyJobSources s
        WHERE s.lastFetchedAt >= '2026-12-30 00:00:00'
        GROUP BY hourUtc ORDER BY hourUtc`],
    ],
  },
];
export const GROUPS_READ_31DEC_C = [
  {
    name: "sweep.intuit_detail",
    statements: [
      ["sweep.intuit_full", `SELECT s.id AS id, s.provider AS provider, s.boardToken AS boardToken, s.evidenceUrl AS evidenceUrl,
          s.status AS status, s.verifiedAt AS verifiedAt, s.lastFetchedAt AS lastFetchedAt, s.updatedAt AS updatedAt,
          s.lastCount AS lastCount, s.etag AS etag, s.lastFailure AS lastFailure, s.consecutiveNotFound AS consecutiveNotFound
        FROM companyJobSources s WHERE s.id = 787`],
      ["sweep.throttled_boards", `SELECT s.id AS id, s.provider AS provider, s.boardToken AS boardToken, s.status AS status,
          s.lastFetchedAt AS lastFetchedAt, s.updatedAt AS updatedAt, LEFT(COALESCE(s.lastFailure,'(null)'), 120) AS lastFailure
        FROM companyJobSources s
        WHERE s.lastFailure LIKE 'throttled%' OR s.lastFailure LIKE 'refused%'`],
      ["sweep.lane_short_runs", `SELECT r.startedAt AS startedAt, r.processedCount AS processedCount, r.failedCount AS failedCount, r.status AS status
        FROM jobRuns r WHERE r.jobName = 'job-catalog-sync' AND r.startedAt >= '2026-12-30 00:00:00'
        ORDER BY r.processedCount ASC LIMIT 12`],
    ],
  },
];

export const GROUPS_READ_31DEC_B = [
  {
    name: "sweep.refusal_blindspots",
    statements: [
      // The row the refusal record exists for.
      ["sweep.intuit_row_now", `SELECT s.id AS id, s.provider AS provider, s.boardToken AS boardToken,
          s.status AS status, s.lastFetchedAt AS lastFetchedAt, s.updatedAt AS updatedAt,
          s.lastCount AS lastCount, s.consecutiveNotFound AS consecutiveNotFound,
          LEFT(COALESCE(s.lastFailure, '(null)'), 80) AS lastFailure
        FROM companyJobSources s
        WHERE s.boardToken = 'jobs.intuit.com'
        LIMIT 1`],
      // Boards the sweep is responsible for that it has not read in a day, split by whether the row says why.
      // A refused board is the one that shows up here with a null lastFailure: the read was attempted and the
      // host turned us away, and nothing was written, so the row looks exactly like one nobody asked.
      ["sweep.silent_boards", `SELECT s.provider AS provider,
          COUNT(*) AS boards,
          COALESCE(SUM(s.lastFetchedAt IS NULL), 0) AS neverRead,
          COALESCE(SUM(s.lastFetchedAt IS NOT NULL AND s.lastFetchedAt < '2026-12-30 09:30:00'), 0) AS unreadIn24h,
          COALESCE(SUM((s.lastFetchedAt IS NULL OR s.lastFetchedAt < '2026-12-30 09:30:00') AND s.lastFailure IS NULL), 0) AS unreadWithNoFailureRecord
        FROM companyJobSources s
        WHERE s.status IN ('verified','failing')
        GROUP BY s.provider
        ORDER BY unreadWithNoFailureRecord DESC`],
      ["sweep.failure_kinds_24h", `SELECT LEFT(COALESCE(s.lastFailure, '(null)'), 60) AS failurePrefix,
          COUNT(*) AS boards, MAX(s.lastFetchedAt) AS newestFetch
        FROM companyJobSources s
        WHERE s.status IN ('verified','failing')
          AND (s.lastFetchedAt IS NULL OR s.lastFetchedAt < '2026-12-30 09:30:00')
        GROUP BY failurePrefix
        ORDER BY boards DESC
        LIMIT 25`],
      ["sweep.run_errors", `SELECT r.startedAt AS startedAt, r.status AS status, r.processedCount AS processedCount,
          r.failedCount AS failedCount, LEFT(COALESCE(r.error, '(null)'), 120) AS error
        FROM jobRuns r
        WHERE r.jobName = 'job-catalog-sync' AND r.startedAt >= '2026-12-30 00:00:00'
        ORDER BY r.startedAt DESC LIMIT 30`],
    ],
  },
];

export const GROUPS_READ_31DEC = [
  {
    name: "source.intuit",
    statements: [
      ["source.intuit_row", `SELECT s.id, s.status, s.lastFetchedAt, s.updatedAt, s.lastFailure, s.consecutiveNotFound
        FROM companyJobSources s
        WHERE s.boardToken = 'jobs.intuit.com'
        LIMIT 1`],
    ],
  },
  {
    name: "source.queue_position",
    statements: [
      ["queue.intuit_position", `SELECT
          (SELECT COUNT(*) FROM companyJobSources s WHERE s.status IN ('verified','failing')
             AND (s.lastFetchedAt IS NULL OR s.lastFetchedAt < '2026-12-31 05:00:00')) AS dueAtRead,
          (SELECT COUNT(*) FROM companyJobSources s WHERE s.status IN ('verified','failing')
             AND s.lastFetchedAt IS NOT NULL AND s.lastFetchedAt < '2026-12-30 08:00:25') AS aheadOfIntuit,
          (SELECT COUNT(*) FROM companyJobSources s WHERE s.status IN ('verified','failing')
             AND s.lastFetchedAt IS NULL) AS neverFetched,
          (SELECT COUNT(*) FROM companyJobSources s WHERE s.status IN ('verified','failing')
             AND s.lastFetchedAt >= '2026-12-30 08:00:25') AS atOrAfterIntuit`],
    ],
  },
  {
    name: "ask.window_class",
    statements: [
      ["ask.window_class", `SELECT r.id AS requestId, r.status AS status,
          (r.coverageVisibleAt IS NOT NULL) AS coverageVisible,
          CASE
            WHEN u.email IS NULL OR u.email = '' THEN 'no-email'
            WHEN SUBSTRING_INDEX(u.email, '@', -1) = 'reviewer.skipwait.me' THEN 'reviewer-identity'
            WHEN SUBSTRING_INDEX(u.email, '@', -1) = 'skipwait.me' THEN 'our-domain'
            ELSE 'external'
          END AS seekerClass,
          u.loginMethod AS loginMethod
        FROM referralRequests r LEFT JOIN users u ON u.id = r.jobSeekerId
        WHERE r.createdAt BETWEEN '2026-12-30 20:17:00' AND '2026-12-30 20:20:00'`],
    ],
  },
  {
    name: "sweep.firing",
    statements: [
      ["sweep.runs", `SELECT r.jobName AS jobName, r.status AS status, r.startedAt AS startedAt,
          r.finishedAt AS finishedAt, r.processedCount AS processedCount, r.failedCount AS failedCount
        FROM jobRuns r
        WHERE r.jobName IN ('job-catalog-sync','jobs-freshness-watchdog')
        ORDER BY r.startedAt DESC LIMIT 24`],
      ["sweep.count_today", `SELECT r.jobName AS jobName, COUNT(*) AS runCount,
          MIN(r.startedAt) AS firstRun, MAX(r.startedAt) AS lastRun,
          COALESCE(SUM(r.status = 'succeeded'), 0) AS succeeded,
          COALESCE(SUM(r.status = 'failed'), 0) AS failedRuns
        FROM jobRuns r
        WHERE r.jobName IN ('job-catalog-sync','jobs-freshness-watchdog')
          AND r.startedAt >= '2026-12-30 00:00:00'
        GROUP BY r.jobName`],
      ["withdraw.activity", `SELECT l.action AS action, COUNT(*) AS rowCount,
          COUNT(DISTINCT l.actorUserId) AS actors
        FROM operationalActivityLogs l
        WHERE l.action LIKE 'referral_request.%'
        GROUP BY l.action ORDER BY rowCount DESC`],
    ],
  },
  {
    name: "workday.tenant_rows",
    statements: [
      ["workday.companies", `SELECT c.slug AS slug, c.id AS companyId
        FROM companies c
        WHERE c.slug IN ('barclays','browserstack','nvidia','crowdstrike','visa','samsung')
        ORDER BY c.slug`],
      ["workday.sources", `SELECT c.slug AS slug, s.id AS sourceId, s.provider AS provider,
          s.boardToken AS boardToken, s.status AS status, s.lastFetchedAt AS lastFetchedAt, s.lastCount AS lastCount
        FROM companies c LEFT JOIN companyJobSources s ON s.companyId = c.id
        WHERE c.slug IN ('barclays','browserstack','nvidia','crowdstrike','visa','samsung')
        ORDER BY c.slug`],
      ["workday.all_rows", `SELECT s.id AS sourceId, s.boardToken AS boardToken, s.status AS status,
          s.lastFetchedAt AS lastFetchedAt, s.lastCount AS lastCount
        FROM companyJobSources s WHERE s.provider = 'workday' ORDER BY s.lastFetchedAt DESC`],
    ],
  },
  {
    name: "referrals.funnel",
    statements: [
      ["referrals.by_status", `SELECT r.status AS status, COUNT(*) AS rowCount,
          COALESCE(SUM(r.coverageVisibleAt IS NOT NULL), 0) AS coverageVisible,
          COUNT(DISTINCT r.jobSeekerId) AS seekers
        FROM referralRequests r GROUP BY r.status ORDER BY rowCount DESC`],
      ["referrals.withdrawn", `SELECT COUNT(*) AS withdrawnTotal,
          COALESCE(SUM(r.coverageVisibleAt IS NOT NULL), 0) AS withdrawnVisible,
          COALESCE(SUM(r.waitingForCoverage), 0) AS withdrawnWaiting,
          COALESCE(SUM(TIMESTAMPDIFF(SECOND, r.createdAt, r.updatedAt) <= 300), 0) AS withdrawnWithin5min,
          COALESCE(SUM(TIMESTAMPDIFF(SECOND, r.createdAt, r.updatedAt) <= 300 AND r.coverageVisibleAt IS NOT NULL), 0) AS within5minVisible
        FROM referralRequests r WHERE r.status = 'withdrawn'`],
      ["referrals.people", `SELECT COUNT(*) AS allRequests,
          COUNT(DISTINCT r.jobSeekerId) AS distinctSeekers,
          COUNT(DISTINCT r.referrerId) AS distinctReferrers,
          (SELECT COUNT(*) FROM users u) AS userRows
        FROM referralRequests r`],
      ["referrals.by_day", `SELECT DATE(r.createdAt) AS day, COUNT(*) AS rowCount,
          COALESCE(SUM(r.status = 'withdrawn'), 0) AS withdrawnRows
        FROM referralRequests r GROUP BY DATE(r.createdAt) ORDER BY day DESC LIMIT 20`],
    ],
  },
  {
    name: "source.intuit_provider",
    statements: [
      ["queue.intuit_provider", `SELECT s.provider AS provider, s.lastCount AS lastCount,
          (s.etag IS NOT NULL) AS hasEtag, (s.evidenceUrl IS NOT NULL) AS hasEvidence
        FROM companyJobSources s WHERE s.id = 787`],
      ["queue.provider_counts", `SELECT
          (SELECT COUNT(*) FROM companyJobSources s WHERE s.provider = 'careers_page') AS careersPageRows,
          (SELECT COUNT(*) FROM companyJobSources s WHERE s.provider = 'careers_page' AND s.lastFetchedAt >= '2026-12-30 08:00:25') AS careersPageSinceIntuit,
          (SELECT COUNT(*) FROM companyJobSources s WHERE s.provider = 'workday') AS workdayRows,
          (SELECT COUNT(*) FROM companyJobSources s WHERE s.provider = 'workday' AND s.lastFetchedAt >= '2026-12-30 08:00:25') AS workdaySinceIntuit`],
    ],
  },
  {
    name: "ask.window_2026_12_30T2018Z",
    statements: [
      ["ask.referrals_created", `SELECT COUNT(*) AS rowsInWindow,
          COALESCE(SUM(r.createdAt BETWEEN '2026-12-30 20:18:30' AND '2026-12-30 20:18:45'), 0) AS rowsWithin15s,
          MIN(r.createdAt) AS earliest,
          MAX(r.createdAt) AS latest,
          COALESCE(SUM(r.status = 'pending'), 0) AS pendingRows
        FROM referralRequests r
        WHERE r.createdAt BETWEEN '2026-12-30 20:17:00' AND '2026-12-30 20:20:00'`],
      ["ask.referral_status", `SELECT r.status AS status,
          COUNT(*) AS rowCount,
          COALESCE(SUM(r.coverageVisibleAt IS NOT NULL), 0) AS coverageVisible,
          COALESCE(SUM(r.waitingForCoverage), 0) AS waitingForCoverage
        FROM referralRequests r
        WHERE r.createdAt BETWEEN '2026-12-30 20:17:00' AND '2026-12-30 20:20:00'
        GROUP BY r.status`],
      ["ask.activity_created", `SELECT COUNT(*) AS activityRows,
          COALESCE(SUM(l.metadata LIKE '%c7168ccf-282a-4a24-a5d3-436b86d74cc6%'), 0) AS rowsNamingSession,
          COALESCE(SUM(l.action LIKE '%referral%'), 0) AS referralActions
        FROM operationalActivityLogs l
        WHERE l.createdAt BETWEEN '2026-12-30 20:17:00' AND '2026-12-30 20:20:00'`],
    ],
  },
];

export const STATEMENTS = GROUPS.flatMap(group => group.statements);

export function assertReadOnly(sql) {
  const head = sql.trim().slice(0, 12).toUpperCase();
  if (!head.startsWith("SELECT") && !head.startsWith("WITH")) {
    throw new Error("funnelRead: refusing a statement that is not a SELECT");
  }
}

function line(key, value) {
  console.log(`${key} ${value}`);
}

/**
 * Where to connect. Either a whole DATABASE_URL, or the pieces the repo already keeps for its own DB
 * workflows (a repository variable for host/user/name/port and a secret for the password). The
 * password is never printed and never becomes SQL.
 */
export function connectionOptions(env = process.env) {
  if (env.DATABASE_URL) {
    // Parsed here rather than handed to the driver as a string, so the SSL rule is explicit: Azure
    // MySQL forces TLS, and a URL parameter is not something this file will trust to set it.
    const parsed = new URL(env.DATABASE_URL);
    return {
      host: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : 3306,
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.replace(/^\//, "") || undefined,
      ssl: /\.azure\.com$/.test(parsed.hostname) ? { rejectUnauthorized: true } : undefined,
      multipleStatements: false,
      connectTimeout: 10000,
    };
  }
  const { DB_HOST: host, DB_USER: user, DB_PASSWORD: password, DB_NAME: database, DB_PORT: port } = env;
  if (!host || !user || !password) {
    throw new Error("funnelRead: set DATABASE_URL, or DB_HOST, DB_USER and DB_PASSWORD");
  }
  return {
    host,
    port: Number(port || 3306),
    user,
    password,
    database: database || undefined,
    ssl: /\.azure\.com$/.test(host) ? { rejectUnauthorized: true } : undefined,
    multipleStatements: false,
    connectTimeout: 10000,
  };
}

export async function main() {
  // Imported here, not at the top, so the statement list can be read and tested without a driver.
  const { default: mysql } = await import("mysql2/promise");
  const connection = await mysql.createConnection(connectionOptions());
  try {
    // Read-only at the server, not by promise: any write inside this transaction is refused.
    await connection.query("START TRANSACTION READ ONLY");
    const [meta] = await connection.query("SELECT DATABASE() AS db, NOW() AS now, VERSION() AS version, @@hostname AS host");
    console.log("== funnel-read ==");
    line("run.host", meta[0].host);
    line("run.database", meta[0].db);
    line("run.at", new Date(meta[0].now).toISOString());
    line("run.window.days", WINDOW_DAYS);
    line("run.readonly", "true");
    line("run.domain_floor", DOMAIN_FLOOR);

    // Schema guard: a rename must fail loudly here rather than print a quiet zero.
    const [columns] = await connection.query(
      `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${Object.keys(REQUIRED_COLUMNS).map(() => "?").join(",")})`,
      Object.keys(REQUIRED_COLUMNS),
    );
    // Compared case-insensitively: information_schema returns table names lowercased on this server,
    // and a case-sensitive compare reported five of six tables "missing" on the first run while the
    // statements against them ran fine. A guard that cries wolf is a guard nobody reads.
    const have = new Set(columns.map(row => `${String(row.t).toLowerCase()}.${String(row.c).toLowerCase()}`));
    for (const [table, wanted] of Object.entries(REQUIRED_COLUMNS)) {
      const missing = wanted.filter(column => !have.has(`${table.toLowerCase()}.${column.toLowerCase()}`));
      line(`schema.${table}`, missing.length ? `missing:${missing.join(",")}` : "ok");
    }

    for (const group of [...GROUPS, ...GROUPS_READ_31DEC, ...GROUPS_READ_31DEC_B, ...GROUPS_READ_31DEC_C, ...GROUPS_READ_31DEC_D, ...GROUPS_READ_31DEC_E, ...GROUPS_READ_31DEC_F, ...GROUPS_READ_31DEC_G]) {
      console.log(`== group ${group.name} ==`);
      for (const [label, sql] of group.statements) {
      assertReadOnly(sql);
      const [rows] = await connection.query(sql);
      if (!rows.length) {
        line(label, "(no rows)");
        continue;
      }
      const scalar = rows.length === 1 && !("k" in rows[0]);
      if (scalar) {
        for (const [key, value] of Object.entries(rows[0])) {
          line(`${label}.${key}`, value === null ? "(null)" : value);
        }
        continue;
      }
      for (const row of rows) {
        const { k, ...rest } = row;
        const label2 = label === "requests.external_domains" && Number(rest.n) < DOMAIN_FLOOR ? "(below floor)" : k;
        const values = Object.entries(rest).map(([key, value]) => `${key}=${value === null ? "(null)" : value}`).join(" ");
        line(`${label}.${label2}`, values);
      }
      }
    }

    await connection.query("ROLLBACK");
  } finally {
    await connection.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`funnelRead: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
