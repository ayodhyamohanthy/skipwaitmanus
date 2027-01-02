// AGENT-ACT-referrer-preview (D-443 (2), D-670000): an agent acting for a verified referrer
// reads the anonymous preview of a pending referral request through the grant surface — the
// same `getUnclaimedCompanyReferralPreview` loader, block check, D-022 first look, D-517 rules
// and locked-attachment projection the person's GET /api/company-referrals/:requestId/preview
// route uses, always on the grant owner's own id. Any live grant reads (read-only, no send
// scope); the grant owner's verified work email is required (403 typed); malformed, blocked,
// foreign or unavailable requests answer the neutral 404; the audit event carries only the
// outcome — never the title, company, note, work items, attachments, rules or another account.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as db from "./db";
import * as companyDirectory from "./companyDirectory";
import { publicAskRef } from "./askRef";
import { createSeekerAgentSourceDeps } from "./seekerAgentDeps";
import { AGENT_ERROR, AGENT_HOURLY_CALL_CAP, agentReferrerPreviewResponseSchema, type AgentReferrerPreviewRequest } from "../shared/seekerAgents";
import { registerPrivateReferralRoutes, type PrivateReferralRouteDeps } from "./privateReferralRoutes";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "d".repeat(64);
const GRANT_USER = 7;
const REQUEST_ID = 51;
const PUBLIC_REF = publicAskRef(REQUEST_ID);
const UNAVAILABLE = AGENT_ERROR.referrerPreviewUnavailable;
const UNVERIFIED = AGENT_ERROR.referrerPreviewUnverified;
const NOT_AVAILABLE = AGENT_ERROR.referrerPreviewNotAvailable;
const READ = `/api/agent/v1/requests/${REQUEST_ID}/preview`;

const RULES = [{ kind: "check" as const, text: "Genuinely interested in this role" }, { kind: "ask" as const, text: "Share a short note on your relevant work" }];
const RULE_ANSWERS = [{ kind: "check" as const, met: true as const }, { kind: "ask" as const, answer: "I led the same migration at my last company." }];
const RULES_VERSION = "0123456789abcdef";

const PREVIEW: AgentReferrerPreviewRequest = {
  id: REQUEST_ID,
  publicRef: PUBLIC_REF,
  title: "Senior Backend Engineer",
  targetRoleUrl: "https://acme.com/careers/senior-backend",
  companyDomain: "acme.com",
  companyName: "Acme",
  companyInitials: "AC",
  jobFunction: "Engineering",
  candidateMessage: "I have six years of backend experience and would love a referral.",
  sentViaAssistant: true,
  attachments: [{ mimeType: "application/pdf", fileSize: 18322, availability: "after_claim" }],
  workItems: [{ title: "Payments migration case study", kind: "case_study", source: "GitHub", url: "https://example.com/payments" }],
  decisionDueAt: "2026-12-31T09:00:00.000Z",
  rules: RULES,
  ruleAnswers: RULE_ANSWERS,
  rulesVersion: RULES_VERSION,
  rulesStillMatch: true,
};

const MINIMAL_PREVIEW: AgentReferrerPreviewRequest = {
  id: 52,
  publicRef: publicAskRef(52),
  title: null,
  targetRoleUrl: null,
  companyDomain: "acme.com",
  companyName: null,
  companyInitials: null,
  jobFunction: null,
  candidateMessage: null,
  sentViaAssistant: false,
  attachments: [],
  workItems: [],
};

