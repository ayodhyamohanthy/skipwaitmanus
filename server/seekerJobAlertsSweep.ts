// ALERTS-backend (D-060, D-455, D-475): hourly seeker digest sweep.
//
// One combined email per canonical person per UTC calendar day (at most), carrying:
//   (a) watched companies where a verified insider became reachable since the watcher's
//       `notifiedAt` (the seeker's own verified employer domains across all aliases are
//       excluded, D-414/D-415), and
//   (b) up to MAX_DIGEST_JOB_ITEMS newly indexed open catalog jobs (`id > lastMatchedJobId`)
//       matching each unpaused saved job search.
// Zero real items means zero emails and zero receipts. The unique (canonicalPersonId, utcDay)
// receipt is the durable daily cap and lease: a live lease skips, a definite refusal becomes
// `failed` for a later retry, and an expired lease is an uncertain prior send that is closed
// conservatively (never resent on the same UTC day). Inert while ALERTS_DIGEST_ENABLED is false.
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNotNull, isNull } from "drizzle-orm";
import {
  catalogJobs, canonicalPeople, companies, companyDomains, companyJobSources, operationalActivityLogs, profiles,
  seekerAlertDigestReceipts, seekerAlerts, seekerJobAlerts, users,
} from "../drizzle/schema";
import {
  ALERTS_DIGEST_ENABLED, MAX_DIGEST_JOB_ITEMS, SEEKER_ALERT_UNSUBSCRIBE_PATH,
  digestUtcDay, seekerAlertUnsubscribeHeaders, signSeekerAlertUnsubscribeToken,
} from "../shared/seekerJobAlerts";
import { companyReferralDemandJoinedLine } from "../shared/companyReferralDemand";
import { rankJobTitleWithSynonyms } from "../shared/jobTitleTerms";
import { isReferrerReverifyCurrent } from "../shared/reverify";
import { configuredPublicOrigin } from "./_core/authPostGuard";
import {
  createAlertChannelDelivery, type AlertChannelDeliveryDeps,
} from "./alertChannelsDelivery";
import {
  companyReferralDemandJoinPersonIds, companyReferralDemandNotifiedRow, readCompanyReferralDemandJoinNotices,
  type CompanyReferralDemandJoinNotice,
} from "./companyReferralDemandJoin";
import { getDb } from "./db";
import { isDuplicateKeyError } from "./dbErrors";
import { sendTransactionalEmail, type TransactionalEmailResult } from "./emailDelivery";
import { loadJobPlaceResolver } from "./jobPlaces";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

export const DIGEST_LEASE_MS = 15 * 60_000;
export const MAX_DIGEST_PERSONS_PER_RUN = 200;
export const MAX_JOB_CANDIDATES_PER_ALERT = 200;
const DEFAULT_ORIGIN = "https://skipwait.me";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type DigestCompanyItem = { watchId: number; companyName: string; companyUrl: string };
export type DigestDemandItem = { companySlug: string; companyName: string; url: string };
export type DigestJobItem = {
  jobId: number; alertIds: readonly number[]; title: string; companyName: string;
  locationLine: string; url: string;
};
export type DigestEmailMessage = { subject: string; text: string; html: string };
export type DigestEmailInput = DigestEmailMessage & {
  to: string;
  headers: Readonly<Record<string, string>>;
};
export type PlaceMatcherFactory = (location: string) => Promise<(locations: readonly string[], workMode?: string) => boolean>;

export type ChannelDigestDeliveryInput = {
  db: Db;
  canonicalPersonId: number;
  utcDay: string;
  companyItems: readonly DigestCompanyItem[];
  jobItems: readonly DigestJobItem[];
  nowMs: number;
};

export type SeekerAlertsDigestDeps = {
  enabled?: () => boolean;
  now?: () => number;
  getDb?: typeof getDb;
  newLeaseOwner?: () => string;
  sendEmail?: (input: DigestEmailInput) => Promise<TransactionalEmailResult>;
  secret?: () => string;
  origin?: () => string;
  placeMatcher?: PlaceMatcherFactory;
  /** ALERTS-channels (D-571): best-effort non-email delivery after a successful email step. */
  deliverChannel?: (input: ChannelDigestDeliveryInput) => Promise<unknown>;
  channelDeliveryDeps?: AlertChannelDeliveryDeps;
  /** KEYWORD-demand-join-email (D-1700000): the saved-wish reader; a failure leaves the rest of the digest working. */
  readDemandJoins?: (db: Db, nowMs?: number) => Promise<readonly CompanyReferralDemandJoinNotice[]>;
};

