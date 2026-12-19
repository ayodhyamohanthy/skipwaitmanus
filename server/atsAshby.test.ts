import { describe, expect, it } from "vitest";
import {
  ASHBY_API_BASE_URL,
  ASHBY_MAX_LIST_PAGES,
  ASHBY_REFERRAL_ENDPOINTS,
  ASHBY_REQUIRED_PERMISSIONS,
  createAshbyClient,
  parseAshbyReferralWebhook,
  type AshbyFailure,
} from "./atsAshby";

const FORM_ID = "ec0a6c43-c1f3-4d4e-92f9-9d9c7e6c8e8d";
const ORG_ID = "5d3b8d24-2f4f-4f3a-8f3a-6c4b7d2e5b1a";
const USER_ID = "3c5e1e9f-17b5-4c8e-8d1a-9f6e4b3a2c1d";
const REFERRER_ID = "7211e226-7802-41fd-8d55-2720fe9d534f";
const JOB_ID = "4071538b-3cac-4fbf-ac76-f78ed250ffdd";
const APPLICATION_ID = "e9ed20fd-d45f-4aad-8a00-a19bfba0083e";
const CANDIDATE_ID = "84bfbed7-ed0a-496d-bb18-11b73369f666";
const REFERRAL_ID = "550e8400-e29b-41d4-a716-446655440000";
const API_KEY = "test-ashby-key";
const TIMESTAMP = "2026-12-18T10:00:00.000Z";

type Reply = {
  status?: number;
  body?: unknown;
  raw?: string;
  headers?: Record<string, string>;
  reject?: Error;
};

type RecordedCall = {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
};

function fakeFetch(replies: Reply[]): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const rawBody = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, init: init ?? {}, body: rawBody ? JSON.parse(rawBody) as Record<string, unknown> : {} });
    const reply = replies.shift();
    if (!reply) throw new Error("Unexpected Ashby request in fixture");
    if (reply.reject) throw reply.reject;
    return new Response(reply.raw ?? JSON.stringify(reply.body ?? {}), {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json", ...(reply.headers ?? {}) },
    });
  };
  return { fetchImpl, calls };
}

function clientWith(replies: Reply[], apiKey = API_KEY) {
  const { fetchImpl, calls } = fakeFetch(replies);
  return { client: createAshbyClient({ apiKey, fetchImpl, timeoutMs: 5_000 }), calls };
}

const formInfoSuccess = {
  success: true,
  results: {
    id: FORM_ID,
    organizationId: ORG_ID,
    title: "Default Referral Form",
    isArchived: false,
    isDefaultForm: true,
    formDefinition: {
      sections: [{
        title: "Referral",
        fields: [
          { isRequired: true, field: { id: "5c5d9b9e-5b3a-4f5b-9b7c-7e9c8a2d3e4f", type: "String", path: "_systemfield_name", humanReadablePath: "Name", title: "Name", isNullable: false } },
          { isRequired: true, field: { id: "a7b6c5d4-e3f2-4a1b-9c8d-7e6f5a4b3c2d", type: "Email", path: "_systemfield_email", humanReadablePath: "Email", title: "Email", isNullable: false } },
          { isRequired: true, field: { id: "b8c7d6e5-f4a3-4b2c-8d1e-6f5a4b3c2d1e", type: "Job", path: "_systemfield.job", humanReadablePath: "Job", title: "Job", isNullable: false } },
        ],
      }],
    },
  },
};

const user = (id: string, email: string, extra: object = {}) => ({
  id, firstName: "Jane", lastName: "Smith", email, globalRole: "Limited Access", isEnabled: true, updatedAt: TIMESTAMP, ...extra,
});

const referral = (extra: object = {}) => ({
  id: REFERRAL_ID,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  applicationId: APPLICATION_ID,
  candidateId: CANDIDATE_ID,
  jobId: JOB_ID,
  referralType: "Direct",
  referrer: { id: REFERRER_ID, firstName: "George", lastName: "Bluth", email: "george@bluth.example", globalRole: "Limited Access", isEnabled: true, updatedAt: TIMESTAMP },
  sourceFormDefinitionId: FORM_ID,
  formDefinition: null,
  submittedValues: { name: "Michael Bluth", email: "michael@bluth.example" },
  ...extra,
});

