// OUTCOME-api (packet §3.3, §7): the routes released by OUTCOME-tracking (REFERRAL_OUTCOMES_ENABLED = true,
// shared/referralOutcomes.ts:4; off answers 404 as the one-line rollback) that mount private participant
// outcome reads/writes and the anonymous company outcome projection. Off answers 404 before
// identity, schema or store work; private responses are private, no-store; the referrer
// session proof runs only after the store establishes the actor is the referrer, so seekers
// keep their path; all failures are closed, sanitized bodies with scrubbed diagnostics.
import { readFileSync } from "node:fs";
import express, { type Request } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { referralOutcomeReports, referralRequests } from "../drizzle/schema";
import { REFERRAL_OUTCOMES_ENABLED, type CompanyOutcomes } from "../shared/referralOutcomes";
import { CompanyOutcomeUnavailableError } from "./companyOutcomeCounts";
import {
  createReferralOutcomeFeatureGate, referralOutcomeFeatureGateMiddleware, registerReferralOutcomeRoutes,
  type ReferralOutcomeRouteDeps,
} from "./referralOutcomeRoutes";
import {
  createReferralOutcomeStore, type ReferralOutcomeReadStoreResult, type ReferralOutcomeStore,
  type ReferralOutcomeWriteStoreResult,
} from "./referralOutcomeStore";
import type { OutcomeEligibilityFacts } from "./referralOutcomeEligibility";
import { createMemoryStepUpStore } from "./referrerStepUp";
import type { GateIdentity, ReferrerSessionGateDeps } from "./referrerSessionGate";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const eligibilityLoader = vi.fn();
vi.mock("./referralOutcomeEligibility", async importOriginal => {
  const actual = await importOriginal<typeof import("./referralOutcomeEligibility")>();
  return { ...actual, loadReferralOutcomeEligibilityFacts: (...args: unknown[]) => eligibilityLoader(...args) };
});

const OPERATION_ID = "123e4567-e89b-42d3-a456-426614174000";
const UPDATED_AT = "2026-12-17T10:00:00.000Z";
const AS_OF = "2026-12-17";
const ORIGIN = "https://skipwait.me";
const CANARY = "Zq9SECRETx7";
const PRIVATE_GET = "/api/company-referrals/41/outcomes";
const PRIVATE_PUT = "/api/company-referrals/41/outcomes";
const COMPANY_GET = "/api/companies/acme/outcomes";
const STATE = {
  own: { value: "interview", revision: 1, updatedAt: UPDATED_AT, shareWithPartner: true, includeInCompanyCounts: false },
  partner: null, revision: 1, canReport: true,
} as const;
const REPORT = {
  value: "interview", revision: 2, updatedAt: UPDATED_AT, shareWithPartner: true, includeInCompanyCounts: false,
} as const;
const WRITE_RESULT = { report: REPORT, revision: 2, replayed: false } as const;
const COUNTS: CompanyOutcomes = { counts: [{ value: "interview", count: 3 }], asOf: AS_OF };
const WRITE_BODY = {
  operationId: OPERATION_ID, expectedRevision: 1, value: "interview",
  shareWithPartner: true, includeInCompanyCounts: false,
};
const DEFAULT_IDENTITY: GateIdentity = { account: { id: 101, openId: "user_101" }, sessionAmr: "work_email_otp" };
const PERSONAL_IDENTITY: GateIdentity = { account: { id: 101, openId: "user_101" } };
const indexSource = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");