type AlertCandidate = {
  id: number;
  query: string;
  location: string | null;
  workMode: "remote" | "hybrid" | "onsite" | null;
  companySlug: string | null;
  lastMatchedJobId: number;
};

type WatchCandidate = { id: number; companyDomain: string; notifiedAt: Date | string | null };

export type DigestCandidate = {
  canonicalPersonId: number;
  accountIds: readonly number[];
  email: string;
  alerts: readonly AlertCandidate[];
  watches: readonly WatchCandidate[];
  /** The person has digest rows (saved searches or watches) and every one is paused: an unsubscribe-all opt-out. */
  pausedDigestOptOut: boolean;
};

type JobRow = {
  id: number;
  title: string;
  companyName: string;
  companySlug: string;
  locations: string | string[] | null;
  workMode: string | null;
};

const WORK_MODE_LABEL: Readonly<Record<string, string>> = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" };
const DEFAULT_LOCATION = "Location not stated";

const normalizeDomain = (value: string | null | undefined): string | null => {
  if (typeof value !== "string") return null;
  const domain = value.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0]?.replace(/\.$/, "");
  if (!domain || !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(domain)) return null;
  return domain;
};

/** D-414/D-415 own-employer guard: equal domains, or one is a subdomain of the other. */
export function domainsOverlap(left: readonly string[], right: readonly string[]): boolean {
  return left.some(a => right.some(b => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)));
}