const createSuccess = {
  success: true,
  results: {
    id: APPLICATION_ID,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    status: "Active",
    customFields: [],
    candidate: {
      id: CANDIDATE_ID,
      name: "Michael Bluth",
      primaryEmailAddress: { value: "michael@bluth.example", type: "Personal", isPrimary: true },
      primaryPhoneNumber: null,
    },
    currentInterviewStage: null,
    source: null,
    archiveReason: null,
    archivedAt: null,
    job: { id: JOB_ID, title: "First Designer", locationId: null, departmentId: null },
    creditedToUser: { id: REFERRER_ID, firstName: "George", lastName: "Bluth", email: "george@bluth.example" },
    hiringTeam: [],
    appliedViaJobPostingId: null,
    submitterClientIp: null,
    submitterUserAgent: null,
  },
};

const failure = (value: unknown): AshbyFailure => {
  if (!value || typeof value !== "object" || !("ok" in value) || value.ok !== false) {
    throw new Error(`Expected an Ashby failure, got ${JSON.stringify(value)}`);
  }
  return value as AshbyFailure;
};

describe("Ashby referral adapter transport and allowlist", () => {
  it("uses only the documented referral endpoints, HTTP Basic with the API key, and never applicationForm.submit", () => {
    expect(ASHBY_REFERRAL_ENDPOINTS).toEqual(["referralForm.info", "user.list", "referral.create", "referral.list"]);
    expect(ASHBY_REQUIRED_PERMISSIONS).toEqual(["candidatesWrite", "candidatesRead", "organizationRead", "hiringProcessMetadataRead"]);
    expect(ASHBY_API_BASE_URL).toBe("https://api.ashbyhq.com");
    expect(ASHBY_REFERRAL_ENDPOINTS.join(" ")).not.toContain("applicationForm.submit");
  });

  it("sends POST JSON to the official host with Basic auth and no key in the body", async () => {
    const { client, calls } = clientWith([{ body: formInfoSuccess }]);
    const result = await client.getReferralForm();
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.ashbyhq.com/referralForm.info");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from(`${API_KEY}:`).toString("base64")}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    expect(calls[0]?.init.redirect).toBe("error");
    expect(JSON.stringify(calls[0]?.body)).not.toContain(API_KEY);
  });

  it("fails closed without a request when the API key is blank or contains a newline", async () => {
    for (const apiKey of ["", "   ", "key\nInjected: header"]) {
      const { client, calls } = clientWith([], apiKey);
      expect(failure(await client.getReferralForm())).toMatchObject({ errorCode: "auth_expired", retryable: false, uncertain: false });
      expect(calls).toHaveLength(0);
    }
  });
});

