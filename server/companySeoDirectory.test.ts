// SEO-company-backend: the directory as company SEO reads it (complete, hidden included, primary first).
import { describe, expect, it } from "vitest";
import type { CompanyDomainRecord, CompanyRecord } from "./companyDirectorySource";
import { buildCompanySeoDirectory } from "./companySeoDirectory";

const at = new Date("2026-12-17T08:00:00.000Z");
const company = (id: number, slug: string, status: "listed" | "hidden" = "listed"): CompanyRecord =>
  ({ id, slug, name: `Name ${id}`, initials: "NN", industry: "", location: "", functions: "[]", blurb: "", status, sortOrder: id, updatedAt: at });

describe("company SEO directory records", () => {
  it("keeps hidden rows, puts the primary domain first, normalizes and de-duplicates aliases", () => {
    const domains: CompanyDomainRecord[] = [
      { companyId: 1, domain: "CedarLabs.io ", isPrimary: false }, { companyId: 1, domain: "cedar-labs.com", isPrimary: true },
      { companyId: 1, domain: "cedarlabs.io", isPrimary: false }, { companyId: 2, domain: "hush.com", isPrimary: true },
    ];
    const view = buildCompanySeoDirectory([company(1, "cedar-labs"), company(2, "hush-co", "hidden")], domains);
    expect(view.records).toEqual([
      { slug: "cedar-labs", primaryDomain: "cedar-labs.com", aliasDomains: ["cedarlabs.io"], status: "listed" },
      { slug: "hush-co", primaryDomain: "hush.com", aliasDomains: [], status: "hidden" },
    ]);
    expect(view.bySlug.get("cedar-labs")).toMatchObject({ id: 1, primaryDomain: "cedar-labs.com", domains: ["cedar-labs.com", "cedarlabs.io"], status: "listed" });
  });

  it("leaves out a company without a usable domain rather than guessing one", () => {
    const view = buildCompanySeoDirectory([company(1, "cedar-labs"), company(3, "nodomain")], [
      { companyId: 1, domain: "gmail.com", isPrimary: true }, { companyId: 1, domain: "10.0.0.1", isPrimary: false },
    ]);
    expect(view.records).toEqual([]);
    expect(view.bySlug.size).toBe(0);
  });
});