function parseLocations(raw: string | string[] | null): string[] {
  if (Array.isArray(raw)) return raw.filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string" && value.trim().length > 0) : [];
  } catch {
    return [];
  }
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Builds the plain-text and HTML digest with every dynamic value escaped in HTML. */
export function buildDigestEmailMessage(input: {
  companyItems: readonly Pick<DigestCompanyItem, "companyName" | "companyUrl">[];
  jobItems: readonly Pick<DigestJobItem, "title" | "companyName" | "locationLine" | "url">[];
  demandItems?: readonly Pick<DigestDemandItem, "companyName" | "url">[];
  unsubscribeUrl: string;
  radarUrl?: string;
}): DigestEmailMessage {
  const jobs = input.jobItems.length;
  const companies = input.companyItems.length;
  const demandItems = input.demandItems ?? [];
  const demands = demandItems.length;
  const subject = demands === 0
    ? jobs > 0 && companies > 0
      ? `${plural(jobs, "new job match", "new job matches")} and ${plural(companies, "watched company", "watched companies")} with a verified insider`
      : jobs > 0
        ? `${plural(jobs, "new job match", "new job matches")} on SkipWait`
        : companies === 1
          ? "A verified insider joined a company you watch"
          : `${companies} companies you watch now have a verified insider`
    : companies === 0 && jobs === 0
      ? demands === 1
        ? "A verified insider joined a company you asked about"
        : `${demands} companies you asked about now have a verified insider`
      : companies === 0
        ? `${plural(jobs, "new job match", "new job matches")} and ${demands === 1 ? "a company you asked about" : `${demands} companies you asked about`} with a verified insider`
        : jobs === 0
          ? `${plural(companies, "watched company", "watched companies")} and ${plural(demands, "company you asked about", "companies you asked about")} with a verified insider`
          : `${plural(jobs, "new job match", "new job matches")}, ${plural(companies, "watched company", "watched companies")} and ${plural(demands, "company you asked about", "companies you asked about")} with a verified insider`;

  const textLines: string[] = [];
  if (demands > 0) {
    textLines.push("You asked us to tell you when a verified employee joins:");
    for (const item of demandItems) {
      textLines.push(`- ${companyReferralDemandJoinedLine(item.companyName)}`, `  ${item.url}`);
    }
    textLines.push("");
  }
  if (companies > 0) {
    textLines.push("New at companies you watch:");
    for (const item of input.companyItems) {
      textLines.push(`- ${item.companyName}: a verified insider can now review referral requests.`, `  ${item.companyUrl}`);
    }
    textLines.push("");
  }
  if (jobs > 0) {
    textLines.push("New jobs matching your saved searches:");
    for (const item of input.jobItems) {
      textLines.push(`- ${item.title} — ${item.companyName} · ${item.locationLine}`, `  ${item.url}`);
    }
    textLines.push("");
  }
  if (input.radarUrl) textLines.push(`Your radar: ${input.radarUrl}`, "");
  textLines.push("You get at most one digest email a day, and only when something new matches.", `Turn off these alerts: ${input.unsubscribeUrl}`);
  const text = textLines.join("\n");

  const htmlParts: string[] = [];
  if (demands > 0) {
    htmlParts.push("<h2 style=\"margin:24px 0 8px;font-size:16px\">You asked us to tell you when a verified employee joins</h2><ul style=\"margin:0;padding-left:20px;line-height:1.5\">");
    for (const item of demandItems) {
      htmlParts.push(`<li style="margin:0 0 8px">${escapeHtml(companyReferralDemandJoinedLine(item.companyName))} <a href="${escapeHtml(item.url)}" style="color:#0a0a0a">View company</a></li>`);
    }
    htmlParts.push("</ul>");
  }
  if (companies > 0) {
    htmlParts.push("<h2 style=\"margin:24px 0 8px;font-size:16px\">New at companies you watch</h2><ul style=\"margin:0;padding-left:20px;line-height:1.5\">");
    for (const item of input.companyItems) {
      htmlParts.push(`<li style="margin:0 0 8px"><strong>${escapeHtml(item.companyName)}</strong>: a verified insider can now review referral requests. <a href="${escapeHtml(item.companyUrl)}" style="color:#0a0a0a">View company</a></li>`);
    }
    htmlParts.push("</ul>");
  }
  if (jobs > 0) {
    htmlParts.push("<h2 style=\"margin:24px 0 8px;font-size:16px\">New jobs matching your saved searches</h2><ul style=\"margin:0;padding-left:20px;line-height:1.5\">");
    for (const item of input.jobItems) {
      htmlParts.push(`<li style="margin:0 0 8px"><a href="${escapeHtml(item.url)}" style="color:#0a0a0a"><strong>${escapeHtml(item.title)}</strong></a> — ${escapeHtml(item.companyName)} · ${escapeHtml(item.locationLine)}</li>`);
    }
    htmlParts.push("</ul>");
  }
  if (input.radarUrl) htmlParts.push(`<p style="margin:24px 0 0;font-size:13px;line-height:1.5"><a href="${escapeHtml(input.radarUrl)}" style="color:#0a0a0a">Open your radar</a></p>`);
  htmlParts.push(`<p style="margin:${input.radarUrl ? "8px" : "24px"} 0 0;font-size:13px;line-height:1.5;color:#3f3f46">You get at most one digest email a day, and only when something new matches. <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#0a0a0a">Turn off these alerts</a>.</p>`);
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px;font-family:Arial,'Helvetica Neue',sans-serif;color:#0a0a0a;background:#ffffff"><main style="max-width:560px;margin:0 auto">${htmlParts.join("")}</main></body></html>`;

  return { subject, text, html };
}

function pickEmail(normalizedVerifiedEmail: string | null, accounts: ReadonlyArray<{ email: string | null }>): string | null {
  const canonical = typeof normalizedVerifiedEmail === "string" ? normalizedVerifiedEmail.trim() : "";
  if (canonical && canonical.includes("@")) return canonical;
  for (const account of accounts) {
    const email = typeof account.email === "string" ? account.email.trim() : "";
    if (email && email.includes("@")) return email;
  }
  return null;
}

