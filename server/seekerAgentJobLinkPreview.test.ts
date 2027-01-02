// AGENT-ACT-job-link-preview (D-443 (2), D-110000000000): an agent acting for a signed-in person
// previews a pasted job link through the grant surface — the same `previewJobLinkRequest` pipeline
// the person's POST /api/job-link/preview route answers (URL validation, own job page, permitted
// board, Workday, SmartRecruiters and SuccessFactors catalog branches, forbidden-host rules,
// previewJobLink and employer suggestion), parsed by the strict schema, available to any live grant
// (read-only, no scope), behind the private 30/min limiter with Retry-After, `private, no-store` on
// every answer, outcome-only audit and no browser visit funnel count. Red first: on origin/main the
// agent route is absent (404).
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as SeekerAgents from "../shared/seekerAgents";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP } from "../shared/seekerAgents";
import { registerJobLinkPreviewRoutes, type JobLinkPreviewRouteDeps } from "./jobLinkPreviewRoutes";
import type { JobLinkPreview } from "./jobLinkPreview";
import {
  registerSeekerAgentRoutes, resetAgentCallWindowsForTest,
  type GrantRow, type SeekerAgentRouteDeps,
} from "./seekerAgentRoutes";

const NOW = new Date("2026-12-31T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "f".repeat(64);
const READ = "/api/agent/v1/job-link/preview";
const PERSON_READ = "/api/job-link/preview";
const URL_RAZORPAY = "https://boards.greenhouse.io/razorpay/jobs/123";
const URL_OWN_JOB = "https://skipwait.me/jobs/491182-head-of-solutions-architecture";
const URL_WORKDAY = "https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/Senior-Engineer_JR1";
const INVALID_URL_ERROR = "Paste a complete public HTTP(S) job link.";
const UNAVAILABLE_ERROR = "We could not preview this job link right now. Try again in a moment.";

type PreviewOutcome =
  | { ok: true; result: JobLinkPreview }
  | { ok: false; kind: "invalid_url" | "unavailable"; error: string };

type PreviewHelper = (input: { url: string }, deps: JobLinkPreviewRouteDeps) => Promise<PreviewOutcome>;

type ResponseSchema = {
  shape: Record<string, unknown>;
  parse: (value: unknown) => unknown;
  safeParse: (value: unknown) => { success: boolean };
};

const previewSchema = (): ResponseSchema => {
  const schema = (SeekerAgents as unknown as Record<string, unknown>).agentJobLinkPreviewResponseSchema as ResponseSchema | undefined;
  if (!schema) throw new Error("agentJobLinkPreviewResponseSchema is not exported yet");
  return schema;
};

const previewHelper = async (): Promise<PreviewHelper> => {
  const mod = (await import("./jobLinkPreviewRoutes")) as unknown as { previewJobLinkRequest?: PreviewHelper };
  if (typeof mod.previewJobLinkRequest !== "function") throw new Error("previewJobLinkRequest is not exported yet");
  return mod.previewJobLinkRequest;
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "preview-bot", keyPrefix: "swa_ffff", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const BASE_RESULT: JobLinkPreview = {
  canonicalUrl: URL_RAZORPAY,
  status: "fresh",
  employerConfidence: "direct-domain",
  companyDomain: "acme.com",
  reason: "Company identified from the job link.",
  recoveryAction: "Continue to your resume.",
};

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null; agentName?: string }>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
  previewDep: ReturnType<typeof vi.fn>;
  funnel: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | null;
  paused?: boolean;
  userId?: number;
  allowed?: boolean;
  missingDep?: boolean;
  customDep?: (url: string) => Promise<PreviewOutcome>;
  previewOverrides?: Partial<Omit<JobLinkPreviewRouteDeps, "recordFunnelVisit">>;
  registerPerson?: boolean;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const grant = options.grant === undefined ? grantFor({ userId }) : options.grant;
  const events: Harness["events"] = [];
  const findGrantByKeyHash = vi.fn(async () => grant ?? undefined);
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const funnel = vi.fn();
  const previewDep = vi.fn(async (url: string): Promise<PreviewOutcome> => {
    if (options.customDep) return options.customDep(url);
    const helper = await previewHelper();
    return helper({ url }, {
      resolveEmployerDomainFromTargetUrl: async () => undefined,
      preview: async (targetUrl: string) => ({ ...BASE_RESULT, canonicalUrl: targetUrl }),
      ...options.previewOverrides,
    });
  });
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: user => (options.allowed === false ? false : user === userId),
    resolveIdentity: async () => undefined,
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.missingDep ? {} : {
      jobLinkPreview: previewDep as unknown as NonNullable<SeekerAgentRouteDeps["jobLinkPreview"]>,
    }),
  });
  if (options.registerPerson) {
    registerJobLinkPreviewRoutes(app, {
      resolveEmployerDomainFromTargetUrl: async () => "acme.com",
      preview: async (targetUrl: string) => ({ ...BASE_RESULT, canonicalUrl: targetUrl }),
      recordFunnelVisit: funnel,
    });
  }
  return { app, events, findGrantByKeyHash, previewDep, funnel };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.restoreAllMocks(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const previewRequest = (app: express.Express, body: Record<string, unknown>) => auth(request(app).post(READ)).send(body);

describe("shared agent job-link preview contract (D-443 (2), D-110000000000)", () => {
  it("defines the strict result schema mirroring the public preview fields and the typed sentences", () => {
    const schema = previewSchema();
    const full = {
      canonicalUrl: URL_RAZORPAY,
      status: "fresh",
      employerConfidence: "verified",
      companyDomain: "razorpay.com",
      companyName: "Razorpay",
      roleTitle: "Senior Engineer",
      fetched: false,
      catalogListed: true,
      companySuggestion: { name: "Razorpay", domain: "razorpay.com" },
      reason: "This role is listed in our job catalog.",
      recoveryAction: "Continue to your resume.",
    };
    expect(schema.parse(full)).toEqual(full);
    expect(Object.keys(schema.shape).sort()).toEqual([
      "canonicalUrl", "catalogListed", "companyDomain", "companyName", "companySuggestion",
      "employerConfidence", "fetched", "reason", "recoveryAction", "roleTitle", "status",
    ].sort());
    const minimal = {
      canonicalUrl: URL_RAZORPAY, status: "unreachable", employerConfidence: "unreachable",
      reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it.",
    };
    expect(schema.parse(minimal)).toEqual(minimal);
    expect(schema.safeParse({ ...full, extra: true }).success).toBe(false);
    expect(schema.safeParse({ ...full, status: "stale" }).success).toBe(false);
    expect(schema.safeParse({ ...full, employerConfidence: "guessed" }).success).toBe(false);
    expect(schema.safeParse({ ...full, fetched: "no" }).success).toBe(false);
    expect(schema.safeParse({ ...full, companySuggestion: { name: "Razorpay" } }).success).toBe(false);
    expect(schema.safeParse({ ...full, companySuggestion: { name: "Razorpay", domain: "razorpay.com", extra: 1 } }).success).toBe(false);
    const { reason: _reason, ...withoutReason } = full;
    expect(schema.safeParse(withoutReason).success).toBe(false);
    expect(AGENT_ERROR.jobLinkPreviewInvalid).toBe(INVALID_URL_ERROR);
    expect(AGENT_ERROR.jobLinkPreviewUnavailable).toBe(UNAVAILABLE_ERROR);
  });
});

describe("POST /api/agent/v1/job-link/preview: switch and dep failures (D-443 (2), D-110000000000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await previewRequest(off.app, { url: URL_RAZORPAY });
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.previewDep).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 typed when the preview dep is missing, and records an outcome-only failure", async () => {
    const app = makeApp({ missingDep: true });
    const res = await previewRequest(app.app, { url: URL_RAZORPAY });
    expect(res.status).toBe(503);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNAVAILABLE_ERROR, code: "job_link_preview_unavailable"});
    const audit = app.events.filter(entry => entry.action === "agent.job_link_previewed");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toEqual(expect.objectContaining({ outcome: "failure", userId: 7, grantId: 1 }));
    expect(audit[0]?.detail ?? null).toBeNull();
  });

  it("answers 503 typed when the preview dep throws or the preview pipeline fails", async () => {
    const thrown = makeApp({ customDep: async () => { throw new Error("preview dep boom"); } });
    const thrownRes = await previewRequest(thrown.app, { url: URL_RAZORPAY });
    expect(thrownRes.status).toBe(503);
    expect(thrownRes.headers["cache-control"]).toBe("private, no-store");
    expect(thrownRes.body).toEqual({ error: UNAVAILABLE_ERROR, code: "job_link_preview_unavailable"});
    expect(thrown.events.find(entry => entry.action === "agent.job_link_previewed")?.outcome).toBe("failure");
    expect(JSON.stringify(thrown.events)).not.toContain("preview dep boom");

    resetAgentCallWindowsForTest();
    const failed = makeApp({ previewOverrides: { preview: async () => { throw new Error("pipeline boom"); } } });
    const failedRes = await previewRequest(failed.app, { url: URL_RAZORPAY });
    expect(failedRes.status).toBe(503);
    expect(failedRes.headers["cache-control"]).toBe("private, no-store");
    expect(failedRes.body).toEqual({ error: UNAVAILABLE_ERROR, code: "job_link_preview_unavailable"});
    const audit = failed.events.filter(entry => entry.action === "agent.job_link_previewed");
    expect(audit).toHaveLength(1);
    expect(audit[0]?.outcome).toBe("failure");
    expect(audit[0]?.detail ?? null).toBeNull();
    expect(JSON.stringify(failed.events)).not.toContain("pipeline boom");
  });
});

