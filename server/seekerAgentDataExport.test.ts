// AGENT-ACT-data-export (D-443 (2), D-774): an agent acting for a seeker checks, requests and
// downloads the person's own personal-data export through the same owner-scoped store the
// person's /settings Privacy flow calls. Any live grant reads the latest status; requesting
// and downloading need the existing `send` scope; every call records one audit event whose
// detail carries only the export id/status/kind, never ZIP bytes, file contents or personal data.
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ERROR,
  AGENT_HOURLY_CALL_CAP,
  agentDataExportRequestResponseSchema,
  agentDataExportStatusResponseSchema,
} from "../shared/seekerAgents";
import type { ExportSummary } from "./dataExport";
import { registerSeekerAgentRoutes, resetAgentCallWindowsForTest, type GrantRow, type SeekerAgentRouteDeps } from "./seekerAgentRoutes";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const KEY = "swa_" + "a".repeat(64);
const ZIP = Buffer.from("PK-SECRET-EXPORT-BYTES");

const grantFor = (overrides: Partial<GrantRow> = {}): GrantRow => ({
  id: 1, userId: 7, name: "export-bot", keyPrefix: "swa_aaaa", canLookup: true, canDraft: true, canSend: true, autoSend: false,
  maxCreditsPerAsk: 10, maxCreditsPerDay: 20, maxCreditsPerWeek: 50, maxAsksPerDay: 3,
  expiresAt: new Date(NOW.getTime() + HOUR), revokedAt: null, lastUsedAt: null, createdAt: NOW,
  ...overrides,
});

const SUMMARY: ExportSummary = {
  id: 41, status: "ready", requestedAt: new Date("2026-12-20T08:00:00.000Z"), readyAt: new Date("2026-12-20T08:20:00.000Z"),
  expiresAt: new Date("2026-12-27T08:20:00.000Z"), byteSize: 2048, fileName: "skipwait-personal-data-2026-12-20.zip",
};

type ExportResult = Awaited<ReturnType<NonNullable<SeekerAgentRouteDeps["dataExport"]>["request"]>>;

type Harness = {
  app: express.Express;
  events: Array<{ action: string; outcome: string; detail?: string | null; userId?: number; grantId?: number | null }>;
  latest: ReturnType<typeof vi.fn>;
  request: ReturnType<typeof vi.fn>;
  file: ReturnType<typeof vi.fn>;
  findGrantByKeyHash: ReturnType<typeof vi.fn>;
};

function makeApp(options: {
  enabled?: boolean;
  grant?: GrantRow | undefined;
  paused?: boolean;
  dataExportDep?: false;
  latestResult?: ExportSummary | null;
  latestError?: unknown;
  requestResult?: ExportResult;
  requestError?: unknown;
  fileResult?: { data: Buffer; fileName: string } | null;
  fileError?: unknown;
} = {}): Harness {
  const events: Harness["events"] = [];
  const latest = vi.fn(async () => {
    if (options.latestError) throw options.latestError;
    return "latestResult" in options ? options.latestResult : SUMMARY;
  });
  const requestExport = vi.fn(async () => {
    if (options.requestError) throw options.requestError;
    return options.requestResult ?? { kind: "created" as const, id: 41 };
  });
  const file = vi.fn(async () => {
    if (options.fileError) throw options.fileError;
    return "fileResult" in options ? options.fileResult : { data: ZIP, fileName: "skipwait-personal-data-2026-12-20.zip" };
  });
  const findGrantByKeyHash = vi.fn(async () => ("grant" in options ? options.grant : grantFor()));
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
    allowedUser: userId => userId === 7,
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
    ...(options.dataExportDep === false ? {} : {
      dataExport: {
        latest: latest as unknown as NonNullable<SeekerAgentRouteDeps["dataExport"]>["latest"],
        request: requestExport as unknown as NonNullable<SeekerAgentRouteDeps["dataExport"]>["request"],
        file: file as unknown as NonNullable<SeekerAgentRouteDeps["dataExport"]>["file"],
      },
    }),
  });
  return { app, events, latest, request: requestExport, file, findGrantByKeyHash };
}

afterEach(() => resetAgentCallWindowsForTest());

const auth = (req: request.Test) => req.set("Authorization", `Bearer ${KEY}`);