/** Candidate persons with unpaused alerts or company watches, excluding receipts already closed/live for today. */
async function listCandidatePersonIds(db: Db, utcDay: string, nowMs: number, limit: number, extraPersonIds: readonly number[] = []): Promise<number[]> {
  const jobRows = await db.select({ canonicalPersonId: seekerJobAlerts.canonicalPersonId }).from(seekerJobAlerts)
    .where(eq(seekerJobAlerts.paused, false));
  const watchRows = await db.select({ userId: seekerAlerts.userId }).from(seekerAlerts)
    .where(eq(seekerAlerts.paused, false));
  const personIds = new Set<number>();
  for (const id of extraPersonIds) if (Number.isSafeInteger(id) && id > 0) personIds.add(id);
  for (const row of jobRows) if (Number.isSafeInteger(row.canonicalPersonId) && row.canonicalPersonId > 0) personIds.add(row.canonicalPersonId);
  const watchUserIds = Array.from(new Set(watchRows.map(row => row.userId).filter(id => Number.isSafeInteger(id) && id > 0)));
  if (watchUserIds.length > 0) {
    const owners = await db.select({ id: users.id, canonicalPersonId: users.canonicalPersonId }).from(users)
      .where(inArray(users.id, watchUserIds));
    for (const owner of owners) {
      if (owner.canonicalPersonId !== null && Number.isSafeInteger(owner.canonicalPersonId) && owner.canonicalPersonId > 0) {
        personIds.add(owner.canonicalPersonId);
      }
    }
  }
  const receipts = await db.select({
    canonicalPersonId: seekerAlertDigestReceipts.canonicalPersonId,
    status: seekerAlertDigestReceipts.status,
    leaseExpiresAt: seekerAlertDigestReceipts.leaseExpiresAt,
  }).from(seekerAlertDigestReceipts).where(eq(seekerAlertDigestReceipts.utcDay, utcDay));
  for (const receipt of receipts) {
    if (receipt.status === "sent") { personIds.delete(receipt.canonicalPersonId); continue; }
    if (receipt.status === "leased") {
      const expiresAt = receipt.leaseExpiresAt ? new Date(receipt.leaseExpiresAt).getTime() : Number.NaN;
      if (Number.isFinite(expiresAt) && expiresAt > nowMs) personIds.delete(receipt.canonicalPersonId);
    }
  }
  return Array.from(personIds).sort((a, b) => a - b).slice(0, limit);
}

async function loadCandidate(db: Db, personId: number): Promise<DigestCandidate | null> {
  const [person] = await db.select({
    id: canonicalPeople.id, normalizedVerifiedEmail: canonicalPeople.normalizedVerifiedEmail,
    suspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason,
  }).from(canonicalPeople).where(eq(canonicalPeople.id, personId)).limit(1);
  if (!person || person.suspended || person.reviewReason) return null;
  const accountRows = await db.select({ id: users.id, email: users.email, suspended: users.suspended })
    .from(users).where(eq(users.canonicalPersonId, personId));
  const activeAccounts = accountRows
    .filter(row => !row.suspended && Number.isSafeInteger(row.id) && row.id > 0)
    .sort((a, b) => a.id - b.id);
  const email = pickEmail(person.normalizedVerifiedEmail ?? null, activeAccounts);
  if (!email) return null;
  const accountIds = activeAccounts.map(row => row.id);
  const alertRows = await db.select({
    id: seekerJobAlerts.id, query: seekerJobAlerts.query, location: seekerJobAlerts.location,
    workMode: seekerJobAlerts.workMode, companySlug: seekerJobAlerts.companySlug,
    lastMatchedJobId: seekerJobAlerts.lastMatchedJobId, paused: seekerJobAlerts.paused,
  }).from(seekerJobAlerts).where(eq(seekerJobAlerts.canonicalPersonId, personId));
  const alerts = alertRows.filter(row => !row.paused);
  const watchRows = await db.select({
    id: seekerAlerts.id, companyDomain: seekerAlerts.companyDomain,
    notifiedAt: seekerAlerts.notifiedAt, paused: seekerAlerts.paused,
  }).from(seekerAlerts).where(inArray(seekerAlerts.userId, accountIds));
  const watches = watchRows.filter(row => !row.paused);
  const pausedDigestOptOut = alertRows.length + watchRows.length > 0 && alerts.length === 0 && watches.length === 0;
  return { canonicalPersonId: personId, accountIds, email, alerts, watches, pausedDigestOptOut };
}

async function ownVerifiedDomains(db: Db, accountIds: readonly number[]): Promise<string[]> {
  if (accountIds.length === 0) return [];
  const rows = await db.select({ domain: profiles.workEmailDomain }).from(profiles)
    .where(and(inArray(profiles.userId, [...accountIds]), isNotNull(profiles.workEmailVerifiedAt)));
  return Array.from(new Set(rows.map(row => normalizeDomain(row.domain)).filter((value): value is string => value !== null)));
}