describe("agent job-link preview auth refusals (D-443 (2), D-110000000000)", () => {
  it("refuses a missing or invalid key, a not-allowed owner, a revoked, expired or paused grant and an over-cap grant as the sibling routes do", async () => {
    const missing = makeApp({ grant: null });
    const missingRes = await previewRequest(missing.app, { url: URL_RAZORPAY });
    expect(missingRes.status).toBe(401);
    expect(missingRes.body).toEqual({ error: AGENT_ERROR.badKey, code: "unknown_key"});
    expect(missing.previewDep).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).post(READ).set("Authorization", "Bearer nope").send({ url: URL_RAZORPAY })).status).toBe(401);
    expect(bad.previewDep).not.toHaveBeenCalled();

    const blocked = makeApp({ allowed: false });
    const blockedRes = await previewRequest(blocked.app, { url: URL_RAZORPAY });
    expect(blockedRes.status).toBe(404);
    expect(blockedRes.body).toEqual({ error: "Not found", code: "not_found"});
    expect(blocked.previewDep).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await previewRequest(revoked.app, { url: URL_RAZORPAY })).status).toBe(401);
    expect(revoked.previewDep).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await previewRequest(expired.app, { url: URL_RAZORPAY })).status).toBe(401);
    expect(expired.previewDep).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await previewRequest(paused.app, { url: URL_RAZORPAY })).status).toBe(403);
    expect(paused.previewDep).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await previewRequest(capped.app, { url: URL_RAZORPAY })).status).toBe(200);
    }
    const over = await previewRequest(capped.app, { url: URL_RAZORPAY });
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(capped.previewDep).toHaveBeenCalledTimes(AGENT_HOURLY_CALL_CAP);
  });
});

