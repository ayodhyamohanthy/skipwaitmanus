// KEYWORD-demand-join-email (D-1700000): the reader behind the promise the demand route makes.
//
// A saved wish (`company_referral_demand.request`, one row per person and company) is told once when a
// verified employee of that company exists. The eligible-employee rule is the digest's watched-company
// reachable-insider read: a referrer profile with a verified work email, not paused, whose account and
// canonical person are not suspended or under review, whose work email is current under the live D-494
// freshness rule while REVERIFY_ENFORCE=true (`isReferrerReverifyCurrent`); sandbox accounts and operator
// domains never count.
// The daily digest keeps the only send path and the only cap; this module only answers "who is joined
// since last told" and records the notified marker when the email actually sends. It never logs an
// email, a user id or request text, and a failed read returns nothing so the sweep keeps working.
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { canonicalPeople, companies, companyDomains, operationalActivityLogs, profiles, users } from "../drizzle/schema";
import { isReferrerReverifyCurrent } from "../shared/reverify";
import { isSandboxAccount } from "../shared/sandboxRequests";
import { COMPANY_REFERRAL_DEMAND_ACTION, COMPANY_REFERRAL_DEMAND_RESOURCE } from "./companyReferralDemandRoutes";
import { outcomeOperatorDomains } from "./companyOutcomeCounts";
import type { getDb } from "./db";

export const COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION = "company_referral_demand.notified";

export type CompanyReferralDemandJoinDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type CompanyReferralDemandJoinNotice = { userId: number; companySlug: string; companyName: string };
export type CompanyReferralDemandJoinDemand = { userId: number; companySlug: string; companyName?: string | null };
export type CompanyReferralDemandJoinCompany = { slug: string; name: string; domains: readonly string[] };
export type CompanyReferralDemandJoinUser = { id: number; email?: string | null };
export type CompanyReferralDemandJoinEmployee = {
  workEmailDomain?: string | null;
  workEmailVerifiedAt?: Date | string | null;
  workEmailBouncedAt?: Date | string | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  reviewReason?: string | null;
  accountEmail?: string | null;
};

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

function normalizeDomain(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const domain = value.trim().toLowerCase().replace(/\.$/, "");
  return domain && /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(domain) ? domain : null;
}

function displayName(slug: string): string {
  return slug.split("-").filter(Boolean).map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function metadataCompanyName(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "companyName" in parsed) {
      const name = (parsed as { companyName?: unknown }).companyName;
      if (typeof name === "string" && name.trim()) return name.trim().slice(0, 120);
    }
  } catch {
    // Corrupt metadata keeps the directory name or the slug, never guesses.
  }
  return null;
}

/**
 * Pure selection: one notice per (person, company) whose verified employee exists and who has not been
 * told yet. Deterministic order; no I/O, so the eligibility rules are pinned without a database.
 */
export function selectCompanyReferralDemandJoinNotices(input: {
  demands: readonly CompanyReferralDemandJoinDemand[];
  companies: readonly CompanyReferralDemandJoinCompany[];
  users: readonly CompanyReferralDemandJoinUser[];
  employees: readonly CompanyReferralDemandJoinEmployee[];
  notified?: readonly { userId: number; companySlug: string }[];
  operatorDomains?: readonly string[];
  nowMs?: number;
}): CompanyReferralDemandJoinNotice[] {
  const operator = (input.operatorDomains ?? outcomeOperatorDomains()).map(domain => domain.trim().toLowerCase()).filter(Boolean);
  const excluded = (domain: string) => operator.some(entry => domain === entry || domain.endsWith(`.${entry}`));
  const nowMs = input.nowMs ?? Date.now();

  const usersById = new Map(input.users.map(user => [user.id, user]));
  const companiesBySlug = new Map(input.companies.map(company => [company.slug.trim().toLowerCase(), company]));
  const notified = new Set((input.notified ?? []).map(pair => `${pair.userId}:${pair.companySlug.trim().toLowerCase()}`));

  const joinedDomains = new Set<string>();
  for (const employee of input.employees) {
    const domain = normalizeDomain(employee.workEmailDomain);
    if (!domain || excluded(domain)) continue;
    if (employee.workEmailVerifiedAt === null || employee.workEmailVerifiedAt === undefined) continue;
    const verifiedMs = employee.workEmailVerifiedAt instanceof Date
      ? employee.workEmailVerifiedAt.getTime()
      : new Date(employee.workEmailVerifiedAt).getTime();
    if (!Number.isFinite(verifiedMs)) continue;
    if (employee.userSuspended || employee.personSuspended || employee.reviewReason) continue;
    if (isSandboxAccount(employee.accountEmail)) continue;
    if (!isReferrerReverifyCurrent(employee.workEmailVerifiedAt, nowMs, employee.workEmailBouncedAt)) continue;
    joinedDomains.add(domain);
  }

  const notices: CompanyReferralDemandJoinNotice[] = [];
  const seen = new Set<string>();
  for (const demand of input.demands) {
    if (!Number.isSafeInteger(demand.userId) || demand.userId <= 0) continue;
    const slug = typeof demand.companySlug === "string" ? demand.companySlug.trim().toLowerCase() : "";
    if (!SLUG.test(slug)) continue;
    const key = `${demand.userId}:${slug}`;
    if (seen.has(key) || notified.has(key)) continue;
    const user = usersById.get(demand.userId);
    if (!user || isSandboxAccount(user.email)) continue;
    const company = companiesBySlug.get(slug);
    if (!company) continue;
    const domains = Array.from(new Set(
      company.domains.map(normalizeDomain).filter((value): value is string => value !== null && !excluded(value)),
    ));
    if (domains.length === 0 || !domains.some(domain => joinedDomains.has(domain))) continue;
    const companyName = (company.name ?? "").trim().slice(0, 120)
      || (demand.companyName ?? "").trim().slice(0, 120)
      || displayName(slug);
    seen.add(key);
    notices.push({ userId: demand.userId, companySlug: slug, companyName });
  }
  return notices.sort((left, right) => left.userId - right.userId || left.companySlug.localeCompare(right.companySlug));
}