beforeEach(() => {
  vi.stubEnv("PUBLIC_BASE_URL", ORIGIN);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

function gateDeps(over: Partial<ReferrerSessionGateDeps> = {}): ReferrerSessionGateDeps {
  return {
    store: createMemoryStepUpStore(),
    verifySessionCookie: async () => null,
    getAccountByOpenId: async () => undefined,
    getProfile: async () => undefined,
    ...over,
  };
}

type IdentityOption = GateIdentity | null | "throw";

function appFor(options: {
  enabled?: boolean;
  identity?: IdentityOption;
  read?: (input: Parameters<ReferralOutcomeStore["read"]>[0]) => Promise<ReferralOutcomeReadStoreResult>;
  write?: (input: Parameters<ReferralOutcomeStore["write"]>[0]) => Promise<ReferralOutcomeWriteStoreResult>;
  loadCompanyOutcomes?: (slug: string) => Promise<CompanyOutcomes | null>;
  gate?: ReferrerSessionGateDeps | (() => Promise<ReferrerSessionGateDeps>);
  rateLimitMax?: number;
  rateWindowMs?: number;
} = {}) {
  const read = vi.fn(options.read ?? (async (): Promise<ReferralOutcomeReadStoreResult> => ({ ok: true, state: STATE as never })));
  const write = vi.fn(options.write ?? (async (): Promise<ReferralOutcomeWriteStoreResult> => ({ ok: true, result: WRITE_RESULT as never })));
  const loadCompany = vi.fn(options.loadCompanyOutcomes ?? (async () => COUNTS));
  const resolveIdentity = vi.fn(async (): Promise<GateIdentity | undefined> => {
    if (options.identity === "throw") throw new Error(`identity failure ${CANARY}`);
    if (options.identity === null) return undefined;
    return options.identity ?? DEFAULT_IDENTITY;
  });
  const gate = options.gate ?? gateDeps();
  const app = express();
  app.use(createReferralOutcomeFeatureGate(() => options.enabled ?? true));
  app.use(express.json());
  const deps: ReferralOutcomeRouteDeps = {
    resolveIdentity,
    enabled: () => options.enabled ?? true,
    store: { read, write } as unknown as ReferralOutcomeStore,
    readCompanyOutcomes: slug => loadCompany(slug),
    gate,
    ...(options.rateLimitMax ? { rateLimitMax: options.rateLimitMax } : {}),
    ...(options.rateWindowMs ? { rateWindowMs: options.rateWindowMs } : {}),
  };
  registerReferralOutcomeRoutes(app, deps);
  return { app, read, write, loadCompany, resolveIdentity };
}

function putOutcome(app: express.Express, body: unknown, headers: Record<string, string> = { Origin: ORIGIN }) {
  let pending = request(app).put(PRIVATE_PUT);
  for (const [key, value] of Object.entries(headers)) pending = pending.set(key, value);
  return pending.send(body as object);
}

describe("OUTCOME routes: dark switch and production wiring", () => {
  it("registers the early gate and routes in the production server before the JSON body parser", () => {
    const gate = indexSource.indexOf("app.use(referralOutcomeFeatureGateMiddleware)");
    const routes = indexSource.indexOf("registerReferralOutcomeRoutes(app");
    expect(gate).toBeGreaterThan(0);
    expect(routes).toBeGreaterThan(0);
    expect(gate).toBeLessThan(indexSource.indexOf("const smallJson"));
  });

  it("answers 404 before body parsing, identity or store work when the rollback switch is off", async () => {
    const app = express();
    const downstream = vi.fn();
    const resolveIdentity = vi.fn(async () => undefined);
    const read = vi.fn(async () => ({ ok: true as const, state: STATE }));
    const write = vi.fn(async () => ({ ok: true as const, result: WRITE_RESULT }));
    const loadCompany = vi.fn(async () => COUNTS);
    app.use(createReferralOutcomeFeatureGate(() => false));
    app.use((_req: Request, _res, next) => { downstream(); next(); });
    app.use(express.json());
    registerReferralOutcomeRoutes(app, {
      resolveIdentity,
      store: { read, write } as unknown as ReferralOutcomeStore,
      readCompanyOutcomes: slug => loadCompany(slug),
    });
    const privateRead = await request(app).get(PRIVATE_GET);
    expect(privateRead.status).toBe(404);
    expect(privateRead.headers["cache-control"]).toBe("private, no-store");
    expect(privateRead.body).toEqual({ error: "not_available" });
    // Malformed JSON is still a plain 404: the gate runs before the body parser.
    const privateWrite = await request(app).put(PRIVATE_PUT).set("Origin", ORIGIN)
      .set("Content-Type", "application/json").send('{"broken');
    expect(privateWrite.status).toBe(404);
    expect(privateWrite.headers["cache-control"]).toBe("private, no-store");
    expect(privateWrite.body).toEqual({ error: "not_available" });
    const companyRead = await request(app).get(COMPANY_GET);
    expect(companyRead.status).toBe(404);
    expect(companyRead.headers["cache-control"]).toBe("no-store");
    expect(companyRead.body).toEqual({ error: "not_available" });
    expect(downstream).not.toHaveBeenCalled();
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(loadCompany).not.toHaveBeenCalled();
  });

  it("admits through the shipped production gate under the released switch", async () => {
    expect(REFERRAL_OUTCOMES_ENABLED).toBe(true);
    const app = express();
    app.use(referralOutcomeFeatureGateMiddleware);
    app.use(express.json());
    const resolveIdentity = vi.fn(async () => DEFAULT_IDENTITY);
    const read = vi.fn(async () => ({ ok: true as const, state: STATE }));
    const write = vi.fn(async () => ({ ok: true as const, result: WRITE_RESULT }));
    const loadCompany = vi.fn(async () => COUNTS);
    registerReferralOutcomeRoutes(app, {
      resolveIdentity,
      store: { read, write } as unknown as ReferralOutcomeStore,
      readCompanyOutcomes: slug => loadCompany(slug),
    });
    const privateRead = await request(app).get(PRIVATE_GET);
    expect(privateRead.status).toBe(200);
    expect(privateRead.headers["cache-control"]).toBe("private, no-store");
    expect(privateRead.body).toEqual(STATE);
    const companyRead = await request(app).get(COMPANY_GET);
    expect(companyRead.status).toBe(200);
    expect(companyRead.headers["cache-control"]).toBe("no-store");
    expect(companyRead.body).toEqual(COUNTS);
    expect(read).toHaveBeenCalledTimes(1);
    expect(loadCompany).toHaveBeenCalledWith("acme");
  });

  it("keeps the switch off on a handler mounted without the early gate: zero identity or store calls", async () => {
    const app = express();
    app.use(express.json());
    const resolveIdentity = vi.fn(async () => DEFAULT_IDENTITY);
    const read = vi.fn(async () => ({ ok: true as const, state: STATE }));
    const write = vi.fn(async () => ({ ok: true as const, result: WRITE_RESULT }));
    const loadCompany = vi.fn(async () => COUNTS);
    registerReferralOutcomeRoutes(app, {
      enabled: () => false,
      resolveIdentity,
      store: { read, write } as unknown as ReferralOutcomeStore,
      readCompanyOutcomes: slug => loadCompany(slug),
    });
    for (const response of [
      await request(app).get(PRIVATE_GET),
      await request(app).get(COMPANY_GET),
    ]) {
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "not_available" });
    }
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(loadCompany).not.toHaveBeenCalled();
  });
});