describe("Ashby referralForm.info field paths", () => {
  it("returns the form id and flattened field paths with required flags", async () => {
    const { client, calls } = clientWith([{ body: formInfoSuccess }]);
    const result = await client.getReferralForm();
    expect(result).toEqual({
      ok: true,
      value: {
        formId: FORM_ID,
        title: "Default Referral Form",
        isArchived: false,
        isDefaultForm: true,
        fields: [
          { path: "_systemfield_name", title: "Name", type: "String", required: true },
          { path: "_systemfield_email", title: "Email", type: "Email", required: true },
          { path: "_systemfield.job", title: "Job", type: "Job", required: true },
        ],
      },
    });
    expect(calls[0]?.body).toEqual({});
  });

  it("maps a 200 ErrorResponse and HTTP permission errors to closed codes without leaking provider text", async () => {
    const denied = clientWith([{ body: { success: false, errors: [{ message: "Missing permission hiringProcessMetadataRead for jane@acme.test" }] } }]);
    const deniedResult = await denied.client.getReferralForm();
    expect(deniedResult).toEqual({ ok: false, errorCode: "scope_missing", retryable: false, uncertain: false, retryAfterSeconds: null, fieldPath: null });
    expect(JSON.stringify(deniedResult)).not.toContain("jane@acme.test");

    const forbidden = clientWith([{ status: 403, body: { success: false, errors: [{ message: "Forbidden" }] } }]);
    expect(failure(await forbidden.client.getReferralForm())).toMatchObject({ errorCode: "scope_missing" });

    const expired = clientWith([{ status: 401, body: { success: false, errors: [{ message: "Unauthorized" }] } }]);
    expect(failure(await expired.client.getReferralForm())).toMatchObject({ errorCode: "auth_expired", retryable: false, uncertain: false });
  });

  it("rejects malformed, duplicate-path and incomplete responses without returning partial fields", async () => {
    const duplicate = structuredClone(formInfoSuccess);
    const section = duplicate.results.formDefinition.sections[0];
    const firstField = section?.fields[0];
    if (!section || !firstField) throw new Error("Fixture is missing a form field");
    section.fields.push(structuredClone(firstField));
    expect(failure(await clientWith([{ body: duplicate }]).client.getReferralForm())).toMatchObject({ errorCode: "provider_unavailable", uncertain: false });

    const malformed = structuredClone(formInfoSuccess) as { results?: { id?: string } };
    delete malformed.results?.id;
    expect(failure(await clientWith([{ body: malformed }]).client.getReferralForm())).toMatchObject({ errorCode: "provider_unavailable" });

    expect(failure(await clientWith([{ raw: "not-json" }]).client.getReferralForm())).toMatchObject({ errorCode: "provider_unavailable", retryable: true, uncertain: false });
  });
});

describe("Ashby user.list verified-email matching", () => {
  it("matches exactly one active Ashby user by verified work email across pages", async () => {
    const { client, calls } = clientWith([
      { body: { success: true, results: [user(USER_ID, "other@acme.test")], moreDataAvailable: true, nextCursor: "page-2" } },
      { body: { success: true, results: [user(REFERRER_ID, "jane.smith@acme.test")], moreDataAvailable: false, syncToken: "done" } },
    ]);
    expect(await client.findUserIdByEmail("jane.smith@Acme.Test")).toEqual({ ok: true, value: { userId: REFERRER_ID } });
    expect(calls.map(call => call.url)).toEqual(["https://api.ashbyhq.com/user.list", "https://api.ashbyhq.com/user.list"]);
    expect(calls[0]?.body).toEqual({ cursor: "start", limit: 100 });
    expect(calls[1]?.body).toEqual({ cursor: "page-2", limit: 100 });
  });

  it("rejects ambiguous, missing, deactivated and plus/dot/local-case lookalike matches", async () => {
    const ambiguous = clientWith([{ body: { success: true, results: [user(USER_ID, "jane@acme.test"), user(REFERRER_ID, "jane@acme.test")], moreDataAvailable: false } }]);
    expect(failure(await ambiguous.client.findUserIdByEmail("jane@acme.test"))).toMatchObject({ errorCode: "referrer_not_matched", retryable: false, uncertain: false });

    const missing = clientWith([{ body: { success: true, results: [user(USER_ID, "other@acme.test")], moreDataAvailable: false } }]);
    expect(failure(await missing.client.findUserIdByEmail("jane@acme.test"))).toMatchObject({ errorCode: "referrer_not_matched" });

    const disabled = clientWith([{ body: { success: true, results: [user(USER_ID, "jane@acme.test", { isEnabled: false }), user(REFERRER_ID, "other@acme.test")], moreDataAvailable: false } }]);
    expect(failure(await disabled.client.findUserIdByEmail("jane@acme.test"))).toMatchObject({ errorCode: "referrer_not_matched" });

    for (const lookalike of ["jane+referral@acme.test", "j.a.n.e@acme.test", "Jane@acme.test"]) {
      const wrong = clientWith([{ body: { success: true, results: [user(REFERRER_ID, "jane@acme.test")], moreDataAvailable: false } }]);
      expect(failure(await wrong.client.findUserIdByEmail(lookalike))).toMatchObject({ errorCode: "referrer_not_matched" });
    }
  });

  it("refuses malformed pagination, repeated cursors and invalid input before calling Ashby", async () => {
    const invalid = clientWith([]);
    expect(failure(await invalid.client.findUserIdByEmail("not-an-email"))).toMatchObject({ errorCode: "validation_failed" });
    expect(invalid.calls).toHaveLength(0);

    const noCursor = clientWith([{ body: { success: true, results: [], moreDataAvailable: true } }]);
    expect(failure(await noCursor.client.findUserIdByEmail("jane@acme.test"))).toMatchObject({ errorCode: "provider_unavailable" });

    const loop = clientWith([{ body: { success: true, results: [], moreDataAvailable: true, nextCursor: "start" } }]);
    expect(failure(await loop.client.findUserIdByEmail("jane@acme.test"))).toMatchObject({ errorCode: "provider_unavailable", retryable: false });

    const capped = fakeFetch(Array.from({ length: ASHBY_MAX_LIST_PAGES + 1 }, (_, index) => ({
      body: { success: true, results: [], moreDataAvailable: true, nextCursor: `page-${index + 1}` },
    })));
    const cappedClient = createAshbyClient({ apiKey: API_KEY, fetchImpl: capped.fetchImpl, timeoutMs: 5_000 });
    expect(failure(await cappedClient.findUserIdByEmail("jane@acme.test"))).toMatchObject({ errorCode: "provider_unavailable" });
    expect(capped.calls).toHaveLength(ASHBY_MAX_LIST_PAGES);
  });
});

