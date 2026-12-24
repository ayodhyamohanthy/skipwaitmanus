// ATS-EMPLOYER-ashby (D-179, D-553; packet docs/plans/ATS-employer-submit.md): the Ashby referral adapter.
// Fixture-only boundary: HTTP Basic API key, the four documented referral endpoints, strict Zod parsing at
// the provider edge and closed errors. No live call, credential storage, route or switch lives here.
// Error code strings match shared/atsEmployerSubmit.ts (ATS-EMPLOYER-contracts) so the submit service can map them.
import { z } from "zod";

export const ASHBY_API_BASE_URL = "https://api.ashbyhq.com";
export const ASHBY_REFERRAL_ENDPOINTS = ["referralForm.info", "user.list", "referral.create", "referral.list"] as const;
export type AshbyReferralEndpoint = (typeof ASHBY_REFERRAL_ENDPOINTS)[number];
export const ASHBY_REQUIRED_PERMISSIONS = [
  "candidatesWrite", "candidatesRead", "organizationRead", "hiringProcessMetadataRead",
] as const;
export const ASHBY_DEFAULT_TIMEOUT_MS = 10_000;
export const ASHBY_MAX_LIST_PAGES = 50;
const ASHBY_LIST_LIMIT = 100;
const ASHBY_MAX_RESPONSE_CHARS = 2_000_000;

export const ASHBY_ERROR_CODES = [
  "auth_expired", "duplicate_application", "form_field_missing", "job_closed", "job_company_mismatch",
  "job_not_found", "provider_unavailable", "rate_limited", "referrer_not_matched", "scope_missing",
  "validation_failed",
] as const;
export type AshbyErrorCode = (typeof ASHBY_ERROR_CODES)[number];

export type AshbyFailure = Readonly<{
  ok: false;
  errorCode: AshbyErrorCode;
  retryable: boolean;
  uncertain: boolean;
  retryAfterSeconds: number | null;
  fieldPath: string | null;
}>;
export type AshbyResult<T> = Readonly<{ ok: true; value: T }> | AshbyFailure;

const failure = (
  errorCode: AshbyErrorCode,
  extra: Partial<Pick<AshbyFailure, "retryable" | "uncertain" | "retryAfterSeconds" | "fieldPath">> = {},
): AshbyFailure => ({
  ok: false,
  errorCode,
  retryable: extra.retryable ?? false,
  uncertain: extra.uncertain ?? false,
  retryAfterSeconds: extra.retryAfterSeconds ?? null,
  fieldPath: extra.fieldPath ?? null,
});

export type AshbyJsonValue = string | number | boolean | null | AshbyJsonValue[] | { [key: string]: AshbyJsonValue };
const ashbyJsonValueSchema: z.ZodType<AshbyJsonValue> = z.lazy(() => z.union([
  z.string().max(10_000),
  z.number().finite(),
  z.boolean(),
  z.null(),
  z.array(ashbyJsonValueSchema).max(100),
  z.record(z.string().max(200), ashbyJsonValueSchema),
]));

const uuidSchema = z.uuid();
const timestampSchema = z.iso.datetime({ offset: true });
const pathSchema = z.string().trim().min(1).max(200);
const normalizeEmailDomain = (value: string): string => {
  const at = value.lastIndexOf("@");
  return at < 0 ? value : `${value.slice(0, at + 1)}${value.slice(at + 1).toLowerCase()}`;
};
const verifiedEmailSchema = z.email().max(254).transform(normalizeEmailDomain);
const candidateEmailSchema = z.email().max(254).transform(value => value.toLowerCase());

const fieldSubmissionSchema = z.strictObject({
  path: pathSchema,
  value: ashbyJsonValueSchema,
});
export type AshbyFieldSubmission = z.infer<typeof fieldSubmissionSchema>;