async function companyArrivalItems(
  db: Db, candidate: DigestCandidate, origin: string, nowMs: number,
): Promise<DigestCompanyItem[]> {
  if (candidate.watches.length === 0) return [];
  const ownDomains = await ownVerifiedDomains(db, candidate.accountIds);
  const items: DigestCompanyItem[] = [];
  for (const watch of candidate.watches) {
    const domain = normalizeDomain(watch.companyDomain);
    if (!domain) continue;
    const [companyRow] = await db.select({
      companyId: companyDomains.companyId, name: companies.name, slug: companies.slug,
    }).from(companyDomains).innerJoin(companies, eq(companies.id, companyDomains.companyId))
      .where(and(eq(companyDomains.domain, domain), eq(companies.status, "listed"))).limit(1);
    let familyDomains: string[] = [domain];
    let companyName = domain;
    let companySlug: string | null = null;
    if (companyRow) {
      companyName = companyRow.name;
      companySlug = companyRow.slug;
      const siblings = await db.select({ domain: companyDomains.domain }).from(companyDomains)
        .where(eq(companyDomains.companyId, companyRow.companyId));
      familyDomains = Array.from(new Set([domain, ...siblings.map(row => normalizeDomain(row.domain)).filter((value): value is string => value !== null)]));
    }
    if (domainsOverlap(familyDomains, ownDomains)) continue;
    const referrerRows = await db.select({
      userId: profiles.userId, verifiedAt: profiles.workEmailVerifiedAt, bouncedAt: profiles.workEmailBouncedAt,
      userSuspended: users.suspended, personSuspended: canonicalPeople.suspended, reviewReason: canonicalPeople.reviewReason,
    }).from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
      .where(and(
        eq(profiles.accountType, "referrer"), eq(profiles.paused, false),
        isNotNull(profiles.workEmailVerifiedAt), inArray(profiles.workEmailDomain, familyDomains),
      ));
    const notifiedAtMs = watch.notifiedAt ? new Date(watch.notifiedAt).getTime() : Number.NEGATIVE_INFINITY;
    const reachable = referrerRows.some(row => {
      if (!row.verifiedAt) return false;
      if (row.userSuspended || row.personSuspended || row.reviewReason) return false;
      const verifiedAtMs = new Date(row.verifiedAt).getTime();
      if (!Number.isFinite(verifiedAtMs) || verifiedAtMs <= notifiedAtMs) return false;
      return isReferrerReverifyCurrent(row.verifiedAt, nowMs, row.bouncedAt);
    });
    if (!reachable) continue;
    const companyUrl = companySlug ? `${origin}/explore/${encodeURIComponent(companySlug)}` : `${origin}/jobs?q=${encodeURIComponent(companyName)}`;
    items.push({ watchId: watch.id, companyName, companyUrl });
  }
  return items;
}

async function jobDigestItems(
  db: Db, candidate: DigestCandidate, origin: string, matcherFor: PlaceMatcherFactory,
): Promise<DigestJobItem[]> {
  const byJob = new Map<number, { job: JobRow; alertIds: Set<number> }>();
  const matchers = new Map<string, (locations: readonly string[], workMode?: string) => boolean>();
  for (const alert of candidate.alerts) {
    const rows = await db.select({
      id: catalogJobs.id, title: catalogJobs.title, companyName: companies.name, companySlug: companies.slug,
      locations: catalogJobs.locations, workMode: catalogJobs.workMode,
    }).from(catalogJobs)
      .innerJoin(companies, eq(companies.id, catalogJobs.companyId))
      .innerJoin(companyJobSources, eq(companyJobSources.id, catalogJobs.sourceId))
      .where(and(
        gt(catalogJobs.id, alert.lastMatchedJobId),
        isNull(catalogJobs.closedAt),
        eq(companyJobSources.status, "verified"),
        eq(companies.status, "listed"),
        alert.workMode ? eq(catalogJobs.workMode, alert.workMode) : undefined,
        alert.companySlug ? eq(companies.slug, alert.companySlug) : undefined,
      ))
      .orderBy(asc(catalogJobs.id))
      .limit(MAX_JOB_CANDIDATES_PER_ALERT);
    let matcher: ((locations: readonly string[], workMode?: string) => boolean) | undefined;
    if (alert.location) {
      const key = alert.location.trim().toLowerCase();
      matcher = matchers.get(key);
      if (!matcher) {
        matcher = await matcherFor(alert.location);
        matchers.set(key, matcher);
      }
    }
    for (const row of rows) {
      if (rankJobTitleWithSynonyms(row.title, [], alert.query, row.companyName) === undefined) continue;
      const locations = parseLocations(row.locations);
      if (matcher && !matcher(locations, row.workMode ?? undefined)) continue;
      const group = byJob.get(row.id) ?? { job: row, alertIds: new Set<number>() };
      group.alertIds.add(alert.id);
      byJob.set(row.id, group);
    }
  }
  const included = Array.from(byJob.values()).sort((left, right) => left.job.id - right.job.id).slice(0, MAX_DIGEST_JOB_ITEMS);
  const items: DigestJobItem[] = [];
  for (const entry of included) {
    const locations = parseLocations(entry.job.locations);
    const locationLine = [locations.join(" · ") || DEFAULT_LOCATION, WORK_MODE_LABEL[entry.job.workMode ?? ""] ?? null]
      .filter((value): value is string => Boolean(value)).join(" · ");
    items.push({
      jobId: entry.job.id, alertIds: Array.from(entry.alertIds), title: entry.job.title,
      companyName: entry.job.companyName, locationLine, url: `${origin}/jobs?job=${entry.job.id}`,
    });
  }
  return items;
}

