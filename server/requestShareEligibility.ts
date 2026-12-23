// SHARE-storage (packet §3.1.1–§3.1.3, D-507): the one read-only publication eligibility chain.
//
// Every owner preview/create and every public read/resolve re-runs this chain against the stored
// request→private backing-job witness, canonical owner, listed directory company, strict blocks,
// own-employer and sandbox guards. It extracts only the allowlisted company/safe-role projection;
// it never authorizes native review, delivery, charging, notifications or document access.
import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import { z } from "zod";
import { canonicalPeople, companies, companyDomains, jobs, profiles, referralRequests, users, verifiedLoginAliases } from "../drizzle/schema";
import { companyDomainSchema } from "../shared/companies";
import { isOwnEmployer } from "../shared/ownEmployer";
import {
  prepareRequestShare, requestSharePreviewSchema, requestSharePublicationSchema, requestShareRoleWitness,
  type RequestSharePreview, type RequestSharePublication,
} from "../shared/requestSharing";
import { isSandboxAccount, isSandboxReferrer, isSandboxSeeker } from "../shared/sandboxRequests";
import { selectBlockedCounterparts } from "./blockedPairs";
import type { LedgerTx } from "./creditLedger";

/** A pool or an existing transaction; this boundary only reads. */
export type RequestShareEligibilityDb = Pick<LedgerTx, "select">;

const id = z.number().int().min(1).max(2_147_483_647);
const inputSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("owner"), requestId: id, userId: id }),
  z.strictObject({ mode: z.literal("public"), requestId: id, viewerUserId: id.optional() }),
]);
/** User IDs come from the authenticated account, never a client ownership assertion. */
export type RequestShareEligibilityInput = z.infer<typeof inputSchema>;

export type RequestShareEligible = {
  readonly state: "eligible";
  readonly requestId: number;
  readonly ownerUserId: number;
  readonly canonicalPersonId: number;
  readonly companyId: number;
  readonly companyDomain: string;
  readonly companyDomains: readonly string[];
  readonly publication: RequestSharePublication;
};
export type RequestShareEligibility = RequestShareEligible | { readonly state: "unavailable" };

/** Retryable denial. Never retain a driver cause, SQL, identity or publication content. */
export class RequestShareEligibilityUnavailableError extends Error {
  readonly code = "temporarily_unavailable";
  constructor() {
    super("Request sharing is temporarily unavailable");
    this.name = "RequestShareEligibilityUnavailableError";
  }
}
const unavailable = { state: "unavailable" } as const;
// Bound every identity/alias/directory read instead of silently dropping extra rows.
const MAX_ACCOUNTS = 200;
const MAX_ALIASES = 1000;
const MAX_DOMAINS = 200;

const accountFields = { id: users.id, canonicalPersonId: users.canonicalPersonId, email: users.email, suspended: users.suspended };
const accountSchema = z.object({ id, canonicalPersonId: id.nullable(), email: z.string().nullable(), suspended: z.boolean() });
const personSchema = z.object({ id, suspended: z.boolean(), reviewReason: z.string().nullable(), normalizedVerifiedEmail: z.string().nullable() });
const aliasSchema = z.object({ canonicalPersonId: id, canonicalUserId: id, normalizedVerifiedEmail: z.string().nullable() });
const witnessedRequestSchema = z.object({
  requestId: id,
  ownerUserId: id,
  idempotencyKey: z.string(),
  status: z.literal("pending"),
  waitingForCoverage: z.boolean(),
  coverageHeldAt: z.date().nullable(),
  companyDomain: z.string(),
  isPrivateReferral: z.literal(true),
  referralRoleTitle: z.string().nullable(),
  companyId: id,
  companyName: z.string(),
  companyStatus: z.literal("listed"),
});

type Person = {
  readonly personId: number;
  readonly userIds: readonly number[];
  readonly suspended: boolean;
  readonly emails: readonly (string | null)[];
};

