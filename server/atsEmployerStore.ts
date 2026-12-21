// ATS-EMPLOYER-store (D-179, D-553, migration 0174): org-scoped employer ATS connections,
// AES-256-GCM credential vaulting, two-sided consent, one-receipt-per-request submissions,
// lease serialization across one connection, closed failure states and reconcile fields.
// Nothing here calls a provider or stores a token, resume, form payload or raw email address;
// credentials are sealed at rest and opened only by a company-scoped credential read.
import { createHash, randomUUID } from "node:crypto";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  atsEmployerConnections, atsEmployerSubmissions, companies, companyDomains, jobs, profiles,
  referralRequests, users,
} from "../drizzle/schema";
import { isPostApprovalReferralStatus } from "../shared/referral";
import { AtsCredentialVaultError, createAtsCredentialVault, type AtsCredentialVault } from "./atsCredentialVault";
import type { getDb } from "./db";

export type AtsEmployerStoreDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type AtsEmployerStoreDeps = { clock?: () => Date; vault?: AtsCredentialVault };
export type AtsEmployerProvider = "greenhouse" | "ashby" | "lever" | "workable";
export type AtsConnectionStatus = "active" | "needs_reauth" | "scope_missing" | "revoked";
export type AtsSubmissionState = "queued" | "sending" | "sent" | "failed" | "needs_reauth" | "reconcile_pending";
export type AtsConsentField = "full_name" | "email" | "phone" | "resume" | "note";

export const ATS_SUBMISSION_LEASE_MS = 60_000;
const ATS_SUBMISSION_LEASE_MIN_MS = 1_000;
const ATS_SUBMISSION_LEASE_MAX_MS = 3_600_000;
const GH_SCOPES = [
  "harvest:candidates:create", "harvest:applications:create", "harvest:referrers:list",
  "harvest:users:list", "harvest:user_emails:list", "harvest:jobs:list", "harvest:sources:list",
] as const;
const ASHBY_SCOPES = ["candidatesWrite", "candidatesRead", "organizationRead", "hiringProcessMetadataRead"] as const;
const REQUIRED_SCOPES: Record<AtsEmployerProvider, readonly string[]> = {
  greenhouse: GH_SCOPES, ashby: ASHBY_SCOPES, lever: [], workable: [],
};
const OPTIONAL_SCOPES: Record<AtsEmployerProvider, readonly string[]> = {
  greenhouse: ["harvest:referrers:create"], ashby: [], lever: [], workable: [],
};
const ATTRIBUTED_PROVIDERS: readonly AtsEmployerProvider[] = ["greenhouse", "ashby"];
const ERROR_CODES = [
  "auth_expired", "connection_not_active", "duplicate_application", "form_field_missing",
  "job_closed", "job_company_mismatch", "job_not_found", "permission_denied",
  "provider_unavailable", "provider_unsupported", "rate_limited", "referrer_not_matched",
  "request_not_accepted", "scope_missing", "seeker_consent_missing", "validation_failed",
] as const;
const CONSENT_FIELDS = ["full_name", "email", "phone", "resume", "note"] as const;

export type AtsStoreErrorCode =
  | "invalid_input"
  | "company_domain_mismatch"
  | "connection_not_found"
  | "connection_not_active"
  | "provider_unsupported"
  | "request_not_found"
  | "request_not_accepted"
  | "job_company_mismatch"
  | "referrer_not_matched"
  | "seeker_consent_missing"
  | "submission_exists"
  | "submission_not_found"
  | "submission_not_claimable"
  | "lease_active"
  | "connection_busy"
  | "lease_lost"
  | "already_sent"
  | "submission_in_flight"
  | "credential_vault_unavailable"
  | "credential_unavailable"
  | "temporarily_unavailable";

const STATUS_BY_CODE: Record<AtsStoreErrorCode, number> = {
  invalid_input: 400,
  company_domain_mismatch: 400,
  connection_not_found: 404,
  connection_not_active: 409,
  provider_unsupported: 409,
  request_not_found: 404,
  request_not_accepted: 409,
  job_company_mismatch: 409,
  referrer_not_matched: 409,
  seeker_consent_missing: 409,
  submission_exists: 409,
  submission_not_found: 404,
  submission_not_claimable: 409,
  lease_active: 409,
  connection_busy: 409,
  lease_lost: 409,
  already_sent: 409,
  submission_in_flight: 409,
  credential_vault_unavailable: 503,
  credential_unavailable: 409,
  temporarily_unavailable: 503,
};

