// ATS-EMPLOYER-submit (D-179, D-553 (3b); packet docs/plans/ATS-employer-submit.md §3–§7, §11):
// orchestration service for employer-authorized ATS referral submissions. It owns no schema, no
// provider transport and no money path: connection/credential/submission storage belongs to
// server/atsEmployerStore.ts and the provider calls to server/atsGreenhouse.ts / server/atsAshby.ts.
//
// Boundaries kept here:
// - The employer's company is derived on the server from the signed-in representative's verified
//   work email domain and the company directory, never from the request body.
// - Every request route re-checks the canonical request participants, accepted state, blocks and
//   own-employer exclusion before any read or provider call.
// - The one submission row per request is the two-sided consent record: the seeker's approval of
//   the exact fields (digest-bound) creates the queued row; the referrer's explicit send claims it
//   under the connection lease and dispatches at most once. Failures leave closed codes only.
// - No candidate values, tokens or provider bodies ever reach a log, error message or receipt.
import { createHash, randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { companies, companyDomains, employerAccounts, jobs, profiles, referralAttachments, referralRequests, userBlocks, users } from "../drizzle/schema";
import {
  ATS_EMPLOYER_CAPABILITIES, ATS_EMPLOYER_CONSENT_FIELDS, atsEmployerConsentIsActive,
  atsEmployerProviderSchema, atsEmployerSupportsAttributedReferral, atsEmployerTruthLabels,
  type AtsEmployerConnection, type AtsEmployerConsentField, type AtsEmployerProvider,
  type AtsEmployerSubmitErrorCode, type AtsEmployerSubmissionConsent, type AtsEmployerTruthLabel,
} from "../shared/atsEmployerSubmit";
import { isPostApprovalReferralStatus } from "../shared/referral";
import { createAshbyClient, type AshbyClient, type AshbyFailure } from "./atsAshby";
import {
  createAtsEmployerStore, AtsEmployerStoreError, type AtsEmployerConnectionView, type AtsEmployerStoreDb,
  type AtsEmployerSubmissionRecord,
} from "./atsEmployerStore";
import {
  fetchGreenhouseToken, findGreenhouseJob, findGreenhouseReferrerForEmail, findGreenhouseSourceId,
  reconcileGreenhouseReferral, submitGreenhouseReferral, type GreenhouseFailure,
} from "./atsGreenhouse";
import { getDb } from "./db";

// ---------------------------------------------------------------------------
// Closed errors
// ---------------------------------------------------------------------------

export type AtsSubmitErrorCode =
  | AtsEmployerSubmitErrorCode
  | "invalid_input" | "forbidden" | "not_found" | "consent_conflict" | "already_sent"
  | "connection_not_found" | "connection_busy" | "temporarily_unavailable" | "identity_unavailable";

const DEFAULT_MESSAGE: Record<AtsSubmitErrorCode, string> = {
  auth_expired: "We couldn't confirm the connection. The company needs to reconnect the ATS.",
  connection_not_active: "We couldn't confirm the connection. The company needs to reconnect the ATS.",
  duplicate_application: "The ATS already has an application for this job.",
  form_field_missing: "We couldn't send this referral: a required detail didn't match the ATS form.",
  job_closed: "The ATS didn't accept this referral: the job is no longer open.",
  job_company_mismatch: "This job does not belong to the company's ATS connection.",
  job_not_found: "The ATS didn't accept this referral: the job is no longer open.",
  permission_denied: "We couldn't confirm the connection. The company needs to reconnect the ATS.",
  provider_unavailable: "Something went wrong on the ATS side; we'll retry safely.",
  provider_unsupported: "This ATS connection cannot record an attributed referral.",
  rate_limited: "The ATS is busy right now. We'll retry safely.",
  referrer_not_matched: "We couldn't confirm your employee record in the company's ATS.",
  request_not_accepted: "This request is not active, so it can't be sent to the ATS.",
  scope_missing: "We couldn't confirm the connection. The company needs to reconnect the ATS with the required permissions.",
  seeker_consent_missing: "The seeker has not allowed sending this referral yet.",
  validation_failed: "We couldn't send this referral: a required detail didn't match the ATS form.",
  invalid_input: "Check the request and try again.",
  forbidden: "You don't have access to do that.",
  not_found: "Not found.",
  consent_conflict: "The seeker's consent was already recorded for different fields.",
  already_sent: "This referral was already sent to the ATS.",
  connection_not_found: "That ATS connection was not found.",
  connection_busy: "The ATS connection is busy with another send right now. Try again shortly.",
  temporarily_unavailable: "This is unavailable right now. Try again shortly.",
  identity_unavailable: "Your account is not available for this right now.",
};

const STATUS_BY_CODE: Partial<Record<AtsSubmitErrorCode, number>> = {
  invalid_input: 400, validation_failed: 400, form_field_missing: 400,
  already_sent: 409, forbidden: 403, referrer_not_matched: 409, seeker_consent_missing: 409, consent_conflict: 409,
  request_not_accepted: 409, connection_not_active: 409, connection_busy: 409, duplicate_application: 409,
  job_closed: 409, job_not_found: 404, job_company_mismatch: 409, provider_unsupported: 409,
  not_found: 404, connection_not_found: 404,
  temporarily_unavailable: 503, provider_unavailable: 503, identity_unavailable: 401,
};

export class AtsSubmitError extends Error {
  readonly code: AtsSubmitErrorCode;
  readonly status: number;
  constructor(code: AtsSubmitErrorCode, status?: number) {
    super(DEFAULT_MESSAGE[code]);
    this.name = "AtsSubmitError";
    this.code = code;
    this.status = status ?? STATUS_BY_CODE[code] ?? 503;
  }
}

function fail(code: AtsSubmitErrorCode, status?: number): never {
  throw new AtsSubmitError(code, status);
}

/** Maps a store refusal to the same closed service vocabulary, never leaking driver text. */
function fromStoreError(error: unknown): never {
  if (error instanceof AtsEmployerStoreError) {
    switch (error.code) {
      case "connection_not_found": fail("connection_not_found");
      case "connection_not_active": fail("connection_not_active");
      case "provider_unsupported": fail("provider_unsupported");
      case "request_not_found": fail("not_found");
      case "request_not_accepted": fail("request_not_accepted");
      case "job_company_mismatch": fail("job_company_mismatch");
      case "referrer_not_matched": fail("referrer_not_matched");
      case "seeker_consent_missing": fail("seeker_consent_missing");
      case "submission_exists": fail("consent_conflict");
      case "submission_not_found": fail("not_found");
      case "submission_not_claimable": fail("consent_conflict");
      case "submission_in_flight": fail("connection_busy");
      case "already_sent": fail("already_sent");
      case "lease_active": fail("connection_busy");
      case "connection_busy": fail("connection_busy");
      case "lease_lost": fail("connection_busy");
      case "credential_unavailable":
      case "credential_vault_unavailable": fail("auth_expired");
      case "invalid_input": fail("invalid_input");
      case "company_domain_mismatch": fail("job_company_mismatch");
      default: fail("temporarily_unavailable");
    }
  }
  if (error instanceof AtsSubmitError) throw error;
  fail("temporarily_unavailable");
}

// ---------------------------------------------------------------------------
// Provider abstraction (default adapters; tests inject fixtures)
// ---------------------------------------------------------------------------

export type AtsProviderFailure = {
  ok: false;
  code: AtsEmployerSubmitErrorCode;
  /** True when the provider may have created the record (5xx, timeout, network, uncertain write). */
  ambiguous?: boolean;
  retryable?: boolean;
  retryAfterSeconds?: number;
  field?: string | null;
};
export type AtsProviderResult<T> = { ok: true; value: T } | AtsProviderFailure;

export type AtsCandidatePayload = { firstName: string; lastName: string; email: string; phone: string | null };

export type AtsProviderOps = {
  greenhouseToken(credential: string): Promise<AtsProviderResult<{ accessToken: string }>>;
  greenhouseReferrer(accessToken: string, email: string): Promise<AtsProviderResult<{ referrerId: number }>>;
  greenhouseJob(accessToken: string, jobId: number): Promise<AtsProviderResult<{ jobId: number }>>;
  greenhouseSourceId(accessToken: string): Promise<AtsProviderResult<{ sourceId: number | null }>>;
  greenhouseSubmit(accessToken: string, input: {
    candidate: AtsCandidatePayload; jobId: number; referrerId: number; sourceId: number | null; candidateId: number | null;
  }): Promise<AtsProviderResult<{ candidateId: number; applicationId: number }>>;
  greenhouseReconcile(accessToken: string, input: {
    candidateId: number; jobId: number; referrerId: number;
  }): Promise<AtsProviderResult<{ applicationId: number; candidateId: number } | null>>;
  ashbyClient(apiKey: string): AshbyClient;
};

function greenhouseFailure(failure: GreenhouseFailure): AtsProviderFailure {
  return {
    ok: false, code: failure.code, ...(failure.ambiguous ? { ambiguous: true } : {}),
    ...(failure.code === "provider_unavailable" || failure.code === "rate_limited" ? { retryable: true } : {}),
    ...(failure.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: failure.retryAfterSeconds }),
    field: failure.field ?? null,
  };
}