function demandItemsFor(notices: readonly CompanyReferralDemandJoinNotice[], origin: string): DigestDemandItem[] {
  const seen = new Set<string>();
  const items: DigestDemandItem[] = [];
  for (const notice of notices) {
    if (seen.has(notice.companySlug)) continue;
    seen.add(notice.companySlug);
    items.push({
      companySlug: notice.companySlug,
      companyName: notice.companyName,
      url: `${origin}/explore/${encodeURIComponent(notice.companySlug)}`,
    });
  }
  return items.sort((left, right) => left.companySlug.localeCompare(right.companySlug));
}

type ClaimOutcome = "claimed" | "skip_sent" | "skip_leased" | "recovered_uncertain";

async function claimReceipt(db: Db, input: {
  canonicalPersonId: number; utcDay: string; itemCount: number; leaseOwner: string; nowMs: number;
}): Promise<ClaimOutcome> {
  const now = new Date(input.nowMs);
  const leaseExpiresAt = new Date(input.nowMs + DIGEST_LEASE_MS);
  const attempt = async (): Promise<ClaimOutcome> => db.transaction(async tx => {
    const existing = await tx.select({
      id: seekerAlertDigestReceipts.id, status: seekerAlertDigestReceipts.status,
      leaseExpiresAt: seekerAlertDigestReceipts.leaseExpiresAt,
    }).from(seekerAlertDigestReceipts)
      .where(and(
        eq(seekerAlertDigestReceipts.canonicalPersonId, input.canonicalPersonId),
        eq(seekerAlertDigestReceipts.utcDay, input.utcDay),
      )).limit(1).for("update");
    const row = existing[0];
    if (!row) {
      await tx.insert(seekerAlertDigestReceipts).values({
        canonicalPersonId: input.canonicalPersonId, utcDay: input.utcDay, itemCount: input.itemCount,
        status: "leased", leaseOwner: input.leaseOwner, leaseExpiresAt, createdAt: now,
      });
      return "claimed";
    }
    if (row.status === "sent") return "skip_sent";
    if (row.status === "leased") {
      const expiresAtMs = row.leaseExpiresAt ? new Date(row.leaseExpiresAt).getTime() : Number.NaN;
      if (Number.isFinite(expiresAtMs) && expiresAtMs > input.nowMs) return "skip_leased";
      // An expired lease is an uncertain prior send: close it without another email this UTC day.
      await tx.update(seekerAlertDigestReceipts).set({ status: "sent", leaseOwner: null, leaseExpiresAt: null })
        .where(eq(seekerAlertDigestReceipts.id, row.id));
      return "recovered_uncertain";
    }
    await tx.update(seekerAlertDigestReceipts).set({
      status: "leased", leaseOwner: input.leaseOwner, leaseExpiresAt, itemCount: input.itemCount,
    }).where(eq(seekerAlertDigestReceipts.id, row.id));
    return "claimed";
  });
  try {
    return await attempt();
  } catch (error) {
    // A concurrent runner inserted the same (person, UTC day) receipt first.
    if (isDuplicateKeyError(error)) return "skip_leased";
    throw error;
  }
}

