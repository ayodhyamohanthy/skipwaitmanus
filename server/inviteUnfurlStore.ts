import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { askInviteLinks, companies, companyDomains, jobs, referralRequests } from "../drizzle/schema";
import {
  INVITE_UNFURL_UNAVAILABLE, type InviteUnfurlCompany,
  type InviteUnfurlRequest, type InviteUnfurlResponse,
} from "../shared/inviteUnfurl";
import { byorLinkEnabled } from "./askInvites";
import { getDb, getPublicReferralShareCard, getPublicReferrerFastTrackLink, getPublicReferrerFastTrackVanityLink } from "./db";

export interface WaitingInviteUnfurlRow {
  linkStatus: string;
  expiresAt: Date;
  askStatus: string;
  waitingForCoverage: boolean;
  referrerId: number | null;
  company: InviteUnfurlCompany;
}

/** Every consumed, stale or no-longer-waiting invite has the same public answer. */
export function inviteUnfurlForWaitingInvite(row: WaitingInviteUnfurlRow | undefined, nowMs: number): InviteUnfurlResponse {
  if (!row || row.linkStatus !== "active" || !(row.expiresAt.getTime() > nowMs)
    || row.askStatus !== "pending" || !row.waitingForCoverage || row.referrerId !== null) return INVITE_UNFURL_UNAVAILABLE;
  return { available: true, company: { slug: row.company.slug, name: row.company.name } };
}

/** SELECT-only: no viewer identity, request note, files, activity, token consumption or grants. */
export async function readInviteUnfurlMetadata(link: InviteUnfurlRequest, nowMs = Date.now()): Promise<InviteUnfurlResponse> {
  if (link.kind === "invite" && !byorLinkEnabled()) return INVITE_UNFURL_UNAVAILABLE;
  const db = await getDb();
  if (!db) throw new Error("Invite unfurl store unavailable");

  // SHARE-unfurl-company (#97): a share card's public payload carries only its company domain, so
  // the preview names that company when the directory lists it and the domain itself when it does
  // not. No referrer, seeker, role or note is read or shown.
  if (link.kind === "share") {
    const card = await getPublicReferralShareCard(link.token);
    if (!card) return INVITE_UNFURL_UNAVAILABLE;
    const domain = card.companyDomain.trim().toLowerCase();
    const [company] = await db.select({ slug: companies.slug, name: companies.name })
      .from(companyDomains).innerJoin(companies, eq(companies.id, companyDomains.companyId))
      .where(and(eq(companyDomains.domain, domain), eq(companies.status, "listed"))).limit(1);
    return { available: true, company: company ?? { name: domain } };
  }

  if (link.kind === "invite") {
    const [row] = await db.select({
      linkStatus: askInviteLinks.status,
      expiresAt: askInviteLinks.expiresAt,
      askStatus: referralRequests.status,
      waitingForCoverage: referralRequests.waitingForCoverage,
      referrerId: referralRequests.referrerId,
      company: { slug: companies.slug, name: companies.name },
    }).from(askInviteLinks)
      .innerJoin(referralRequests, eq(referralRequests.id, askInviteLinks.referralRequestId))
      .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
      .innerJoin(companyDomains, eq(companyDomains.domain, jobs.company))
      .innerJoin(companies, eq(companies.id, companyDomains.companyId))
      .where(and(eq(askInviteLinks.linkTokenHash, createHash("sha256").update(link.token).digest("hex")), eq(companies.status, "listed")))
      .limit(1);
    return inviteUnfurlForWaitingInvite(row, nowMs);
  }

  // These existing readers enforce active link + current verified employer and the vanity-company match.
  // They do not certify capacity, paused/suspended state, or delivery availability.
  const existing = link.kind === "fast"
    ? await getPublicReferrerFastTrackLink(link.linkCode)
    : await getPublicReferrerFastTrackVanityLink(link.companySlug, link.vanityAlias);
  if (!existing) return INVITE_UNFURL_UNAVAILABLE;
  const [company] = await db.select({ slug: companies.slug, name: companies.name })
    .from(companyDomains).innerJoin(companies, eq(companies.id, companyDomains.companyId))
    .where(and(eq(companyDomains.domain, existing.companyDomain), eq(companies.status, "listed"))).limit(1);
  return company ? { available: true, company } : INVITE_UNFURL_UNAVAILABLE;
}