describe("POST /api/agent/v1/job-link/preview: any live grant (D-443 (2), D-110000000000)", () => {
  it("lets any live grant preview, including lookup-, draft- and send-only grants, parsed by the strict schema with an outcome-only audit", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await previewRequest(app.app, { url: URL_RAZORPAY });
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(previewSchema().parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual(BASE_RESULT);
      expect(app.previewDep).toHaveBeenCalledExactlyOnceWith(URL_RAZORPAY);
      const audit = app.events.filter(entry => entry.action === "agent.job_link_previewed");
      expect(audit).toHaveLength(1);
      expect(audit[0]).toEqual(expect.objectContaining({ action: "agent.job_link_previewed", outcome: "success", userId: 7, grantId: 1 }));
      expect(audit[0]?.detail ?? null).toBeNull();
      expect(JSON.stringify(app.events)).not.toContain(URL_RAZORPAY);
      expect(JSON.stringify(app.events)).not.toContain("acme.com");
    }
  });
});

describe("POST /api/agent/v1/job-link/preview: strict body and invalid links (D-443 (2), D-110000000000)", () => {
  it("refuses a missing or non-string url and telemetry fields with 400 typed, a denied audit and no preview call", async () => {
    for (const body of [
      {},
      { url: 42 },
      { url: URL_RAZORPAY, source: "search" },
      { url: URL_RAZORPAY, step: "ask_link_valid" },
      { url: URL_RAZORPAY, source: "search", step: "ask_link_valid" },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await previewRequest(app.app, body);
      expect(res.status).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: INVALID_URL_ERROR, code: "job_link_preview_invalid"});
      expect(app.previewDep).not.toHaveBeenCalled();
      const audit = app.events.filter(entry => entry.action === "agent.job_link_previewed");
      expect(audit).toHaveLength(1);
      expect(audit[0]?.outcome).toBe("denied");
      expect(audit[0]?.detail ?? null).toBeNull();
      expect(JSON.stringify(app.events)).not.toContain(URL_RAZORPAY);
    }
  });

  it("answers the person route's own sentence for an invalid or oversized link through the preview helper", async () => {
    for (const url of ["", "not-a-url", "ftp://example.com/job", `https://example.com/${"a".repeat(4100)}`]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await previewRequest(app.app, { url });
      expect(res.status).toBe(400);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: INVALID_URL_ERROR, code: "job_link_preview_invalid"});
      expect(app.previewDep).toHaveBeenCalledExactlyOnceWith(url);
      expect(app.events.find(entry => entry.action === "agent.job_link_previewed")?.outcome).toBe("denied");
    }
  });
});