async function markReceiptSent(db: Db, input: {
  canonicalPersonId: number; utcDay: string; leaseOwner: string; now: Date;
  jobProgress: ReadonlyArray<{ alertId: number; lastMatchedJobId: number }>;
  companyWatchIds: readonly number[];
  demandNotices: readonly CompanyReferralDemandJoinNotice[];
}): Promise<void> {
  await db.transaction(async tx => {
    await tx.update(seekerAlertDigestReceipts).set({ status: "sent", leaseOwner: null, leaseExpiresAt: null })
      .where(and(
        eq(seekerAlertDigestReceipts.canonicalPersonId, input.canonicalPersonId),
        eq(seekerAlertDigestReceipts.utcDay, input.utcDay),
        eq(seekerAlertDigestReceipts.leaseOwner, input.leaseOwner),
        eq(seekerAlertDigestReceipts.status, "leased"),
      ));
    for (const progress of input.jobProgress) {
      await tx.update(seekerJobAlerts).set({
        lastMatchedJobId: progress.lastMatchedJobId, lastDigestAt: input.now, updatedAt: input.now,
      }).where(and(
        eq(seekerJobAlerts.id, progress.alertId),
        eq(seekerJobAlerts.canonicalPersonId, input.canonicalPersonId),
      ));
    }
    for (const watchId of input.companyWatchIds) {
      await tx.update(seekerAlerts).set({ notifiedAt: input.now }).where(eq(seekerAlerts.id, watchId));
    }
    const marked = new Set<string>();
    for (const notice of input.demandNotices) {
      const key = `${notice.userId}:${notice.companySlug}`;
      if (marked.has(key)) continue;
      marked.add(key);
      await tx.insert(operationalActivityLogs).values(companyReferralDemandNotifiedRow(notice));
    }
  });
}

async function markReceiptFailed(db: Db, input: {
  canonicalPersonId: number; utcDay: string; leaseOwner: string;
}): Promise<void> {
  await db.update(seekerAlertDigestReceipts).set({ status: "failed", leaseOwner: null, leaseExpiresAt: null })
    .where(and(
      eq(seekerAlertDigestReceipts.canonicalPersonId, input.canonicalPersonId),
      eq(seekerAlertDigestReceipts.utcDay, input.utcDay),
      eq(seekerAlertDigestReceipts.leaseOwner, input.leaseOwner),
      eq(seekerAlertDigestReceipts.status, "leased"),
    ));
}

/** A provider refusal with a status, suppression or missing configuration is definite; a network timeout is uncertain. */
export function classifyDelivery(result: TransactionalEmailResult): "sent" | "failed" | "uncertain" {
  if (result.sent) return "sent";
  if (result.reason === "delivery_failed" && result.providerStatus === undefined) return "uncertain";
  return "failed";
}