const RAW_ATTACHMENT = { id: 31, fileName: "Avery_CV.pdf", fileKey: "skipwait/private-referrals/owner/Avery_CV.pdf", mimeType: "application/pdf", fileSize: 18322 };
const RAW_PREVIEW = {
  id: REQUEST_ID,
  title: "Senior Backend Engineer",
  targetRoleUrl: "https://acme.com/careers/senior-backend",
  companyDomain: "acme.com",
  jobFunction: "Engineering",
  candidateMessage: "I have six years of backend experience and would love a referral.",
  askChannel: "agent",
  sentViaAssistant: true,
  candidateName: "Avery Seeker",
  attachments: [RAW_ATTACHMENT],
  workItems: [{ title: "Payments migration case study", kind: "case_study", source: "GitHub", url: "https://example.com/payments" }],
  decisionDueAt: "2026-12-31T09:00:00.000Z",
  rules: RULES,
  ruleAnswers: RULE_ANSWERS,
  rulesVersion: RULES_VERSION,
  rulesStillMatch: true,
};

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: GRANT_USER, name: "preview-bot", keyPrefix: "swa_dddd", canLookup: true, canDraft: true, canSend: false, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  access: ReturnType<typeof vi.fn>;
  load: ReturnType<typeof vi.fn>;
  blocked: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  userId?: number;
  noDep?: boolean;
  preview?: unknown;
  loadError?: unknown;
  unverified?: boolean;
  accessError?: unknown;
  blockError?: unknown;
  blockedIds?: number[];
  noBlockDep?: boolean;
} = {}): Harness {
  const userId = options.userId ?? 7;
  const events: Harness["events"] = [];
  const access = vi.fn(async (_userId: number) => {
    if (options.accessError) throw options.accessError;
    return options.unverified ? null : { workEmailDomain: "acme.com" };
  });
  const load = vi.fn(async (_userId: number, _requestId: number) => {
    if (options.loadError) throw options.loadError;
    return "preview" in options ? options.preview : PREVIEW;
  });
  const blocked = vi.fn(async (_userId: number, _requestIds: number[]) => {
    if (options.blockError) throw options.blockError;
    return new Set<number>(options.blockedIds ?? []);
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor({ userId })));
  const store = {
    findGrantByKeyHash,
    touchLastUsed: async () => undefined,
    isPaused: async () => options.paused ?? false,
    recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
  } as unknown as SeekerAgentRouteDeps["store"];
  const app = express();
  app.use(express.json());
  registerSeekerAgentRoutes(app, {
    enabled: () => options.enabled ?? true,
    allowedUser: user => user === userId || user === 7,
    resolveIdentity: async () => ({ account: { id: 7 } }),
    store,
    listCompanies: async () => [],
    prices: async () => ({}) as never,
    quoteCost: () => ({ level: 1, cost: 1 }),
    getCompanyDirectoryEntry: async () => undefined,
    listResumes: async () => [],
    listRequests: async () => [],
    notifySendRequest: async () => undefined,
    now: () => NOW.getTime(),
    ...(options.noBlockDep ? {} : { getBlockedReferralRequestIds: blocked as unknown as SeekerAgentRouteDeps["getBlockedReferralRequestIds"] }),
    ...(options.noDep ? {} : {
      referrerPreview: {
        access: access as unknown as NonNullable<SeekerAgentRouteDeps["referrerPreview"]>["access"],
        load: load as unknown as NonNullable<SeekerAgentRouteDeps["referrerPreview"]>["load"],
      },
    }),
  });
  return { app, events, access, load, blocked, findGrantByKeyHash };
}

afterEach(() => { resetAgentCallWindowsForTest(); vi.restoreAllMocks(); });

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);
const readRequest = (app: express.Express, requestId: string = String(REQUEST_ID)) =>
  auth(request(app).get(`/api/agent/v1/requests/${requestId}/preview`));