/** Reads the saved wishes and returns the unnotified ones whose company now has a verified employee. */
export async function readCompanyReferralDemandJoinNotices(
  db: CompanyReferralDemandJoinDb,
  options: { operatorDomains?: readonly string[]; nowMs?: number } = {},
): Promise<CompanyReferralDemandJoinNotice[]> {
  try {
    const demandRows = await db.select({
      userId: operationalActivityLogs.actorUserId,
      companySlug: operationalActivityLogs.resourceId,
      metadata: operationalActivityLogs.metadata,
    }).from(operationalActivityLogs).where(eq(operationalActivityLogs.action, COMPANY_REFERRAL_DEMAND_ACTION));
    if (demandRows.length === 0) return [];
    const demands = demandRows.flatMap(row => typeof row.userId === "number" && typeof row.companySlug === "string"
      ? [{ userId: row.userId, companySlug: row.companySlug, companyName: metadataCompanyName(row.metadata) }]
      : []);
    if (demands.length === 0) return [];

    const notifiedRows = await db.select({
      userId: operationalActivityLogs.actorUserId,
      companySlug: operationalActivityLogs.resourceId,
    }).from(operationalActivityLogs).where(eq(operationalActivityLogs.action, COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION));

    const userIds = Array.from(new Set(demands.map(demand => demand.userId)));
    const userRows = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, userIds));
    const slugs = Array.from(new Set(demands.map(demand => demand.companySlug.trim().toLowerCase())));
    const companyRows = slugs.length === 0 ? [] : await db.select({
      id: companies.id, slug: companies.slug, name: companies.name,
    }).from(companies).where(and(inArray(companies.slug, slugs), eq(companies.status, "listed")));
    const domainRows = companyRows.length === 0 ? [] : await db.select({
      companyId: companyDomains.companyId, domain: companyDomains.domain,
    }).from(companyDomains).where(inArray(companyDomains.companyId, companyRows.map(row => row.id)));
    const companyFacts = companyRows.map(row => ({
      slug: row.slug,
      name: row.name,
      domains: domainRows.filter(domain => domain.companyId === row.id)
        .map(domain => (typeof domain.domain === "string" ? domain.domain : "")).filter(Boolean),
    }));
    const allDomains = Array.from(new Set(companyFacts.flatMap(company => company.domains.map(normalizeDomain))
      .filter((value): value is string => value !== null)));
    const employeeRows = allDomains.length === 0 ? [] : await db.select({
      workEmailDomain: profiles.workEmailDomain,
      workEmailVerifiedAt: profiles.workEmailVerifiedAt,
      workEmailBouncedAt: profiles.workEmailBouncedAt,
      userSuspended: users.suspended,
      accountEmail: users.email,
      personSuspended: canonicalPeople.suspended,
      reviewReason: canonicalPeople.reviewReason,
    }).from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
      .where(and(
        eq(profiles.accountType, "referrer"),
        eq(profiles.paused, false),
        isNotNull(profiles.workEmailVerifiedAt),
        inArray(profiles.workEmailDomain, allDomains),
      ));
    return selectCompanyReferralDemandJoinNotices({
      demands,
      companies: companyFacts,
      users: userRows.map(row => ({ id: Number(row.id), email: row.email })),
      employees: employeeRows,
      notified: notifiedRows.flatMap(row => typeof row.userId === "number" && typeof row.companySlug === "string"
        ? [{ userId: row.userId, companySlug: row.companySlug }]
        : []),
      operatorDomains: options.operatorDomains ?? outcomeOperatorDomains(),
      nowMs: options.nowMs ?? Date.now(),
    });
  } catch {
    // A failed read never fails the sweep: the rest of the digest still sends, and nothing duplicates.
    return [];
  }
}

/** Canonical persons behind a set of demand actor accounts (for candidate listing). Never throws. */
export async function companyReferralDemandJoinPersonIds(
  db: CompanyReferralDemandJoinDb,
  notices: readonly CompanyReferralDemandJoinNotice[],
): Promise<number[]> {
  try {
    const userIds = Array.from(new Set(notices.map(notice => notice.userId)));
    if (userIds.length === 0) return [];
    const rows = await db.select({
      id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended,
    }).from(users).where(inArray(users.id, userIds));
    return Array.from(new Set(rows.flatMap(row => {
      if (row.suspended) return [];
      const id = row.canonicalPersonId;
      return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? [id] : [];
    })));
  } catch {
    return [];
  }
}

/** The durable "told once" marker written only when the digest email actually sent. */
export function companyReferralDemandNotifiedRow(notice: CompanyReferralDemandJoinNotice) {
  return {
    actorUserId: notice.userId,
    action: COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION,
    outcome: "success" as const,
    resourceType: COMPANY_REFERRAL_DEMAND_RESOURCE,
    resourceId: notice.companySlug,
  };
}