function ashbyFailure(failure: AshbyFailure): AtsProviderFailure {
  return {
    ok: false, code: failure.errorCode,
    ...(failure.uncertain ? { ambiguous: true } : {}),
    ...(failure.retryable ? { retryable: true } : {}),
    ...(failure.retryAfterSeconds === null ? {} : { retryAfterSeconds: failure.retryAfterSeconds }),
    field: failure.fieldPath,
  };
}

const greenhouseCredentialSchema = z.strictObject({
  clientId: z.string().trim().min(1).max(200),
  clientSecret: z.string().min(1).max(500),
  sub: z.string().trim().min(1).max(200).optional(),
});

/** Default provider operations built on the two sole-provider adapters; no other transport exists. */
export const defaultAtsProviderOps: AtsProviderOps = {
  async greenhouseToken(credential) {
    let parsed: unknown;
    try { parsed = JSON.parse(credential); } catch { return { ok: false, code: "validation_failed", field: "credential" }; }
    const shape = greenhouseCredentialSchema.safeParse(parsed);
    if (!shape.success) return { ok: false, code: "validation_failed", field: "credential" };
    const result = await fetchGreenhouseToken(shape.data);
    return result.ok ? { ok: true, value: { accessToken: result.value.accessToken } } : greenhouseFailure(result);
  },
  async greenhouseReferrer(accessToken, email) {
    const result = await findGreenhouseReferrerForEmail(accessToken, email);
    return result.ok ? { ok: true, value: { referrerId: result.value.referrerId } } : greenhouseFailure(result);
  },
  async greenhouseJob(accessToken, jobId) {
    const result = await findGreenhouseJob(accessToken, jobId);
    return result.ok ? { ok: true, value: { jobId: result.value.jobId } } : greenhouseFailure(result);
  },
  async greenhouseSourceId(accessToken) {
    const result = await findGreenhouseSourceId(accessToken, {});
    return result.ok ? { ok: true, value: { sourceId: result.value } } : greenhouseFailure(result);
  },
  async greenhouseSubmit(accessToken, input) {
    const result = await submitGreenhouseReferral(accessToken, {
      candidate: input.candidate, jobId: input.jobId, referrerId: input.referrerId, sourceId: input.sourceId,
      candidateId: input.candidateId,
    });
    return result.ok
      ? { ok: true, value: { candidateId: result.value.candidateId, applicationId: result.value.applicationId } }
      : greenhouseFailure(result);
  },
  async greenhouseReconcile(accessToken, input) {
    const result = await reconcileGreenhouseReferral(accessToken, input);
    return result.ok
      ? { ok: true, value: result.value ? { applicationId: result.value.applicationId, candidateId: result.value.candidateId } : null }
      : greenhouseFailure(result);
  },
  ashbyClient(apiKey) {
    return createAshbyClient({ apiKey });
  },
};

// ---------------------------------------------------------------------------
// Actors, job ids and exact-field digests
// ---------------------------------------------------------------------------

/** A signed-in actor as resolved by the session layer; role comes from the server record. */
export type AtsActor = { readonly userId: number; readonly role: "user" | "admin" };

const actorSchema = z.strictObject({ userId: z.number().int().positive(), role: z.enum(["user", "admin"]) });

export type AtsEmployerCompany = {
  readonly companyId: number;
  readonly companyName: string;
  readonly companyDomain: string;
  readonly verifiedWorkEmail: string;
};

/** The directoried company for a job's or email's domain, matching subdomains as the contract allows. */
export function domainMatchesCompany(emailDomain: string, companyDomain: string): boolean {
  const left = emailDomain.trim().toLowerCase();
  const right = companyDomain.trim().toLowerCase();
  return left === right || left.endsWith(`.${right}`);
}

export type AtsExtractedJob = { readonly provider: "greenhouse"; readonly jobId: number; readonly boardToken: string }
  | { readonly provider: "ashby"; readonly jobId: string; readonly boardToken: string };

const GREENHOUSE_HOSTS = new Set(["boards.greenhouse.io", "job-boards.greenhouse.io", "boards.eu.greenhouse.io", "job-boards.eu.greenhouse.io"]);

