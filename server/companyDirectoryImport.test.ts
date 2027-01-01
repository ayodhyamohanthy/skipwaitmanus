// COMPANY-directory-create-path (D-573, owner, Dec 21 2026): the import plan decides what is written
// before anything is, and the write can only carry a plan the admin actually saw. These tests pin the
// three owner rules: an unresolved domain is refused, an existing company is skipped and never updated,
// and a stale plan hash writes nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyCompanyImportPlan, buildCompanyImportPlan, planHashOf, type CompanyImportDeps } from "./companyDirectoryImport";
import type { RegistryCompany, RegistryLookupOutcome } from "./companyRegistries";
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

const registryCompany = (overrides: Partial<RegistryCompany> = {}): RegistryCompany => ({
  registry: "gleif",
  registryId: "5493001KJTIIGC8Y1R12",
  legalName: "Swiggy",
  country: "IN",
  domain: null,
  status: "ACTIVE",
  sourceUrl: "https://api.gleif.org/api/v1/lei-records/5493001KJTIIGC8Y1R12",
  ...overrides,
});

const registryOutcome = (overrides: Partial<RegistryLookupOutcome> = {}): RegistryLookupOutcome => ({
  companies: [],
  degraded: false,
  sources: { gleif: "ok", "sec-edgar": "ok", "companies-house": "ok" },
  ...overrides,
});