describe("shared agent referrer preview contract (D-443 (2), D-670000)", () => {
  it("parses the strict allow-listed preview shape and has the typed sentences", () => {
    expect(agentReferrerPreviewResponseSchema.parse({ request: PREVIEW })).toEqual({ request: PREVIEW });
    expect(agentReferrerPreviewResponseSchema.parse({ request: MINIMAL_PREVIEW })).toEqual({ request: MINIMAL_PREVIEW });

    // Extra fields, missing keys, a negative id, a bad public ref, an unknown function or too much pinned work are refused.
    expect(agentReferrerPreviewResponseSchema.safeParse({ request: PREVIEW, extra: true }).success).toBe(false);
    expect(agentReferrerPreviewResponseSchema.safeParse({ request: { ...PREVIEW, candidateName: "Avery Seeker" } }).success).toBe(false);
    expect(agentReferrerPreviewResponseSchema.safeParse({ request: { ...PREVIEW, askChannel: "agent" } }).success).toBe(false);
    expect(agentReferrerPreviewResponseSchema.safeParse({ request: { ...PREVIEW, id: 0 } }).success).toBe(false);
    expect(agentReferrerPreviewResponseSchema.safeParse({ request: { ...PREVIEW, id: -1 } }).success).toBe(false);
    expect(agentReferrerPreviewResponseSchema.safeParse({ request: { ...PREVIEW, publicRef: "R-123" } }).success).toBe(false);
    // Unknown job functions are read leniently as null, exactly like the person route's preview.
    expect(agentReferrerPreviewResponseSchema.parse({ request: { ...PREVIEW, jobFunction: "Not a function" } }).request.jobFunction).toBeNull();
    expect(agentReferrerPreviewResponseSchema.safeParse({ request: { ...PREVIEW, sentViaAssistant: "yes" } }).success).toBe(false);
    expect(agentReferrerPreviewResponseSchema.safeParse({ request: { ...PREVIEW, workItems: Array.from({ length: 7 }, () => PREVIEW.workItems[0]) } }).success).toBe(false);
    const { title: _missing, ...withoutTitle } = PREVIEW;
    expect(agentReferrerPreviewResponseSchema.safeParse({ request: withoutTitle }).success).toBe(false);

    expect(UNVERIFIED).toBe("Verify your work email to preview this request.");
    expect(NOT_AVAILABLE).toBe("This private request is not available to your verified company account");
    expect(UNAVAILABLE).toBe("This private candidate preview is unavailable right now. Try again in a moment.");
  });
});

describe("agent referrer preview switch and unavailable dep (D-443 (2), D-670000)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    const res = await readRequest(off.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: "Not found", code: "not_found"});
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.access).not.toHaveBeenCalled();
    expect(off.blocked).not.toHaveBeenCalled();
    expect(off.load).not.toHaveBeenCalled();
    expect(off.events).toEqual([]);
  });

  it("answers 503 with the typed sentence when the dep or a method is missing and records a failure", async () => {
    for (const app of [makeApp({ noDep: true }), makeApp({ noBlockDep: true })]) {
      resetAgentCallWindowsForTest();
      const res = await readRequest(app.app);
      expect(res.status).toBe(503);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_preview_unavailable"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.load).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_preview_read", outcome: "failure", userId: 7, grantId: 1 }));
    }
  });

  it("answers 403 with the typed sentence when the person has no verified work email and never loads", async () => {
    const app = makeApp({ unverified: true });
    const res = await readRequest(app.app);
    expect(res.status).toBe(403);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: UNVERIFIED, code: "referrer_preview_unverified"});
    expect(app.access).toHaveBeenCalledExactlyOnceWith(7);
    expect(app.blocked).not.toHaveBeenCalled();
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_preview_read", outcome: "denied", userId: 7, grantId: 1 }));
  });
});

