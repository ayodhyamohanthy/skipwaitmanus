// ATS-EMPLOYER-submit (D-179, D-553 (3b); packet §11): route-boundary proof.
// The switch gate answers 404 before body parsing or identity, every answer is private/no-store,
// company/request scope comes only from the resolved server identity, closed service errors map
// to stable statuses, and unexpected failures never leak provider or driver text.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { Request } from "express";
import { AtsSubmitError, type AtsEmployerSubmitService } from "./atsEmployerSubmit";
import {
  createAtsEmployerSubmitFeatureGate, registerAtsEmployerRoutes,
  type AtsRouteIdentity,
} from "./atsEmployerRoutes";

const identities: Record<string, AtsRouteIdentity> = {
  seeker: { account: { id: 20, role: "user" } },
  referrer: { account: { id: 30, role: "user" } },
  employer: { account: { id: 10, role: "user" } },
  admin: { account: { id: 13, role: "admin" } },
  badId: { account: { id: 0, role: "user" } },
};

function fakeService() {
  const consentView = { state: "awaiting_seeker_consent", companyName: "Acme", provider: "greenhouse", fields: [], approvedFields: [], seekerApprovedAt: null, seekerWithdrawnAt: null, sentAt: null, errorCode: null };
  const connection = { id: 5, companyId: 1, provider: "greenhouse", workspaceId: "acme", companyDomain: "acme.com", scopes: [], consent: { connectedByEmail: "rep@acme.com", agreedAt: "2026-12-18T10:00:00.000Z", agreementVersion: "v1" }, status: "active", lastVerifiedAt: "2026-12-18T10:00:00.000Z", createdAt: "2026-12-18T10:00:00.000Z", updatedAt: "2026-12-18T10:00:00.000Z", capability: "attributed_referral", missingScopes: [] };
  const submitView = { label: { state: "not_connected", companyName: "Acme" }, copy: { referrer: "Acme has not connected an ATS here yet.", seeker: null }, provider: null, preview: null, receipt: null };
  const receipt = { state: "sent", errorCode: null, sentAt: "2026-12-18T10:00:00.000Z", provider: "greenhouse", providerReference: "901" };
  const service = {
    resolveEmployerCompany: vi.fn(),
    listConnections: vi.fn(async () => [connection]),
    connect: vi.fn(async (_actor, _body) => connection),
    disconnect: vi.fn(async () => ({ ...connection, status: "revoked" })),
    getSeekerConsent: vi.fn(async () => consentView),
    approveSeekerConsent: vi.fn(async () => ({ ...consentView, state: "consented" })),
    withdrawSeekerConsent: vi.fn(async () => ({ ...consentView, state: "withdrawn" })),
    getReferrerSubmitState: vi.fn(async () => submitView),
    sendReferral: vi.fn(async () => receipt),
  };
  return service;
}

type HarnessOptions = {
  gateEnabled?: boolean;
  routeEnabled?: boolean;
  identityThrows?: boolean;
  service?: ReturnType<typeof fakeService>;
  gate?: boolean;
};

function harness(options: HarnessOptions = {}) {
  const { gateEnabled = true, routeEnabled = true, identityThrows = false } = options;
  const service = options.service ?? fakeService();
  const captured: Array<{ code: string; route: string }> = [];
  const resolveIdentity = vi.fn(async (req: Request) => {
    if (identityThrows) throw new Error("driver secret text");
    const user = String(req.header("x-test-user") ?? "");
    return identities[user];
  });
  const app = express();
  if (options.gate !== false) app.use(createAtsEmployerSubmitFeatureGate(() => gateEnabled));
  app.use(express.json({ limit: "256kb" }));
  registerAtsEmployerRoutes(app, {
    resolveIdentity,
    service: service as unknown as AtsEmployerSubmitService,
    enabled: () => routeEnabled,
    capture: (code, route) => { captured.push({ code, route }); },
  });
  app.use((req, res) => { res.status(200).json({ passedThrough: req.path }); });
  return { app, service, resolveIdentity, captured };
}

const as = (req: request.Test, user?: string) => (user ? req.set("x-test-user", user) : req);