async function readPerson(db: RequestShareEligibilityDb, userId: number): Promise<Person> {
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

/** Current publication eligibility only: never authorizes normal review, delivery, documents or routing.
 * Call again on every authoritative read/action, inside the caller's transaction for creation.
 * Missing canonical evidence is retryable, never a per-user quota or anonymous-view fallback. */
export async function readRequestShareEligibility(
  db: RequestShareEligibilityDb, input: RequestShareEligibilityInput,
): Promise<RequestShareEligibility> {
  try {
    const check = inputSchema.parse(input);
    // The exact §3.1.1 native company-request witness: request→backing-job join, non-null request
    // idempotency key AND the private backing-job marker, pending status, and one listed directory
    // company through the stored domain equality. Neither marker, sentinel or title alone is enough.
    const rows = await db.select({
      requestId: referralRequests.id,
      ownerUserId: referralRequests.jobSeekerId,
      idempotencyKey: referralRequests.idempotencyKey,
      status: referralRequests.status,
      waitingForCoverage: referralRequests.waitingForCoverage,
      coverageHeldAt: referralRequests.coverageHeldAt,
      companyDomain: jobs.company,
      isPrivateReferral: jobs.isPrivateReferral,
      referralRoleTitle: jobs.referralRoleTitle,
      companyId: companies.id,
      companyName: companies.name,
      companyStatus: companies.status,
    }).from(referralRequests)
      .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
      .innerJoin(companyDomains, eq(companyDomains.domain, jobs.company))
      .innerJoin(companies, eq(companies.id, companyDomains.companyId))
      .where(and(
        eq(referralRequests.id, check.requestId),
        isNotNull(referralRequests.idempotencyKey),
        eq(jobs.isPrivateReferral, true),
        eq(referralRequests.status, "pending"),
        eq(companies.status, "listed"),
      )).limit(2);
    if (rows.length !== 1) return unavailable;
    const request = witnessedRequestSchema.parse(rows[0]);

    const owner = await readPerson(db, request.ownerUserId);
    if (owner.suspended) return unavailable;
    const viewerId = check.mode === "owner" ? check.userId : check.viewerUserId;
    let viewer: Person | null = null;
    if (viewerId !== undefined) {
      viewer = owner.userIds.includes(viewerId) ? owner : await readPerson(db, viewerId);
      if (viewer.suspended) return unavailable;
      if (check.mode === "owner" && viewer.personId !== owner.personId) return unavailable;
    }

    // D-393 sandbox isolation: a sandbox request never becomes public to anonymous/real viewers,
    // and a real request never resolves through a sandbox account.
    const sandboxRequest = owner.emails.some(isSandboxSeeker);
    if (!sandboxRequest && owner.emails.some(isSandboxAccount)) return unavailable;
    if (check.mode === "public") {
      if (sandboxRequest) {
        if (viewer === null) return unavailable;
        if (viewer.personId !== owner.personId && !viewer.emails.some(isSandboxReferrer)) return unavailable;
      } else if (viewer?.emails.some(isSandboxAccount)) return unavailable;
    }

    // Strict two-way blocks across canonical aliases; a failed block read stays a sanitized 503.
    if (viewer && viewer.personId !== owner.personId) {
      for (const userId of owner.userIds) {
        if ((await selectBlockedCounterparts(db, userId, viewer.userIds)).size > 0) return unavailable;
      }
    }

    const normalizedDomain = request.companyDomain.trim().toLowerCase();
    const domain = companyDomainSchema.safeParse(normalizedDomain);
    if (!domain.success || domain.data !== normalizedDomain) return unavailable;
    const domainRows = await db.select({ domain: companyDomains.domain }).from(companyDomains)
      .where(eq(companyDomains.companyId, request.companyId)).limit(MAX_DOMAINS + 1);
    const domains = z.array(z.object({ domain: z.string() })).min(1).max(MAX_DOMAINS).parse(domainRows)
      .map(row => { const parsed = companyDomainSchema.parse(row.domain); return parsed; });
    if (!domains.includes(domain.data) || new Set(domains).size !== domains.length) throw new RequestShareEligibilityUnavailableError();

    const workEmails = z.array(z.object({ workEmailDomain: z.string().nullable(), workEmailVerifiedAt: z.date().nullable() }))
      .max(MAX_ACCOUNTS).parse(await db.select({ workEmailDomain: profiles.workEmailDomain,
        workEmailVerifiedAt: profiles.workEmailVerifiedAt }).from(profiles)
        .where(inArray(profiles.userId, owner.userIds)).limit(MAX_ACCOUNTS + 1));
    if (workEmails.some(row => row.workEmailVerifiedAt !== null && (row.workEmailDomain === null
      || !companyDomainSchema.safeParse(row.workEmailDomain.trim().toLowerCase()).success))) {
      throw new RequestShareEligibilityUnavailableError();
    }
    // Unlike creation's assertNotOwnEmployer, sharing has no historical replay exception.
    if (isOwnEmployer(workEmails, domains)) return unavailable;

    const visible = request.waitingForCoverage === false && request.coverageHeldAt === null;
    const publication = requestSharePublicationSchema.safeParse({
      companyName: request.companyName,
      status: request.status,
      visibility: visible ? "visible" : "waiting",
      kind: "company_request",
      role: requestShareRoleWitness(request.referralRoleTitle),
    });
    if (!publication.success) return unavailable;
    return { state: "eligible", requestId: request.requestId, ownerUserId: request.ownerUserId,
      canonicalPersonId: owner.personId, companyId: request.companyId, companyDomain: domain.data,
      companyDomains: domains, publication: publication.data };
  } catch (error) {
    if (error instanceof RequestShareEligibilityUnavailableError) throw error;
    throw new RequestShareEligibilityUnavailableError();
  }
}

export const REQUEST_SHARE_PUBLICATION_VERSION = "skipwait.request-share.publication.v1" as const;

/** D-507 publication receipt: only the server computes it; the client echoes it unchanged. */
export function requestSharePublicationDigest(input: Pick<RequestShareEligible, "companyId" | "publication">): string {
  const companyId = id.parse(input.companyId);
  const publication = requestSharePublicationSchema.parse(input.publication);
  const facts = prepareRequestShare(publication);
  return createHash("sha256").update(JSON.stringify([
    REQUEST_SHARE_PUBLICATION_VERSION, companyId, facts.companyName, publication.role.source, facts.roleTitle,
  ])).digest("hex");
}

/** The exact preview payload (D-507): same facts and digest the create path recomputes. */
export function requestSharePreviewFor(eligible: RequestShareEligible): RequestSharePreview {
  const facts = prepareRequestShare(eligible.publication);
  return requestSharePreviewSchema.parse({ ...facts, publicationDigest: requestSharePublicationDigest(eligible) });
}