const createReferralInputSchema = z.strictObject({
  formId: uuidSchema,
  creditedToUserId: uuidSchema,
  jobId: uuidSchema,
  fieldSubmissions: z.array(fieldSubmissionSchema).min(1).max(100),
  createdAt: timestampSchema.optional(),
}).superRefine((input, ctx) => {
  if (new Set(input.fieldSubmissions.map(item => item.path)).size !== input.fieldSubmissions.length) {
    ctx.addIssue({ code: "custom", path: ["fieldSubmissions"], message: "field paths must not repeat" });
  }
});
export type AshbyCreateReferralInput = z.input<typeof createReferralInputSchema>;

const formInfoSuccessSchema = z.object({
  success: z.literal(true),
  results: z.object({
    id: uuidSchema,
    title: z.string().trim().min(1).max(200),
    isArchived: z.boolean(),
    isDefaultForm: z.boolean(),
    formDefinition: z.object({
      sections: z.array(z.object({
        fields: z.array(z.object({
          isRequired: z.boolean(),
          field: z.object({
            type: z.string().trim().min(1).max(80),
            path: pathSchema,
            title: z.string().trim().min(1).max(200),
          }),
        })).max(100),
      })).max(50),
    }),
  }),
});

const userListSuccessSchema = z.object({
  success: z.literal(true),
  results: z.array(z.object({
    id: uuidSchema,
    email: z.string().trim().min(3).max(320).nullable().optional(),
    isEnabled: z.boolean(),
  })).max(ASHBY_LIST_LIMIT),
  moreDataAvailable: z.boolean().optional(),
  nextCursor: z.string().trim().min(1).max(500).optional(),
});

const createSuccessSchema = z.object({
  success: z.literal(true),
  results: z.object({
    id: uuidSchema,
    createdAt: timestampSchema.optional(),
    candidate: z.object({ id: uuidSchema }),
    job: z.object({ id: uuidSchema }),
    creditedToUser: z.object({ id: uuidSchema }).nullable().optional(),
  }),
});

const referralSubmissionSchema = z.object({
  id: uuidSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  applicationId: uuidSchema,
  candidateId: uuidSchema,
  jobId: uuidSchema,
  referralType: z.enum(["Direct", "Social"]),
  referrer: z.object({ id: uuidSchema }),
  submittedValues: z.record(z.string().max(200), ashbyJsonValueSchema).nullable(),
});
type AshbyReferralSubmission = z.infer<typeof referralSubmissionSchema>;

const referralListSuccessSchema = z.object({
  success: z.literal(true),
  results: z.array(referralSubmissionSchema).max(ASHBY_LIST_LIMIT),
  moreDataAvailable: z.boolean().optional(),
  nextCursor: z.string().trim().min(1).max(500).optional(),
});

const errorResponseSchema = z.object({
  success: z.literal(false),
  errors: z.array(z.object({
    message: z.string().max(2_000),
    parameter: z.string().max(500).optional(),
  })).max(20),
});

const webhookSchema = z.object({
  action: z.literal("referralCreate"),
  webhookActionId: z.string().trim().min(1).max(200),
  data: z.object({ referral: referralSubmissionSchema }),
});

export type AshbyReferralFormField = Readonly<{ path: string; title: string; type: string; required: boolean }>;
export type AshbyReferralForm = Readonly<{
  formId: string;
  title: string;
  isArchived: boolean;
  isDefaultForm: boolean;
  fields: readonly AshbyReferralFormField[];
}>;
export type AshbyUserMatch = Readonly<{ userId: string }>;
export type AshbyCreatedReferral = Readonly<{
  applicationId: string;
  candidateId: string;
  jobId: string;
  creditedToUserId: string;
  createdAt: string | null;
}>;
export type AshbyReferralSummary = Readonly<{
  referralId: string;
  applicationId: string;
  candidateId: string;
  jobId: string;
  referrerId: string;
  referralType: "Direct" | "Social";
  createdAt: string;
}>;

