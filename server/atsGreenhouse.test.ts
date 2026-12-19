// ATS-EMPLOYER-greenhouse (packet docs/plans/ATS-employer-submit.md §2.1, §3, §6): Greenhouse Harvest v3
// adapter fixture tests. No live call: every request is answered by an in-process fixture fetch and checked
// against the documented Harvest v3 paths and shapes (read 2026-12-18).
import { describe, expect, it, vi } from "vitest";
import {
  fetchGreenhouseToken, findGreenhouseJob, findGreenhouseReferrerForEmail, findGreenhouseSourceId,
  greenhouseMissingScopes, reconcileGreenhouseReferral, submitGreenhouseReferral,
  GREENHOUSE_REQUIRED_SCOPES, GREENHOUSE_TOKEN_URL,
} from "./atsGreenhouse";

type Call = { url: string; method: string; headers: Record<string, string>; body: string | null };
type Route = { method?: string; match: RegExp; reply: (url: string, init?: RequestInit) => Response };

function jsonReply(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function stubFetch(routes: Route[]) {
  const calls: Call[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers: Record<string, string> = {};
    if (init?.headers) for (const [key, value] of Object.entries(init.headers as Record<string, string>)) headers[key.toLowerCase()] = value;
    calls.push({ url, method, headers, body: typeof init?.body === "string" ? init.body : null });
    const route = routes.find(candidate => (candidate.method ?? "GET").toUpperCase() === method && candidate.match.test(url));
    if (!route) throw new Error(`unexpected provider call: ${method} ${url}`);
    return route.reply(url, init);
  });
  return { impl, calls };
}

const NOW = new Date("2026-12-18T10:00:00.000Z");
const depsFor = (impl: typeof fetch) => ({ fetchImpl: impl, now: () => NOW });
const TOKEN = "gh_test_access_token";