describe("POST /api/agent/v1/job-link/preview: the preview pipeline's results (D-443 (2), D-110000000000)", () => {
  it("answers an own-job-page catalog job from the catalog, parsed by the strict schema", async () => {
    const match = { companyDomain: "stripe.com", companyName: "Stripe", roleTitle: "Head of Solutions Architecture", closed: false };
    const app = makeApp({ previewOverrides: { lookupCatalogJobById: async (id: number) => (id === 491182 ? match : null) } });
    const res = await previewRequest(app.app, { url: URL_OWN_JOB });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(previewSchema().parse(res.body)).toEqual(res.body);
    expect(res.body).toEqual({
      canonicalUrl: URL_OWN_JOB,
      status: "fresh", employerConfidence: "verified",
      companyDomain: "stripe.com", companyName: "Stripe", roleTitle: "Head of Solutions Architecture",
      fetched: false, catalogListed: true,
      reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume.",
    });
  });

  it("answers a closed own-job-page catalog role honestly", async () => {
    resetAgentCallWindowsForTest();
    const match = { companyDomain: "stripe.com", companyName: "Stripe", roleTitle: "Head of Solutions Architecture", closed: true };
    const app = makeApp({ previewOverrides: { lookupCatalogJobById: async () => match } });
    const res = await previewRequest(app.app, { url: URL_OWN_JOB });
    expect(res.status).toBe(200);
    expect(previewSchema().parse(res.body)).toEqual(res.body);
    expect(res.body).toMatchObject({ status: "unreachable", employerConfidence: "verified", catalogListed: true, reason: "This role is no longer listed." });
  });

  it("answers a permitted-board catalog job and a Workday forbidden host by the same branches the person route uses", async () => {
    resetAgentCallWindowsForTest();
    const board = makeApp({ previewOverrides: { lookupCatalogJob: async () => ({ companyDomain: "razorpay.com", companyName: "Razorpay", roleTitle: "Backend Engineer", closed: false }) } });
    const boardRes = await previewRequest(board.app, { url: URL_RAZORPAY });
    expect(boardRes.status).toBe(200);
    expect(previewSchema().parse(boardRes.body)).toEqual(boardRes.body);
    expect(boardRes.body).toMatchObject({ status: "fresh", employerConfidence: "verified", companyDomain: "razorpay.com", companyName: "Razorpay", roleTitle: "Backend Engineer", fetched: false, catalogListed: true });

    resetAgentCallWindowsForTest();
    const forbidden = makeApp({ previewOverrides: { suggestEmployer: async () => ({ name: "NVIDIA", domain: "nvidia.com" }) } });
    const forbiddenRes = await previewRequest(forbidden.app, { url: URL_WORKDAY });
    expect(forbiddenRes.status).toBe(200);
    expect(previewSchema().parse(forbiddenRes.body)).toEqual(forbiddenRes.body);
    expect(forbiddenRes.body).toMatchObject({
      canonicalUrl: URL_WORKDAY, status: "unreachable", employerConfidence: "unreachable", fetched: false,
      companySuggestion: { name: "NVIDIA", domain: "nvidia.com" },
      reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it.",
    });
    expect(forbidden.previewDep).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/agent/v1/job-link/preview: route limiter (D-443 (2), D-110000000000)", () => {
  it("answers 429 with Retry-After once the route's own 30-per-minute limiter is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i += 1) {
      resetAgentCallWindowsForTest();
      expect((await previewRequest(app.app, { url: URL_RAZORPAY })).status).toBe(200);
    }
    resetAgentCallWindowsForTest();
    const over = await previewRequest(app.app, { url: URL_RAZORPAY });
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
    expect(over.headers["cache-control"]).toBe("private, no-store");
  });
});