const reconcileInputSchema = z.strictObject({
  jobId: uuidSchema,
  creditedToUserId: uuidSchema,
  applicationId: uuidSchema.optional(),
  candidateEmail: candidateEmailSchema.optional(),
  createdAfter: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
}).superRefine((input, ctx) => {
  if (!input.applicationId && !input.candidateEmail && input.createdAfter === undefined) {
    ctx.addIssue({ code: "custom", path: [], message: "reconciliation needs an application id, candidate email or createdAfter" });
  }
});
export type AshbyReconcileInput = z.input<typeof reconcileInputSchema>;

export type AshbyClientOptions = {
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};
export type AshbyClient = {
  getReferralForm(): Promise<AshbyResult<AshbyReferralForm>>;
  findUserIdByEmail(verifiedWorkEmail: string): Promise<AshbyResult<AshbyUserMatch>>;
  createReferral(input: AshbyCreateReferralInput): Promise<AshbyResult<AshbyCreatedReferral>>;
  reconcileReferral(input: AshbyReconcileInput): Promise<AshbyResult<AshbyReferralSummary | null>>;
};

type ProviderContext = "form" | "users" | "create" | "reconcile";
type ProviderError = { message: string; parameter?: string };

const safeFieldPath = (parameter: string | undefined): string | null =>
  parameter && /^[A-Za-z0-9_.\[\]-]{1,160}$/.test(parameter) ? parameter : null;

const parseRetryAfter = (value: string | null): number | null => {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{1,6}$/.test(trimmed)) return Number(trimmed);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
};

const classifyProviderError = (
  status: number,
  errors: readonly ProviderError[],
  context: ProviderContext,
  mutation: boolean,
  retryAfterSeconds: number | null,
): AshbyFailure => {
  if (status === 401) return failure("auth_expired");
  if (status === 403) return failure("scope_missing");
  if (status === 429) return failure("rate_limited", { retryable: true, retryAfterSeconds });
  if (status >= 500) return failure("provider_unavailable", { retryable: true, uncertain: mutation });
  const text = errors.map(error => error.message).join(" ").toLowerCase();
  const fieldPath = safeFieldPath(errors.find(error => error.parameter)?.parameter);
  if (/(permission|scope|forbidden)/.test(text)) return failure("scope_missing");
  if (/(rate limit|too many requests|throttl)/.test(text)) return failure("rate_limited", { retryable: true, retryAfterSeconds });
  if (/(already|duplicate)/.test(text) && /(application|referral|candidate)/.test(text)) return failure("duplicate_application");
  if (/job/.test(text) && /(closed|not open|archiv|unpublish|no longer)/.test(text)) return failure("job_closed");
  if (/job/.test(text) && /(not found|does not exist|unknown|invalid)/.test(text)) return failure("job_not_found");
  if (/(user|referrer)/.test(text) && /(not found|does not exist|no user|not match|unknown)/.test(text)) return failure("referrer_not_matched");
  if (/(required|missing|field|form)/.test(text)) return failure("form_field_missing", { fieldPath });
  if (status === 404 && (context === "create" || context === "reconcile")) return failure("job_not_found");
  return failure("validation_failed", { fieldPath: status === 400 || status === 422 ? fieldPath : null });
};

const providerErrorsOf = (payload: unknown): ProviderError[] => {
  const parsed = errorResponseSchema.safeParse(payload);
  return parsed.success
    ? parsed.data.errors.map(error => ({ message: error.message, ...(error.parameter ? { parameter: error.parameter } : {}) }))
    : [];
};

const isErrorEnvelope = (payload: unknown): boolean =>
  typeof payload === "object" && payload !== null && "success" in payload && payload.success === false;

const errorFailure = (status: number, payload: unknown, context: ProviderContext, mutation: boolean, retryAfterSeconds: number | null) =>
  classifyProviderError(status, providerErrorsOf(payload), context, mutation, retryAfterSeconds);

const summaryOf = (referral: AshbyReferralSubmission): AshbyReferralSummary => ({
  referralId: referral.id,
  applicationId: referral.applicationId,
  candidateId: referral.candidateId,
  jobId: referral.jobId,
  referrerId: referral.referrer.id,
  referralType: referral.referralType,
  createdAt: referral.createdAt,
});

