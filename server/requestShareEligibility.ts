import { eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { canonicalPeople, companies, companyDomains, jobs, profiles, referralRequests, users, verifiedLoginAliases } from "../drizzle/schema";
import { companyDomainSchema } from "../shared/companies";
import { isOwnEmployer, normalizeEmployerDomain } from "../shared/ownEmployer";
import { requestSharePublicationSchema, type RequestSharePublication } from "../shared/requestSharing";
import { isSandboxAccount, isSandboxReferrer, isSandboxSeeker } from "../shared/sandboxRequests";
import { selectBlockedCounterparts } from "./blockedPairs";
import type { LedgerTx } from "./creditLedger";
import { isPrivateReferralJob } from "./privateReferralJob";

/** A pool or an existing transaction; this boundary cannot write or open a connection. */
export type RequestShareEligibilityDb = Pick<LedgerTx, "select">;
const id = z.number().int().min(1).max(2_147_483_647);
const inputSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("owner"), requestId: id, userId: id }),
  z.strictObject({ mode: z.literal("public"), requestId: id, viewerUserId: id.optional() }),
]);
/** User IDs must come from the authenticated account, never a client ownership assertion. */
export type RequestShareEligibilityInput = z.infer<typeof inputSchema>;
export type RequestShareEligibility = {
  readonly state: "eligible";
  readonly requestId: number;
  readonly ownerUserId: number;
  readonly canonicalPersonId: number;
  readonly companyId: number;
  readonly companyDomain: string;
  readonly companyDomains: readonly string[];
  readonly publication: RequestSharePublication;
} | { readonly state: "unavailable" };

/** Retryable denial. Never retain a driver cause, SQL, identity or publication content. */
export class RequestShareEligibilityUnavailableError extends Error {
  readonly code = "temporarily_unavailable";
  constructor() {
    super("Request sharing is temporarily unavailable");
    this.name = "RequestShareEligibilityUnavailableError";
  }
}
const unavailable = { state: "unavailable" } as const;
// Refuse oversized/ambiguous identity sets rather than silently dropping aliases or blocks.
const MAX_ACCOUNTS = 200, MAX_ALIASES = 1000;
const accountFields = { id: users.id, canonicalPersonId: users.canonicalPersonId, email: users.email, suspended: users.suspended };
const accountSchema = z.object({ id, canonicalPersonId: id.nullable(), email: z.string().nullable(), suspended: z.boolean() });
const personSchema = z.object({ id, suspended: z.boolean(), reviewReason: z.string().nullable(), normalizedVerifiedEmail: z.string().nullable() });
const aliasSchema = z.object({ canonicalPersonId: id, canonicalUserId: id, normalizedVerifiedEmail: z.string().nullable() });

async function readPerson(db: RequestShareEligibilityDb, userId: number) {
  const ownRows = await db.select(accountFields).from(users).where(eq(users.id, userId)).limit(2);
  if (ownRows.length !== 1) throw new RequestShareEligibilityUnavailableError();
  const own = accountSchema.parse(ownRows[0]);
  if (own.canonicalPersonId === null) throw new RequestShareEligibilityUnavailableError();
  const people = await db.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended,
    reviewReason: canonicalPeople.reviewReason, normalizedVerifiedEmail: canonicalPeople.normalizedVerifiedEmail })
    .from(canonicalPeople).where(eq(canonicalPeople.id, own.canonicalPersonId)).limit(2);
  if (people.length !== 1) throw new RequestShareEligibilityUnavailableError();
  const person = personSchema.parse(people[0]);
  if (person.reviewReason !== null) throw new RequestShareEligibilityUnavailableError();
  const accounts = z.array(accountSchema).max(MAX_ACCOUNTS).parse(await db.select(accountFields).from(users)
    .where(eq(users.canonicalPersonId, person.id)).limit(MAX_ACCOUNTS + 1));
  const userIds = accounts.map(row => row.id);
  if (!userIds.includes(own.id) || new Set(userIds).size !== accounts.length) throw new RequestShareEligibilityUnavailableError();
  const aliases = z.array(aliasSchema).max(MAX_ALIASES).parse(await db.select({ canonicalPersonId: verifiedLoginAliases.canonicalPersonId,
    canonicalUserId: verifiedLoginAliases.canonicalUserId, normalizedVerifiedEmail: verifiedLoginAliases.normalizedVerifiedEmail })
    .from(verifiedLoginAliases).where(or(eq(verifiedLoginAliases.canonicalPersonId, person.id),
      inArray(verifiedLoginAliases.canonicalUserId, userIds))).limit(MAX_ALIASES + 1));
  if (aliases.some(row => row.canonicalPersonId !== person.id || !userIds.includes(row.canonicalUserId))) {
    throw new RequestShareEligibilityUnavailableError();
  }
  return { personId: person.id, userIds, suspended: person.suspended || accounts.some(row => row.suspended),
    emails: [person.normalizedVerifiedEmail, ...accounts.map(row => row.email), ...aliases.map(row => row.normalizedVerifiedEmail)] };
}