describe("GET /api/agent/v1/requests/:requestId/preview (D-443 (2), D-670000)", () => {
  it("lets any live grant read only the grant owner's own preview, no-store, with the strict allow-listed fields", async () => {
    for (const grant of [
      grantFor({ canLookup: true, canDraft: false, canSend: false }),
      grantFor({ canLookup: false, canDraft: true, canSend: false }),
      grantFor({ canLookup: true, canDraft: true, canSend: false }),
      grantFor({ canSend: true }),
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp({ grant });
      const res = await readRequest(app.app);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(agentReferrerPreviewResponseSchema.parse(res.body)).toEqual({ request: PREVIEW });
      expect(res.body).toEqual({ request: PREVIEW });
      expect(app.access).toHaveBeenCalledExactlyOnceWith(GRANT_USER);
      expect(app.blocked).toHaveBeenCalledExactlyOnceWith(GRANT_USER, [REQUEST_ID]);
      expect(app.load).toHaveBeenCalledExactlyOnceWith(GRANT_USER, REQUEST_ID);
      expect(app.events).toContainEqual(expect.objectContaining({
        action: "agent.request_preview_read", outcome: "success", userId: GRANT_USER, grantId: 1,
      }));
      // Audit outcome only: no title, company, note, work item, attachment or rules value.
      expect(JSON.stringify(app.events)).not.toMatch(/Senior Backend|acme|six years|Payments migration|GitHub|example\.com|Genuinely interested|short note|0123456789abcdef|application\/pdf|18322/i);
    }
  });

  it("carries a minimal preview as a valid 200 with no optional fields", async () => {
    const app = makeApp({ preview: MINIMAL_PREVIEW });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ request: MINIMAL_PREVIEW });
    expect(res.body.request.decisionDueAt).toBeUndefined();
    expect(res.body.request.rules).toBeUndefined();
    expect(res.body.request.ruleAnswers).toBeUndefined();
    expect(res.body.request.rulesVersion).toBeUndefined();
    expect(res.body.request.rulesStillMatch).toBeUndefined();
  });

  it("always reads the grant owner's own id, ignores query params and never reaches another account", async () => {
    const app = makeApp({ userId: 9, grant: grantFor({ userId: 9 }) });
    const res = await auth(request(app.app).get(`${READ}?userId=7&requestId=999`));
    expect(res.status).toBe(200);
    expect(app.access).toHaveBeenCalledExactlyOnceWith(9);
    expect(app.blocked).toHaveBeenCalledExactlyOnceWith(9, [REQUEST_ID]);
    expect(app.load).toHaveBeenCalledExactlyOnceWith(9, REQUEST_ID);
    expect(app.load).not.toHaveBeenCalledWith(7, expect.anything());
  });

  it("answers the neutral 404 for a blocked pair and never loads the preview", async () => {
    const app = makeApp({ blockedIds: [REQUEST_ID] });
    const res = await readRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "referrer_preview_not_available"});
    expect(app.load).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.request_preview_read", outcome: "denied", userId: GRANT_USER, grantId: 1, detail: `request ${REQUEST_ID}`,
    }));
  });

  it("answers the neutral 404 for a malformed or zero request id without calling access, block check or the loader", async () => {
    for (const bad of ["0", "abc", "-1", "1.5", "01", "2147483648"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await readRequest(app.app, bad);
      expect(res.status).toBe(404);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "referrer_preview_not_available"});
      expect(app.access).not.toHaveBeenCalled();
      expect(app.blocked).not.toHaveBeenCalled();
      expect(app.load).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_preview_read", outcome: "denied", detail: "invalid request id" }));
    }
  });

  it("answers the same neutral 404 for a null loader result so existence never leaks", async () => {
    const app = makeApp({ preview: null });
    const res = await readRequest(app.app);
    expect(res.status).toBe(404);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.body).toEqual({ error: NOT_AVAILABLE, code: "referrer_preview_not_available"});
    expect(app.events).toContainEqual(expect.objectContaining({
      action: "agent.request_preview_read", outcome: "denied", userId: GRANT_USER, grantId: 1, detail: `request ${REQUEST_ID}`,
    }));
  });

  it("answers 503 typed when the access check throws, the block check throws, the loader throws or the loader returns a malformed shape", async () => {
    for (const options of [
      { accessError: new Error("Database unavailable") },
      { blockError: new Error("Database unavailable") },
      { loadError: new Error("Database unavailable") },
      { preview: { ...PREVIEW, extra: "never echoed" } },
      { preview: { ...PREVIEW, id: 0 } },
    ]) {
      resetAgentCallWindowsForTest();
      const app = makeApp(options);
      const res = await readRequest(app.app);
      expect(res.status).toBe(503);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.body).toEqual({ error: UNAVAILABLE, code: "referrer_preview_unavailable"});
      expect(JSON.stringify(res.body)).not.toMatch(/Database unavailable|never echoed|Avery/i);
      expect(JSON.stringify(app.events)).not.toMatch(/Database unavailable|never echoed|Avery/i);
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.request_preview_read", outcome: "failure", userId: GRANT_USER, grantId: 1 }));
    }
  });

  it("strips any field outside the allow-list from a parsed attachment instead of echoing it", async () => {
    const app = makeApp({ preview: { ...PREVIEW, attachments: [{ ...PREVIEW.attachments[0], fileName: "Avery_CV.pdf", fileKey: "skipwait/private-referrals/owner/Avery_CV.pdf" }] } });
    const res = await readRequest(app.app);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ request: PREVIEW });
    expect(JSON.stringify(res.body)).not.toMatch(/Avery|candidateName|fileName|fileKey|skipwait\/private/);
  });

  it("adds no write route beside the read", async () => {
    const app = makeApp();
    for (const method of ["post", "put", "patch", "delete"] as const) {
      const res = await auth((request(app.app) as unknown as Record<string, (path: string) => request.Test>)[method](READ));
      expect(res.status).toBe(404);
    }
    expect(app.load).not.toHaveBeenCalled();
  });
});