describe("Ashby referral.create", () => {
  const input = {
    formId: FORM_ID,
    creditedToUserId: REFERRER_ID,
    jobId: JOB_ID,
    fieldSubmissions: [
      { path: "_systemfield_name", value: "Michael Bluth" },
      { path: "_systemfield_email", value: "michael@bluth.example" },
      { path: "_systemfield.job", value: JOB_ID },
    ],
  };

  it("sends the form id, credited user and field submissions, then returns the acknowledged application ids", async () => {
    const { client, calls } = clientWith([{ body: createSuccess }]);
    const result = await client.createReferral(input);
    expect(result).toEqual({
      ok: true,
      value: {
        applicationId: APPLICATION_ID,
        candidateId: CANDIDATE_ID,
        jobId: JOB_ID,
        creditedToUserId: REFERRER_ID,
        createdAt: TIMESTAMP,
      },
    });
    expect(calls[0]?.url).toBe("https://api.ashbyhq.com/referral.create");
    expect(calls[0]?.body).toEqual({
      id: FORM_ID,
      creditedToUserId: REFERRER_ID,
      fieldSubmissions: input.fieldSubmissions,
    });
  });

  it("passes createdAt when provided and validates duplicate or empty field submissions before any call", async () => {
    const createdAt = "2026-12-18T09:59:00.000Z";
    const withTime = clientWith([{ body: createSuccess }]);
    expect((await withTime.client.createReferral({ ...input, createdAt })).ok).toBe(true);
    expect(withTime.calls[0]?.body).toMatchObject({ createdAt });

    const bad = clientWith([]);
    const firstField = input.fieldSubmissions[0];
    if (!firstField) throw new Error("Fixture is missing a field submission");
    expect(failure(await bad.client.createReferral({ ...input, fieldSubmissions: [] }))).toMatchObject({ errorCode: "validation_failed" });
    expect(failure(await bad.client.createReferral({ ...input, fieldSubmissions: [...input.fieldSubmissions, firstField] }))).toMatchObject({ errorCode: "validation_failed" });
    expect(bad.calls).toHaveLength(0);
  });

  it("does not claim success when the response lacks the matching credited user or job", async () => {
    const unattributed = structuredClone(createSuccess) as { results: { creditedToUser: { id: string } | null } };
    unattributed.results.creditedToUser = null;
    expect(failure(await clientWith([{ body: unattributed }]).client.createReferral(input))).toMatchObject({ errorCode: "referrer_not_matched", retryable: false, uncertain: true });

    const otherUser = structuredClone(createSuccess);
    otherUser.results.creditedToUser.id = USER_ID;
    expect(failure(await clientWith([{ body: otherUser }]).client.createReferral(input))).toMatchObject({ errorCode: "referrer_not_matched", uncertain: true });

    const otherJob = structuredClone(createSuccess);
    otherJob.results.job.id = "c04a8ce2-1e0f-4c6d-9b8b-1a2b3c4d5e6f";
    expect(failure(await clientWith([{ body: otherJob }]).client.createReferral(input))).toMatchObject({ errorCode: "job_company_mismatch", uncertain: true });
  });

  it("maps provider rejections to closed codes, retry hints and safe field paths", async () => {
    const cases: Array<{ reply: Reply; expected: Partial<AshbyFailure> }> = [
      { reply: { status: 401, body: { success: false, errors: [{ message: "Unauthorized" }] } }, expected: { errorCode: "auth_expired", retryable: false, uncertain: false } },
      { reply: { status: 403, body: { success: false, errors: [{ message: "Missing candidatesWrite" }] } }, expected: { errorCode: "scope_missing" } },
      { reply: { status: 422, body: { success: false, errors: [{ message: "Required field is missing", parameter: "_systemfield_email" }] } }, expected: { errorCode: "form_field_missing", fieldPath: "_systemfield_email", retryable: false } },
      { reply: { body: { success: false, errors: [{ message: "The job is closed" }] } }, expected: { errorCode: "job_closed" } },
      { reply: { status: 404, body: { success: false, errors: [{ message: "Job not found" }] } }, expected: { errorCode: "job_not_found" } },
      { reply: { status: 422, body: { success: false, errors: [{ message: "Candidate already has an application for this job" }] } }, expected: { errorCode: "duplicate_application" } },
      { reply: { status: 429, body: { success: false, errors: [{ message: "Too many requests" }] }, headers: { "retry-after": "30" } }, expected: { errorCode: "rate_limited", retryAfterSeconds: 30, retryable: true, uncertain: false } },
      { reply: { status: 503, body: { success: false, errors: [{ message: "Service unavailable" }] } }, expected: { errorCode: "provider_unavailable", retryable: true, uncertain: true } },
    ];
    for (const { reply, expected } of cases) {
      const { client } = clientWith([reply]);
      expect(failure(await client.createReferral(input))).toMatchObject(expected);
    }

    const hints = clientWith([{ status: 422, body: { success: false, errors: [{ message: "Invalid value for jane@acme.test", parameter: "bad field value with spaces" }] } }]);
    const hinted = failure(await hints.client.createReferral(input));
    expect(hinted).toMatchObject({ errorCode: "validation_failed", fieldPath: null });
    expect(JSON.stringify(hinted)).not.toContain("jane@acme.test");
  });

  it("marks timeouts, network failures and malformed success bodies as uncertain for a write", async () => {
    const network = clientWith([{ reject: new DOMException("signal timed out", "TimeoutError") }]);
    expect(failure(await network.client.createReferral(input))).toMatchObject({ errorCode: "provider_unavailable", retryable: true, uncertain: true });

    const malformed = clientWith([{ body: { success: true, results: { id: "not-a-uuid" } } }]);
    expect(failure(await malformed.client.createReferral(input))).toMatchObject({ errorCode: "provider_unavailable", retryable: true, uncertain: true });
  });
});