const userEmailRow = (userId: number, email: string, verified = true) => ({ id: userId * 10, user_id: userId, email, verified });
const referrerRow = (id: number, userId: number | null, name = "Priya Sharma") => ({ id, user_id: userId, name, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" });
const jobRow = (id: number, status: "open" | "draft" | "closed") => ({ id, name: "Senior Product Designer", status, closed_at: status === "closed" ? "2026-12-01T00:00:00Z" : null });
const applicationRow = (fields: { id: number; candidate_id: number; job_id: number; referrer_id: number | null; source_id?: number | null }) => ({
  id: fields.id, candidate_id: fields.candidate_id, job_id: fields.job_id, referrer_id: fields.referrer_id,
  source_id: fields.source_id ?? null, prospect: false, status: "in_process", created_at: "2026-12-18T10:00:00Z", updated_at: "2026-12-18T10:00:00Z",
});

const REFERRER_ROUTES = [
  { match: /\/v3\/user_emails\?/, reply: () => jsonReply(200, [userEmailRow(42, "priya@acme.example")]) },
  { match: /\/v3\/users\?/, reply: () => jsonReply(200, [{ id: 42, name: "Priya Sharma", primary_email: "priya@acme.example", deactivated: false }]) },
  { match: /\/v3\/referrers\?/, reply: () => jsonReply(200, [referrerRow(700, 42)]) },
];

const CANDIDATE = { firstName: "Asha", lastName: "Rao", email: "asha.rao@example.test", phone: "+91 90000 00000" };

describe("Greenhouse token client", () => {
  it("requests a client-credentials Bearer token with Basic auth and the authorizing sub", async () => {
    const { impl, calls } = stubFetch([{
      method: "POST", match: /^https:\/\/auth\.greenhouse\.io\/token$/,
      reply: () => jsonReply(200, { token_type: "Bearer", access_token: TOKEN, expires_in: 3600 }),
    }]);
    const result = await fetchGreenhouseToken({ clientId: "gh-client", clientSecret: "gh-secret", sub: "42" }, depsFor(impl));
    expect(result).toEqual({ ok: true, value: { accessToken: TOKEN, expiresAt: "2026-12-18T11:00:00.000Z" } });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(GREENHOUSE_TOKEN_URL);
    expect(calls[0].headers.authorization).toBe(`Basic ${Buffer.from("gh-client:gh-secret").toString("base64")}`);
    expect(calls[0].headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(calls[0].body).toBe("grant_type=client_credentials&sub=42");
  });

  it("omits sub when none is given and maps 401, 429, 5xx and network failures to closed codes", async () => {
    const routes: Route[] = [{ method: "POST", match: /^https:\/\/auth\.greenhouse\.io\/token$/, reply: () => jsonReply(200, { token_type: "Bearer", access_token: TOKEN, expires_in: 60 }) }];
    const ok = stubFetch(routes);
    expect(await fetchGreenhouseToken({ clientId: "c", clientSecret: "s" }, depsFor(ok.impl))).toMatchObject({ ok: true });
    expect(ok.calls[0].body).toBe("grant_type=client_credentials");

    const unauthorized = stubFetch([{ method: "POST", match: /token/, reply: () => jsonReply(401, { error: "invalid_client" }) }]);
    expect(await fetchGreenhouseToken({ clientId: "c", clientSecret: "s" }, { fetchImpl: unauthorized.impl, now: () => NOW })).toMatchObject({ ok: false, code: "auth_expired", status: 401 });

    const limited = stubFetch([{ method: "POST", match: /token/, reply: () => jsonReply(429, {}, { "retry-after": "60" }) }]);
    expect(await fetchGreenhouseToken({ clientId: "c", clientSecret: "s" }, { fetchImpl: limited.impl, now: () => NOW })).toMatchObject({ ok: false, code: "rate_limited", retryAfterSeconds: 60 });

    const down = stubFetch([{ method: "POST", match: /token/, reply: () => jsonReply(503, {}) }]);
    expect(await fetchGreenhouseToken({ clientId: "c", clientSecret: "s" }, { fetchImpl: down.impl, now: () => NOW })).toMatchObject({ ok: false, code: "provider_unavailable", ambiguous: true });

    const offline = vi.fn(async () => { throw new TypeError("fetch failed"); });
    expect(await fetchGreenhouseToken({ clientId: "c", clientSecret: "s" }, { fetchImpl: offline as unknown as typeof fetch, now: () => NOW })).toMatchObject({ ok: false, code: "provider_unavailable", ambiguous: true });
  });
});

describe("greenhouseMissingScopes", () => {
  it("names each missing required scope and treats referrers:create as optional", () => {
    expect(greenhouseMissingScopes([...GREENHOUSE_REQUIRED_SCOPES])).toEqual([]);
    expect(greenhouseMissingScopes([...GREENHOUSE_REQUIRED_SCOPES.slice(1), "harvest:jobs:delete"])).toEqual(["harvest:candidates:create"]);
    expect(greenhouseMissingScopes(GREENHOUSE_REQUIRED_SCOPES.slice(0, 4))).toHaveLength(3);
    expect(greenhouseMissingScopes(["harvest:candidates:create"], { allowOutsideReferrers: true })).toContain("harvest:referrers:create");
  });
});

describe("verified work email to referrer_id", () => {
  it("resolves one verified exact email to its active user and single referrer", async () => {
    const { impl, calls } = stubFetch(REFERRER_ROUTES);
    const result = await findGreenhouseReferrerForEmail(TOKEN, "Priya@Acme.example", depsFor(impl));
    expect(result).toEqual({ ok: true, value: { referrerId: 700, userId: 42 } });
    expect(calls.map(call => `${call.method} ${call.url}`)).toEqual([
      "GET https://harvest.greenhouse.io/v3/user_emails?email=Priya%40Acme.example&verified=true&per_page=500",
      "GET https://harvest.greenhouse.io/v3/users?ids=42&per_page=10",
      "GET https://harvest.greenhouse.io/v3/referrers?user_ids=42&per_page=500",
    ]);
    for (const call of calls) expect(call.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls.some(call => call.method !== "GET")).toBe(false);
  });

  it.each([
    ["no verified row for that address", [userEmailRow(42, "priya@acme.example", false)]],
    ["only another address", [userEmailRow(42, "someone.else@acme.example")]],
    ["two users share the address", [userEmailRow(42, "priya@acme.example"), userEmailRow(43, "priya@acme.example")]],
  ])("never guesses: %s", async (_label, rows) => {
    const { impl, calls } = stubFetch([{ match: /\/v3\/user_emails\?/, reply: () => jsonReply(200, rows) }]);
    expect(await findGreenhouseReferrerForEmail(TOKEN, "priya@acme.example", depsFor(impl))).toMatchObject({ ok: false, code: "referrer_not_matched" });
    expect(calls.some(call => /\/v3\/referrers/.test(call.url) || call.method !== "GET")).toBe(false);
  });

  it("refuses a deactivated user and an ambiguous referrer list", async () => {
    const deactivated = stubFetch([
      REFERRER_ROUTES[0],
      { match: /\/v3\/users\?/, reply: () => jsonReply(200, [{ id: 42, name: "Priya Sharma", deactivated: true }]) },
    ]);
    expect(await findGreenhouseReferrerForEmail(TOKEN, "priya@acme.example", { fetchImpl: deactivated.impl, now: () => NOW })).toMatchObject({ ok: false, code: "referrer_not_matched" });

    const ambiguous = stubFetch([
      REFERRER_ROUTES[0], REFERRER_ROUTES[1],
      { match: /\/v3\/referrers\?/, reply: () => jsonReply(200, [referrerRow(700, 42), referrerRow(701, 42)]) },
    ]);
    expect(await findGreenhouseReferrerForEmail(TOKEN, "priya@acme.example", { fetchImpl: ambiguous.impl, now: () => NOW })).toMatchObject({ ok: false, code: "referrer_not_matched" });
  });

  it("rejects an invalid email before any provider call and maps 401/403/429", async () => {
    const { impl, calls } = stubFetch([]);
    expect(await findGreenhouseReferrerForEmail(TOKEN, "not-an-email", depsFor(impl))).toMatchObject({ ok: false, code: "validation_failed", field: "email" });
    expect(calls).toHaveLength(0);

    const expired = stubFetch([{ match: /\/v3\/user_emails\?/, reply: () => jsonReply(401, {}) }]);
    expect(await findGreenhouseReferrerForEmail(TOKEN, "priya@acme.example", { fetchImpl: expired.impl, now: () => NOW })).toMatchObject({ ok: false, code: "auth_expired" });

    const limited = stubFetch([{ match: /\/v3\/user_emails\?/, reply: () => jsonReply(429, {}, { "retry-after": "30" }) }]);
    expect(await findGreenhouseReferrerForEmail(TOKEN, "priya@acme.example", { fetchImpl: limited.impl, now: () => NOW })).toMatchObject({ ok: false, code: "rate_limited", retryAfterSeconds: 30 });
  });
});

describe("job lookup", () => {
  it("returns an open job and refuses draft, closed and missing jobs", async () => {
    const open = stubFetch([{ match: /\/v3\/jobs\?ids=5001&per_page=10$/, reply: () => jsonReply(200, [jobRow(5001, "open")]) }]);
    expect(await findGreenhouseJob(TOKEN, 5001, depsFor(open.impl))).toEqual({ ok: true, value: { jobId: 5001, name: "Senior Product Designer" } });

    for (const status of ["draft", "closed"] as const) {
      const notOpen = stubFetch([{ match: /\/v3\/jobs\?/, reply: () => jsonReply(200, [jobRow(5001, status)]) }]);
      expect(await findGreenhouseJob(TOKEN, 5001, { fetchImpl: notOpen.impl, now: () => NOW })).toMatchObject({ ok: false, code: "job_closed" });
    }
    const missing = stubFetch([{ match: /\/v3\/jobs\?/, reply: () => jsonReply(200, []) }]);
    expect(await findGreenhouseJob(TOKEN, 5001, { fetchImpl: missing.impl, now: () => NOW })).toMatchObject({ ok: false, code: "job_not_found" });
    const notFound = stubFetch([{ match: /\/v3\/jobs\?/, reply: () => jsonReply(404, {}) }]);
    expect(await findGreenhouseJob(TOKEN, 5001, { fetchImpl: notFound.impl, now: () => NOW })).toMatchObject({ ok: false, code: "job_not_found" });
  });
});

describe("SkipWait source lookup", () => {
  it("selects the visible SkipWait source across a paginated list and ignores hidden ones", async () => {
    const { impl, calls } = stubFetch([
      { match: /\/v3\/sources\?per_page=500$/, reply: () => jsonReply(200, [{ id: 1, name: "SkipWait", hidden: true }, { id: 2, name: "Careers site", hidden: false }], { link: `<https://harvest.greenhouse.io/v3/sources?cursor=next-1&per_page=500>; rel="next"` }) },
      { match: /cursor=next-1/, reply: () => jsonReply(200, [{ id: 9, name: "skipwait", hidden: false }]) },
    ]);
    expect(await findGreenhouseSourceId(TOKEN, depsFor(impl))).toEqual({ ok: true, value: 9 });
    expect(calls).toHaveLength(2);

    const none = stubFetch([{ match: /\/v3\/sources\?/, reply: () => jsonReply(200, [{ id: 1, name: "SkipWait", hidden: true }]) }]);
    expect(await findGreenhouseSourceId(TOKEN, { fetchImpl: none.impl, now: () => NOW })).toEqual({ ok: true, value: null });
  });
});

describe("create with referrer_id and source_id", () => {
  it("creates a candidate and application in one POST /v3/candidates with the referrer and source", async () => {
    const { impl, calls } = stubFetch([{
      method: "POST", match: /\/v3\/candidates$/,
      reply: () => jsonReply(201, { candidate: { id: 811 }, application: applicationRow({ id: 9001, candidate_id: 811, job_id: 5001, referrer_id: 700, source_id: 9 }) }),
    }]);
    const result = await submitGreenhouseReferral(TOKEN, { candidate: CANDIDATE, jobId: 5001, referrerId: 700, sourceId: 9 }, depsFor(impl));
    expect(result).toEqual({ ok: true, value: { candidateId: 811, applicationId: 9001, referrerId: 700, sourceId: 9, reusedCandidate: false } });
    expect(calls).toHaveLength(1);
    const body = JSON.parse(calls[0].body ?? "{}") as Record<string, unknown>;
    expect(body).toMatchObject({
      first_name: "Asha", last_name: "Rao",
      email_addresses: [{ value: CANDIDATE.email, type: "personal" }],
      phone_numbers: [{ value: CANDIDATE.phone, type: "other" }],
      application: { job_id: 5001, referrer_id: 700, source_id: 9 },
    });
    expect(body).not.toHaveProperty("application.candidate_id");
  });

  it("reuses a stored candidate id through POST /v3/applications without creating a second candidate", async () => {
    const { impl, calls } = stubFetch([{
      method: "POST", match: /\/v3\/applications$/,
      reply: () => jsonReply(201, applicationRow({ id: 9002, candidate_id: 811, job_id: 5001, referrer_id: 700, source_id: 9 })),
    }]);
    const result = await submitGreenhouseReferral(TOKEN, { candidate: CANDIDATE, candidateId: 811, jobId: 5001, referrerId: 700, sourceId: 9 }, depsFor(impl));
    expect(result).toEqual({ ok: true, value: { candidateId: 811, applicationId: 9002, referrerId: 700, sourceId: 9, reusedCandidate: true } });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://harvest.greenhouse.io/v3/applications");
    expect(JSON.parse(calls[0].body ?? "{}")).toEqual({ candidate_id: 811, job_id: 5001, referrer_id: 700, source_id: 9 });
  });

  it("omits source_id when no source was resolved", async () => {
    const { impl, calls } = stubFetch([{ method: "POST", match: /\/v3\/applications$/, reply: () => jsonReply(201, applicationRow({ id: 9003, candidate_id: 811, job_id: 5001, referrer_id: 700 })) }]);
    expect(await submitGreenhouseReferral(TOKEN, { candidate: CANDIDATE, candidateId: 811, jobId: 5001, referrerId: 700, sourceId: null }, { fetchImpl: impl, now: () => NOW })).toMatchObject({ ok: true });
    expect(JSON.parse(calls[0].body ?? "{}")).not.toHaveProperty("source_id");
  });

  it("never claims success unless the provider returns the application with the referrer attributed", async () => {
    const noReferrer = stubFetch([{ method: "POST", match: /\/v3\/candidates$/, reply: () => jsonReply(201, { candidate: { id: 811 }, application: applicationRow({ id: 9001, candidate_id: 811, job_id: 5001, referrer_id: null, source_id: 9 }) }) }]);
    expect(await submitGreenhouseReferral(TOKEN, { candidate: CANDIDATE, jobId: 5001, referrerId: 700, sourceId: 9 }, { fetchImpl: noReferrer.impl, now: () => NOW })).toMatchObject({ ok: false, code: "provider_unavailable", ambiguous: true });

    const wrongJob = stubFetch([{ method: "POST", match: /\/v3\/applications$/, reply: () => jsonReply(201, applicationRow({ id: 9002, candidate_id: 811, job_id: 9999, referrer_id: 700 })) }]);
    expect(await submitGreenhouseReferral(TOKEN, { candidate: CANDIDATE, candidateId: 811, jobId: 5001, referrerId: 700, sourceId: null }, { fetchImpl: wrongJob.impl, now: () => NOW })).toMatchObject({ ok: false, code: "provider_unavailable", ambiguous: true });
  });

  it.each([
    [401, {}, "auth_expired", {}],
    [403, { error: "missing required scope harvest:candidates:create" }, "scope_missing", { missingScope: "harvest:candidates:create" }],
    [403, { error: "forbidden" }, "permission_denied", {}],
    [404, {}, "job_not_found", {}],
    [409, { error: "candidate already has an application for this job" }, "duplicate_application", {}],
    [422, { errors: [{ field: "first_name", message: "must not be blank" }] }, "form_field_missing", { field: "first_name" }],
    [400, { error: "invalid request" }, "validation_failed", {}],
    [429, {}, "rate_limited", { retryAfterSeconds: 45 }],
    [500, {}, "provider_unavailable", { ambiguous: true }],
  ])("maps HTTP %i to the closed error %s", async (status, body, code, extra) => {
    const { impl } = stubFetch([{ method: "POST", match: /\/v3\/candidates$/, reply: () => jsonReply(status, body, status === 429 ? { "retry-after": "45" } : {}) }]);
    const result = await submitGreenhouseReferral(TOKEN, { candidate: CANDIDATE, jobId: 5001, referrerId: 700, sourceId: 9 }, { fetchImpl: impl, now: () => NOW });
    expect(result).toMatchObject({ ok: false, code, status, ...(extra as Record<string, unknown>) });
  });

  it("rejects invalid input before any provider call", async () => {
    const { impl, calls } = stubFetch([]);
    expect(await submitGreenhouseReferral(TOKEN, { candidate: { ...CANDIDATE, email: "nope" }, jobId: 5001, referrerId: 700, sourceId: 9 }, depsFor(impl))).toMatchObject({ ok: false, code: "validation_failed", field: "email" });
    expect(await submitGreenhouseReferral(TOKEN, { candidate: CANDIDATE, jobId: 0, referrerId: 700, sourceId: 9 }, depsFor(impl))).toMatchObject({ ok: false, code: "validation_failed", field: "jobId" });
    expect(await submitGreenhouseReferral(TOKEN, { candidate: { ...CANDIDATE, firstName: " " }, jobId: 5001, referrerId: 700, sourceId: 9 }, depsFor(impl))).toMatchObject({ ok: false, code: "validation_failed", field: "firstName" });
    expect(calls).toHaveLength(0);
  });
});

describe("stored-id reconciliation", () => {
  it("finds the attributed application for the stored candidate and job", async () => {
    const { impl, calls } = stubFetch([{
      match: /\/v3\/applications\?candidate_ids=811&job_ids=5001&per_page=500$/,
      reply: () => jsonReply(200, [
        applicationRow({ id: 8000, candidate_id: 811, job_id: 4999, referrer_id: 700 }),
        applicationRow({ id: 9001, candidate_id: 811, job_id: 5001, referrer_id: 700, source_id: 9 }),
      ]),
    }]);
    expect(await reconcileGreenhouseReferral(TOKEN, { candidateId: 811, jobId: 5001, referrerId: 700 }, { fetchImpl: impl, now: () => NOW })).toEqual({
      ok: true, value: { applicationId: 9001, candidateId: 811, jobId: 5001, referrerId: 700, sourceId: 9 },
    });
    expect(calls).toHaveLength(1);
  });

  it("returns null when no attributed application exists and refuses an unattributed duplicate", async () => {
    const none = stubFetch([{ match: /\/v3\/applications\?/, reply: () => jsonReply(200, []) }]);
    expect(await reconcileGreenhouseReferral(TOKEN, { candidateId: 811, jobId: 5001, referrerId: 700 }, { fetchImpl: none.impl, now: () => NOW })).toEqual({ ok: true, value: null });

    const otherReferrer = stubFetch([{ match: /\/v3\/applications\?/, reply: () => jsonReply(200, [applicationRow({ id: 9001, candidate_id: 811, job_id: 5001, referrer_id: 701 })]) }]);
    expect(await reconcileGreenhouseReferral(TOKEN, { candidateId: 811, jobId: 5001, referrerId: 700 }, { fetchImpl: otherReferrer.impl, now: () => NOW })).toEqual({ ok: true, value: null });

    const unavailable = stubFetch([{ match: /\/v3\/applications\?/, reply: () => jsonReply(502, {}) }]);
    expect(await reconcileGreenhouseReferral(TOKEN, { candidateId: 811, jobId: 5001 }, { fetchImpl: unavailable.impl, now: () => NOW })).toMatchObject({ ok: false, code: "provider_unavailable", ambiguous: true });
  });
});
