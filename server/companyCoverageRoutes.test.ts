import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COMPANY_COVERAGE_LIMIT, COMPANY_COVERAGE_PATH } from "../shared/companyCoverage";
import { readCompanyCoverage, registerCompanyCoverageRoutes, type CompanyCoverageRouteDeps } from "./companyCoverageRoutes";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const appWith = (deps: CompanyCoverageRouteDeps = {}) => {
  const app = express();
  registerCompanyCoverageRoutes(app, {
    presence: async () => "present",
    companyName: async () => "Example",
    companySlug: async () => "example",
    now: () => Date.parse("2026-12-23T00:00:00Z"),
    ...deps,
  });
  return app;
};

beforeEach(() => vi.clearAllMocks());

describe("GET company coverage (#99)", () => {
  it("answers covered for a company with a verified referrer, with no personal data in the payload", async () => {
    const response = await request(appWith()).get(`${COMPANY_COVERAGE_PATH}/example.com`).expect(200);
    expect(response.body).toEqual({ domain: "example.com", state: "covered", companyName: "Example", companySlug: "example" });
    expect(Object.keys(response.body).sort()).toEqual(["companyName", "companySlug", "domain", "state"]);
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("answers waiting for a company with nobody verified yet, and still names it", async () => {
    const response = await request(appWith({ presence: async () => "none" })).get(`${COMPANY_COVERAGE_PATH}/example.com`).expect(200);
    expect(response.body).toEqual({ domain: "example.com", state: "waiting", companyName: "Example", companySlug: "example" });
  });

  it("normalises the domain the same way the directory does", async () => {
    const seen: string[] = [];
    const app = appWith({ presence: async domain => { seen.push(domain); return "present"; } });
    await request(app).get(`${COMPANY_COVERAGE_PATH}/WWW.Example.COM`).expect(200);
    expect(seen).toEqual(["example.com"]);
  });

  it("refuses a value that is not a host name", async () => {
    const app = appWith();
    for (const value of ["notadomain", "https%3A%2F%2Fexample.com", "example", "exa mple.com"]) {
      await request(app).get(`${COMPANY_COVERAGE_PATH}/${value}`).expect(400);
    }
  });

  it("rate limits one client after the window's limit", async () => {
    const app = appWith();
    for (let index = 0; index < COMPANY_COVERAGE_LIMIT; index += 1) await request(app).get(`${COMPANY_COVERAGE_PATH}/example.com`).expect(200);
    const limited = await request(app).get(`${COMPANY_COVERAGE_PATH}/example.com`).expect(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("answers 503 with no coverage claim when the directory read fails", async () => {
    const app = appWith({ presence: async () => { throw new Error("db down"); } });
    const response = await request(app).get(`${COMPANY_COVERAGE_PATH}/example.com`).expect(503);
    expect(response.body).toEqual({ error: "We could not check this company right now" });
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });

  it("still answers when the directory knows neither a name nor a slug", async () => {
    const app = appWith({
      companyName: async () => { throw new Error("name read failed"); },
      companySlug: async () => { throw new Error("slug read failed"); },
    });
    const response = await request(app).get(`${COMPANY_COVERAGE_PATH}/example.com`).expect(200);
    expect(response.body).toEqual({ domain: "example.com", state: "covered" });
  });
});

describe("readCompanyCoverage", () => {
  it("maps presence onto the two coarse states and never returns a count", async () => {
    await expect(readCompanyCoverage("example.com", { presence: async () => "present", companyName: async () => "Example", companySlug: async () => "example" }))
      .resolves.toEqual({ domain: "example.com", state: "covered", companyName: "Example", companySlug: "example" });
    await expect(readCompanyCoverage("example.com", { presence: async () => "none", companyName: async () => undefined, companySlug: async () => undefined }))
      .resolves.toEqual({ domain: "example.com", state: "waiting" });
  });

  it("names the directory's own slug so /start can offer companies that can review today", async () => {
    const asked: string[] = [];
    const coverage = await readCompanyCoverage("example.com", {
      presence: async () => "none",
      companySlug: async domain => { asked.push(domain); return "example"; },
    });
    expect(asked).toEqual(["example.com"]);
    expect(coverage).toEqual({ domain: "example.com", state: "waiting", companySlug: "example" });
  });
});