describe("the person's job-link preview route stays unchanged (D-443 (2), D-110000000000)", () => {
  it("keeps its cache headers and funnel visit on the person route while the agent route records no funnel visit", async () => {
    const app = makeApp({ registerPerson: true });
    const person = await request(app.app).post(PERSON_READ)
      .set("User-Agent", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148")
      .send({ url: URL_RAZORPAY, source: "search", step: "ask_link_valid" });
    expect(person.status).toBe(200);
    expect(person.headers["cache-control"]).toBe("public, max-age=120");
    expect(person.body).toEqual(BASE_RESULT);
    expect(app.funnel).toHaveBeenCalledTimes(1);
    expect(app.funnel).toHaveBeenCalledWith("ask_link_valid", "search", "mobile");

    resetAgentCallWindowsForTest();
    const agent = await previewRequest(app.app, { url: URL_RAZORPAY });
    expect(agent.status).toBe(200);
    expect(agent.headers["cache-control"]).toBe("private, no-store");
    expect(agent.body).toEqual(BASE_RESULT);
    expect(app.funnel).toHaveBeenCalledTimes(1);
  });

  it("keeps the person route's invalid-link sentence and records no funnel visit", async () => {
    const app = makeApp({ registerPerson: true });
    const res = await request(app.app).post(PERSON_READ).send({ url: "not-a-url" });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: INVALID_URL_ERROR });
    expect(app.funnel).not.toHaveBeenCalled();
  });

  it("adds no other agent route for job links", async () => {
    const app = makeApp();
    for (const method of ["get", "put", "patch", "delete"] as const) {
      const res = await (request(app.app) as unknown as Record<string, (path: string) => request.Test>)[method](READ).set("Authorization", `Bearer ${KEY}`);
      expect(res.status).toBe(404);
    }
  });
});