const submittedEmailMatches = (submitted: Record<string, AshbyJsonValue> | null, targetLower: string): boolean => {
  if (!submitted) return false;
  return Object.entries(submitted).some(([key, value]) =>
    key.toLowerCase().includes("email") && typeof value === "string" && value.trim().toLowerCase() === targetLower);
};

export function createAshbyClient(options: AshbyClientOptions): AshbyClient {
  const timeoutMs = options.timeoutMs ?? ASHBY_DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new Error("Ashby client timeout must be an integer between 1 and 60000 milliseconds");
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const apiKey = options.apiKey;
  const keyValid = typeof apiKey === "string" && apiKey.trim().length > 0 && apiKey.length <= 512
    && !/[\u0000-\u001f\u007f]/.test(apiKey);

  const post = async (
    endpoint: AshbyReferralEndpoint,
    body: Record<string, unknown>,
    context: ProviderContext,
    mutation: boolean,
  ): Promise<AshbyResult<unknown>> => {
    if (!keyValid) return failure("auth_expired");
    let response: Response;
    try {
      response = await fetchImpl(`${ASHBY_API_BASE_URL}/${endpoint}`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${apiKey}:`, "utf8").toString("base64")}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: "error",
      });
    } catch {
      return failure("provider_unavailable", { retryable: true, uncertain: mutation });
    }
    const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));
    let text: string;
    try {
      text = await response.text();
    } catch {
      return failure("provider_unavailable", { retryable: true, uncertain: mutation });
    }
    if (text.length > ASHBY_MAX_RESPONSE_CHARS) {
      return failure("provider_unavailable", { retryable: true, uncertain: mutation });
    }
    let payload: unknown;
    let parsedJson = true;
    try {
      payload = JSON.parse(text);
    } catch {
      parsedJson = false;
    }
    if (!response.ok) return errorFailure(response.status, payload, context, mutation, retryAfterSeconds);
    if (!parsedJson) return failure("provider_unavailable", { retryable: true, uncertain: mutation });
    if (isErrorEnvelope(payload)) return errorFailure(200, payload, context, mutation, null);
    return { ok: true, value: payload };
  };

  return {
    async getReferralForm() {
      const response = await post("referralForm.info", {}, "form", false);
      if (!response.ok) return response;
      const parsed = formInfoSuccessSchema.safeParse(response.value);
      if (!parsed.success) return failure("provider_unavailable", { retryable: true });
      const results = parsed.data.results;
      const fields = results.formDefinition.sections.flatMap(section => section.fields.map(entry => ({
        path: entry.field.path, title: entry.field.title, type: entry.field.type, required: entry.isRequired,
      })));
      if (new Set(fields.map(field => field.path)).size !== fields.length) {
        return failure("provider_unavailable", { retryable: true });
      }
      return {
        ok: true,
        value: {
          formId: results.id,
          title: results.title,
          isArchived: results.isArchived,
          isDefaultForm: results.isDefaultForm,
          fields,
        },
      };
    },

    async findUserIdByEmail(verifiedWorkEmail) {
      const parsedEmail = verifiedEmailSchema.safeParse(verifiedWorkEmail);
      if (!parsedEmail.success) return failure("validation_failed");
      const target = parsedEmail.data;
      let cursor = "start";
      const seen = new Set<string>();
      let matchedUserId: string | null = null;
      for (let page = 0; page < ASHBY_MAX_LIST_PAGES; page += 1) {
        const response = await post("user.list", { cursor, limit: ASHBY_LIST_LIMIT }, "users", false);
        if (!response.ok) return response;
        const parsedPage = userListSuccessSchema.safeParse(response.value);
        if (!parsedPage.success) return failure("provider_unavailable", { retryable: true });
        for (const item of parsedPage.data.results) {
          if (!item.isEnabled || !item.email) continue;
          if (normalizeEmailDomain(item.email) !== target) continue;
          if (matchedUserId !== null && matchedUserId !== item.id) return failure("referrer_not_matched");
          matchedUserId = item.id;
        }
        if (parsedPage.data.moreDataAvailable !== true) break;
        const next = parsedPage.data.nextCursor;
        if (!next || next === cursor || seen.has(next)) return failure("provider_unavailable");
        seen.add(next);
        cursor = next;
        if (page === ASHBY_MAX_LIST_PAGES - 1) return failure("provider_unavailable");
      }
      return matchedUserId === null ? failure("referrer_not_matched") : { ok: true, value: { userId: matchedUserId } };
    },

    async createReferral(input) {
      const parsedInput = createReferralInputSchema.safeParse(input);
      if (!parsedInput.success) return failure("validation_failed");
      const data = parsedInput.data;
      const body: Record<string, unknown> = {
        id: data.formId,
        creditedToUserId: data.creditedToUserId,
        fieldSubmissions: data.fieldSubmissions,
      };
      if (data.createdAt !== undefined) body.createdAt = data.createdAt;
      const response = await post("referral.create", body, "create", true);
      if (!response.ok) return response;
      const parsed = createSuccessSchema.safeParse(response.value);
      if (!parsed.success) return failure("provider_unavailable", { retryable: true, uncertain: true });
      const application = parsed.data.results;
      if (application.creditedToUser?.id !== data.creditedToUserId) {
        return failure("referrer_not_matched", { uncertain: true });
      }
      if (application.job.id !== data.jobId) {
        return failure("job_company_mismatch", { uncertain: true });
      }
      return {
        ok: true,
        value: {
          applicationId: application.id,
          candidateId: application.candidate.id,
          jobId: application.job.id,
          creditedToUserId: data.creditedToUserId,
          createdAt: application.createdAt ?? null,
        },
      };
    },

    async reconcileReferral(input) {
      const parsedInput = reconcileInputSchema.safeParse(input);
      if (!parsedInput.success) return failure("validation_failed");
      const data = parsedInput.data;
      let cursor = "start";
      const seen = new Set<string>();
      const matches = new Map<string, AshbyReferralSummary>();
      for (let page = 0; page < ASHBY_MAX_LIST_PAGES; page += 1) {
        const body: Record<string, unknown> = { cursor, limit: ASHBY_LIST_LIMIT };
        if (data.applicationId !== undefined) body.applicationId = data.applicationId;
        if (data.createdAfter !== undefined) body.createdAfter = data.createdAfter;
        const response = await post("referral.list", body, "reconcile", false);
        if (!response.ok) return response;
        const parsedPage = referralListSuccessSchema.safeParse(response.value);
        if (!parsedPage.success) return failure("provider_unavailable", { retryable: true });
        for (const item of parsedPage.data.results) {
          if (item.referralType !== "Direct") continue;
          if (item.jobId !== data.jobId || item.referrer.id !== data.creditedToUserId) continue;
          if (data.applicationId !== undefined && item.applicationId !== data.applicationId) continue;
          if (data.candidateEmail !== undefined && !submittedEmailMatches(item.submittedValues, data.candidateEmail)) continue;
          const summary = summaryOf(item);
          matches.set(summary.referralId, summary);
        }
        if (parsedPage.data.moreDataAvailable !== true) break;
        const next = parsedPage.data.nextCursor;
        if (!next || next === cursor || seen.has(next)) return failure("provider_unavailable");
        seen.add(next);
        cursor = next;
        if (page === ASHBY_MAX_LIST_PAGES - 1) return failure("provider_unavailable");
      }
      if (matches.size > 1) return failure("validation_failed");
      const matched = Array.from(matches.values());
      return { ok: true, value: matched[0] ?? null };
    },
  };
}

/** Validates a referralCreate webhook (same referral shape as referral.list) and returns the referral summary. */
export function parseAshbyReferralWebhook(payload: unknown): AshbyResult<AshbyReferralSummary> {
  const parsed = webhookSchema.safeParse(payload);
  if (!parsed.success) return failure("validation_failed");
  return { ok: true, value: summaryOf(parsed.data.data.referral) };
}