describe("OUTCOME routes: private reads", () => {
  it("returns the participant state in the shared strict shape with private, no-store headers", async () => {
    const { app, read } = appFor();
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual(STATE);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ requestId: 41, actorUserId: 101, referrerSessionFresh: false });
  });

  it("treats unshared or missing partner reports identically: strict state only", async () => {
    const empty = { own: null, partner: null, revision: 0, canReport: false };
    const { app } = appFor({ read: async () => ({ ok: true, state: empty }) });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual(empty);
    expect(Object.keys(response.body).sort()).toEqual(["canReport", "own", "partner", "revision"]);
  });

  it.each(["/api/company-referrals/abc/outcomes", "/api/company-referrals/0/outcomes", `/api/company-referrals/2147483648/outcomes`])(
    "rejects malformed ids with a neutral 404 and no identity or store work: %s",
    async path => {
      const { app, read, resolveIdentity } = appFor();
      const response = await request(app).get(path);
      expect(response.status).toBe(404);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual({ error: "not_available" });
      expect(resolveIdentity).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    },
  );

  it("requires a signed-in identity before reading (401 sign_in_required)", async () => {
    const { app, read } = appFor({ identity: null });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(401);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "sign_in_required" });
    expect(read).not.toHaveBeenCalled();
  });

  it("reports an identity read outage as a scrubbed 503 without leaking canaries", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, read } = appFor({ identity: "throw" });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "temporarily_unavailable" });
    expect(response.text).not.toContain(CANARY);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(CANARY);
    expect(read).not.toHaveBeenCalled();
    const [error, context] = vi.mocked(captureServerError).mock.calls[0] ?? [];
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof Error && error.message).toBe("Referral outcome request failed");
    expect(context).toEqual({ feature: "referral_outcomes", route: "read" });
    consoleError.mockRestore();
  });

  it("maps a neutral store denial to exactly 404 not_available", async () => {
    const { app } = appFor({ read: async () => ({ ok: false, error: "not_available" }) });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: "not_available" });
  });

  it("reports store unavailability as 503 temporarily_unavailable, never a fabricated empty state", async () => {
    const { app } = appFor({ read: async () => ({ ok: false, error: "temporarily_unavailable" }) });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "temporarily_unavailable" });
  });

  it("answers a store exception with a sanitized 503 and closed diagnostics", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app } = appFor({ read: async () => { throw new Error(`driver failed ${CANARY}`); } });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "temporarily_unavailable" });
    expect(response.text).not.toContain(CANARY);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(CANARY);
    expect(JSON.stringify(vi.mocked(captureServerError).mock.calls)).not.toContain(CANARY);
    consoleError.mockRestore();
  });

  it("fails closed when the store returns a state outside the shared strict schema", async () => {
    const { app } = appFor({ read: async () => ({ ok: true, state: { ...STATE, extra: CANARY } as never }) });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "temporarily_unavailable" });
    expect(response.text).not.toContain(CANARY);
  });
});