export class AtsEmployerStoreError extends Error {
  readonly code: AtsStoreErrorCode;
  readonly status: number;
  constructor(code: AtsStoreErrorCode) {
    super(code);
    this.name = "AtsEmployerStoreError";
    this.code = code;
    this.status = STATUS_BY_CODE[code];
  }
}

export type AtsEmployerConnectionView = {
  id: number;
  companyId: number;
  provider: AtsEmployerProvider;
  workspaceId: string;
  companyDomain: string;
  scopes: string[];
  consent: { connectedByEmail: string; agreedAt: string; agreementVersion: string };
  status: AtsConnectionStatus;
  lastVerifiedAt: string;
  credentialRef: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AtsEmployerSubmissionRecord = {
  id: number;
  companyId: number;
  requestId: number;
  connectionId: number;
  provider: AtsEmployerProvider;
  atsJobId: string;
  atsCandidateId: string | null;
  atsApplicationId: string | null;
  atsReferralId: string | null;
  idempotencyKeyHash: string;
  fieldsDigest: string;
  state: AtsSubmissionState;
  errorCode: (typeof ERROR_CODES)[number] | null;
  attemptCount: number;
  consent: {
    referrerActionAt: string;
    seekerApprovedAt: string;
    approvedFields: AtsConsentField[];
    fieldsDigest: string;
    seekerWithdrawnAt: string | null;
  };
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  nextAttemptAt: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
};

function fail(code: AtsStoreErrorCode): never {
  throw new AtsEmployerStoreError(code);
}

async function sanitized<T>(run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch (error) {
    if (error instanceof AtsEmployerStoreError) throw error;
    fail("temporarily_unavailable");
  }
}

const idSchema = z.number().int().min(1).max(2_147_483_647);
const providerSchema = z.enum(["greenhouse", "ashby", "lever", "workable"]);
const connectionStatusSchema = z.enum(["active", "needs_reauth", "scope_missing", "revoked"]);
const updatableConnectionStatusSchema = z.enum(["active", "needs_reauth", "scope_missing"]);
const submissionStateSchema = z.enum(["queued", "sending", "sent", "failed", "needs_reauth", "reconcile_pending"]);
const errorCodeSchema = z.enum(ERROR_CODES);
const consentFieldSchema = z.enum(CONSENT_FIELDS);
const timestampSchema = z.iso.datetime({ offset: false });
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const leaseOwnerSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const externalIdSchema = z.string().trim().min(1).max(200);
const rawExternalIdSchema = z.string().trim().min(1).max(200).nullable().optional();
const domainSchema = z.string().trim().toLowerCase().max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
const emailSchema = z.email().max(254).transform(value => {
  const at = value.lastIndexOf("@");
  return value.slice(0, at + 1) + value.slice(at + 1).toLowerCase();
});

function checkScopes(provider: AtsEmployerProvider, scopes: string[], status: AtsConnectionStatus, ctx: z.RefinementCtx): void {
  const allowed = new Set([...REQUIRED_SCOPES[provider], ...OPTIONAL_SCOPES[provider]]);
  if (new Set(scopes).size !== scopes.length) ctx.addIssue({ code: "custom", path: ["scopes"], message: "scopes must not repeat" });
  for (const scope of scopes) {
    if (!allowed.has(scope)) ctx.addIssue({ code: "custom", path: ["scopes"], message: "scope not allowed for provider" });
  }
  if (status === "active") {
    for (const required of REQUIRED_SCOPES[provider]) {
      if (!scopes.includes(required)) ctx.addIssue({ code: "custom", path: ["scopes"], message: "active connection missing required scope" });
    }
  }
}

const connectionConsentSchema = z.strictObject({
  connectedByEmail: emailSchema,
  agreedAt: timestampSchema,
  agreementVersion: z.string().trim().min(1).max(80),
});

const connectionInputSchema = z.strictObject({
  companyId: idSchema,
  connectedByUserId: idSchema,
  provider: providerSchema,
  workspaceId: externalIdSchema,
  companyDomain: domainSchema,
  scopes: z.array(z.string()).max(20),
  consent: connectionConsentSchema,
  status: updatableConnectionStatusSchema.optional().default("active"),
  lastVerifiedAt: timestampSchema.optional(),
  credential: z.string().min(1).max(8192),
}).superRefine((value, ctx) => {
  checkScopes(value.provider, value.scopes, value.status, ctx);
  const domain = value.consent.connectedByEmail.slice(value.consent.connectedByEmail.lastIndexOf("@") + 1);
  if (domain !== value.companyDomain && !domain.endsWith(`.${value.companyDomain}`)) {
    ctx.addIssue({ code: "custom", path: ["consent", "connectedByEmail"], message: "work email must belong to company domain" });
  }
});

const updateStatusInputSchema = z.strictObject({
  companyId: idSchema, connectionId: idSchema, status: updatableConnectionStatusSchema, lastVerifiedAt: timestampSchema.optional(),
});
const connectionScopeSchema = z.strictObject({ companyId: idSchema, connectionId: idSchema });
const companyScopeSchema = z.strictObject({ companyId: idSchema });

const submissionConsentSchema = z.strictObject({
  referrerActionAt: timestampSchema,
  seekerApprovedAt: timestampSchema,
  approvedFields: z.array(consentFieldSchema).min(1).max(CONSENT_FIELDS.length),
  fieldsDigest: digestSchema,
  seekerWithdrawnAt: timestampSchema.nullable(),
}).superRefine((value, ctx) => {
  if (new Set(value.approvedFields).size !== value.approvedFields.length) {
    ctx.addIssue({ code: "custom", path: ["approvedFields"], message: "approved fields must not repeat" });
  }
  for (const required of ["full_name", "email"] as const) {
    if (!value.approvedFields.includes(required)) ctx.addIssue({ code: "custom", path: ["approvedFields"], message: "missing required consent field" });
  }
  if (value.seekerWithdrawnAt !== null && Date.parse(value.seekerWithdrawnAt) < Date.parse(value.seekerApprovedAt)) {
    ctx.addIssue({ code: "custom", path: ["seekerWithdrawnAt"], message: "withdrawal cannot precede approval" });
  }
});

const createSubmissionSchema = z.strictObject({
  companyId: idSchema,
  requestId: idSchema,
  connectionId: idSchema,
  atsJobId: externalIdSchema,
  fieldsDigest: digestSchema,
  consent: submissionConsentSchema,
  atsCandidateId: rawExternalIdSchema,
}).superRefine((value, ctx) => {
  if (value.fieldsDigest !== value.consent.fieldsDigest) {
    ctx.addIssue({ code: "custom", path: ["fieldsDigest"], message: "field digest must match consent" });
  }
});

const claimInputSchema = z.strictObject({
  companyId: idSchema,
  submissionId: idSchema,
  leaseOwner: leaseOwnerSchema,
  leaseMs: z.number().int().min(ATS_SUBMISSION_LEASE_MIN_MS).max(ATS_SUBMISSION_LEASE_MAX_MS).optional(),
});

const finishInputSchema = z.strictObject({
  companyId: idSchema,
  submissionId: idSchema,
  leaseOwner: leaseOwnerSchema,
  state: z.enum(["sent", "failed", "needs_reauth", "reconcile_pending"]),
  errorCode: errorCodeSchema.nullable().optional(),
  atsCandidateId: rawExternalIdSchema,
  atsApplicationId: rawExternalIdSchema,
  atsReferralId: rawExternalIdSchema,
  nextAttemptAt: timestampSchema.nullable().optional(),
}).superRefine((value, ctx) => {
  const error = value.errorCode ?? null;
  if (value.state === "sent") {
    if (error !== null) ctx.addIssue({ code: "custom", path: ["errorCode"], message: "sent carries no error code" });
    if (!value.atsApplicationId && !value.atsReferralId) ctx.addIssue({ code: "custom", path: ["atsApplicationId"], message: "sent requires provider id" });
    if (value.nextAttemptAt) ctx.addIssue({ code: "custom", path: ["nextAttemptAt"], message: "sent has no next attempt" });
  }
  if (value.state === "failed" && error === null) ctx.addIssue({ code: "custom", path: ["errorCode"], message: "failed requires an error code" });
  if (value.state === "needs_reauth" && value.nextAttemptAt) ctx.addIssue({ code: "custom", path: ["nextAttemptAt"], message: "needs_reauth has no next attempt" });
});

const submissionRequestSchema = z.strictObject({ companyId: idSchema, requestId: idSchema });
const submissionScopeSchema = z.strictObject({ companyId: idSchema, submissionId: idSchema });
const withdrawInputSchema = z.strictObject({ requestId: idSchema });

function parseInput<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) fail("invalid_input");
  return parsed.data;
}

function toDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) fail("temporarily_unavailable");
  return date;
}

function isoOf(value: Date | string): string {
  return toDate(value).toISOString();
}

function normalizeDomain(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, "");
}

function sameDomain(left: string | null | undefined, right: string): boolean {
  return typeof left === "string" && normalizeDomain(left) === normalizeDomain(right);
}

function atsCredentialAad(credentialRef: string): string {
  return `ats-employer-connection:${credentialRef}`;
}

/** Deterministic SHA-256 of the one natural submission identity (request, provider, connection, ATS job). */
export function atsSubmissionIdempotencyKeyHash(input: {
  requestId: number; provider: AtsEmployerProvider; connectionId: number; atsJobId: string;
}): string {
  return createHash("sha256").update(`ats-employer-submission:${input.requestId}:${input.provider}:${input.connectionId}:${input.atsJobId}`).digest("hex");
}

function connectionView(row: typeof atsEmployerConnections.$inferSelect): AtsEmployerConnectionView {
  let scopes: unknown;
  try { scopes = JSON.parse(row.scopesJson); } catch { fail("temporarily_unavailable"); }
  const parsedScopes = z.array(z.string()).max(20).parse(scopes);
  return {
    id: Number(row.id), companyId: Number(row.companyId),
    provider: providerSchema.parse(row.provider),
    workspaceId: row.workspaceId, companyDomain: row.companyDomain, scopes: parsedScopes,
    consent: {
      connectedByEmail: row.connectedByEmail, agreedAt: isoOf(row.consentAgreedAt),
      agreementVersion: row.agreementVersion,
    },
    status: connectionStatusSchema.parse(row.status), lastVerifiedAt: isoOf(row.lastVerifiedAt),
    credentialRef: row.credentialRef ?? null,
    createdAt: isoOf(row.createdAt), updatedAt: isoOf(row.updatedAt),
  };
}

