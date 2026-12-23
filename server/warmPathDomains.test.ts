import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { WARM_OWN_DOMAINS_PATH, warmOwnDomainsResponseSchema } from "../shared/warmPathDomains";
import { ownEmployerDomainsOf, registerWarmPathDomainsRoute, type WarmOwnDomainsStore } from "./warmPathDomains";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const verified = new Date("2026-12-01T00:00:00Z");
function storeOf(emails: Parameters<typeof ownEmployerDomainsOf>[0], people: Record<number, number[]> = { 7: [7, 8] }) {
  return {
    personUserIds: vi.fn(async (userId: number) => people[userId] ?? [userId]),
    verifiedWorkEmails: vi.fn(async () => emails),
  } satisfies WarmOwnDomainsStore;
}
function appWith(options: { store?: WarmOwnDomainsStore | null; signedIn?: boolean; enabled?: boolean }) {
  const app = express();
  registerWarmPathDomainsRoute(app, {
    resolveIdentity: async () => (options.signedIn === false ? undefined : { account: { id: 7 } }),
    enabled: () => options.enabled ?? true,
    store: async () => (options.store === undefined ? storeOf([]) : options.store),
  });
  return app;
}

describe("ownEmployerDomainsOf", () => {
  it("keeps verified domains only, normalized and once each, in a stable order", () => {
    expect(ownEmployerDomainsOf([
      { workEmailDomain: "WWW.Wipro.com.", workEmailVerifiedAt: verified },
      { workEmailDomain: "wipro.com", workEmailVerifiedAt: verified },
      { workEmailDomain: "us.ibm.com", workEmailVerifiedAt: verified },
      { workEmailDomain: "stripe.com", workEmailVerifiedAt: null },
      { workEmailDomain: null, workEmailVerifiedAt: verified },
      { workEmailDomain: "localhost", workEmailVerifiedAt: verified },
    ])).toEqual(["us.ibm.com", "wipro.com"]);
  });
});

describe(`GET ${WARM_OWN_DOMAINS_PATH}`, () => {
  it("answers 404 before identity or the store while the switch is off", async () => {
    const store = storeOf([]);
    const response = await request(appWith({ enabled: false, store })).get(WARM_OWN_DOMAINS_PATH);
    expect(response.status).toBe(404);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(store.personUserIds).not.toHaveBeenCalled();
  });

  it("asks a signed-out visitor to sign in and reads nothing", async () => {
    const store = storeOf([]);
    const response = await request(appWith({ signedIn: false, store })).get(WARM_OWN_DOMAINS_PATH);
    expect(response.status).toBe(401);
    expect(store.personUserIds).not.toHaveBeenCalled();
  });

  it("returns every verified domain of the whole canonical person, domains only, never cached", async () => {
    const store = storeOf([{ workEmailDomain: "wipro.com", workEmailVerifiedAt: verified }, { workEmailDomain: "infosys.com", workEmailVerifiedAt: verified }]);
    const response = await request(appWith({ store })).get(WARM_OWN_DOMAINS_PATH);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(warmOwnDomainsResponseSchema.parse(response.body)).toEqual({ domains: ["infosys.com", "wipro.com"] });
    expect(store.verifiedWorkEmails).toHaveBeenCalledWith([7, 8]);
    expect(JSON.stringify(response.body)).not.toContain("@");
  });

  it("answers an empty list for a person with no verified work email", async () => {
    const response = await request(appWith({ store: storeOf([{ workEmailDomain: "acme.com", workEmailVerifiedAt: null }]) })).get(WARM_OWN_DOMAINS_PATH);
    expect(response.body).toEqual({ domains: [] });
  });

  it("says unavailable, never an empty list, when the database or a read fails", async () => {
    const down = await request(appWith({ store: null })).get(WARM_OWN_DOMAINS_PATH);
    expect(down.status).toBe(503);
    expect(down.body.domains).toBeUndefined();
    const failing = storeOf([]);
    failing.verifiedWorkEmails.mockRejectedValueOnce(new Error("read failed"));
    const failed = await request(appWith({ store: failing })).get(WARM_OWN_DOMAINS_PATH);
    expect(failed.status).toBe(500);
    expect(failed.body.domains).toBeUndefined();
  });
});