describe("OUTCOME routes: actor-specific referrer proof", () => {
  it("refuses an eligible referrer without fresh proof with the existing 403 code and no partial state", async () => {
    const { app, read } = appFor({
      identity: PERSONAL_IDENTITY,
      read: async () => ({ ok: false, error: "work_email_code_required" }),
    });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(403);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "work_email_code_required" });
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ requestId: 41, actorUserId: 101, referrerSessionFresh: false });
  });

  it("re-reads with fresh proof after a work-email code session passes the gate", async () => {
    const read = vi.fn(async (input: Parameters<ReferralOutcomeStore["read"]>[0]): Promise<ReferralOutcomeReadStoreResult> =>
      input.referrerSessionFresh === true ? { ok: true, state: STATE as never } : { ok: false, error: "work_email_code_required" });
    const { app } = appFor({ identity: DEFAULT_IDENTITY, read });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(STATE);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[0]?.[0]).toEqual({ requestId: 41, actorUserId: 101, referrerSessionFresh: false });
    expect(read.mock.calls[1]?.[0]).toEqual({ requestId: 41, actorUserId: 101, referrerSessionFresh: true });
  });

  it("never consults the referrer proof for a seeker's own path", async () => {
    const gate = vi.fn(async () => { throw new Error(`gate should not run ${CANARY}`); });
    const { app, read } = appFor({ identity: PERSONAL_IDENTITY, gate });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(200);
    expect(gate).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ requestId: 41, actorUserId: 101, referrerSessionFresh: false });
  });

  it("reports a proof-read outage as a scrubbed 503, not a 403", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { app, read } = appFor({
      identity: PERSONAL_IDENTITY,
      read: async () => ({ ok: false, error: "work_email_code_required" }),
      gate: async () => { throw new Error(`proof store down ${CANARY}`); },
    });
    const response = await request(app).get(PRIVATE_GET);
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "temporarily_unavailable" });
    expect(response.text).not.toContain(CANARY);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(CANARY);
    expect(read).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  it("applies the same actor-specific proof to writes without a partial write", async () => {
    const write = vi.fn(async (input: Parameters<ReferralOutcomeStore["write"]>[0]): Promise<ReferralOutcomeWriteStoreResult> =>
      input.referrerSessionFresh === true ? { ok: true, result: WRITE_RESULT as never } : { ok: false, error: "work_email_code_required" });
    const refused = await putOutcome(appFor({ identity: PERSONAL_IDENTITY, write }).app, WRITE_BODY);
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({ error: "work_email_code_required" });
    const refusedWrite = vi.mocked(write);
    expect(refusedWrite).toHaveBeenCalledTimes(1);
    expect(refusedWrite.mock.calls[0]?.[0]).toMatchObject({ requestId: 41, actorUserId: 101, referrerSessionFresh: false });
    write.mockClear();
    const allowed = await putOutcome(appFor({ identity: DEFAULT_IDENTITY, write }).app, WRITE_BODY);
    expect(allowed.status).toBe(200);
    expect(allowed.body).toEqual(WRITE_RESULT);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1]?.[0]).toMatchObject({ requestId: 41, actorUserId: 101, referrerSessionFresh: true });
  });
});