describe("ATS employer submit switch gate", () => {
  const paths: Array<["get" | "post", string]> = [
    ["get", "/api/employer/ats/connections"],
    ["post", "/api/employer/ats/connections"],
    ["post", "/api/employer/ats/connections/5/disconnect"],
    ["get", "/api/company-referrals/41/ats-consent"],
    ["post", "/api/company-referrals/41/ats-consent"],
    ["post", "/api/company-referrals/41/ats-consent/withdraw"],
    ["get", "/api/company-referrals/41/ats-submit"],
    ["post", "/api/company-referrals/41/ats-submit"],
  ];

  it("answers 404 before body parsing or identity while off, with private no-store", async () => {
    const h = harness({ gateEnabled: false, routeEnabled: false });
    for (const [method, path] of paths) {
      // The JSON body is deliberately malformed: the gate must answer before the parser can.
      const response = await as(request(h.app)[method](path).set("content-type", "application/json"), "seeker").send(method === "post" ? "{not json" : undefined);
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(response.body).toEqual({ error: "Not found" });
      expect(response.headers["cache-control"]).toBe("private, no-store");
    }
    expect(h.resolveIdentity).not.toHaveBeenCalled();
    expect(h.service.listConnections).not.toHaveBeenCalled();
  });

  it("lets unrelated paths through the gate and marks only the ATS families", async () => {
    const h = harness({ gateEnabled: false });
    const unrelated = await request(h.app).get("/api/jobs");
    expect(unrelated.status).toBe(200);
    expect(unrelated.body).toEqual({ passedThrough: "/api/jobs" });
    const related = await request(h.app).get("/api/employer/ats/connections");
    expect(related.status).toBe(404);
  });

  it("also refuses at the route when the gate was not mounted and the switch is off", async () => {
    const h = harness({ gate: false, routeEnabled: false });
    const response = await as(request(h.app).get("/api/employer/ats/connections"), "employer");
    expect(response.status).toBe(404);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(h.resolveIdentity).not.toHaveBeenCalled();
  });
});

