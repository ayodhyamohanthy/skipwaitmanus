// SEEKER-wait-ui (D-438): the client boundary for the private answer-time reads.
// Every reply is validated against the shared strict contract, a failed or
// malformed reply is a closed error code (never a number), and own-request
// reads never run more than four at once. Fixtures are synthetic.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANSWER_TIME_MAX_REQUEST_READS,
  CompanyResponseTimeError,
  companyResponseTimeKey,
  fetchAdminCompanyResponseTime,
  fetchCompanyResponseTime,
} from "./companyResponseTimeApi";

const getToken = async () => "test-token";
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "http://localhost/api/company-response-time", json: async () => body });
const SHOWN = { version: 1, windowDays: 90, state: "shown", medianHoursRoundedUp: 5 };
const INSUFFICIENT = { version: 1, windowDays: 90, state: "insufficient" };
const ADMIN = {
  version: 1, windowDays: 90, generatedAt: "2026-12-09T10:00:00.000Z",
  answered: { sampleSize: 4, medianHours: 30 },
  matured: { visibleRequests: 8, answeredWithin72Hours: 2, shareWithin72Hours: 0.25 },
  excluded: { missingVisibility: 1, invalidClock: 0, unresolvedActor: 2 },
};

afterEach(() => { vi.unstubAllGlobals(); });

async function codeOf(run: Promise<unknown>): Promise<string> {
  try { await run; } catch (error) {
    if (error instanceof CompanyResponseTimeError) return error.code;
    throw error;
  }
  return "resolved";
}