describe("OUTCOME routes: private writes", () => {
  it("requires a trusted JSON origin before identity or store work", async () => {
    const { app, write, resolveIdentity } = appFor();
    const missingOrigin = await putOutcome(app, WRITE_BODY, {});
    expect(missingOrigin.status).toBe(403);
    expect(missingOrigin.headers["cache-control"]).toBe("private, no-store");
    expect(missingOrigin.body).toEqual({ error: "invalid_input" });
    const wrongOrigin = await putOutcome(app, WRITE_BODY, { Origin: "https://evil.example" });
    expect(wrongOrigin.status).toBe(403);
    expect(wrongOrigin.body).toEqual({ error: "invalid_input" });
    const nonJson = await request(app).put(PRIVATE_PUT).set("Origin", ORIGIN).type("form").send("operationId=x");
    expect(nonJson.status).toBe(403);
    expect(nonJson.body).toEqual({ error: "invalid_input" });
    expect(resolveIdentity).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("requires sign-in before a write (401 sign_in_required)", async () => {
    const { app, write } = appFor({ identity: null });
    const response = await putOutcome(app, WRITE_BODY);
    expect(response.status).toBe(401);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({ error: "sign_in_required" });
    expect(write).not.toHaveBeenCalled();
  });

  it("rejects unknown fields, malformed bodies and invalid sharing combinations with 400 invalid_input", async () => {
    const { app, write } = appFor();
    const invalidBodies: unknown[] = [
      { ...WRITE_BODY, note: CANARY },
      { ...WRITE_BODY, operationId: OPERATION_ID.toUpperCase() },
      { ...WRITE_BODY, expectedRevision: -1 },
      { ...WRITE_BODY, expectedRevision: 0.5 },
      { ...WRITE_BODY, value: "closed" },
      { ...WRITE_BODY, value: CANARY },
      { ...WRITE_BODY, value: null },
      { ...WRITE_BODY, value: "no_news", includeInCompanyCounts: true },
      { ...WRITE_BODY, shareWithPartner: "true" },
      { ...WRITE_BODY, shareWithPartner: undefined },
      { ...WRITE_BODY, extra: true },
      {},
    ];
    for (const body of invalidBodies) {
      const response = await putOutcome(app, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual({ error: "invalid_input" });
      expect(response.text).not.toContain(CANARY);
    }
    expect(write).not.toHaveBeenCalled();
  });

  it("saves a report through the store and returns the validated receipt", async () => {
    const { app, write } = appFor();
    const response = await putOutcome(app, WRITE_BODY);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual(WRITE_RESULT);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({
      requestId: 41, actorUserId: 101, referrerSessionFresh: false, input: WRITE_BODY,
    });
  });

  it("accepts an explicit removal with both sharing flags false", async () => {
    const removed = { report: null, revision: 3, replayed: false };
    const { app, write } = appFor({ write: async () => ({ ok: true, result: removed }) });
    const body = { operationId: OPERATION_ID, expectedRevision: 2, value: null, shareWithPartner: false, includeInCompanyCounts: false };
    const response = await putOutcome(app, body);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(removed);
    expect(write).toHaveBeenCalledWith({ requestId: 41, actorUserId: 101, referrerSessionFresh: false, input: body });
  });

  it("reports a referrer's company-inclusion attempt as 400 invalid_input from the store binding", async () => {
    const { app } = appFor({ write: async () => ({ ok: false, error: "invalid_input" }) });
    const body = { ...WRITE_BODY, includeInCompanyCounts: true };
    const response = await putOutcome(app, body);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_input" });
  });

  it("maps store conflicts and eligibility refusals to exact closed statuses", async () => {
    const cases: Array<[ReferralOutcomeWriteStoreResult, number, unknown]> = [
      [{ ok: false, error: "not_referred" }, 409, { error: "not_referred" }],
      [{ ok: false, error: "operation_conflict" }, 409, { error: "operation_conflict" }],
      [{ ok: false, error: "revision_conflict", revision: 4 }, 409, { error: "revision_conflict", revision: 4 }],
      [{ ok: false, error: "not_available" }, 404, { error: "not_available" }],
      [{ ok: false, error: "invalid_input" }, 400, { error: "invalid_input" }],
      [{ ok: false, error: "temporarily_unavailable" }, 503, { error: "temporarily_unavailable" }],
    ];
    for (const [result, status, body] of cases) {
      const { app } = appFor({ write: async () => result });
      const response = await putOutcome(app, WRITE_BODY);
      expect(response.status).toBe(status);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body).toEqual(body);
    }
  });

  it("returns the original receipt with replayed true for an exact operation replay", async () => {
    const replayed = { report: { ...REPORT, revision: 2 }, revision: 2, replayed: true };
    const { app } = appFor({ write: async () => ({ ok: true, result: replayed }) });
    const response = await putOutcome(app, WRITE_BODY);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(replayed);
  });

  it("answers store exceptions and invalid results with a sanitized 503", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const thrown = appFor({ write: async () => { throw new Error(`write failed ${CANARY}`); } });
    const thrownResponse = await putOutcome(thrown.app, WRITE_BODY);
    expect(thrownResponse.status).toBe(503);
    expect(thrownResponse.body).toEqual({ error: "temporarily_unavailable" });
    expect(thrownResponse.text).not.toContain(CANARY);
    const malformed = appFor({ write: async () => ({ ok: true, result: { ...WRITE_RESULT, extra: CANARY } as never }) });
    const malformedResponse = await putOutcome(malformed.app, WRITE_BODY);
    expect(malformedResponse.status).toBe(503);
    expect(malformedResponse.body).toEqual({ error: "temporarily_unavailable" });
    expect(malformedResponse.text).not.toContain(CANARY);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(CANARY);
    consoleError.mockRestore();
  });

  it("bounds writes with a per-route rate limit and Retry-After, before any store work", async () => {
    const { app, write, resolveIdentity } = appFor({ rateLimitMax: 2, rateWindowMs: 60_000 });
    await putOutcome(app, WRITE_BODY).expect(200);
    await putOutcome(app, WRITE_BODY).expect(200);
    const limited = await putOutcome(app, WRITE_BODY);
    expect(limited.status).toBe(429);
    expect(limited.headers["cache-control"]).toBe("private, no-store");
    expect(Number(limited.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(limited.body).toEqual({ error: "rate_limited" });
    expect(write).toHaveBeenCalledTimes(2);
    expect(resolveIdentity).toHaveBeenCalledTimes(2);
  });
});

describe("OUTCOME routes: anonymous company counts", () => {
  it("returns the validated aggregate projection with no-store headers", async () => {
    const { app, loadCompany, resolveIdentity } = appFor();
    const response = await request(app).get(COMPANY_GET);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual(COUNTS);
    expect(loadCompany).toHaveBeenCalledWith("acme");
    expect(resolveIdentity).not.toHaveBeenCalled();
  });

  it("returns an empty counts list validly when the store suppresses every bucket", async () => {
    const empty: CompanyOutcomes = { counts: [], asOf: AS_OF };
    const { app } = appFor({ loadCompanyOutcomes: async () => empty });
    const response = await request(app).get(COMPANY_GET);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(empty);
  });

  it("answers unknown or hidden companies with 404 not_available", async () => {
    const { app } = appFor({ loadCompanyOutcomes: async () => null });
    const response = await request(app).get(COMPANY_GET);
    expect(response.status).toBe(404);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({ error: "not_available" });
  });

  it.each(["/api/companies/ACME/outcomes", "/api/companies/bad!/outcomes", `/api/companies/${"a".repeat(49)}/outcomes`])(
    "rejects malformed slugs with 404 and no loader call: %s",
    async path => {
      const { app, loadCompany } = appFor();
      const response = await request(app).get(path);
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: "not_available" });
      expect(loadCompany).not.toHaveBeenCalled();
    },
  );

  it("rejects query filters so no adjustable window can subtract counts", async () => {
    const { app, loadCompany } = appFor();
    const response = await request(app).get(`${COMPANY_GET}?window=30d`);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "invalid_input" });
    expect(loadCompany).not.toHaveBeenCalled();
  });

  it("reports an unavailable store as 503 temporarily_unavailable, never a zero", async () => {
    const { app } = appFor({
      loadCompanyOutcomes: async () => { throw new CompanyOutcomeUnavailableError(); },
    });
    const response = await request(app).get(COMPANY_GET);
    expect(response.status).toBe(503);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({ error: "temporarily_unavailable" });
  });

  it("scrubs unexpected loader failures and refuses suppressed or invalid payloads", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const thrown = appFor({ loadCompanyOutcomes: async () => { throw new Error(`loader down ${CANARY}`); } });
    const thrownResponse = await request(thrown.app).get(COMPANY_GET);
    expect(thrownResponse.status).toBe(503);
    expect(thrownResponse.body).toEqual({ error: "temporarily_unavailable" });
    expect(thrownResponse.text).not.toContain(CANARY);
    const suppressed = appFor({
      loadCompanyOutcomes: async () => ({ counts: [{ value: "interview", count: 2 }], asOf: AS_OF } as never),
    });
    const suppressedResponse = await request(suppressed.app).get(COMPANY_GET);
    expect(suppressedResponse.status).toBe(503);
    expect(suppressedResponse.body).toEqual({ error: "temporarily_unavailable" });
    expect(suppressedResponse.text).not.toContain("interview");
    const malformed = appFor({
      loadCompanyOutcomes: async () => ({ ...COUNTS, total: 7 } as never),
    });
    const malformedResponse = await request(malformed.app).get(COMPANY_GET);
    expect(malformedResponse.status).toBe(503);
    expect(malformedResponse.body).toEqual({ error: "temporarily_unavailable" });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(CANARY);
    consoleError.mockRestore();
  });

  it("bounds the public aggregate route with a per-route rate limit and Retry-After", async () => {
    const { app, loadCompany } = appFor({ rateLimitMax: 1, rateWindowMs: 60_000 });
    await request(app).get(COMPANY_GET).expect(200);
    const limited = await request(app).get(COMPANY_GET);
    expect(limited.status).toBe(429);
    expect(limited.headers["cache-control"]).toBe("no-store");
    expect(Number(limited.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    expect(limited.body).toEqual({ error: "rate_limited" });
    expect(loadCompany).toHaveBeenCalledTimes(1);
  });
});