function submissionRecord(row: typeof atsEmployerSubmissions.$inferSelect): AtsEmployerSubmissionRecord {
  let fields: unknown;
  try { fields = JSON.parse(row.approvedFieldsJson); } catch { fail("temporarily_unavailable"); }
  const approvedFields = z.array(consentFieldSchema).min(1).max(CONSENT_FIELDS.length).parse(fields);
  return {
    id: Number(row.id), companyId: Number(row.companyId), requestId: Number(row.referralRequestId),
    connectionId: Number(row.connectionId), provider: providerSchema.parse(row.provider),
    atsJobId: row.atsJobId, atsCandidateId: row.atsCandidateId ?? null,
    atsApplicationId: row.atsApplicationId ?? null, atsReferralId: row.atsReferralId ?? null,
    idempotencyKeyHash: row.idempotencyKeyHash, fieldsDigest: row.fieldsDigest,
    state: submissionStateSchema.parse(row.state),
    errorCode: row.errorCode === null ? null : errorCodeSchema.parse(row.errorCode),
    attemptCount: Number(row.attemptCount),
    consent: {
      referrerActionAt: isoOf(row.referrerActionAt), seekerApprovedAt: isoOf(row.seekerApprovedAt),
      approvedFields, fieldsDigest: row.fieldsDigest,
      seekerWithdrawnAt: row.seekerWithdrawnAt === null ? null : isoOf(row.seekerWithdrawnAt),
    },
    leaseOwner: row.leaseOwner ?? null,
    leaseExpiresAt: row.leaseExpiresAt === null ? null : isoOf(row.leaseExpiresAt),
    nextAttemptAt: row.nextAttemptAt === null ? null : isoOf(row.nextAttemptAt),
    sentAt: row.sentAt === null ? null : isoOf(row.sentAt),
    createdAt: isoOf(row.createdAt), updatedAt: isoOf(row.updatedAt),
  };
}