describe("agent referrer preview auth refusals and limits (D-443 (2), D-670000)", () => {
  it("refuses a missing or invalid key, a revoked or expired grant and a paused seeker as the other routes do", async () => {
    const missing = makeApp({ grant: undefined });
    expect((await readRequest(missing.app)).status).toBe(401);
    expect(missing.load).not.toHaveBeenCalled();

    const bad = makeApp();
    expect((await request(bad.app).get(READ).set("Authorization", "Bearer nope")).status).toBe(401);
    expect(bad.load).not.toHaveBeenCalled();

    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await readRequest(revoked.app)).status).toBe(401);
    expect(revoked.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await readRequest(expired.app)).status).toBe(401);
    expect(expired.load).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await readRequest(paused.app)).status).toBe(403);
    expect(paused.load).not.toHaveBeenCalled();
  });

  it("answers 429 with the plain rate sentence once the grant's hourly call cap is spent", async () => {
    const app = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });

  it("applies the 30-per-minute route limiter with Retry-After beside the per-grant cap", async () => {
    const app = makeApp();
    let nextId = 100;
    app.findGrantByKeyHash.mockImplementation(async () => grantFor({ id: nextId++ }));
    for (let i = 0; i < 30; i += 1) expect((await readRequest(app.app)).status).toBe(200);
    const over = await readRequest(app.app);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
    expect(over.headers["retry-after"]).toBeDefined();
  });
});

describe("the person's preview route stays session-only and unchanged (D-443 (2), D-670000)", () => {
  it("answers an agent Bearer 401 on /api/company-referrals/:requestId/preview while the grant route serves the same preview", async () => {
    const events: Harness["events"] = [];
    const getUnclaimedCompanyReferralPreview = vi.fn(async (_userId: number, _requestId: number) => RAW_PREVIEW);
    const findGrantByKeyHash = vi.fn(async () => grantFor());
    const store = {
      findGrantByKeyHash,
      touchLastUsed: async () => undefined,
      isPaused: async () => false,
      recordEvent: async (input: Harness["events"][number]) => { events.push(input); },
    } as unknown as SeekerAgentRouteDeps["store"];
    const app = express();
    app.use(express.json());
    registerPrivateReferralRoutes(app, {
      resolveIdentity: async (req: express.Request) => (req.header("x-session") === "member" ? { account: { id: GRANT_USER } } : undefined),
      getBlockedReferralRequestIds: async () => new Set<number>(),
      getUnclaimedCompanyReferralPreview,
      resolveCompanyIdentities: async () => new Map([["acme.com", { slug: "acme", name: "Acme", initials: "AC" }]]),
    } as unknown as PrivateReferralRouteDeps);
    registerSeekerAgentRoutes(app, {
      enabled: () => true,
      allowedUser: () => true,
      resolveIdentity: async () => ({ account: { id: GRANT_USER } }),
      store,
      listCompanies: async () => [],
      prices: async () => ({}) as never,
      quoteCost: () => ({ level: 1, cost: 1 }),
      getCompanyDirectoryEntry: async () => undefined,
      listResumes: async () => [],
      listRequests: async () => [],
      notifySendRequest: async () => undefined,
      now: () => NOW.getTime(),
      getBlockedReferralRequestIds: async () => new Set<number>(),
      referrerPreview: { access: async () => ({ workEmailDomain: "acme.com" }), load: async () => PREVIEW } as unknown as NonNullable<SeekerAgentRouteDeps["referrerPreview"]>,
    });

    const personWithAgentBearer = await auth(request(app).get(`/api/company-referrals/${REQUEST_ID}/preview`));
    expect(personWithAgentBearer.status).toBe(401);
    expect(personWithAgentBearer.body).toEqual({ error: "Sign in to review this request" });
    expect(getUnclaimedCompanyReferralPreview).not.toHaveBeenCalled();

    const session = await request(app).get(`/api/company-referrals/${REQUEST_ID}/preview`).set("x-session", "member");
    expect(session.status).toBe(200);
    expect(session.headers["cache-control"]).toBe("private, no-store");
    expect(session.body.request).toMatchObject({ id: REQUEST_ID, title: PREVIEW.title, companyDomain: "acme.com", companyName: "Acme", companyInitials: "AC", publicRef: PUBLIC_REF, sentViaAssistant: true });
    // D-019(e): before acceptance a file is locked type/size only; the seeker's name and file names never leave.
    expect(session.body.request.attachments).toEqual([{ mimeType: "application/pdf", fileSize: 18322, availability: "after_claim" }]);
    expect(JSON.stringify(session.body)).not.toMatch(/Avery|candidateName|fileKey|skipwait\/private/);
    expect(getUnclaimedCompanyReferralPreview).toHaveBeenCalledWith(GRANT_USER, REQUEST_ID);

    const agent = await readRequest(app);
    expect(agent.status).toBe(200);
    expect(agent.body).toEqual({ request: PREVIEW });
  });
});