describe("agent data-export switches and dependency (D-443 (2), D-774)", () => {
  it("answers 404 while the agent switch is off, before identity or store work", async () => {
    const off = makeApp({ enabled: false });
    expect((await auth(request(off.app).get("/api/agent/v1/data-export"))).status).toBe(404);
    expect((await auth(request(off.app).post("/api/agent/v1/data-export"))).status).toBe(404);
    expect((await auth(request(off.app).get("/api/agent/v1/data-export/41/download"))).status).toBe(404);
    expect(off.findGrantByKeyHash).not.toHaveBeenCalled();
    expect(off.latest).not.toHaveBeenCalled();
    expect(off.request).not.toHaveBeenCalled();
    expect(off.file).not.toHaveBeenCalled();
  });

  it("answers 503 with a plain fallback when the data-export dep is not wired", async () => {
    const app = makeApp({ dataExportDep: false });
    const status = await auth(request(app.app).get("/api/agent/v1/data-export"));
    expect(status.status).toBe(503);
    expect(status.body).toEqual({ error: "Data export is unavailable right now", code: "data_export_unavailable"});
    const start = await auth(request(app.app).post("/api/agent/v1/data-export"));
    expect(start.status).toBe(503);
    expect(start.body).toEqual({ error: "Data export is unavailable right now", code: "data_export_unavailable"});
    const download = await auth(request(app.app).get("/api/agent/v1/data-export/41/download"));
    expect(download.status).toBe(503);
    expect(download.body).toEqual({ error: "Data export is unavailable right now", code: "data_export_unavailable"});
  });
});

describe("GET /api/agent/v1/data-export (D-443 (2), D-774)", () => {
  it("lets any live grant read only the grant owner's own latest summary", async () => {
    const app = makeApp({ grant: grantFor({ canLookup: false, canDraft: false, canSend: false }) });
    const res = await auth(request(app.app).get("/api/agent/v1/data-export"));
    expect(res.status).toBe(200);
    expect(agentDataExportStatusResponseSchema.parse(res.body)).toEqual({
      export: {
        id: 41, status: "ready", requestedAt: "2026-12-20T08:00:00.000Z", readyAt: "2026-12-20T08:20:00.000Z",
        expiresAt: "2026-12-27T08:20:00.000Z", byteSize: 2048, fileName: "skipwait-personal-data-2026-12-20.zip",
      },
    });
    expect(app.latest).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_status", outcome: "success", userId: 7, grantId: 1 }));
    expect(JSON.stringify(app.events)).not.toContain("skipwait-personal-data");
  });

  it("answers { export: null } when the person has never requested an export", async () => {
    const app = makeApp({ latestResult: null });
    const res = await auth(request(app.app).get("/api/agent/v1/data-export"));
    expect(res.status).toBe(200);
    expect(agentDataExportStatusResponseSchema.parse(res.body)).toEqual({ export: null });
  });

  it("answers 503 with a plain message when the store fails and records a failure", async () => {
    const app = makeApp({ latestError: new Error("db gone") });
    const res = await auth(request(app.app).get("/api/agent/v1/data-export"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not load your data export", code: "data_export_load_unavailable"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_status", outcome: "failure" }));
  });
});

describe("POST /api/agent/v1/data-export (D-443 (2), D-774)", () => {
  it("creates an export for the grant owner, answering 201 created and 200 active", async () => {
    const app = makeApp();
    const created = await auth(request(app.app).post("/api/agent/v1/data-export"));
    expect(created.status).toBe(201);
    expect(agentDataExportRequestResponseSchema.parse(created.body)).toEqual({ id: 41, alreadyRequested: false });
    expect(app.request).toHaveBeenCalledWith(7);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_request", outcome: "success", detail: "export 41 created" }));

    resetAgentCallWindowsForTest();
    const replay = makeApp({ requestResult: { kind: "active", id: 41 } });
    const active = await auth(request(replay.app).post("/api/agent/v1/data-export"));
    expect(active.status).toBe(200);
    expect(agentDataExportRequestResponseSchema.parse(active.body)).toEqual({ id: 41, alreadyRequested: true });
    expect(replay.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_request", outcome: "success", detail: "export 41 active" }));
  });

  it("reports the 24-hour cooldown as 429 with Retry-After and the export id", async () => {
    const app = makeApp({ requestResult: { kind: "cooldown", id: 41, retryAfterSeconds: 120 } });
    const res = await auth(request(app.app).post("/api/agent/v1/data-export"));
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBe("120");
    expect(res.body).toEqual({
      error: "You can request one export every 24 hours. Your last one is below.", code: "data_export_rate_limited",
      retryAfterSeconds: 120,
      id: 41,
    });
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_request", outcome: "denied", detail: "export 41 cooldown" }));
  });

  it("refuses a grant without the send scope with 403 and never touches the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await auth(request(app.app).post("/api/agent/v1/data-export"));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.dataExportScope, code: "data_export_scope"});
    expect(app.request).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_request", outcome: "denied", detail: AGENT_ERROR.dataExportScope }));
  });

  it("answers 503 with a plain message when the store fails and records a failure", async () => {
    const app = makeApp({ requestError: new Error("db gone") });
    const res = await auth(request(app.app).post("/api/agent/v1/data-export"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not create your export request", code: "data_export_create_failed"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_request", outcome: "failure" }));
  });
});