describe("OUTCOME routes: referrer notification wiring", () => {
  function routeWorld() {
    const world = {
      request: { id: 41, jobId: 5, jobSeekerId: 101, referrerId: 201, status: "approved" },
      existingOperation: null as null | Record<string, unknown>,
      latestRevision: 0,
      insertId: 77,
      inTransaction: false,
      transactionCommitted: false,
    };
    const select = (projection?: unknown) => ({
      from: (table: unknown) => {
        const chain = {
          where: () => chain,
          orderBy: () => chain,
          limit: () => chain,
          for: () => chain,
          then: (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) => {
            let rows: unknown[] = [];
            if (table === referralRequests) rows = [world.request];
            else if (table === referralOutcomeReports) {
              if (projection && typeof projection === "object" && "revision" in projection) rows = [{ revision: world.latestRevision }];
              else rows = world.existingOperation ? [world.existingOperation] : [];
            }
            return Promise.resolve(rows).then(onFulfilled, onRejected);
          },
        };
        return chain;
      },
    });
    const insert = (table: unknown) => ({
      values: (row: Record<string, unknown>) => {
        if (table !== referralOutcomeReports) return Promise.resolve([{ insertId: 1 }]);
        world.latestRevision += 1;
        world.existingOperation = {
          id: world.insertId, requestId: 41, acceptEventId: 29, reporterPersonId: 7, actorUserId: 101,
          reporterRole: "seeker", operationId: row.operationId, bodyHash: row.bodyHash, revision: row.revision,
          value: row.value, shareWithPartner: row.shareWithPartner, includeInCompanyCounts: row.includeInCompanyCounts,
          createdAt: row.createdAt,
        };
        return Promise.resolve([{ insertId: world.insertId }]);
      },
    });
    const db = {
      select,
      insert,
      transaction: async <T>(run: (tx: unknown) => Promise<T>): Promise<T> => {
        world.inTransaction = true;
        try {
          const result = await run(db);
          world.transactionCommitted = true;
          return result;
        } finally {
          world.inTransaction = false;
        }
      },
    };
    return { world, db };
  }

  function routeWithNotifier() {
    const { world, db } = routeWorld();
    const notify = vi.fn(async (input: { reportId: number }) => {
      expect(world.inTransaction).toBe(false);
      expect(world.transactionCommitted).toBe(true);
      return { ok: true as const, notified: true as const, replayed: false as const, notificationId: 500, email: "sent" as const, pushEligible: false };
    });
    eligibilityLoader.mockReset();
    eligibilityLoader.mockImplementation(async () => ({
      request: { id: 41, jobId: 5, jobSeekerId: 101, referrerId: 201, status: "approved" },
      actorUserId: 101,
      actorAccount: { id: 101, canonicalPersonId: 7, suspended: false, email: "seeker@example.test", role: "user" },
      actorPerson: { id: 7, suspended: false },
      seekerAccount: { id: 101, canonicalPersonId: 7, suspended: false, email: "seeker@example.test", role: "user" },
      seekerPerson: { id: 7, suspended: false },
      acceptedReferrerAccount: { id: 201, canonicalPersonId: 8, suspended: false, email: "referrer@acme.test", role: "user" },
      acceptedReferrerPerson: { id: 8, suspended: false },
      epoch: { acceptEventId: 29, acceptedReferrerUserId: 201 },
      referredProof: true,
      blocked: false,
    } satisfies OutcomeEligibilityFacts));
    const store = createReferralOutcomeStore({ database: async () => db as never, notifyOutcomeReferrer: notify, captureError: vi.fn() });
    const app = express();
    app.use(createReferralOutcomeFeatureGate(() => true));
    app.use(express.json());
    registerReferralOutcomeRoutes(app, {
      resolveIdentity: async () => DEFAULT_IDENTITY,
      enabled: () => true,
      store,
      readCompanyOutcomes: async () => COUNTS,
      gate: gateDeps(),
    });
    return { app, notify, world };
  }

  it("sends one referrer notice for a shared interview and nothing for a private report or replay", async () => {
    const privateRoute = routeWithNotifier();
    const privateWrite = await putOutcome(privateRoute.app, { ...WRITE_BODY, expectedRevision: 0, shareWithPartner: false });
    expect(privateWrite.status).toBe(200);
    expect(privateRoute.notify).not.toHaveBeenCalled();

    const sharedRoute = routeWithNotifier();
    const shared = await putOutcome(sharedRoute.app, { ...WRITE_BODY, expectedRevision: 0, shareWithPartner: true });
    expect(shared.status).toBe(200);
    expect(shared.body).toMatchObject({ revision: 1, replayed: false, report: { value: "interview", shareWithPartner: true } });
    expect(sharedRoute.notify).toHaveBeenCalledTimes(1);
    expect(sharedRoute.notify).toHaveBeenCalledWith({ reportId: 77 });

    const replay = await putOutcome(sharedRoute.app, { ...WRITE_BODY, expectedRevision: 0, shareWithPartner: true });
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ revision: 1, replayed: true });
    expect(sharedRoute.notify).toHaveBeenCalledTimes(1);
  });
});
