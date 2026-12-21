// COMPANY-directory-create-path (D-573, owner, Dec 21 2026): the import plan decides what is written
// before anything is, and the write can only carry a plan the admin actually saw. These tests pin the
// three owner rules: an unresolved domain is refused, an existing company is skipped and never updated,
// and a stale plan hash writes nothing.
import { describe, expect, it } from "vitest";
import { applyCompanyImportPlan, buildCompanyImportPlan, planHashOf, type CompanyImportDeps } from "./companyDirectoryImport";
import type { CompanyImportRow } from "../shared/companyImport";

function row(overrides: Partial<CompanyImportRow> = {}): CompanyImportRow {
  return {
    name: "Swiggy",
    industry: "Consumer internet",
    location: "India",
    functions: ["Engineering", "Product", "Data"],
    blurb: "Find a warmer path into Swiggy through verified employees.",
    primaryDomain: "swiggy.com",
    sourceUrl: "https://careers.swiggy.com/",
    ...overrides,
  } as CompanyImportRow;
}

function deps(overrides: Partial<CompanyImportDeps> = {}): CompanyImportDeps {
  return {
    domainOwner: async () => undefined,
    slugOwner: async () => undefined,
    resolves: async () => true,
    create: async () => ({ id: 1 }),
    ...overrides,
  };
}

describe("buildCompanyImportPlan", () => {
  it("marks a free, resolving domain as add", async () => {
    const plan = await buildCompanyImportPlan([row()], deps());
    expect(plan.rows[0]?.decision).toBe("add");
    expect(plan.counts).toEqual({ add: 1, skip: 0, reject: 0 });
  });

  it("skips a domain that already belongs to a company and never touches it", async () => {
    const create = async () => { throw new Error("create must not run for a skipped row"); };
    const plan = await buildCompanyImportPlan([row()], deps({ domainOwner: async () => 42, create }));
    expect(plan.rows[0]?.decision).toBe("skip");
    expect(plan.rows[0]?.reason).toMatch(/already belongs/);
    const result = await applyCompanyImportPlan(plan, [row()], deps({ domainOwner: async () => 42, create }));
    expect(result.created).toEqual([]);
  });

  it("skips a slug that is already taken", async () => {
    const plan = await buildCompanyImportPlan([row()], deps({ slugOwner: async () => 7 }));
    expect(plan.rows[0]?.decision).toBe("skip");
  });

  it("rejects a domain that does not resolve, because the domain maps a pasted job link", async () => {
    const plan = await buildCompanyImportPlan([row()], deps({ resolves: async () => false }));
    expect(plan.rows[0]?.decision).toBe("reject");
    expect(plan.rows[0]?.reason).toMatch(/does not resolve/);
  });

  it("lowercases the domain and derives the slug from the name", async () => {
    const plan = await buildCompanyImportPlan([row({ name: "HDFC Bank", primaryDomain: "HDFCBank.com" })], deps());
    expect(plan.rows[0]?.primaryDomain).toBe("hdfcbank.com");
    expect(plan.rows[0]?.slug).toBe("hdfc-bank");
  });
});

describe("applyCompanyImportPlan", () => {
  it("writes only the rows the preview marked add", async () => {
    const rows = [row(), row({ name: "Zomato", primaryDomain: "zomato.com", sourceUrl: "https://www.zomato.com/careers" })];
    const create = async () => ({ id: 11 });
    const plan = await buildCompanyImportPlan(rows, deps({ domainOwner: async domain => (domain === "zomato.com" ? 9 : undefined) }));
    const result = await applyCompanyImportPlan(plan, rows, deps({ domainOwner: async domain => (domain === "zomato.com" ? 9 : undefined), create }));
    expect(result.created).toEqual([11]);
  });

  it("refuses a list that changed after it was previewed", async () => {
    const previewed = [row()];
    const plan = await buildCompanyImportPlan(previewed, deps());
    const changed = [row({ primaryDomain: "swiggy.in" })];
    await expect(applyCompanyImportPlan(plan, changed, deps())).rejects.toThrow(/changed since it was previewed/);
  });

  it("reports a row the database refused as skipped instead of failing the whole import", async () => {
    const rows = [row(), row({ name: "Zomato", primaryDomain: "zomato.com", sourceUrl: "https://www.zomato.com/careers" })];
    let calls = 0;
    const create = async () => {
      calls += 1;
      if (calls === 1) throw new Error("duplicate key");
      return { id: 12 };
    };
    const plan = await buildCompanyImportPlan(rows, deps());
    const result = await applyCompanyImportPlan(plan, rows, deps({ create }));
    expect(result.created).toEqual([12]);
    expect(result.skipped).toEqual(["swiggy.com"]);
  });
});

describe("planHashOf", () => {
  it("covers name, domain and source, so a changed source is a different plan", () => {
    expect(planHashOf([row()])).not.toBe(planHashOf([row({ sourceUrl: "https://www.swiggy.com/careers" })]));
  });
});

describe("COMPANY-import-chunked", () => {
  const rows = [1, 2, 3, 4, 5].map(n => ({ name: `Company ${n}`, primaryDomain: `company${n}.example`, sourceUrl: `https://company${n}.example/careers` }));
  const deps = () => ({
    domainOwner: async () => undefined,
    slugOwner: async () => undefined,
    resolves: async () => true,
    create: async () => ({ id: Math.random() }),
  });

  it("writes a bounded slice per request and says where to continue", async () => {
    const d = deps();
    const plan = await buildCompanyImportPlan(rows, d);
    const first = await applyCompanyImportPlan(plan, rows, d, { limit: 2 });
    expect(first.created).toHaveLength(2);
    expect(first.done).toBe(false);
    expect(first.nextOffset).toBe(2);
    const second = await applyCompanyImportPlan(plan, rows, d, { offset: first.nextOffset, limit: 2 });
    expect(second.created).toHaveLength(2);
    const last = await applyCompanyImportPlan(plan, rows, d, { offset: second.nextOffset, limit: 2 });
    expect(last.created).toHaveLength(1);
    expect(last.done).toBe(true);
  });
});