describe("GET /api/agent/v1/data-export/:exportId/download (D-443 (2), D-774)", () => {
  it("returns the ready ZIP for the grant owner with private no-store and attachment headers", async () => {
    const app = makeApp();
    const res = await auth(request(app.app).get("/api/agent/v1/data-export/41/download"));
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/zip");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="skipwait-personal-data-2026-12-20.zip"');
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.headers["content-length"]).toBe(String(ZIP.length));
    expect(app.file).toHaveBeenCalledWith(7, 41);
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_download", outcome: "success", detail: "export 41" }));
    expect(JSON.stringify(app.events)).not.toContain("SECRET-EXPORT");
  });

  it("answers 404 with the store's plain message when the export is expired, not ready or not the owner's", async () => {
    const app = makeApp({ fileResult: null });
    const res = await auth(request(app.app).get("/api/agent/v1/data-export/41/download"));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "This export is not available. It may have expired, so request a new one.", code: "export_not_available"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_download", outcome: "denied", detail: "export 41 unavailable" }));
  });

  it("refuses a grant without the send scope with 403 and never touches the store", async () => {
    const app = makeApp({ grant: grantFor({ canSend: false }) });
    const res = await auth(request(app.app).get("/api/agent/v1/data-export/41/download"));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: AGENT_ERROR.dataExportScope, code: "data_export_scope"});
    expect(app.file).not.toHaveBeenCalled();
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_download", outcome: "denied", detail: AGENT_ERROR.dataExportScope }));
  });

  it("refuses an invalid or out-of-range export id with 400", async () => {
    for (const id of ["0", "abc", "-1", "12345678901", "99999999999999999999"]) {
      resetAgentCallWindowsForTest();
      const app = makeApp();
      const res = await auth(request(app.app).get(`/api/agent/v1/data-export/${id}/download`));
      expect(res.status, id).toBe(400);
      expect(res.body).toEqual({ error: "Invalid export reference", code: "invalid_export_reference"});
      expect(app.file).not.toHaveBeenCalled();
      expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_download", outcome: "denied", detail: "invalid export" }));
    }
  });

  it("answers 503 with a plain message when the store fails and records a failure", async () => {
    const app = makeApp({ fileError: new Error("db gone") });
    const res = await auth(request(app.app).get("/api/agent/v1/data-export/41/download"));
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "We could not download your data export", code: "data_export_download_failed"});
    expect(app.events).toContainEqual(expect.objectContaining({ action: "agent.data_export_download", outcome: "failure", detail: "export 41" }));
  });
});

describe("agent data-export auth refusals (D-443 (2), D-774)", () => {
  it("refuses revoked, expired, paused and over-cap grants as the existing routes do", async () => {
    const revoked = makeApp({ grant: grantFor({ revokedAt: NOW }) });
    expect((await auth(request(revoked.app).get("/api/agent/v1/data-export"))).status).toBe(401);
    expect(revoked.latest).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const expired = makeApp({ grant: grantFor({ expiresAt: new Date(NOW.getTime() - 1) }) });
    expect((await auth(request(expired.app).get("/api/agent/v1/data-export"))).status).toBe(401);
    expect(expired.latest).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const paused = makeApp({ paused: true });
    expect((await auth(request(paused.app).get("/api/agent/v1/data-export"))).status).toBe(403);
    expect(paused.latest).not.toHaveBeenCalled();

    resetAgentCallWindowsForTest();
    const capped = makeApp();
    for (let i = 0; i < AGENT_HOURLY_CALL_CAP; i += 1) {
      expect((await auth(request(capped.app).get("/api/agent/v1/data-export"))).status).toBe(200);
    }
    const over = await auth(request(capped.app).get("/api/agent/v1/data-export"));
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: AGENT_ERROR.rateLimited, code: "rate_limited"});
  });
});

describe("agent data-export contract schemas (D-443 (2), D-774)", () => {
  it("accepts the nullable latest summary and rejects unknown fields or malformed statuses", () => {
    expect(agentDataExportStatusResponseSchema.parse({ export: null })).toEqual({ export: null });
    expect(agentDataExportStatusResponseSchema.parse({
      export: {
        id: 41, status: "requested", requestedAt: "2026-12-20T08:00:00.000Z", readyAt: null, expiresAt: null, byteSize: 0, fileName: null,
      },
    }).export?.status).toBe("requested");
    expect(agentDataExportStatusResponseSchema.safeParse({ export: { id: 41, status: "done" } }).success).toBe(false);
    expect(agentDataExportStatusResponseSchema.safeParse({ export: null, extra: true }).success).toBe(false);
    expect(agentDataExportRequestResponseSchema.safeParse({ id: 41, alreadyRequested: false }).success).toBe(true);
    expect(agentDataExportRequestResponseSchema.safeParse({ id: 0, alreadyRequested: false }).success).toBe(false);
  });
});
