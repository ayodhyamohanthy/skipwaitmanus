// DEPLOY-validating-503 (28 Dec 2026): during a container roll the new instance answers traffic while its schema
// validation is still running. On 27 Dec two signed-in routes answered 500 inside that window (19:15:33 to
// 19:16:16) because their handlers threw on an unreconciled schema and the catch-alls turned the throw into a 500,
// which nothing retries. The window is the defect; this gate is what makes the window say so.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { schemaValidatingGate } from "./schemaValidatingGate";

const appWith = (validating: boolean) => {
  const app = express();
  app.use("/api", schemaValidatingGate(() => validating));
  app.get("/api/company-referrals/1/preview", (_req, res) => res.status(200).json({ ok: true }));
  app.get("/api/health/ready", (_req, res) => res.status(200).json({ ok: true, state: "ready" }));
  app.get("/api/admin/schema/reconcile", (_req, res) => res.status(200).json({ ok: true }));
  return app;
};

describe("schema validating gate", () => {
  it("answers a retryable 503 for a product route while the schema is validating", async () => {
    const response = await request(appWith(true)).get("/api/company-referrals/1/preview");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ ok: false, state: "validating", service: "skipwait-api", path: "/api/company-referrals/1/preview" });
    expect(response.headers["retry-after"]).toBe("1");
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  // DEPLOY-validating-503-identifiable (1 Jan 2027): the gate answers before routing, so this body is the only thing
  // an alert or a trace carries. Without the path nobody could say whether the lost request was a person's form or
  // our own automation. A query string is dropped so a token in one never reaches an alert.
  it("names the request path, with no query string, and gates a POST like any other method", async () => {
    const app = appWith(true);
    app.post("/api/company-referrals/1/review", (_req, res) => res.status(200).json({ ok: true }));
    const response = await request(app).post("/api/company-referrals/1/review?token=secret-value");
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ ok: false, state: "validating", service: "skipwait-api", path: "/api/company-referrals/1/review" });
  });

  it("leaves product routes alone when nothing is validating", async () => {
    const response = await request(appWith(false)).get("/api/company-referrals/1/preview");
    expect(response.status).toBe(200);
  });

  // The readiness endpoint is what a deploy and a probe read to learn that the process is validating; answering it
  // with this gate's body would replace a state machine with a constant. The admin reconcile door is how a person
  // makes the window end, so it has to stay reachable from inside it.
  it("never gates the health and admin reconcile doors", async () => {
    const app = appWith(true);
    expect((await request(app).get("/api/health/ready")).status).toBe(200);
    expect((await request(app).get("/api/admin/schema/reconcile")).status).toBe(200);
  });
});