function deps(overrides: Partial<CompanyImportDeps> = {}): CompanyImportDeps {
  return {
    domainOwner: async () => undefined,
    slugOwner: async () => undefined,
    resolves: async () => true,
    create: async () => ({ id: 1 }),
    lookupRegistry: async () => registryOutcome(),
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

// JOBS-company-registries-wire (D-609, JOBS-engine §3.18): the admin import plan shows the open-registry
// match (legal name, country, official domain, status, record URL) beside the typed name and domain so
// the admin can confirm a row before it is created. The match is informational only: it never changes a
// decision and never creates a company.
describe("company registry matches in the import plan (JOBS-company-registries-wire, D-609)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("shows the ranked registry match beside an add row's typed name and domain", async () => {
    const ranked = [
      registryCompany(),
      registryCompany({
        registry: "sec-edgar",
        registryId: "0001234567",
        legalName: "Swiggy Inc.",
        country: "US",
        domain: "swiggy.com",
        status: null,
        sourceUrl: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001234567&type=&dateb=&owner=include&count=40",
      }),
    ];
    const queries: unknown[] = [];
    const create = async () => { throw new Error("the plan never creates a company"); };
    const plan = await buildCompanyImportPlan([row()], deps({
      create,
      lookupRegistry: async query => { queries.push(query); return registryOutcome({ companies: ranked }); },
    }));
    expect(queries).toEqual([{ name: "Swiggy", domain: "swiggy.com" }]);
    expect(plan.rows[0]?.decision).toBe("add");
    expect(plan.rows[0]?.registryMatches).toEqual(ranked);
    expect(plan.rows[0]?.registryDegraded).toBe(false);
    expect(plan.rows[0]?.registrySources).toEqual({ gleif: "ok", "sec-edgar": "ok", "companies-house": "ok" });
  });

  it("degrades honestly when one registry source fails and keeps the other sources' matches", async () => {
    const match = registryCompany();
    const plan = await buildCompanyImportPlan([row()], deps({
      lookupRegistry: async () => registryOutcome({
        companies: [match],
        degraded: true,
        sources: { gleif: "ok", "sec-edgar": "failed", "companies-house": "ok" },
      }),
    }));
    expect(plan.rows[0]?.registryMatches).toEqual([match]);
    expect(plan.rows[0]?.registryDegraded).toBe(true);
    expect(plan.rows[0]?.registrySources).toEqual({ gleif: "ok", "sec-edgar": "failed", "companies-house": "ok" });
  });

  it("reports Companies House as no_key without the owner's key and still shows the other matches", async () => {
    const match = registryCompany();
    const plan = await buildCompanyImportPlan([row()], deps({
      lookupRegistry: async () => registryOutcome({
        companies: [match],
        degraded: true,
        sources: { gleif: "ok", "sec-edgar": "ok", "companies-house": "no_key" },
      }),
    }));
    expect(plan.rows[0]?.registrySources["companies-house"]).toBe("no_key");
    expect(plan.rows[0]?.registryDegraded).toBe(true);
    expect(plan.rows[0]?.registryMatches).toEqual([match]);
  });

  it("keeps the plan working when the registry lookup throws", async () => {
    const plan = await buildCompanyImportPlan([row()], deps({
      lookupRegistry: async () => { throw new Error("registry network down"); },
    }));
    expect(plan.rows[0]?.decision).toBe("add");
    expect(plan.rows[0]?.registryMatches).toEqual([]);
    expect(plan.rows[0]?.registryDegraded).toBe(true);
    expect(plan.rows[0]?.registrySources).toEqual({ gleif: "failed", "sec-edgar": "failed", "companies-house": "failed" });
  });

  it("does not ask the registries for a row that will not be created", async () => {
    const calls: unknown[] = [];
    const lookupRegistry = async (query: unknown) => { calls.push(query); return registryOutcome(); };
    const plan = await buildCompanyImportPlan(
      [row(), row({ name: "Zomato", primaryDomain: "zomato.com", sourceUrl: "https://www.zomato.com/careers" })],
      deps({ domainOwner: async domain => (domain === "zomato.com" ? 9 : undefined), lookupRegistry }),
    );
    expect(plan.rows.map(planRow => planRow.decision)).toEqual(["add", "skip"]);
    expect(calls).toEqual([{ name: "Swiggy", domain: "swiggy.com" }]);
    expect(plan.rows[1]?.registryMatches).toEqual([]);
    expect(plan.rows[1]?.registrySources).toEqual({ gleif: "skipped", "sec-edgar": "skipped", "companies-house": "skipped" });
  });

  it("never creates a company from a registry answer alone: a registry match does not rescue a rejected domain", async () => {
    const create = async () => { throw new Error("create must not run for a rejected row"); };
    const plan = await buildCompanyImportPlan([row()], deps({
      resolves: async () => false,
      create,
      lookupRegistry: async () => registryOutcome({ companies: [registryCompany()] }),
    }));
    expect(plan.rows[0]?.decision).toBe("reject");
    expect(plan.rows[0]?.registryMatches).toEqual([]);
    const result = await applyCompanyImportPlan(plan, [row()], deps({ resolves: async () => false, create }));
    expect(result.created).toEqual([]);
  });

  it("asks the open registries by default for an add row", async () => {
    vi.stubEnv("COMPANIES_HOUSE_API_KEY", "");
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("api.gleif.org")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{
              id: "5493001KJTIIGC8Y1R12",
              attributes: {
                lei: "5493001KJTIIGC8Y1R12",
                entity: { legalName: { name: "Swiggy" }, legalAddress: { country: "IN" }, status: "ACTIVE" },
              },
            }],
          }),
        };
      }
      if (url.includes("company_tickers.json")) return { ok: true, status: 200, json: async () => ({}) };
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const plan = await buildCompanyImportPlan([row()], { ...deps(), lookupRegistry: undefined });
    expect(plan.rows[0]?.registryMatches.map(match => match.legalName)).toEqual(["Swiggy"]);
    expect(plan.rows[0]?.registrySources).toEqual({ gleif: "ok", "sec-edgar": "ok", "companies-house": "no_key" });
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("api.gleif.org"))).toBe(true);
  });
});

describe("COMPANY-import-chunked", () => {
  const rows = [1, 2, 3, 4, 5].map(n => ({ name: `Company ${n}`, primaryDomain: `company${n}.example`, sourceUrl: `https://company${n}.example/careers` }));
  const deps = () => ({
    domainOwner: async () => undefined,
    slugOwner: async () => undefined,
    resolves: async () => true,
    create: async () => ({ id: Math.random() }),
    lookupRegistry: async () => ({ companies: [], degraded: false, sources: { gleif: "ok" as const, "sec-edgar": "ok" as const, "companies-house": "ok" as const } }),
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