describe("ATS employer submit routes", () => {
  it("requires a signed-in account with a usable server id", async () => {
    const h = harness();
    expect((await request(h.app).get("/api/employer/ats/connections")).status).toBe(401);
    expect((await as(request(h.app).get("/api/employer/ats/connections"), "badId")).status).toBe(401);
    expect(h.service.listConnections).not.toHaveBeenCalled();
  });

  it("derives the actor from the resolved identity (role included) and never from the body", async () => {
    const h = harness();
    const list = await as(request(h.app).get("/api/employer/ats/connections").set("x-actor", "spoof"), "employer");
    expect(list.status).toBe(200);
    expect(list.headers["cache-control"]).toBe("private, no-store");
    expect(list.body.connections).toHaveLength(1);
    expect(h.service.listConnections).toHaveBeenCalledWith({ userId: 10, role: "user" });

    const body = { provider: "greenhouse", workspaceId: "acme", scopes: [], agreementVersion: "v1", credential: "secret", companyId: 2 };
    const connect = await as(request(h.app).post("/api/employer/ats/connections").send(body), "admin");
    expect(connect.status).toBe(201);
    expect(connect.headers["cache-control"]).toBe("private, no-store");
    expect(connect.body.connection.id).toBe(5);
    expect(h.service.connect).toHaveBeenCalledWith({ userId: 13, role: "admin" }, body);

    const disconnect = await as(request(h.app).post("/api/employer/ats/connections/5/disconnect"), "employer");
    expect(disconnect.status).toBe(200);
    expect(disconnect.body.connection.status).toBe("revoked");
    expect(h.service.disconnect).toHaveBeenCalledWith({ userId: 10, role: "user" }, 5);
  });

  it("rejects malformed ids before calling the service", async () => {
    const h = harness();
    expect((await as(request(h.app).post("/api/employer/ats/connections/abc/disconnect"), "employer")).status).toBe(400);
    expect((await as(request(h.app).post("/api/employer/ats/connections/0/disconnect"), "employer")).status).toBe(400);
    expect((await as(request(h.app).get("/api/company-referrals/0/ats-consent"), "seeker")).status).toBe(404);
    expect((await as(request(h.app).get("/api/company-referrals/not-a-number/ats-submit"), "referrer")).status).toBe(404);
    expect(h.service.disconnect).not.toHaveBeenCalled();
    expect(h.service.getSeekerConsent).not.toHaveBeenCalled();
    expect(h.service.getReferrerSubmitState).not.toHaveBeenCalled();
  });

  it("routes seeker consent and referrer submit to the service with the request id", async () => {
    const h = harness();
    const getConsent = await as(request(h.app).get("/api/company-referrals/41/ats-consent"), "seeker");
    expect(getConsent.status).toBe(200);
    expect(getConsent.headers["cache-control"]).toBe("private, no-store");
    expect(getConsent.body.consent.state).toBe("awaiting_seeker_consent");
    expect(h.service.getSeekerConsent).toHaveBeenCalledWith({ userId: 20, role: "user" }, 41);

    const approve = await as(request(h.app).post("/api/company-referrals/41/ats-consent").send({ approvedFields: ["full_name", "email"] }), "seeker");
    expect(approve.status).toBe(200);
    expect(approve.body.consent.state).toBe("consented");
    expect(h.service.approveSeekerConsent).toHaveBeenCalledWith({ userId: 20, role: "user" }, 41, { approvedFields: ["full_name", "email"] });

    const withdraw = await as(request(h.app).post("/api/company-referrals/41/ats-consent/withdraw"), "seeker");
    expect(withdraw.status).toBe(200);
    expect(withdraw.body.consent.state).toBe("withdrawn");

    const getSubmit = await as(request(h.app).get("/api/company-referrals/41/ats-submit"), "referrer");
    expect(getSubmit.status).toBe(200);
    expect(getSubmit.body.submit.label).toEqual({ state: "not_connected", companyName: "Acme" });
    expect(h.service.getReferrerSubmitState).toHaveBeenCalledWith({ userId: 30, role: "user" }, 41);

    const send = await as(request(h.app).post("/api/company-referrals/41/ats-submit"), "referrer");
    expect(send.status).toBe(200);
    expect(send.headers["cache-control"]).toBe("private, no-store");
    expect(send.body.receipt).toMatchObject({ state: "sent", providerReference: "901" });
    expect(h.service.sendReferral).toHaveBeenCalledWith({ userId: 30, role: "user" }, 41);
  });

  it("maps closed service failures to stable statuses and never leaks driver text", async () => {
    const h = harness();
    const cases: Array<[AtsSubmitError, number, string]> = [
      [new AtsSubmitError("not_found"), 404, "not_found"],
      [new AtsSubmitError("forbidden"), 403, "forbidden"],
      [new AtsSubmitError("invalid_input"), 400, "invalid_input"],
      [new AtsSubmitError("seeker_consent_missing"), 409, "seeker_consent_missing"],
      [new AtsSubmitError("duplicate_application"), 409, "duplicate_application"],
      [new AtsSubmitError("provider_unavailable"), 503, "provider_unavailable"],
    ];
    for (const [error, status, code] of cases) {
      h.service.getSeekerConsent.mockRejectedValueOnce(error);
      const response = await as(request(h.app).get("/api/company-referrals/41/ats-consent"), "seeker");
      expect(response.status, code).toBe(status);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.body.code, code).toBe(code);
      expect(String(response.body.error)).not.toContain("SELECT");
    }
    h.service.listConnections.mockRejectedValueOnce(new Error("SELECT * FROM secret_table; gh-secret-token"));
    const unexpected = await as(request(h.app).get("/api/employer/ats/connections"), "employer");
    expect(unexpected.status).toBe(503);
    expect(unexpected.body).toEqual({ error: "This is unavailable right now. Try again shortly." });
    expect(JSON.stringify(unexpected.body)).not.toContain("secret");
    expect(h.captured).toEqual([{ code: "unexpected_failure", route: "employer_connections_list" }]);
  });

  it("sanitizes an identity resolver failure and captures it", async () => {
    const h = harness({ identityThrows: true });
    const response = await as(request(h.app).get("/api/company-referrals/41/ats-submit"), "referrer");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "This is unavailable right now. Try again shortly." });
    expect(h.captured).toEqual([{ code: "identity_failed", route: "referrer_submit_get" }]);
  });
});