export function createAtsEmployerStore(db: AtsEmployerStoreDb, deps: AtsEmployerStoreDeps = {}) {
  const vault = deps.vault ?? createAtsCredentialVault();
  const clock = (): Date => {
    const value = deps.clock ? deps.clock() : new Date();
    if (!Number.isFinite(value.getTime())) fail("temporarily_unavailable");
    return value;
  };

  return {
    async upsertConnection(raw: unknown): Promise<AtsEmployerConnectionView> {
      const input = parseInput(connectionInputSchema, raw);
      return sanitized(async () => {
        const now = clock();
        const [company] = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, input.companyId)).limit(1);
        const [domain] = await db.select({ id: companyDomains.id }).from(companyDomains).where(and(
          eq(companyDomains.companyId, input.companyId), eq(companyDomains.domain, input.companyDomain),
        )).limit(1);
        if (!company || !domain) fail("company_domain_mismatch");
        const [owner] = await db.select({ id: users.id }).from(users).where(eq(users.id, input.connectedByUserId)).limit(1);
        if (!owner) fail("invalid_input");
        const credentialRef = randomUUID();
        let credentialCiphertext: string;
        try {
          credentialCiphertext = vault.seal(input.credential, atsCredentialAad(credentialRef));
        } catch (error) {
          if (error instanceof AtsCredentialVaultError) fail("credential_vault_unavailable");
          fail("credential_vault_unavailable");
        }
        const values = {
          companyId: input.companyId, provider: input.provider, workspaceId: input.workspaceId,
          companyDomain: input.companyDomain, scopesJson: JSON.stringify(input.scopes),
          connectedByUserId: input.connectedByUserId, connectedByEmail: input.consent.connectedByEmail,
          consentAgreedAt: toDate(input.consent.agreedAt), agreementVersion: input.consent.agreementVersion,
          status: input.status, lastVerifiedAt: input.lastVerifiedAt ? toDate(input.lastVerifiedAt) : now,
          credentialRef, credentialCiphertext, updatedAt: now,
        };
        const row = await db.transaction(async tx => {
          const [existing] = await tx.select().from(atsEmployerConnections).where(and(
            eq(atsEmployerConnections.companyId, input.companyId),
            eq(atsEmployerConnections.provider, input.provider),
            eq(atsEmployerConnections.workspaceId, input.workspaceId),
          )).limit(1).for("update");
          if (existing) {
            await tx.update(atsEmployerConnections).set(values).where(eq(atsEmployerConnections.id, existing.id));
            return { ...existing, ...values, id: existing.id, createdAt: existing.createdAt };
          }
          const inserted = await tx.insert(atsEmployerConnections).values({ ...values, createdAt: now });
          const id = Number(inserted[0]?.insertId);
          if (!Number.isInteger(id) || id <= 0) fail("temporarily_unavailable");
          return { ...values, id, createdAt: now };
        });
        return connectionView(row);
      });
    },

    async listConnections(raw: unknown): Promise<AtsEmployerConnectionView[]> {
      const input = parseInput(companyScopeSchema, raw);
      return sanitized(async () => {
        const rows = await db.select().from(atsEmployerConnections).where(eq(atsEmployerConnections.companyId, input.companyId)).limit(100);
        if (rows.length > 100) fail("temporarily_unavailable");
        return rows.map(connectionView).sort((a, b) => a.id - b.id);
      });
    },

    async getConnection(raw: unknown): Promise<AtsEmployerConnectionView> {
      const input = parseInput(connectionScopeSchema, raw);
      return sanitized(async () => {
        const [row] = await db.select().from(atsEmployerConnections).where(and(
          eq(atsEmployerConnections.id, input.connectionId), eq(atsEmployerConnections.companyId, input.companyId),
        )).limit(1);
        if (!row) fail("connection_not_found");
        return connectionView(row);
      });
    },

    async updateConnectionStatus(raw: unknown): Promise<AtsEmployerConnectionView> {
      const input = parseInput(updateStatusInputSchema, raw);
      return sanitized(async () => {
        const now = clock();
        const row = await db.transaction(async tx => {
          const [existing] = await tx.select().from(atsEmployerConnections).where(and(
            eq(atsEmployerConnections.id, input.connectionId), eq(atsEmployerConnections.companyId, input.companyId),
          )).limit(1).for("update");
          if (!existing) fail("connection_not_found");
          if (existing.status === "revoked") fail("connection_not_active");
          const values = {
            status: input.status,
            lastVerifiedAt: input.lastVerifiedAt ? toDate(input.lastVerifiedAt) : existing.lastVerifiedAt,
            updatedAt: now,
          };
          await tx.update(atsEmployerConnections).set(values).where(eq(atsEmployerConnections.id, existing.id));
          return { ...existing, ...values };
        });
        return connectionView(row);
      });
    },

    async revokeConnection(raw: unknown): Promise<AtsEmployerConnectionView> {
      const input = parseInput(connectionScopeSchema, raw);
      return sanitized(async () => {
        const now = clock();
        const row = await db.transaction(async tx => {
          const [existing] = await tx.select().from(atsEmployerConnections).where(and(
            eq(atsEmployerConnections.id, input.connectionId), eq(atsEmployerConnections.companyId, input.companyId),
          )).limit(1).for("update");
          if (!existing) fail("connection_not_found");
          if (existing.status === "revoked") return existing;
          const values = { status: "revoked" as const, credentialRef: null, credentialCiphertext: null, updatedAt: now };
          await tx.update(atsEmployerConnections).set(values).where(eq(atsEmployerConnections.id, existing.id));
          return { ...existing, ...values };
        });
        return connectionView(row);
      });
    },

    async readConnectionCredential(raw: unknown): Promise<{ credentialRef: string; credential: string }> {
      const input = parseInput(connectionScopeSchema, raw);
      return sanitized(async () => {
        const [row] = await db.select().from(atsEmployerConnections).where(and(
          eq(atsEmployerConnections.id, input.connectionId), eq(atsEmployerConnections.companyId, input.companyId),
        )).limit(1);
        if (!row) fail("connection_not_found");
        if (row.status === "revoked" || row.credentialRef === null || row.credentialCiphertext === null) fail("credential_unavailable");
        try {
          return { credentialRef: row.credentialRef, credential: vault.open(row.credentialCiphertext, atsCredentialAad(row.credentialRef)) };
        } catch (error) {
          if (error instanceof AtsCredentialVaultError) {
            fail(error.code === "not_configured" || error.code === "invalid_key" ? "credential_vault_unavailable" : "credential_unavailable");
          }
          fail("credential_unavailable");
        }
      });
    },

    async createSubmission(raw: unknown): Promise<AtsEmployerSubmissionRecord> {
      const input = parseInput(createSubmissionSchema, raw);
      return sanitized(async () => {
        const now = clock();
        return db.transaction(async tx => {
          const [connection] = await tx.select().from(atsEmployerConnections).where(and(
            eq(atsEmployerConnections.id, input.connectionId), eq(atsEmployerConnections.companyId, input.companyId),
          )).limit(1).for("update");
          if (!connection) fail("connection_not_found");
          if (connection.status !== "active") fail("connection_not_active");
          const provider = providerSchema.parse(connection.provider);
          if (!ATTRIBUTED_PROVIDERS.includes(provider)) fail("provider_unsupported");

          const [request] = await tx.select({
            id: referralRequests.id, jobId: referralRequests.jobId, referrerId: referralRequests.referrerId,
            status: referralRequests.status, jobCompany: jobs.company,
          }).from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
            .where(eq(referralRequests.id, input.requestId)).limit(1);
          if (!request) fail("request_not_found");
          if (!isPostApprovalReferralStatus(request.status)) fail("request_not_accepted");
          if (!sameDomain(request.jobCompany, connection.companyDomain)) fail("job_company_mismatch");
          if (request.referrerId === null) fail("referrer_not_matched");
          const workProfiles = await tx.select({
            workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt,
          }).from(profiles).where(eq(profiles.userId, request.referrerId)).limit(20);
          const matched = workProfiles.some(profile => profile.workEmailVerifiedAt !== null
            && sameDomain(profile.workEmailDomain, connection.companyDomain));
          if (!matched) fail("referrer_not_matched");
          if (input.consent.seekerWithdrawnAt !== null) fail("seeker_consent_missing");

          const idempotencyKeyHash = atsSubmissionIdempotencyKeyHash({
            requestId: input.requestId, provider, connectionId: connection.id, atsJobId: input.atsJobId,
          });
          const [existing] = await tx.select().from(atsEmployerSubmissions)
            .where(eq(atsEmployerSubmissions.referralRequestId, input.requestId)).limit(1).for("update");
          if (existing) {
            if (Number(existing.companyId) !== input.companyId) fail("request_not_found");
            if (Number(existing.connectionId) === Number(connection.id) && existing.provider === provider
              && existing.atsJobId === input.atsJobId && existing.idempotencyKeyHash === idempotencyKeyHash
              && existing.fieldsDigest === input.fieldsDigest) {
              return submissionRecord(existing);
            }
            fail("submission_exists");
          }
          const values = {
            companyId: input.companyId, connectionId: connection.id, referralRequestId: input.requestId,
            provider, atsJobId: input.atsJobId, atsCandidateId: input.atsCandidateId ?? null,
            atsApplicationId: null, atsReferralId: null, idempotencyKeyHash,
            fieldsDigest: input.fieldsDigest, state: "queued" as const, errorCode: null, attemptCount: 0,
            referrerActionAt: toDate(input.consent.referrerActionAt), seekerApprovedAt: toDate(input.consent.seekerApprovedAt),
            approvedFieldsJson: JSON.stringify(input.consent.approvedFields), seekerWithdrawnAt: null,
            leaseOwner: null, leaseExpiresAt: null, nextAttemptAt: null, sentAt: null,
            createdAt: now, updatedAt: now,
          };
          const inserted = await tx.insert(atsEmployerSubmissions).values(values);
          const id = Number(inserted[0]?.insertId);
          if (!Number.isInteger(id) || id <= 0) fail("temporarily_unavailable");
          return submissionRecord({ ...values, id });
        });
      });
    },

    async listSubmissions(raw: unknown): Promise<AtsEmployerSubmissionRecord[]> {
      const input = parseInput(companyScopeSchema, raw);
      return sanitized(async () => {
        const rows = await db.select().from(atsEmployerSubmissions).where(eq(atsEmployerSubmissions.companyId, input.companyId)).limit(200);
        if (rows.length > 200) fail("temporarily_unavailable");
        return rows.map(submissionRecord).sort((a, b) => a.id - b.id);
      });
    },

    async getSubmissionById(raw: unknown): Promise<AtsEmployerSubmissionRecord> {
      const input = parseInput(submissionScopeSchema, raw);
      return sanitized(async () => {
        const [row] = await db.select().from(atsEmployerSubmissions).where(and(
          eq(atsEmployerSubmissions.id, input.submissionId), eq(atsEmployerSubmissions.companyId, input.companyId),
        )).limit(1);
        if (!row) fail("submission_not_found");
        return submissionRecord(row);
      });
    },

    async getSubmissionByRequest(raw: unknown): Promise<AtsEmployerSubmissionRecord> {
      const input = parseInput(submissionRequestSchema, raw);
      return sanitized(async () => {
        const [row] = await db.select().from(atsEmployerSubmissions).where(and(
          eq(atsEmployerSubmissions.referralRequestId, input.requestId), eq(atsEmployerSubmissions.companyId, input.companyId),
        )).limit(1);
        if (!row) fail("submission_not_found");
        return submissionRecord(row);
      });
    },

    async claimSubmission(raw: unknown): Promise<AtsEmployerSubmissionRecord> {
      const input = parseInput(claimInputSchema, raw);
      return sanitized(async () => {
        const now = clock();
        return db.transaction(async tx => {
          const [initial] = await tx.select().from(atsEmployerSubmissions).where(and(
            eq(atsEmployerSubmissions.id, input.submissionId), eq(atsEmployerSubmissions.companyId, input.companyId),
          )).limit(1);
          if (!initial) fail("submission_not_found");
          const [connection] = await tx.select({ id: atsEmployerConnections.id }).from(atsEmployerConnections).where(and(
            eq(atsEmployerConnections.id, initial.connectionId), eq(atsEmployerConnections.companyId, input.companyId),
          )).limit(1).for("update");
          if (!connection) fail("submission_not_found");
          const [row] = await tx.select().from(atsEmployerSubmissions).where(and(
            eq(atsEmployerSubmissions.id, input.submissionId), eq(atsEmployerSubmissions.companyId, input.companyId),
          )).limit(1).for("update");
          if (!row) fail("submission_not_found");
          if (row.seekerWithdrawnAt !== null) fail("seeker_consent_missing");
          const leaseExpires = row.leaseExpiresAt === null ? null : toDate(row.leaseExpiresAt);
          if (leaseExpires && leaseExpires.getTime() > now.getTime()) fail("lease_active");
          const inFlight = await tx.select({ id: atsEmployerSubmissions.id }).from(atsEmployerSubmissions).where(and(
            eq(atsEmployerSubmissions.connectionId, row.connectionId),
            eq(atsEmployerSubmissions.companyId, input.companyId),
            eq(atsEmployerSubmissions.state, "sending"),
            gt(atsEmployerSubmissions.leaseExpiresAt, now),
          )).limit(2);
          if (inFlight.some(item => Number(item.id) !== Number(row.id))) fail("connection_busy");
          const claimable = row.state === "queued" || row.state === "reconcile_pending"
            || (row.state === "sending" && (!leaseExpires || leaseExpires.getTime() <= now.getTime()));
          if (!claimable) fail("submission_not_claimable");
          const leaseExpiresAt = new Date(now.getTime() + (input.leaseMs ?? ATS_SUBMISSION_LEASE_MS));
          const updated = await tx.update(atsEmployerSubmissions).set({
            state: "sending", errorCode: null, leaseOwner: input.leaseOwner, leaseExpiresAt,
            attemptCount: sql`${atsEmployerSubmissions.attemptCount} + 1`, updatedAt: now,
          }).where(and(eq(atsEmployerSubmissions.id, row.id), eq(atsEmployerSubmissions.companyId, input.companyId)));
          if (Number(updated[0]?.affectedRows ?? 0) !== 1) fail("lease_lost");
          const [fresh] = await tx.select().from(atsEmployerSubmissions)
            .where(eq(atsEmployerSubmissions.id, row.id)).limit(1);
          if (!fresh) fail("temporarily_unavailable");
          return submissionRecord(fresh);
        });
      });
    },

    async finishSubmission(raw: unknown): Promise<AtsEmployerSubmissionRecord> {
      const input = parseInput(finishInputSchema, raw);
      return sanitized(async () => {
        const now = clock();
        return db.transaction(async tx => {
          const [row] = await tx.select().from(atsEmployerSubmissions).where(and(
            eq(atsEmployerSubmissions.id, input.submissionId), eq(atsEmployerSubmissions.companyId, input.companyId),
          )).limit(1).for("update");
          if (!row) fail("submission_not_found");
          const leaseExpires = row.leaseExpiresAt === null ? null : toDate(row.leaseExpiresAt);
          if (row.state !== "sending" || row.leaseOwner !== input.leaseOwner || !leaseExpires
            || leaseExpires.getTime() <= now.getTime()) {
            fail("lease_lost");
          }
          const sent = input.state === "sent";
          const values = {
            state: input.state,
            errorCode: input.errorCode ?? null,
            atsCandidateId: input.atsCandidateId !== undefined ? input.atsCandidateId : row.atsCandidateId,
            atsApplicationId: input.atsApplicationId !== undefined ? input.atsApplicationId : (sent ? null : row.atsApplicationId),
            atsReferralId: input.atsReferralId !== undefined ? input.atsReferralId : (sent ? null : row.atsReferralId),
            leaseOwner: null,
            leaseExpiresAt: null,
            nextAttemptAt: input.nextAttemptAt ? toDate(input.nextAttemptAt) : null,
            sentAt: sent ? now : null,
            updatedAt: now,
          };
          if (sent && !values.atsApplicationId && !values.atsReferralId) fail("invalid_input");
          const updated = await tx.update(atsEmployerSubmissions).set(values).where(and(
            eq(atsEmployerSubmissions.id, row.id), eq(atsEmployerSubmissions.companyId, input.companyId),
            eq(atsEmployerSubmissions.leaseOwner, input.leaseOwner), eq(atsEmployerSubmissions.state, "sending"),
          ));
          if (Number(updated[0]?.affectedRows ?? 0) !== 1) fail("lease_lost");
          return submissionRecord({ ...row, ...values });
        });
      });
    },

    async withdrawSubmissionConsent(raw: unknown): Promise<AtsEmployerSubmissionRecord> {
      const input = parseInput(withdrawInputSchema, raw);
      return sanitized(async () => {
        const now = clock();
        return db.transaction(async tx => {
          const [row] = await tx.select().from(atsEmployerSubmissions)
            .where(eq(atsEmployerSubmissions.referralRequestId, input.requestId)).limit(1).for("update");
          if (!row) fail("submission_not_found");
          if (row.state === "sent") fail("already_sent");
          if (row.state === "sending") fail("submission_in_flight");
          if (row.seekerWithdrawnAt !== null) return submissionRecord(row);
          const values = { seekerWithdrawnAt: now, updatedAt: now };
          await tx.update(atsEmployerSubmissions).set(values).where(eq(atsEmployerSubmissions.id, row.id));
          return submissionRecord({ ...row, ...values });
        });
      });
    },
  };
}