function normalizeToken(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Reads the provider job id from the request's own job link and checks it belongs to the connected
 * workspace. Never guesses: an unparseable link or a different workspace yields a closed refusal.
 */
export function extractAtsJobFromUrl(value: string | null | undefined, provider: AtsEmployerProvider, workspaceId: string): AtsExtractedJob {
  if (!value) fail("job_not_found");
  let url: URL;
  try { url = new URL(value); } catch { return fail("job_not_found"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") fail("job_not_found");
  if (url.username || url.password || url.port) fail("job_not_found");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const parts = url.pathname.split("/").filter(Boolean);
  const workspace = normalizeToken(workspaceId);

  if (provider === "greenhouse") {
    if (!GREENHOUSE_HOSTS.has(host)) fail("job_not_found");
    const embed = parts[0] === "embed";
    const boardToken = embed ? url.searchParams.get("for") ?? "" : parts[0] ?? "";
    const jobSegment = embed ? url.searchParams.get("gh_jid") ?? "" : parts[0] === "embed" ? "" : parts[2] ?? "";
    if (normalizeToken(boardToken) !== workspace) fail("job_company_mismatch");
    if (!/^[0-9]{1,12}$/.test(jobSegment)) fail("job_not_found");
    if (parts[1] !== "jobs" && !embed) fail("job_not_found");
    const jobId = Number(jobSegment);
    if (!Number.isSafeInteger(jobId) || jobId <= 0) fail("job_not_found");
    return { provider: "greenhouse", jobId, boardToken };
  }
  if (provider === "ashby") {
    if (host !== "jobs.ashbyhq.com") fail("job_not_found");
    const boardToken = parts[0] ?? "";
    if (normalizeToken(boardToken) !== workspace) fail("job_company_mismatch");
    const jobId = parts[1] ?? "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) fail("job_not_found");
    return { provider: "ashby", jobId: jobId.toLowerCase(), boardToken };
  }
  return fail("provider_unsupported");
}

/** The exact candidate fields a submission may carry; EEO, salary and other requests never appear. */
export type AtsExactFields = {
  readonly fullName: string;
  readonly email: string;
  readonly phone: string | null;
  readonly resumeFileName: string | null;
  readonly note: string | null;
};

export function atsFieldsDigest(requestId: number, fields: AtsExactFields): string {
  // Fixed canonical order so the seeker's approval and the referrer's send bind the same bytes.
  return createHash("sha256").update(JSON.stringify([
    "ats-employer-fields-v1", requestId, fields.fullName, fields.email, fields.phone, fields.resumeFileName, fields.note,
  ])).digest("hex");
}

/** Fields that have a value for this request (a seeker cannot approve a field nobody provided). */
export function availableAtsFields(fields: AtsExactFields): AtsEmployerConsentField[] {
  const out: AtsEmployerConsentField[] = [];
  if (fields.fullName.trim()) out.push("full_name");
  if (fields.email.trim()) out.push("email");
  if (fields.phone && fields.phone.trim()) out.push("phone");
  if (fields.resumeFileName && fields.resumeFileName.trim()) out.push("resume");
  if (fields.note && fields.note.trim()) out.push("note");
  return out;
}

/** Narrows the exact values to the fields the seeker approved; the rest are never sent. */
export function approvedAtsFields(fields: AtsExactFields, approved: readonly AtsEmployerConsentField[]): AtsExactFields {
  const set = new Set(approved);
  return {
    fullName: fields.fullName,
    email: fields.email,
    phone: set.has("phone") ? fields.phone : null,
    resumeFileName: set.has("resume") ? fields.resumeFileName : null,
    note: set.has("note") ? fields.note : null,
  };
}

function splitName(fullName: string): AtsCandidatePayload | null {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") || parts[0], email: "", phone: null };
}

// ---------------------------------------------------------------------------
// Service dependencies and input schemas
// ---------------------------------------------------------------------------

type Db = AtsEmployerStoreDb;

export type AtsSubmitServiceDeps = {
  /** Resolves the drizzle database; tests pass an in-memory stand-in. */
  database?: () => Promise<Db | null>;
  /** Override the store (tests pass a store built on the in-memory database). */
  store?: ReturnType<typeof createAtsEmployerStore>;
  provider?: AtsProviderOps;
  now?: () => Date;
  newLeaseOwner?: () => string;
};

export const atsConnectInputSchema = z.strictObject({
  provider: atsEmployerProviderSchema,
  workspaceId: z.string().trim().min(1).max(200),
  scopes: z.array(z.string().trim().min(1).max(80)).max(20),
  agreementVersion: z.string().trim().min(1).max(80),
  credential: z.string().min(1).max(8192),
});
export type AtsConnectInput = z.infer<typeof atsConnectInputSchema>;

export const atsConsentInputSchema = z.strictObject({
  approvedFields: z.array(z.enum(ATS_EMPLOYER_CONSENT_FIELDS)).min(1).max(ATS_EMPLOYER_CONSENT_FIELDS.length),
});

export type AtsConnectionPublicView = Omit<AtsEmployerConnectionView, "credentialRef"> & {
  capability: ReturnType<typeof capabilityOf>;
  missingScopes: string[];
};

function capabilityOf(provider: AtsEmployerProvider) {
  return ATS_EMPLOYER_CAPABILITIES[provider].capability;
}

function publicConnection(connection: AtsEmployerConnectionView): AtsConnectionPublicView {
  const capability = ATS_EMPLOYER_CAPABILITIES[connection.provider];
  const missing = capability.requiredScopes.filter(scope => !connection.scopes.includes(scope));
  const { credentialRef: _hidden, ...rest } = connection;
  return { ...rest, capability: capability.capability, missingScopes: missing };
}

/** The contract-shaped connection view for assertions/tests (never exposes the credentialRef). */
export function contractConnectionView(connection: AtsEmployerConnectionView): AtsEmployerConnection {
  return {
    provider: connection.provider, workspaceId: connection.workspaceId, companyDomain: connection.companyDomain,
    scopes: connection.scopes as AtsEmployerConnection["scopes"], consent: connection.consent,
    status: connection.status, lastVerifiedAt: connection.lastVerifiedAt,
    credentialRef: connection.credentialRef ?? "stored",
  };
}

type RequestRow = {
  readonly id: number; readonly jobId: number; readonly jobSeekerId: number; readonly referrerId: number | null;
  readonly status: string; readonly personalPitch: string; readonly contactEmail: string | null; readonly contactPhone: string | null;
};

type RequestFacts = {
  readonly request: RequestRow;
  readonly jobCompany: string;
  readonly jobTitle: string;
  readonly jobUrl: string | null;
  readonly seekerName: string;
  readonly seekerEmail: string;
  readonly resumeFileName: string | null;
  readonly companyName: string;
  readonly companyId: number | null;
  readonly connection: AtsEmployerConnectionView | null;
  readonly connectionStatus: "none" | "active" | "inactive";
  readonly connectionError: AtsEmployerSubmitErrorCode | null;
};

type ConsentState = "not_connected" | "unsupported_provider" | "awaiting_seeker_consent" | "consented"
  | "withdrawn" | "sending" | "sent_to_ats" | "failed" | "reconcile_pending";

export type AtsSeekerConsentView = {
  readonly state: ConsentState;
  readonly companyName: string;
  readonly provider: AtsEmployerProvider | null;
  readonly fields: ReadonlyArray<{ readonly key: AtsEmployerConsentField; readonly available: boolean }>;
  readonly approvedFields: AtsEmployerConsentField[];
  readonly seekerApprovedAt: string | null;
  readonly seekerWithdrawnAt: string | null;
  readonly sentAt: string | null;
  readonly errorCode: AtsEmployerSubmitErrorCode | null;
};

export type AtsReferrerSubmitView = {
  readonly label: AtsEmployerTruthLabel;
  readonly copy: ReturnType<typeof atsEmployerTruthLabels>;
  readonly provider: AtsEmployerProvider | null;
  readonly preview: { readonly fullName: string; readonly email: string; readonly phone: string | null; readonly resumeFileName: string | null; readonly note: string | null } | null;
  readonly receipt: { readonly state: string; readonly sentAt: string | null; readonly providerReference: string | null } | null;
};

export type AtsSubmissionReceiptView = {
  readonly state: AtsEmployerSubmissionRecord["state"];
  readonly errorCode: AtsEmployerSubmitErrorCode | null;
  readonly sentAt: string | null;
  readonly provider: AtsEmployerProvider;
  readonly providerReference: string | null;
};

function baselineMessageFor(code: AtsEmployerSubmitErrorCode): string {
  return DEFAULT_MESSAGE[code];
}

// ---------------------------------------------------------------------------
// Service factory
// ---------------------------------------------------------------------------

export function createAtsEmployerSubmitService(deps: AtsSubmitServiceDeps = {}) {
  const provider = deps.provider ?? defaultAtsProviderOps;
  const clock = (): Date => {
    const value = deps.now ? deps.now() : new Date();
    if (!Number.isFinite(value.getTime())) fail("temporarily_unavailable");
    return value;
  };
  const leaseOwner = deps.newLeaseOwner ?? (() => randomUUID());
  const database = async (): Promise<Db> => {
    const db = deps.database ? await deps.database() : await getDb();
    if (!db) fail("temporarily_unavailable");
    return db;
  };
  let cachedStore: ReturnType<typeof createAtsEmployerStore> | null = deps.store ?? null;
  const store = async (): Promise<ReturnType<typeof createAtsEmployerStore>> => {
    if (cachedStore) return cachedStore;
    cachedStore = createAtsEmployerStore(await database(), { clock });
    return cachedStore;
  };
  const safe = async <T>(run: () => Promise<T>): Promise<T> => {
    try { return await run(); }
    catch (error) { return fromStoreError(error); }
  };

  async function readUser(db: Db, userId: number) {
    const [row] = await db.select({
      id: users.id, name: users.name, email: users.email, openId: users.openId,
      canonicalPersonId: users.canonicalPersonId, role: users.role, suspended: users.suspended,
    }).from(users).where(eq(users.id, userId)).limit(1);
    return row ?? null;
  }

  async function readProfile(db: Db, userId: number) {
    const [row] = await db.select({
      accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain,
      workEmailVerifiedAt: profiles.workEmailVerifiedAt, workEmailBouncedAt: profiles.workEmailBouncedAt,
      currentTitle: profiles.currentTitle, company: profiles.company,
    }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
    return row ?? null;
  }

  /**
   * The emails of the person behind this account whose domain matches `companyDomain`, preferring the
   * work-email account. Exactly one distinct address is required: ambiguity refuses, never guesses.
   */
  async function verifiedWorkEmailFor(db: Db, userId: number, companyDomain: string): Promise<string | null> {
    const user = await readUser(db, userId);
    if (!user) return null;
    const candidates = new Set<string>();
    const add = (raw: string | null | undefined) => {
      if (!raw) return;
      const value = raw.trim();
      const at = value.lastIndexOf("@");
      if (at <= 0 || at === value.length - 1) return;
      const domain = value.slice(at + 1).toLowerCase();
      if (domainMatchesCompany(domain, companyDomain)) candidates.add(`${value.slice(0, at)}@${domain}`);
    };
    const addAccount = (row: { openId: string; email: string | null } | null | undefined) => {
      if (!row) return;
      if (row.openId.startsWith("workemail_")) add(row.openId.slice("workemail_".length));
      add(row.email);
    };
    addAccount(user);
    if (user.canonicalPersonId !== null) {
      const siblings = await db.select({ id: users.id, openId: users.openId, email: users.email })
        .from(users).where(eq(users.canonicalPersonId, user.canonicalPersonId)).limit(20);
      for (const sibling of siblings) addAccount(sibling);
    }
    if (candidates.size !== 1) return null;
    return Array.from(candidates)[0];
  }

  /** The signed-in employer representative's company, from the server's verified work email only. */
  async function resolveEmployerCompany(actor: AtsActor): Promise<AtsEmployerCompany> {
    const parsedActor = actorSchema.safeParse(actor);
    if (!parsedActor.success) fail("identity_unavailable");
    return safe(async () => {
      const db = await database();
      const user = await readUser(db, parsedActor.data.userId);
      if (!user || user.suspended) fail("identity_unavailable");
      const profile = await readProfile(db, user.id);
      if (!profile?.workEmailVerifiedAt || profile.workEmailBouncedAt) fail("forbidden");
      // Employer capability comes from the employer account an administrator approved on
      // /admin/approvals, not from profiles.accountType: that column also carries referrer
      // identity, so an approved employer whose profile still reads referrer (or job_seeker)
      // would otherwise be shut out here, and an application nobody approved would get in.
      const [approvedEmployer] = await db.select({ id: employerAccounts.id }).from(employerAccounts)
        .where(and(eq(employerAccounts.userId, user.id), eq(employerAccounts.approvalStatus, "approved"))).limit(1);
      if (!(approvedEmployer || user.role === "admin")) fail("forbidden");
      const emailDomain = (profile.workEmailDomain ?? "").trim().toLowerCase();
      if (!emailDomain) fail("forbidden");
      const allDomains = await db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain })
        .from(companyDomains).limit(5000);
      const matches = new Map<number, string>();
      for (const row of allDomains) {
        if (domainMatchesCompany(emailDomain, row.domain)) matches.set(Number(row.companyId), row.domain);
      }
      if (matches.size !== 1) fail("forbidden");
      const [companyId, companyDomain] = Array.from(matches.entries())[0];
      const [company] = await db.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1);
      if (!company) fail("forbidden");
      const verifiedWorkEmail = await verifiedWorkEmailFor(db, user.id, companyDomain);
      if (!verifiedWorkEmail) fail("forbidden");
      return { companyId: Number(company.id), companyName: company.name, companyDomain, verifiedWorkEmail };
    });
  }

  async function readRequestFacts(db: Db, requestId: number, opts: { withConnection?: boolean } = {}): Promise<RequestFacts | null> {
    const [request] = await db.select({
      id: referralRequests.id, jobId: referralRequests.jobId, jobSeekerId: referralRequests.jobSeekerId,
      referrerId: referralRequests.referrerId, status: referralRequests.status,
      personalPitch: referralRequests.personalPitch, contactEmail: referralRequests.contactEmail,
      contactPhone: referralRequests.contactPhone,
    }).from(referralRequests).where(eq(referralRequests.id, requestId)).limit(1);
    if (!request) return null;
    const [job] = await db.select({ company: jobs.company, title: jobs.title, url: jobs.targetRoleUrl })
      .from(jobs).where(eq(jobs.id, request.jobId)).limit(1);
    if (!job) return null;
    const companyDomain = job.company.trim().toLowerCase();
    const seeker = await readUser(db, Number(request.jobSeekerId));
    const [attachment] = await db.select({ fileName: referralAttachments.fileName })
      .from(referralAttachments).where(eq(referralAttachments.referralRequestId, requestId)).limit(1);
    const directory = await companyForDomain(db, companyDomain);
    let connection: AtsEmployerConnectionView | null = null;
    let connectionStatus: RequestFacts["connectionStatus"] = "none";
    let connectionError: AtsEmployerSubmitErrorCode | null = null;
    if (opts.withConnection && directory) {
      const rows = await safe(() => store().then(s => s.listConnections({ companyId: directory.id })));
      const active = rows.filter(row => row.status === "active");
      const pickFrom = active.length > 0 ? active : rows;
      if (pickFrom.length > 0) {
        // Prefer the connection whose provider is attributed and whose workspace matches the job link.
        const attributed = pickFrom.filter(row => atsEmployerSupportsAttributedReferral(row.provider));
        const chosen = attributed[0] ?? pickFrom[0];
        connection = chosen;
        if (chosen.status === "active") connectionStatus = "active";
        else {
          connectionStatus = "inactive";
          connectionError = chosen.status === "needs_reauth" ? "auth_expired"
            : chosen.status === "scope_missing" ? "scope_missing" : "connection_not_active";
        }
      }
    }
    return {
      request: {
        id: Number(request.id), jobId: Number(request.jobId), jobSeekerId: Number(request.jobSeekerId),
        referrerId: request.referrerId === null || request.referrerId === undefined ? null : Number(request.referrerId),
        status: String(request.status), personalPitch: request.personalPitch ?? "",
        contactEmail: request.contactEmail ?? null, contactPhone: request.contactPhone ?? null,
      },
      jobCompany: companyDomain, jobTitle: job.title, jobUrl: job.url ?? null,
      seekerName: (seeker?.name ?? "").trim(), seekerEmail: (request.contactEmail ?? seeker?.email ?? "").trim(),
      resumeFileName: attachment?.fileName ?? null,
      companyName: directory?.name ?? companyDomain, companyId: directory?.id ?? null,
      connection, connectionStatus, connectionError,
    };
  }

  async function companyForDomain(db: Db, companyDomain: string): Promise<{ id: number; name: string; domain: string } | null> {
    const rows = await db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain })
      .from(companyDomains).limit(5000);
    const matches = rows.filter(row => domainMatchesCompany(companyDomain, row.domain));
    if (matches.length === 0) return null;
    const exact = matches.find(row => row.domain.toLowerCase() === companyDomain) ?? matches[0];
    const [company] = await db.select({ id: companies.id, name: companies.name }).from(companies)
      .where(eq(companies.id, exact.companyId)).limit(1);
    if (!company) return null;
    return { id: Number(company.id), name: company.name, domain: exact.domain };
  }

  async function blockedPair(db: Db, left: number, right: number): Promise<boolean> {
    const rows = await db.select({ id: userBlocks.id }).from(userBlocks).where(and(eq(userBlocks.blockerUserId, left), eq(userBlocks.blockedUserId, right))).limit(1);
    if (rows.length > 0) return true;
    const reverse = await db.select({ id: userBlocks.id }).from(userBlocks).where(and(eq(userBlocks.blockerUserId, right), eq(userBlocks.blockedUserId, left))).limit(1);
    return reverse.length > 0;
  }

  async function isOwnEmployer(db: Db, seekerUserId: number, companyDomain: string): Promise<boolean> {
    const seeker = await readUser(db, seekerUserId);
    if (!seeker) return false;
    const ids = new Set<number>([seeker.id]);
    if (seeker.canonicalPersonId !== null) {
      const siblings = await db.select({ id: users.id }).from(users).where(eq(users.canonicalPersonId, seeker.canonicalPersonId)).limit(20);
      for (const sibling of siblings) ids.add(Number(sibling.id));
    }
    const rows = await db.select({ workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt })
      .from(profiles).where(and(inArray(profiles.userId, Array.from(ids)), isNotNull(profiles.workEmailVerifiedAt))).limit(20);
    return rows.some(row => typeof row.workEmailDomain === "string" && domainMatchesCompany(row.workEmailDomain, companyDomain));
  }

  function exactFieldsOf(facts: RequestFacts): AtsExactFields {
    return {
      fullName: facts.seekerName, email: facts.seekerEmail, phone: facts.request.contactPhone,
      resumeFileName: facts.resumeFileName, note: facts.request.personalPitch || null,
    };
  }

  function consentStateOf(facts: RequestFacts, submission: AtsEmployerSubmissionRecord | null): ConsentState {
    if (!facts.connection) return "not_connected";
    if (!atsEmployerSupportsAttributedReferral(facts.connection.provider)) return "unsupported_provider";
    if (!submission) return "awaiting_seeker_consent";
    if (submission.state === "sent") return "sent_to_ats";
    if (submission.state === "sending") return "sending";
    if (submission.state === "reconcile_pending") return "reconcile_pending";
    if (submission.state === "failed" || submission.state === "needs_reauth") return "failed";
    if (submission.consent.seekerWithdrawnAt !== null) return "withdrawn";
    return atsEmployerConsentIsActive(atsEmployerSubmissionConsentSchemaFromRecord(submission)) ? "consented" : "withdrawn";
  }

  function atsEmployerSubmissionConsentSchemaFromRecord(submission: AtsEmployerSubmissionRecord): AtsEmployerSubmissionConsent {
    return {
      referrerActionAt: submission.consent.referrerActionAt,
      seekerApprovedAt: submission.consent.seekerApprovedAt,
      approvedFields: submission.consent.approvedFields as AtsEmployerConsentField[],
      fieldsDigest: submission.consent.fieldsDigest,
      seekerWithdrawnAt: submission.consent.seekerWithdrawnAt,
    };
  }

  async function submissionFor(facts: RequestFacts): Promise<AtsEmployerSubmissionRecord | null> {
    if (!facts.companyId) return null;
    try {
      return await (await store()).getSubmissionByRequest({ companyId: facts.companyId, requestId: facts.request.id });
    } catch (error) {
      if (error instanceof AtsEmployerStoreError && error.code === "submission_not_found") return null;
      return fromStoreError(error);
    }
  }

  /** Provider-facing failure → store finish state. Permanent codes fail closed; retryable ones stay safe. */
  async function finishFromProviderFailure(
    s: Awaited<ReturnType<typeof store>>, facts: RequestFacts, submission: AtsEmployerSubmissionRecord,
    owner: string, failure: AtsProviderFailure, stage: "pre" | "write" = "write",
  ): Promise<AtsEmployerSubmissionRecord> {
    const companyId = facts.companyId as number;
    const connection = facts.connection;
    const now = clock();
    if (failure.code === "auth_expired") {
      if (connection) await s.updateConnectionStatus({ companyId, connectionId: connection.id, status: "needs_reauth" });
      return s.finishSubmission({ companyId, submissionId: submission.id, leaseOwner: owner, state: "needs_reauth", errorCode: "auth_expired" });
    }
    if (failure.code === "scope_missing" || failure.code === "permission_denied") {
      if (connection) await s.updateConnectionStatus({ companyId, connectionId: connection.id, status: "scope_missing" });
      return s.finishSubmission({ companyId, submissionId: submission.id, leaseOwner: owner, state: "failed", errorCode: failure.code });
    }
    // An ambiguous write outcome may have created the record: keep the amount closed and read back later,
    // never claim success and never create a second record blindly. A 429 before any write is safe to retry.
    const retryable = Boolean(failure.ambiguous) || failure.code === "provider_unavailable" || failure.code === "rate_limited";
    if (retryable && (stage === "write" || failure.code === "rate_limited")) {
      const seconds = Math.max(1, Math.min(3600, failure.retryAfterSeconds ?? 60));
      const nextAttemptAt = new Date(now.getTime() + seconds * 1000).toISOString();
      return s.finishSubmission({ companyId, submissionId: submission.id, leaseOwner: owner, state: "reconcile_pending", errorCode: failure.code, nextAttemptAt });
    }
    return s.finishSubmission({ companyId, submissionId: submission.id, leaseOwner: owner, state: "failed", errorCode: failure.code });
  }

  function recordReference(submission: AtsEmployerSubmissionRecord): string | null {
    return submission.atsApplicationId ?? submission.atsReferralId ?? null;
  }

  function receiptView(submission: AtsEmployerSubmissionRecord): AtsSubmissionReceiptView {
    return {
      state: submission.state, errorCode: submission.errorCode as AtsEmployerSubmitErrorCode | null,
      sentAt: submission.sentAt, provider: submission.provider as AtsEmployerProvider,
      providerReference: recordReference(submission),
    };
  }

  // -------- Employer representative: connections --------

  async function listConnections(actor: AtsActor): Promise<AtsConnectionPublicView[]> {
    const company = await resolveEmployerCompany(actor);
    return safe(async () => {
      const rows = await (await store()).listConnections({ companyId: company.companyId });
      return rows.map(publicConnection);
    });
  }

  async function connect(actor: AtsActor, raw: unknown): Promise<AtsConnectionPublicView> {
    const company = await resolveEmployerCompany(actor);
    const parsed = atsConnectInputSchema.safeParse(raw);
    if (!parsed.success) fail("invalid_input");
    const input = parsed.data;
    const capability = ATS_EMPLOYER_CAPABILITIES[input.provider];
    const allowed = new Set<string>([...capability.requiredScopes, ...capability.optionalScopes]);
    if (new Set(input.scopes).size !== input.scopes.length) fail("invalid_input");
    for (const scope of input.scopes) if (!allowed.has(scope)) fail("invalid_input");
    const missing = capability.requiredScopes.filter(scope => !input.scopes.includes(scope));
    if (missing.length > 0) fail("scope_missing");
    return safe(async () => {
      const now = clock().toISOString();
      const connection = await (await store()).upsertConnection({
        companyId: company.companyId, connectedByUserId: actor.userId, provider: input.provider,
        workspaceId: input.workspaceId, companyDomain: company.companyDomain,
        scopes: input.scopes,
        consent: { connectedByEmail: company.verifiedWorkEmail, agreedAt: now, agreementVersion: input.agreementVersion },
        status: "active", lastVerifiedAt: now, credential: input.credential,
      });
      return publicConnection(connection);
    });
  }

  async function disconnect(actor: AtsActor, connectionId: number): Promise<AtsConnectionPublicView> {
    const company = await resolveEmployerCompany(actor);
    if (!Number.isSafeInteger(connectionId) || connectionId <= 0) fail("invalid_input");
    return safe(async () => {
      const revoked = await (await store()).revokeConnection({ companyId: company.companyId, connectionId });
      return publicConnection(revoked);
    });
  }

  // -------- Seeker: consent over the exact fields --------

  async function seekerRequestFacts(actor: AtsActor, requestId: number): Promise<{ db: Db; facts: RequestFacts }> {
    const parsedActor = actorSchema.safeParse(actor);
    if (!parsedActor.success) fail("identity_unavailable");
    if (!Number.isSafeInteger(requestId) || requestId <= 0) fail("not_found");
    const db = await database();
    const actorUser = await readUser(db, parsedActor.data.userId);
    if (!actorUser || actorUser.suspended) fail("identity_unavailable");
    const facts = await readRequestFacts(db, requestId, { withConnection: true });
    if (!facts) fail("not_found");
    return { db, facts };
  }

  async function seekerOwnedRequest(actor: AtsActor, requestId: number): Promise<{ db: Db; facts: RequestFacts }> {
    const loaded = await seekerRequestFacts(actor, requestId);
    if (loaded.facts.request.jobSeekerId !== actor.userId) fail("not_found");
    return loaded;
  }

  function consentView(facts: RequestFacts, submission: AtsEmployerSubmissionRecord | null): AtsSeekerConsentView {
    const fields = exactFieldsOf(facts);
    const available = new Set(availableAtsFields(fields));
    const state = consentStateOf(facts, submission);
    return {
      state, companyName: facts.companyName,
      provider: facts.connection ? facts.connection.provider : null,
      fields: ATS_EMPLOYER_CONSENT_FIELDS.map(key => ({ key, available: available.has(key) })),
      approvedFields: submission ? (submission.consent.approvedFields as AtsEmployerConsentField[]) : [],
      seekerApprovedAt: submission ? submission.consent.seekerApprovedAt : null,
      seekerWithdrawnAt: submission ? submission.consent.seekerWithdrawnAt : null,
      sentAt: submission ? submission.sentAt : null,
      errorCode: submission ? (submission.errorCode as AtsEmployerSubmitErrorCode | null) : null,
    };
  }

  async function getSeekerConsent(actor: AtsActor, requestId: number): Promise<AtsSeekerConsentView> {
    const { facts } = await seekerOwnedRequest(actor, requestId);
    const submission = await submissionFor(facts);
    return consentView(facts, submission);
  }

  async function approveSeekerConsent(actor: AtsActor, requestId: number, raw: unknown): Promise<AtsSeekerConsentView> {
    const parsed = atsConsentInputSchema.safeParse(raw);
    if (!parsed.success) fail("invalid_input");
    const { db, facts } = await seekerOwnedRequest(actor, requestId);
    if (!isPostApprovalReferralStatus(facts.request.status) || facts.request.referrerId === null) fail("request_not_accepted");
    if (await blockedPair(db, facts.request.jobSeekerId, facts.request.referrerId)) fail("not_found");
    if (await isOwnEmployer(db, facts.request.jobSeekerId, facts.jobCompany)) fail("forbidden");
    if (!facts.connection) fail("connection_not_active");
    if (!atsEmployerSupportsAttributedReferral(facts.connection.provider)) fail("provider_unsupported");
    if (facts.connection.status !== "active") fail(facts.connectionError ?? "connection_not_active");
    const missingScopes = ATS_EMPLOYER_CAPABILITIES[facts.connection.provider].requiredScopes.filter(scope => !facts.connection!.scopes.includes(scope));
    if (missingScopes.length > 0) fail("scope_missing");
    const atsJob = extractAtsJobFromUrl(facts.jobUrl, facts.connection.provider, facts.connection.workspaceId);
    const fields = exactFieldsOf(facts);
    const available = new Set(availableAtsFields(fields));
    const approved = Array.from(new Set(parsed.data.approvedFields));
    if (new Set(parsed.data.approvedFields).size !== parsed.data.approvedFields.length) fail("invalid_input");
    if (!approved.includes("full_name") || !approved.includes("email")) fail("invalid_input");
    for (const field of approved) if (!available.has(field)) fail("validation_failed");
    const digest = atsFieldsDigest(requestId, approvedAtsFields(fields, approved));
    const existing = await submissionFor(facts);
    if (existing) {
      if (existing.provider === facts.connection.provider && existing.connectionId === facts.connection.id
        && existing.fieldsDigest === digest && existing.atsJobId === String(atsJob.jobId)
        && existing.consent.seekerWithdrawnAt === null) {
        return consentView(facts, existing);
      }
      if (existing.state === "sent") fail("duplicate_application");
      fail("consent_conflict");
    }
    const now = clock().toISOString();
    const created = await safe(() => store().then(s => s.createSubmission({
      companyId: facts.companyId as number, requestId, connectionId: facts.connection!.id,
      atsJobId: String(atsJob.jobId), fieldsDigest: digest,
      consent: { referrerActionAt: now, seekerApprovedAt: now, approvedFields: approved, fieldsDigest: digest, seekerWithdrawnAt: null },
      atsCandidateId: null,
    })));
    return consentView(facts, created);
  }

  async function withdrawSeekerConsent(actor: AtsActor, requestId: number): Promise<AtsSeekerConsentView> {
    const { facts } = await seekerOwnedRequest(actor, requestId);
    const existing = await submissionFor(facts);
    if (!existing) fail("not_found");
    const updated = await safe(() => store().then(s => s.withdrawSubmissionConsent({ requestId })));
    return consentView(facts, updated);
  }

  // -------- Referrer: truth label and idempotent send --------

  async function referrerRequest(actor: AtsActor, requestId: number): Promise<{ db: Db; facts: RequestFacts; submission: AtsEmployerSubmissionRecord | null }> {
    const parsedActor = actorSchema.safeParse(actor);
    if (!parsedActor.success) fail("identity_unavailable");
    if (!Number.isSafeInteger(requestId) || requestId <= 0) fail("not_found");
    const db = await database();
    const actorUser = await readUser(db, parsedActor.data.userId);
    if (!actorUser || actorUser.suspended) fail("identity_unavailable");
    const facts = await readRequestFacts(db, requestId, { withConnection: true });
    if (!facts || facts.request.referrerId !== parsedActor.data.userId) fail("not_found");
    if (await blockedPair(db, facts.request.jobSeekerId, parsedActor.data.userId)) fail("not_found");
    return { db, facts, submission: await submissionFor(facts) };
  }

  async function referrerMatchesCompany(db: Db, referrerId: number, companyDomain: string): Promise<boolean> {
    const profile = await readProfile(db, referrerId);
    if (!profile?.workEmailVerifiedAt || profile.workEmailBouncedAt) return false;
    if (!profile.workEmailDomain || !domainMatchesCompany(profile.workEmailDomain, companyDomain)) return false;
    return (await verifiedWorkEmailFor(db, referrerId, companyDomain)) !== null;
  }

  function truthLabelFor(facts: RequestFacts, submission: AtsEmployerSubmissionRecord | null, referrerMatched: boolean): AtsEmployerTruthLabel {
    const companyName = facts.companyName;
    if (!facts.connection) return { state: "not_connected", companyName };
    const provider = facts.connection.provider;
    if (provider !== "greenhouse" && provider !== "ashby") {
      return { state: "unsupported_provider", companyName, provider };
    }
    if (!isPostApprovalReferralStatus(facts.request.status)) {
      return { state: "failed", companyName, provider, errorCode: "request_not_accepted" };
    }
    if (facts.connection.status !== "active") {
      return { state: "failed", companyName, provider, errorCode: facts.connectionError ?? "connection_not_active" };
    }
    if (!referrerMatched) return { state: "referrer_not_matched", companyName, provider };
    if (!submission) return { state: "awaiting_seeker_consent", companyName, provider };
    if (submission.state === "sent") {
      return {
        state: "sent_to_ats", companyName, provider, sentAt: submission.sentAt as string,
        providerReference: recordReference(submission),
      };
    }
    if (submission.state === "sending") return { state: "sending", companyName, provider };
    if (submission.state === "reconcile_pending") return { state: "reconcile_pending", companyName, provider };
    if (submission.state === "failed" || submission.state === "needs_reauth") {
      return { state: "failed", companyName, provider, errorCode: (submission.errorCode as AtsEmployerSubmitErrorCode | null) ?? "provider_unavailable" };
    }
    if (submission.consent.seekerWithdrawnAt !== null) return { state: "awaiting_seeker_consent", companyName, provider };
    return { state: "ready_to_send", companyName, provider, seekerFirstName: facts.seekerName.split(/\s+/)[0] || "the candidate" };
  }

  async function getReferrerSubmitState(actor: AtsActor, requestId: number): Promise<AtsReferrerSubmitView> {
    const { db, facts, submission } = await referrerRequest(actor, requestId);
    const matched = facts.connection ? await referrerMatchesCompany(db, actor.userId, facts.jobCompany) : false;
    const label = truthLabelFor(facts, submission, matched);
    const fields = exactFieldsOf(facts);
    const preview = label.state === "ready_to_send"
      ? { fullName: fields.fullName, email: fields.email, phone: fields.phone, resumeFileName: fields.resumeFileName, note: fields.note }
      : null;
    return {
      label, copy: atsEmployerTruthLabels(label),
      provider: facts.connection ? facts.connection.provider : null,
      preview,
      receipt: submission ? { state: submission.state, sentAt: submission.sentAt, providerReference: recordReference(submission) } : null,
    };
  }

  async function sendReferral(actor: AtsActor, requestId: number): Promise<AtsSubmissionReceiptView> {
    const { db, facts, submission } = await referrerRequest(actor, requestId);
    if (!isPostApprovalReferralStatus(facts.request.status)) fail("request_not_accepted");
    if (!facts.connection) fail("connection_not_active");
    const connection = facts.connection;
    if (!atsEmployerSupportsAttributedReferral(connection.provider)) fail("provider_unsupported");
    if (connection.status !== "active") fail(facts.connectionError ?? "connection_not_active");
    const missingScopes = ATS_EMPLOYER_CAPABILITIES[connection.provider].requiredScopes.filter(scope => !connection.scopes.includes(scope));
    if (missingScopes.length > 0) fail("scope_missing");
    if (!(await referrerMatchesCompany(db, actor.userId, facts.jobCompany))) fail("referrer_not_matched");
    if (!submission) fail("seeker_consent_missing");
    if (submission.consent.seekerWithdrawnAt !== null) fail("seeker_consent_missing");
    if (submission.connectionId !== connection.id || submission.provider !== connection.provider) fail("connection_not_active");
    if (submission.state === "sent" || submission.state === "failed" || submission.state === "needs_reauth") return receiptView(submission);

    const fields = exactFieldsOf(facts);
    const approved = submission.consent.approvedFields as AtsEmployerConsentField[];
    const candidateFields = approvedAtsFields(fields, approved);
    const digest = atsFieldsDigest(requestId, candidateFields);
    // The consent is bound to the exact values approved; changed values need fresh consent, never a silent send.
    if (digest !== submission.fieldsDigest) fail("seeker_consent_missing");

    if (submission.state === "sending") {
      const lease = submission.leaseExpiresAt ? Date.parse(submission.leaseExpiresAt) : 0;
      if (lease > clock().getTime()) return receiptView(submission);
    }

    const atsJob = extractAtsJobFromUrl(facts.jobUrl, connection.provider, connection.workspaceId);
    const nameParts = splitName(candidateFields.fullName);
    if (!nameParts) fail("form_field_missing");
    if (!candidateFields.email.trim()) fail("form_field_missing");
    const payload: AtsCandidatePayload = { ...nameParts, email: candidateFields.email.trim(), phone: candidateFields.phone };
    const referrerEmail = await verifiedWorkEmailFor(db, actor.userId, connection.companyDomain);
    if (!referrerEmail) fail("referrer_not_matched");

    const s = await store();
    const companyId = facts.companyId as number;
    let credential: string;
    try {
      credential = (await s.readConnectionCredential({ companyId, connectionId: connection.id })).credential;
    } catch (error) {
      return fromStoreError(error);
    }

    const previousState = submission.state;
    // claimSubmission clears errorCode on the sending row; the pre-claim code tells the dispatcher
    // whether a 429 arrived before any provider write (safe to create afresh) or after one (reconcile).
    const previousErrorCode = submission.errorCode as AtsEmployerSubmitErrorCode | null;
    const owner = leaseOwner();
    let claimed: AtsEmployerSubmissionRecord;
    try {
      claimed = await s.claimSubmission({ companyId, submissionId: submission.id, leaseOwner: owner });
    } catch (error) {
      return fromStoreError(error);
    }
    try {
      if (connection.provider === "greenhouse") {
        return await dispatchGreenhouse(s, facts, connection, claimed, owner, credential,
          atsJob as { provider: "greenhouse"; jobId: number }, payload, referrerEmail, previousState, previousErrorCode);
      }
      return await dispatchAshby(s, facts, connection, claimed, owner, credential,
        atsJob as { provider: "ashby"; jobId: string }, payload, candidateFields, referrerEmail, previousState);
    } catch (error) {
      if (error instanceof AtsSubmitError) throw error;
      return fromStoreError(error);
    }
  }

  async function dispatchGreenhouse(
    s: Awaited<ReturnType<typeof store>>, facts: RequestFacts, connection: AtsEmployerConnectionView,
    claimed: AtsEmployerSubmissionRecord, owner: string, credential: string,
    atsJob: { provider: "greenhouse"; jobId: number }, payload: AtsCandidatePayload,
    referrerEmail: string, previousState: AtsEmployerSubmissionRecord["state"],
    previousErrorCode: AtsEmployerSubmitErrorCode | null,
  ): Promise<AtsSubmissionReceiptView> {
    const companyId = facts.companyId as number;
    const finishFailure = async (failure: AtsProviderFailure, stage: "pre" | "write" = "write") =>
      receiptView(await finishFromProviderFailure(s, facts, claimed, owner, failure, stage));
    const token = await provider.greenhouseToken(credential);
    if (!token.ok) return finishFailure(token, "pre");
    const accessToken = token.value.accessToken;
    let referrerId: number | null = null;

    // A prior ambiguous attempt is read back before any second create; same candidate, never a duplicate.
    // A 429 before any write carries no candidate id and is safe to attempt the create afresh.
    if (previousState === "reconcile_pending" && !(claimed.atsCandidateId === null && previousErrorCode === "rate_limited")) {
      if (!claimed.atsCandidateId) return finishFailure({ ok: false, code: "provider_unavailable", retryable: true });
      const candidateId = Number(claimed.atsCandidateId);
      if (!Number.isSafeInteger(candidateId) || candidateId <= 0) return finishFailure({ ok: false, code: "provider_unavailable", retryable: true });
      const ref = await provider.greenhouseReferrer(accessToken, referrerEmail);
      if (!ref.ok) return finishFailure(ref, "pre");
      referrerId = ref.value.referrerId;
      const reconciled = await provider.greenhouseReconcile(accessToken, { candidateId, jobId: atsJob.jobId, referrerId });
      if (!reconciled.ok) return finishFailure(reconciled, "write");
      if (reconciled.value) {
        const done = await s.finishSubmission({
          companyId, submissionId: claimed.id, leaseOwner: owner, state: "sent",
          atsCandidateId: String(reconciled.value.candidateId), atsApplicationId: String(reconciled.value.applicationId),
        });
        return receiptView(done);
      }
    }

    const job = await provider.greenhouseJob(accessToken, atsJob.jobId);
    if (!job.ok) return finishFailure(job, "pre");
    if (referrerId === null) {
      const ref = await provider.greenhouseReferrer(accessToken, referrerEmail);
      if (!ref.ok) return finishFailure(ref, "pre");
      referrerId = ref.value.referrerId;
    }
    const source = await provider.greenhouseSourceId(accessToken);
    if (!source.ok) return finishFailure(source, "pre");
    const storedCandidate = claimed.atsCandidateId && /^[0-9]{1,12}$/.test(claimed.atsCandidateId) ? Number(claimed.atsCandidateId) : null;
    const created = await provider.greenhouseSubmit(accessToken, {
      candidate: payload, jobId: atsJob.jobId, referrerId, sourceId: source.value.sourceId, candidateId: storedCandidate,
    });
    if (!created.ok) return finishFailure(created, "write");
    const done = await s.finishSubmission({
      companyId, submissionId: claimed.id, leaseOwner: owner, state: "sent",
      atsCandidateId: String(created.value.candidateId), atsApplicationId: String(created.value.applicationId),
    });
    return receiptView(done);
  }

  const ASHBY_FIELD_ALIASES: Record<AtsEmployerConsentField, RegExp> = {
    full_name: /(^|[._\s-])(name|full[_\s-]?name|first[_\s-]?name)($|[._\s-])/i,
    email: /(e-?mail)/i,
    phone: /(phone|mobile|tel)/i,
    resume: /(resume|cv|attach)/i,
    note: /(note|message|why|referral[_\s-]?(reason|note|context)|pitch)/i,
  };

  function buildAshbyFieldSubmissions(
    form: { fields: ReadonlyArray<{ path: string; title: string; type: string; required: boolean }> },
    jobId: string, payload: AtsCandidatePayload, candidateFields: AtsExactFields,
  ): AtsProviderResult<{ path: string; value: string }[]> {
    const submitted: { path: string; value: string }[] = [];
    const seen = new Set<string>();
    const push = (path: string, value: string) => {
      if (seen.has(path)) return;
      seen.add(path);
      submitted.push({ path, value });
    };
    for (const field of form.fields) {
      const text = `${field.path} ${field.title}`;
      if (field.type.toLowerCase() === "job" || field.path === "_systemfield.job" || /(^|[._\s-])job($|[._\s-])/i.test(field.title)) {
        if (field.path === "_systemfield.job" || field.type.toLowerCase() === "job" || /(^|[._\s-])job($|[._\s-])/i.test(field.title)) push(field.path, jobId);
        else if (field.required) return { ok: false, code: "form_field_missing", field: field.path };
        continue;
      }
      if (ASHBY_FIELD_ALIASES.full_name.test(text)) { push(field.path, candidateFields.fullName); continue; }
      if (ASHBY_FIELD_ALIASES.email.test(text)) { push(field.path, payload.email); continue; }
      if (ASHBY_FIELD_ALIASES.phone.test(text)) {
        if (payload.phone) push(field.path, payload.phone);
        else if (field.required) return { ok: false, code: "form_field_missing", field: field.path };
        continue;
      }
      if (ASHBY_FIELD_ALIASES.note.test(text)) {
        if (candidateFields.note) push(field.path, candidateFields.note);
        continue;
      }
      if (ASHBY_FIELD_ALIASES.resume.test(text)) {
        // Files cannot ride fieldSubmissions; a required file field refuses through a closed field code.
        if (field.required) return { ok: false, code: "form_field_missing", field: field.path };
        continue;
      }
      if (field.required) return { ok: false, code: "form_field_missing", field: field.path };
    }
    if (!seen.has("_systemfield.job") && form.fields.some(field => field.path === "_systemfield.job")) push("_systemfield.job", jobId);
    return { ok: true, value: submitted };
  }

  async function dispatchAshby(
    s: Awaited<ReturnType<typeof store>>, facts: RequestFacts, connection: AtsEmployerConnectionView,
    claimed: AtsEmployerSubmissionRecord, owner: string, credential: string,
    atsJob: { provider: "ashby"; jobId: string }, payload: AtsCandidatePayload,
    candidateFields: AtsExactFields, referrerEmail: string, previousState: AtsEmployerSubmissionRecord["state"],
  ): Promise<AtsSubmissionReceiptView> {
    const companyId = facts.companyId as number;
    const finishFailure = async (failure: AtsProviderFailure, stage: "pre" | "write" = "write") =>
      receiptView(await finishFromProviderFailure(s, facts, claimed, owner, failure, stage));
    const client = provider.ashbyClient(credential);
    let userId: string | null = null;

    if (previousState === "reconcile_pending") {
      const user = await client.findUserIdByEmail(referrerEmail);
      if (!user.ok) return finishFailure(ashbyFailure(user), "pre");
      userId = user.value.userId;
      const reconciled = await client.reconcileReferral({
        jobId: atsJob.jobId, creditedToUserId: userId,
        ...(claimed.atsApplicationId ? { applicationId: claimed.atsApplicationId } : {}),
        ...(payload.email ? { candidateEmail: payload.email } : {}),
      });
      if (!reconciled.ok) return finishFailure(ashbyFailure(reconciled), "write");
      if (reconciled.value) {
        const done = await s.finishSubmission({
          companyId, submissionId: claimed.id, leaseOwner: owner, state: "sent",
          atsCandidateId: reconciled.value.candidateId, atsApplicationId: reconciled.value.applicationId,
          atsReferralId: reconciled.value.referralId,
        });
        return receiptView(done);
      }
    }

    const form = await client.getReferralForm();
    if (!form.ok) return finishFailure(ashbyFailure(form), "pre");
    if (userId === null) {
      const user = await client.findUserIdByEmail(referrerEmail);
      if (!user.ok) return finishFailure(ashbyFailure(user), "pre");
      userId = user.value.userId;
    }
    const fieldSubmissions = buildAshbyFieldSubmissions(form.value, atsJob.jobId, payload, candidateFields);
    if (!fieldSubmissions.ok) return finishFailure(fieldSubmissions, "write");
    const created = await client.createReferral({
      formId: form.value.formId, creditedToUserId: userId, jobId: atsJob.jobId,
      fieldSubmissions: fieldSubmissions.value, createdAt: clock().toISOString(),
    });
    if (!created.ok) return finishFailure(ashbyFailure(created), "write");
    const done = await s.finishSubmission({
      companyId, submissionId: claimed.id, leaseOwner: owner, state: "sent",
      atsCandidateId: created.value.candidateId, atsApplicationId: created.value.applicationId,
    });
    return receiptView(done);
  }

  return {
    resolveEmployerCompany,
    listConnections, connect, disconnect,
    getSeekerConsent, approveSeekerConsent, withdrawSeekerConsent,
    getReferrerSubmitState, sendReferral,
  };
}

export type AtsEmployerSubmitService = ReturnType<typeof createAtsEmployerSubmitService>;