describe("Ashby referral.list reconciliation and webhook fixtures", () => {
  it("finds the single direct referral for the application, job and credited user across pages", async () => {
    const { client, calls } = clientWith([
      { body: { success: true, results: [referral({ id: "660e8400-e29b-41d4-a716-446655440000", referralType: "Social" })], moreDataAvailable: true, nextCursor: "page-2" } },
      { body: { success: true, results: [referral()], moreDataAvailable: false } },
    ]);
    expect(await client.reconcileReferral({ applicationId: APPLICATION_ID, jobId: JOB_ID, creditedToUserId: REFERRER_ID })).toEqual({
      ok: true,
      value: {
        referralId: REFERRAL_ID,
        applicationId: APPLICATION_ID,
        candidateId: CANDIDATE_ID,
        jobId: JOB_ID,
        referrerId: REFERRER_ID,
        referralType: "Direct",
        createdAt: TIMESTAMP,
      },
    });
    expect(calls.map(call => call.url)).toEqual(["https://api.ashbyhq.com/referral.list", "https://api.ashbyhq.com/referral.list"]);
    expect(calls[0]?.body).toEqual({ applicationId: APPLICATION_ID, cursor: "start", limit: 100 });
    expect(calls[1]?.body).toEqual({ applicationId: APPLICATION_ID, cursor: "page-2", limit: 100 });
  });

  it("returns null when no referral matches and rejects ambiguous matches", async () => {
    const none = clientWith([{ body: { success: true, results: [referral({ id: "660e8400-e29b-41d4-a716-446655440000", jobId: "c04a8ce2-1e0f-4c6d-9b8b-1a2b3c4d5e6f" })], moreDataAvailable: false } }]);
    expect(await none.client.reconcileReferral({ applicationId: APPLICATION_ID, jobId: JOB_ID, creditedToUserId: REFERRER_ID })).toEqual({ ok: true, value: null });

    const two = clientWith([{ body: { success: true, results: [referral(), referral({ id: "660e8400-e29b-41d4-a716-446655440000" })], moreDataAvailable: false } }]);
    expect(failure(await two.client.reconcileReferral({ applicationId: APPLICATION_ID, jobId: JOB_ID, creditedToUserId: REFERRER_ID }))).toMatchObject({ errorCode: "validation_failed" });
  });

  it("reconciles without an application id only when a candidate email or createdAfter narrows the search", async () => {
    const { client, calls } = clientWith([{ body: { success: true, results: [referral()], moreDataAvailable: false } }]);
    const result = await client.reconcileReferral({ jobId: JOB_ID, creditedToUserId: REFERRER_ID, candidateEmail: "Michael@Bluth.example", createdAfter: 1_797_000_000_000 });
    expect(result.ok).toBe(true);
    expect(calls[0]?.body).toEqual({ cursor: "start", limit: 100, createdAfter: 1_797_000_000_000 });

    const wrongEmail = clientWith([{ body: { success: true, results: [referral()], moreDataAvailable: false } }]);
    expect(await wrongEmail.client.reconcileReferral({ jobId: JOB_ID, creditedToUserId: REFERRER_ID, candidateEmail: "other@bluth.example", createdAfter: 1_797_000_000_000 })).toEqual({ ok: true, value: null });

    const cornered = clientWith([]);
    expect(failure(await cornered.client.reconcileReferral({ jobId: JOB_ID, creditedToUserId: REFERRER_ID }))).toMatchObject({ errorCode: "validation_failed" });
    expect(cornered.calls).toHaveLength(0);
  });

  it("parses a referralCreate webhook into the same referral summary and rejects wrong or malformed payloads", () => {
    const parsed = parseAshbyReferralWebhook({ action: "referralCreate", webhookActionId: "event-1", data: { referral: referral() } });
    expect(parsed).toEqual({
      ok: true,
      value: {
        referralId: REFERRAL_ID,
        applicationId: APPLICATION_ID,
        candidateId: CANDIDATE_ID,
        jobId: JOB_ID,
        referrerId: REFERRER_ID,
        referralType: "Direct",
        createdAt: TIMESTAMP,
      },
    });
    expect(failure(parseAshbyReferralWebhook({ action: "applicationSubmit", webhookActionId: "event-1", data: { referral: referral() } }))).toMatchObject({ errorCode: "validation_failed" });
    expect(failure(parseAshbyReferralWebhook({ action: "referralCreate", webhookActionId: "event-1", data: {} }))).toMatchObject({ errorCode: "validation_failed" });
  });
});