describe("company answer-time reads", () => {
  it("reads a listed company by slug with the session token and returns the validated state", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply(200, SHOWN));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchCompanyResponseTime({ kind: "company", companySlug: "wipro" }, getToken)).resolves.toEqual(SHOWN);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/company-response-time?companySlug=wipro");
    expect(init?.method ?? "GET").toBe("GET");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test-token");
    expect(init?.body).toBeUndefined();
  });

  it("reads an own request by id and accepts the sparse state", async () => {
    const fetchMock = vi.fn(async (_url: string) => reply(200, INSUFFICIENT));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchCompanyResponseTime({ kind: "request", requestId: 42 }, getToken)).resolves.toEqual(INSUFFICIENT);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/company-response-time?requestId=42");
  });

  it("never sends an invalid slug or request id", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await codeOf(fetchCompanyResponseTime({ kind: "company", companySlug: "../admin" }, getToken))).toBe("invalid_target");
    expect(await codeOf(fetchCompanyResponseTime({ kind: "company", companySlug: "" }, getToken))).toBe("invalid_target");
    expect(await codeOf(fetchCompanyResponseTime({ kind: "request", requestId: 0 }, getToken))).toBe("invalid_target");
    expect(await codeOf(fetchCompanyResponseTime({ kind: "request", requestId: 1.5 }, getToken))).toBe("invalid_target");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a reply that carries counts, identities or an impossible duration", async () => {
    for (const body of [
      { ...SHOWN, sampleSize: 3 },
      { ...SHOWN, referrers: 3 },
      { ...SHOWN, medianHoursRoundedUp: 0 },
      { ...SHOWN, medianHoursRoundedUp: 2.5 },
      { ...INSUFFICIENT, medianHoursRoundedUp: 5 },
      { ...SHOWN, windowDays: 30 },
      { signal: SHOWN },
      [],
    ]) {
      vi.stubGlobal("fetch", vi.fn(async () => reply(200, body)));
      expect(await codeOf(fetchCompanyResponseTime({ kind: "company", companySlug: "wipro" }, getToken))).toBe("invalid_response");
    }
  });

  it("turns refusals, outages and a dropped connection into closed codes with no server text", async () => {
    for (const status of [401, 403, 404, 500, 503]) {
      vi.stubGlobal("fetch", vi.fn(async () => reply(status, { error: "SELECT * FROM referralRequests failed for user 7" })));
      const error = await fetchCompanyResponseTime({ kind: "request", requestId: 42 }, getToken).catch(value => value as CompanyResponseTimeError);
      expect(error).toBeInstanceOf(CompanyResponseTimeError);
      expect((error as CompanyResponseTimeError).code).toBe("unavailable");
      expect((error as CompanyResponseTimeError).status).toBe(status);
      expect((error as CompanyResponseTimeError).message).not.toMatch(/SELECT|user 7/);
    }
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await codeOf(fetchCompanyResponseTime({ kind: "company", companySlug: "wipro" }, getToken))).toBe("network");
  });

  it("passes the abort signal so an old company's read can be cancelled", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBe(controller.signal);
      return reply(200, SHOWN);
    });
    vi.stubGlobal("fetch", fetchMock);
    await fetchCompanyResponseTime({ kind: "company", companySlug: "wipro" }, getToken, controller.signal);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps own-request reads to four in flight; the fifth starts when one ends", async () => {
    expect(ANSWER_TIME_MAX_REQUEST_READS).toBe(4);
    const release: Array<() => void> = [];
    let inFlight = 0;
    let peak = 0;
    const fetchMock = vi.fn((_url: string) => new Promise<ReturnType<typeof reply>>(resolve => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      release.push(() => { inFlight -= 1; resolve(reply(200, INSUFFICIENT)); });
    }));
    vi.stubGlobal("fetch", fetchMock);
    const reads = [1, 2, 3, 4, 5, 6].map(requestId => fetchCompanyResponseTime({ kind: "request", requestId }, getToken));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(fetchMock).toHaveBeenCalledTimes(4);
    release[0]();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
    release[1]();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));
    release.slice(2).forEach(done => done());
    await Promise.all(reads);
    expect(peak).toBe(4);
  });

  it("frees a queued slot when its read is aborted before it starts", async () => {
    const release: Array<() => void> = [];
    const fetchMock = vi.fn((_url: string) => new Promise<ReturnType<typeof reply>>(resolve => { release.push(() => resolve(reply(200, INSUFFICIENT))); }));
    vi.stubGlobal("fetch", fetchMock);
    const first = [1, 2, 3, 4].map(requestId => fetchCompanyResponseTime({ kind: "request", requestId }, getToken));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    const controller = new AbortController();
    const queued = fetchCompanyResponseTime({ kind: "request", requestId: 5 }, getToken, controller.signal);
    controller.abort();
    expect(await codeOf(queued)).toBe("aborted");
    const next = fetchCompanyResponseTime({ kind: "request", requestId: 6 }, getToken);
    release[0]();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
    expect(fetchMock.mock.calls.map(call => call[0])).not.toContain("/api/company-response-time?requestId=5");
    release.slice(1).forEach(done => done());
    await vi.waitFor(() => expect(release.length).toBe(5));
    release[4]();
    await Promise.all([...first, next]);
  });

  it("scopes cache keys to the account and the exact target", () => {
    expect(companyResponseTimeKey("user-7", { kind: "company", companySlug: "wipro" })).toEqual(["company-response-time", "user-7", "company", "wipro"]);
    expect(companyResponseTimeKey("user-7", { kind: "request", requestId: 42 })).toEqual(["company-response-time", "user-7", "request", 42]);
    expect(companyResponseTimeKey("user-8", { kind: "company", companySlug: "wipro" })).not.toEqual(companyResponseTimeKey("user-7", { kind: "company", companySlug: "wipro" }));
  });
});

describe("administrator answer-time read", () => {
  it("reads both cohorts and validates them against the shared contract", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply(200, ADMIN));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchAdminCompanyResponseTime(getToken)).resolves.toEqual(ADMIN);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/company-response-time");
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("authorization")).toBe("Bearer test-token");
  });

  it("refuses contradictory cohorts instead of showing them", async () => {
    for (const body of [
      { ...ADMIN, answered: { sampleSize: 0, medianHours: 4 } },
      { ...ADMIN, matured: { visibleRequests: 8, answeredWithin72Hours: 2, shareWithin72Hours: 0.9 } },
      { ...ADMIN, companies: [] },
    ]) {
      vi.stubGlobal("fetch", vi.fn(async () => reply(200, body)));
      expect(await codeOf(fetchAdminCompanyResponseTime(getToken))).toBe("invalid_response");
    }
    vi.stubGlobal("fetch", vi.fn(async () => reply(403, { error: "forbidden" })));
    expect(await codeOf(fetchAdminCompanyResponseTime(getToken))).toBe("unavailable");
  });
});