describe("createSeekerAgentSourceDeps referrerPreview wiring (D-443 (2), D-670000)", () => {
  it("projects the loader preview to the strict allow-list: locked attachments only, company identity, publicRef, parsed function, no candidateName/fileName/fileKey/askChannel", async () => {
    const loader = vi.spyOn(db, "getUnclaimedCompanyReferralPreview").mockResolvedValue(RAW_PREVIEW as never);
    const identify = vi.spyOn(companyDirectory, "attachCompanyIdentities").mockImplementation(async (rows: readonly object[]) => rows.map(row => {
      const id = (row as { id?: unknown }).id;
      return { ...row, companyName: id === REQUEST_ID ? "Acme" : null, companyInitials: id === REQUEST_ID ? "AC" : null };
    }) as never);
    const { referrerPreview } = createSeekerAgentSourceDeps();
    expect(referrerPreview).toBeDefined();
    const view = await referrerPreview!.load(GRANT_USER, REQUEST_ID);
    expect(loader).toHaveBeenCalledWith(GRANT_USER, REQUEST_ID);
    expect(identify).toHaveBeenCalled();
    expect(agentReferrerPreviewResponseSchema.parse({ request: view })).toEqual({ request: PREVIEW });
    expect(view).toEqual(PREVIEW);
    expect(JSON.stringify(view)).not.toMatch(/candidateName|Avery|fileName|fileKey|skipwait\/private|askChannel/);
  });

  it("omits optional deadline and rules fields when the loader returns none, and answers null for a missing preview", async () => {
    const minimalRaw = {
      id: 52, title: null, targetRoleUrl: null, companyDomain: "acme.com", jobFunction: null, candidateMessage: null,
      askChannel: null, sentViaAssistant: false, attachments: [], workItems: [],
    };
    vi.spyOn(db, "getUnclaimedCompanyReferralPreview").mockResolvedValueOnce(minimalRaw as never).mockResolvedValueOnce(undefined as never);
    vi.spyOn(companyDirectory, "attachCompanyIdentities").mockImplementation(async (rows: readonly object[]) => rows.map(row => ({ ...row, companyName: null, companyInitials: null })) as never);
    const { referrerPreview } = createSeekerAgentSourceDeps();
    const view = await referrerPreview!.load(GRANT_USER, 52);
    expect(agentReferrerPreviewResponseSchema.parse({ request: view })).toEqual({ request: MINIMAL_PREVIEW });
    expect(view).toEqual(MINIMAL_PREVIEW);
    expect(await referrerPreview!.load(GRANT_USER, 999)).toBeNull();
  });

  it("checks the grant owner's verified work email through the same access helper the person route uses", async () => {
    const access = vi.spyOn(db, "getVerifiedWorkEmailAccess").mockResolvedValueOnce({ workEmailDomain: "acme.com" } as never).mockResolvedValueOnce(undefined as never);
    const { referrerPreview } = createSeekerAgentSourceDeps();
    expect(await referrerPreview!.access(GRANT_USER)).toEqual({ workEmailDomain: "acme.com" });
    expect(await referrerPreview!.access(8)).toBeUndefined();
    expect(access).toHaveBeenNthCalledWith(1, GRANT_USER);
    expect(access).toHaveBeenNthCalledWith(2, 8);
  });
});