export function createSeekerAlertsDigestSweep(deps: SeekerAlertsDigestDeps = {}) {
  const enabled = deps.enabled ?? (() => ALERTS_DIGEST_ENABLED);
  const nowFn = deps.now ?? (() => Date.now());
  const getDbImpl = deps.getDb ?? getDb;
  const newLeaseOwner = deps.newLeaseOwner ?? (() => randomUUID());
  const sendEmail = deps.sendEmail ?? (async (input: DigestEmailInput) => sendTransactionalEmail(input));
  const secretOf = deps.secret ?? (() => process.env.JWT_SECRET ?? "");
  const originOf = deps.origin ?? (() => configuredPublicOrigin() ?? DEFAULT_ORIGIN);
  const placeMatcher: PlaceMatcherFactory = deps.placeMatcher ?? (async location => (await loadJobPlaceResolver()).matcher(location));
  const channelDelivery = deps.deliverChannel ?? ((input: ChannelDigestDeliveryInput) =>
    createAlertChannelDelivery(deps.channelDeliveryDeps ?? {})({
      db: input.db, canonicalPersonId: input.canonicalPersonId, utcDay: input.utcDay,
      companyItems: input.companyItems, jobItems: input.jobItems, nowMs: input.nowMs,
    }));
  const readDemandJoins = deps.readDemandJoins ?? ((database: Db, nowMs?: number) => readCompanyReferralDemandJoinNotices(database, { nowMs }));

  return async (context: JobRunContext): Promise<JobRunOutput> => {
    if (!enabled()) return { processed: 0, failed: 0, skipped: "alerts digest disabled" };
    const secret = secretOf();
    if (!secret.trim()) return { processed: 0, failed: 0, skipped: "unsubscribe signing secret unavailable" };
    const db = await getDbImpl();
    if (!db) return { processed: 0, failed: 0, skipped: "database unavailable" };

    const nowMs = context?.nowMs ?? nowFn();
    const utcDay = digestUtcDay(nowMs);
    const now = new Date(nowMs);
    const origin = originOf();
    let demandNotices: readonly CompanyReferralDemandJoinNotice[] = [];
    try {
      demandNotices = await readDemandJoins(db as unknown as Db, nowMs);
    } catch {
      // A demand read failure leaves the rest of the digest working (D-1700000).
      demandNotices = [];
    }
    const demandPersonIds = await companyReferralDemandJoinPersonIds(db as unknown as Db, demandNotices);
    const candidateIds = await listCandidatePersonIds(db as unknown as Db, utcDay, nowMs, MAX_DIGEST_PERSONS_PER_RUN, demandPersonIds);

    let processed = 0;
    let failed = 0;
    let firstError: unknown;

    for (const personId of candidateIds) {
      const leaseOwner = newLeaseOwner();
      try {
        const candidate = await loadCandidate(db as unknown as Db, personId);
        if (!candidate) continue;
        const companyItems = await companyArrivalItems(db as unknown as Db, candidate, origin, nowMs);
        const jobItems = await jobDigestItems(db as unknown as Db, candidate, origin, placeMatcher);
        const matchedDemandNotices = candidate.pausedDigestOptOut
          ? []
          : demandNotices.filter(notice => candidate.accountIds.includes(notice.userId));
        const demandItems = demandItemsFor(matchedDemandNotices, origin);
        const itemCount = companyItems.length + jobItems.length + demandItems.length;
        if (itemCount === 0) continue;

        const outcome = await claimReceipt(db as unknown as Db, { canonicalPersonId: personId, utcDay, itemCount, leaseOwner, nowMs });
        if (outcome !== "claimed") continue;

        const token = await signSeekerAlertUnsubscribeToken(secret, {
          canonicalPersonId: personId, scope: "all", issuedAt: now.toISOString(),
        });
        const unsubscribeUrl = `${origin}${SEEKER_ALERT_UNSUBSCRIBE_PATH}?token=${encodeURIComponent(token)}`;
        const message = buildDigestEmailMessage({ companyItems, jobItems, demandItems, unsubscribeUrl, radarUrl: `${origin}/radar` });
        const delivery = await sendEmail({
          to: candidate.email, ...message, headers: seekerAlertUnsubscribeHeaders(token),
        });
        const verdict = classifyDelivery(delivery);
        if (verdict === "sent") {
          await markReceiptSent(db as unknown as Db, {
            canonicalPersonId: personId, utcDay, leaseOwner, now,
            jobProgress: jobItems.flatMap(item => item.alertIds.map(alertId => ({ alertId, lastMatchedJobId: item.jobId })))
              .reduce<Array<{ alertId: number; lastMatchedJobId: number }>>((acc, entry) => {
                const existing = acc.find(item => item.alertId === entry.alertId);
                if (existing) existing.lastMatchedJobId = Math.max(existing.lastMatchedJobId, entry.lastMatchedJobId);
                else acc.push({ ...entry });
                return acc;
              }, []),
            companyWatchIds: companyItems.map(item => item.watchId),
            demandNotices: matchedDemandNotices,
          });
          processed += 1;
          // ALERTS-channels (D-571): best-effort channel delivery runs after the authoritative
          // email step; a failed or uncertain channel never changes the email result or other people.
          try {
            await channelDelivery({
              db: db as unknown as Db, canonicalPersonId: personId, utcDay,
              companyItems: [
                ...companyItems,
                ...demandItems.map(item => ({ watchId: 0, companyName: item.companyName, companyUrl: item.url })),
              ],
              jobItems, nowMs,
            });
          } catch {
            // Isolated by design: the delivery module records its own durable outcome.
          }
        } else if (verdict === "failed") {
          await markReceiptFailed(db as unknown as Db, { canonicalPersonId: personId, utcDay, leaseOwner });
          failed += 1;
          if (!firstError) firstError = new Error(`digest delivery failed (${delivery.reason})`);
        } else {
          // Uncertain send: keep the lease so the same UTC day is never emailed twice; expiry recovers it.
          failed += 1;
          if (!firstError) firstError = new Error("digest delivery outcome uncertain");
        }
      } catch (error) {
        failed += 1;
        if (!firstError) firstError = error;
      }
    }

    return { processed, failed, ...(firstError ? { firstError } : {}) };
  };
}