const requestSchema = z.object({ requestId: id, ownerUserId: id, status: z.string(), waitingForCoverage: z.boolean(),
  companyDomain: z.string(), title: z.string(), description: z.string(), isPrivateReferral: z.boolean(), referralRoleTitle: z.string().nullable() });
const companySchema = z.object({ id, name: z.string(), status: z.enum(["listed", "hidden"]) });
const workEmailSchema = z.object({ workEmailDomain: z.string().nullable(), workEmailVerifiedAt: z.date().nullable() });

/** Current publication eligibility only: never authorizes normal review, delivery, documents or routing.
 * Call again on every authoritative read/action, inside the caller's transaction for creation.
 * Missing canonical evidence is retryable, never a per-user quota or anonymous-view fallback. */
export async function readRequestShareEligibility(
  db: RequestShareEligibilityDb, input: RequestShareEligibilityInput,
): Promise<RequestShareEligibility> {
  try {
    const check = inputSchema.parse(input);
    const rows = await db.select({ requestId: referralRequests.id, ownerUserId: referralRequests.jobSeekerId,
      status: referralRequests.status, waitingForCoverage: referralRequests.waitingForCoverage, companyDomain: jobs.company,
      title: jobs.title, description: jobs.description, isPrivateReferral: jobs.isPrivateReferral, referralRoleTitle: jobs.referralRoleTitle })
      .from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId)).where(eq(referralRequests.id, check.requestId)).limit(2);
    if (rows.length === 0) return unavailable;
    if (rows.length !== 1) throw new RequestShareEligibilityUnavailableError();
    const request = requestSchema.parse(rows[0]);
    // A display snapshot never overrides the explicit bit or any exact legacy witness.
    if (request.status !== "pending" || isPrivateReferralJob(request)) return unavailable;
    const owner = await readPerson(db, request.ownerUserId);
    if (owner.suspended) return unavailable;
    const viewerId = check.mode === "owner" ? check.userId : check.viewerUserId;
    const viewer = viewerId === undefined ? null : owner.userIds.includes(viewerId) ? owner : await readPerson(db, viewerId);
    if (viewer?.suspended || (check.mode === "owner" && viewer?.personId !== owner.personId)) return unavailable;
    if (check.mode === "public") {
      const sandboxRequest = owner.emails.some(isSandboxSeeker);
      if (sandboxRequest ? viewer === null || (viewer.personId !== owner.personId && !viewer.emails.some(isSandboxReferrer))
        : viewer?.emails.some(isSandboxAccount)) return unavailable;
    }
    if (viewer && viewer.personId !== owner.personId) {
      for (const userId of owner.userIds) {
        if ((await selectBlockedCounterparts(db, userId, viewer.userIds)).size > 0) return unavailable;
      }
    }
    const domain = companyDomainSchema.safeParse(normalizeEmployerDomain(request.companyDomain));
    if (!domain.success) return unavailable;
    const owners = await db.select({ id: companies.id, name: companies.name, status: companies.status }).from(companyDomains)
      .innerJoin(companies, eq(companies.id, companyDomains.companyId)).where(eq(companyDomains.domain, domain.data)).limit(2);
    if (owners.length === 0) return unavailable;
    if (owners.length !== 1) throw new RequestShareEligibilityUnavailableError();
    const company = companySchema.parse(owners[0]);
    if (company.status !== "listed") return unavailable;
    const domains = z.array(z.object({ domain: companyDomainSchema })).min(1).max(MAX_ACCOUNTS).parse(await db.select({ domain: companyDomains.domain })
      .from(companyDomains).where(eq(companyDomains.companyId, company.id)).limit(MAX_ACCOUNTS + 1)).map(row => row.domain);
    if (!domains.includes(domain.data)) throw new RequestShareEligibilityUnavailableError();
    const emails = z.array(workEmailSchema).max(MAX_ACCOUNTS).parse(await db.select({ workEmailDomain: profiles.workEmailDomain,
      workEmailVerifiedAt: profiles.workEmailVerifiedAt }).from(profiles).where(inArray(profiles.userId, owner.userIds)).limit(MAX_ACCOUNTS + 1));
    if (emails.some(row => row.workEmailVerifiedAt !== null && (row.workEmailDomain === null
      || !companyDomainSchema.safeParse(row.workEmailDomain).success))) throw new RequestShareEligibilityUnavailableError();
    // Unlike creation's assertNotOwnEmployer, sharing has no historical replay exception.
    if (isOwnEmployer(emails, domains)) return unavailable;
    const publication = requestSharePublicationSchema.safeParse({ companyName: company.name, status: request.status,
      visibility: request.waitingForCoverage ? "waiting" : "visible", isPrivate: false,
      // XP-request-role-title owns this snapshot. jobs.title is used above ONLY for the private-job guard.
      role: request.referralRoleTitle?.trim() ? { source: "presentation", title: request.referralRoleTitle } : { source: "missing" } });
    if (!publication.success) return unavailable;
    return { state: "eligible", requestId: request.requestId, ownerUserId: request.ownerUserId, canonicalPersonId: owner.personId,
      companyId: company.id, companyDomain: domain.data, companyDomains: domains, publication: publication.data };
  } catch {
    throw new RequestShareEligibilityUnavailableError();
  }
}
