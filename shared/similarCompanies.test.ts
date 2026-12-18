import { describe, expect, it } from "vitest";
import { MEANWHILE_ENABLED, SIMILAR_COMPANY_LIMIT, SIMILAR_JOB_LIMIT, similarCompaniesQuerySchema, similarCompaniesResponseSchema } from "./similarCompanies";

const company = {
  slug: "juniper-systems", name: "Juniper Systems · 日本",
  jobs: [{ id: 42, title: "Software engineer", locations: ["Bengaluru, India"], applyUrl: "https://careers.juniper.example/jobs/42" }],
  syncedAt: "2026-12-05T00:00:00.000Z",
};

describe("similar companies public contract", () => {
  it("ships on under D-538 with the bounded sample limits unchanged (rollback: MEANWHILE_ENABLED = false)", () => {
    expect(MEANWHILE_ENABLED).toBe(true);
    expect(SIMILAR_COMPANY_LIMIT).toBe(3);
    expect(SIMILAR_JOB_LIMIT).toBe(3);
  });

  it("round-trips a public Unicode company/job sample and an empty answer", () => {
    const response = { companies: [company] };
    expect(similarCompaniesResponseSchema.parse(JSON.parse(JSON.stringify(response)))).toEqual(response);
    expect(similarCompaniesResponseSchema.parse({ companies: [] })).toEqual({ companies: [] });
  });

  it("refuses employee or availability metadata instead of leaking new fields", () => {
    for (const field of [{ userId: 17 }, { email: "employee@juniper.example" }, { openToReferrals: true }, { referrerCount: 3 }]) {
      expect(similarCompaniesResponseSchema.safeParse({ companies: [{ ...company, ...field }] }).success).toBe(false);
    }
    expect(similarCompaniesResponseSchema.safeParse({ companies: [company], employee: "private" }).success).toBe(false);
  });

  it.each(["javascript:alert(1)", "data:text/html,private", "https://employee:secret@juniper.example/jobs/42", "/jobs/42", "not a link"])("refuses an unsafe careers link: %s", applyUrl => {
    const jobs = [{ ...company.jobs[0], applyUrl }];
    expect(similarCompaniesResponseSchema.safeParse({ companies: [{ ...company, jobs }] }).success).toBe(false);
  });

  it("refuses empty, duplicated and oversized suggestions", () => {
    expect(similarCompaniesResponseSchema.safeParse({ companies: [{ ...company, jobs: [] }] }).success).toBe(false);
    expect(similarCompaniesResponseSchema.safeParse({ companies: [company, company] }).success).toBe(false);
    expect(similarCompaniesResponseSchema.safeParse({ companies: [{ ...company, jobs: [company.jobs[0], company.jobs[0]] }] }).success).toBe(false);
    expect(similarCompaniesResponseSchema.safeParse({ companies: Array.from({ length: 4 }, (_, i) => ({ ...company, slug: `company-${i}` })) }).success).toBe(false);
    expect(similarCompaniesResponseSchema.safeParse({ companies: [{ ...company, jobs: Array.from({ length: 4 }, (_, i) => ({ ...company.jobs[0], id: i + 1 })) }] }).success).toBe(false);
  });

  it("refuses invalid identity and freshness fields", () => {
    for (const patch of [{ slug: "../private" }, { name: "" }, { syncedAt: null }, { syncedAt: "yesterday" }]) {
      expect(similarCompaniesResponseSchema.safeParse({ companies: [{ ...company, ...patch }] }).success).toBe(false);
    }
  });

  it("normalizes search filters but refuses repeated, oversized or unknown query values", () => {
    expect(similarCompaniesQuerySchema.parse({})).toEqual({ q: "", loc: "" });
    expect(similarCompaniesQuerySchema.parse({ q: " engineer ", loc: " भारत " })).toEqual({ q: "engineer", loc: "भारत" });
    for (const query of [{ q: ["engineer", "designer"] }, { q: "x".repeat(201) }, { loc: "x".repeat(81) }, { userId: "17" }]) {
      expect(similarCompaniesQuerySchema.safeParse(query).success).toBe(false);
    }
  });
});
