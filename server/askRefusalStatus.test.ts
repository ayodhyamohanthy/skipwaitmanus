// ASK-refusal-status (3 Jan 2027): a deliberate refusal carries its own status, its own code and its own sentence,
// and is never reported as a server fault; an unexpected throw is a 500 and is reported. These are the two classes
// that were answering 500 and 503 before, plus the control that proves a real fault still reaches Sentry.
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({ captureServerError: vi.fn() }));
vi.mock("./sentry", async importOriginal => ({ ...(await importOriginal<typeof import("./sentry")>()), captureServerError: sentry.captureServerError }));

import { registerPrivateReferralRoutes } from "./privateReferralRoutes";
import { SecondRequestNeedsCardError, EmployerUnidentifiedError, EMPLOYER_UNIDENTIFIED_MESSAGE, SECOND_REQUEST_NEEDS_CARD_CODE, EMPLOYER_UNIDENTIFIED_CODE } from "./askRefusals";
import { SECOND_REQUEST_NEEDS_CARD } from "../shared/moneyCopy";
type Deps = Parameters<typeof registerPrivateReferralRoutes>[1];

beforeEach(() => { vi.stubEnv("BANDED_SALES_ENABLED", "true"); });
afterEach(() => { sentry.captureServerError.mockClear(); vi.unstubAllEnvs(); });

function app(deps: Partial<Deps>) {
  const server = express();
  server.use(express.json());
  registerPrivateReferralRoutes(server, {
    resolveIdentity: async () => ({ account: { id: 1, openId: "workos-test" } }),
    getCreditSummary: async () => ({ totalAvailable: 3 }),
    ...deps,
  } as unknown as Deps);
  return server;
}

const post = (server: express.Express) => request(server)
  .post("/api/company-referrals")
  .set("Idempotency-Key", "0123456789abcdef0123")
  .send({ targetRoleUrl: "https://careers.acme.com/jobs/1", attachmentIds: [1], personalPitch: "pitch" });

describe("the second-request refusal answers 402, not 500", () => {
  it("carries the sentence, the code and the status written where it was raised", async () => {
    const server = app({ createCompanyReferralRequest: async () => { throw new SecondRequestNeedsCardError(); } });
    const response = await post(server);
    expect(response.status).toBe(402);
    expect(response.body).toEqual({ error: SECOND_REQUEST_NEEDS_CARD, code: SECOND_REQUEST_NEEDS_CARD_CODE });
    expect(sentry.captureServerError).not.toHaveBeenCalled();
  });
});

describe("the quote's employer guard answers 422 with no Retry-After, so the client stops retrying", () => {
  it("is a refusal about the link, not a failed price check", async () => {
    const server = app({ previewBandedAskCost: async () => { throw new EmployerUnidentifiedError(); } });
    const response = await request(server).get("/api/company-referrals/quote?url=https://acme.com/jobs/1");
    expect(response.status).toBe(422);
    expect(response.body).toEqual({ error: EMPLOYER_UNIDENTIFIED_MESSAGE, code: EMPLOYER_UNIDENTIFIED_CODE });
    expect(response.headers["retry-after"]).toBeUndefined();
    expect(sentry.captureServerError).not.toHaveBeenCalled();
  });
});

describe("an unexpected throw is still a 500, and is reported", () => {
  it("reports the send failure, because a route that answers its own errors is otherwise invisible", async () => {
    const server = app({ createCompanyReferralRequest: async () => { throw new Error("the transaction died"); } });
    const response = await post(server);
    expect(response.status).toBe(500);
    expect(sentry.captureServerError).toHaveBeenCalledTimes(1);
  });

  it("reports the quote failure and keeps its retryable 503 out of the refusal path", async () => {
    const server = app({ previewBandedAskCost: async () => { throw new Error("preview exploded"); } });
    const response = await request(server).get("/api/company-referrals/quote?url=https://acme.com/jobs/1");
    expect(response.status).toBe(503);
    expect(response.headers["retry-after"]).toBe("30");
    expect(sentry.captureServerError).toHaveBeenCalled();
  });
});
