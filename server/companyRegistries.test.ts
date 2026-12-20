import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COMPANIES_HOUSE_API_KEY_ENV,
  COMPANIES_HOUSE_API_HOST,
  REGISTRY_MAX_RESULTS,
  REGISTRY_USER_AGENT,
  lookupCompanyRegistries,
  rankRegistryCompanies,
  type RegistryCompany,
  type RegistryFetch,
  type RegistryFetchReply,
  type RegistrySource,
} from "./companyRegistries";

const ok = (payload: unknown): RegistryFetchReply => ({ ok: true, status: 200, json: async () => payload });
const failure = (status = 500): RegistryFetchReply => ({ ok: false, status, json: async () => ({}) });

/** A fake registry network: the first route whose text appears in the URL answers, anything else is 404. */
function fakeFetch(routes: Record<string, () => RegistryFetchReply | Promise<RegistryFetchReply>>, throws: string[] = []) {
  return vi.fn<RegistryFetch>(async (url: string) => {
    if (throws.some(part => url.includes(part))) throw new Error("network down");
    const route = Object.entries(routes).find(([part]) => url.includes(part));
    return route ? await route[1]() : failure(404);
  });
}

const urlsOf = (fetchImpl: ReturnType<typeof fakeFetch>) => fetchImpl.mock.calls.map(([url]) => url);
const callTo = (fetchImpl: ReturnType<typeof fakeFetch>, part: string) => fetchImpl.mock.calls.find(([url]) => url.includes(part));
const hostOf = (url: string) => new URL(url).hostname;

const gleifRecord = (lei: string, name: string, country: string | null = "US", status = "ACTIVE") => ({
  type: "lei-records",
  id: lei,
  attributes: {
    lei,
    entity: {
      legalName: { name, language: "en" },
      legalAddress: country ? { country } : {},
      headquartersAddress: { country: "US" },
      status,
    },
  },
});
const STRIPE_LEI = "5493001KJTIIGC8Y1R12";
const OTHER_LEI = "5493001KJTIIGC8Y1R13";

const secTickers = {
  "0": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." },
  "1": { cik_str: 1418726, ticker: "APLE", title: "Apple Hospitality REIT, Inc." },
  "2": { cik_str: 1824270, ticker: "APPL", title: "AppLovin Corp" },
};
const appleSubmissions = {
  cik: "0000320193",
  name: "Apple Inc.",
  website: "https://www.apple.com/",
  stateOfIncorporation: "CA",
  addresses: { business: { city: "CUPERTINO", stateOrCountry: "CA", stateOrCountryDescription: "CA" } },
};
const hospitalitySubmissions = {
  cik: "0001418726",
  name: "Apple Hospitality REIT, Inc.",
  website: "",
  addresses: { business: { city: "RICHMOND", stateOrCountry: "VA", stateOrCountryDescription: "VA" } },
};
const asmlSubmissions = {
  cik: "0000937966",
  name: "ASML HOLDING NV",
  website: "",
  addresses: { business: { city: "DR VELDHOVEN", stateOrCountry: "P7", stateOrCountryDescription: "Netherlands" } },
};

const companiesHouseSearch = {
  kind: "search#companies",
  items: [
    { title: "EXAMPLE PAYMENTS LTD", company_number: "01234567", company_status: "active", address: { country: "England", locality: "London" }, address_snippet: "London, England, United Kingdom" },
    { title: "EXAMPLE PAYMENTS (HOLDINGS) LIMITED", company_number: "02345678", company_status: "dissolved", address: { country: "Not specified" } },
    { title: "UNRELATED TRADING LTD", company_number: "03456789", company_status: "active", address: { country: "Wales" } },
  ],
  total_results: 3,
  start_index: 0,
  items_per_page: 5,
};

const emptyTickers = () => ok({});
const emptyCompaniesHouse = () => ok({ items: [] });
const emptyGleif = () => ok({ data: [] });

const company = (registry: RegistrySource, registryId: string, legalName: string, overrides: Partial<RegistryCompany> = {}): RegistryCompany => ({
  registry,
  registryId,
  legalName,
  country: null,
  domain: null,
  status: null,
  sourceUrl: `https://registry.test/${registry}/${registryId}`,
  ...overrides,
});

describe("open company registries (D-609, JOBS-company-registries)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("asks no registry for a query shorter than the minimum", async () => {
    const fetchImpl = fakeFetch({});
    const outcome = await lookupCompanyRegistries({ name: " a " }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(outcome.companies).toEqual([]);
    expect(outcome.degraded).toBe(false);
    expect(outcome.sources).toEqual({ gleif: "skipped", "sec-edgar": "skipped", "companies-house": "skipped" });
  });

  it("reads GLEIF's legal name, country, status and record URL for a matching name", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": () => ok({ data: [gleifRecord(STRIPE_LEI, "Stripe", "US")] }),
      "company_tickers.json": emptyTickers,
      [COMPANIES_HOUSE_API_HOST]: emptyCompaniesHouse,
    });
    const outcome = await lookupCompanyRegistries({ name: "Stripe" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.companies).toEqual([{
      registry: "gleif",
      registryId: STRIPE_LEI,
      legalName: "Stripe",
      country: "US",
      domain: null,
      status: "ACTIVE",
      sourceUrl: `https://api.gleif.org/api/v1/lei-records/${STRIPE_LEI}`,
    }]);
    expect(outcome.sources).toEqual({ gleif: "ok", "sec-edgar": "ok", "companies-house": "ok" });
    expect(outcome.degraded).toBe(false);
    const call = callTo(fetchImpl, "api.gleif.org");
    expect(call).toBeDefined();
    const params = new URL(call?.[0] ?? "").searchParams;
    expect(params.get("filter[entity.legalName]")).toBe("Stripe");
    expect(params.get("page[size]")).toBe("25");
    expect(call?.[1]?.headers?.["User-Agent"]).toBe(REGISTRY_USER_AGENT);
    expect(call?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("keeps an exact legal name first and leaves out GLEIF records that miss a query word", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": () => ok({
        data: [
          gleifRecord(OTHER_LEI, "STRIPE 1 A SERIES OF LEYDEN OPPORTUNITIES FUND LLC", "US"),
          gleifRecord(STRIPE_LEI, "Stripe", "US"),
          gleifRecord("5493001KJTIIGC8Y1R14", "Leyden Opportunities Fund", "US"),
        ],
      }),
      "company_tickers.json": emptyTickers,
      [COMPANIES_HOUSE_API_HOST]: emptyCompaniesHouse,
    });
    const outcome = await lookupCompanyRegistries({ name: "Stripe" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.companies.map(item => item.legalName)).toEqual(["Stripe", "STRIPE 1 A SERIES OF LEYDEN OPPORTUNITIES FUND LLC"]);
  });

  it("drops a malformed GLEIF record and keeps the valid one", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": () => ok({
        data: [
          { type: "lei-records", id: "not-an-lei", attributes: { lei: "not-an-lei", entity: { legalName: { name: "Broken Ltd" } } } },
          gleifRecord(STRIPE_LEI, "Stripe", "US"),
        ],
      }),
      "company_tickers.json": emptyTickers,
      [COMPANIES_HOUSE_API_HOST]: emptyCompaniesHouse,
    });
    const outcome = await lookupCompanyRegistries({ name: "Stripe" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.sources.gleif).toBe("ok");
    expect(outcome.companies.map(item => item.registryId)).toEqual([STRIPE_LEI]);
  });

  it("falls back to GLEIF's headquarters country when the legal address has none", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": () => ok({
        data: [{
          ...gleifRecord(STRIPE_LEI, "Stripe", null),
          attributes: {
            lei: STRIPE_LEI,
            entity: {
              legalName: { name: "Stripe" },
              legalAddress: {},
              headquartersAddress: { country: "ie" },
              status: "ACTIVE",
            },
          },
        }],
      }),
      "company_tickers.json": emptyTickers,
      [COMPANIES_HOUSE_API_HOST]: emptyCompaniesHouse,
    });
    const outcome = await lookupCompanyRegistries({ name: "Stripe" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.companies[0]?.country).toBe("IE");
  });

  it("reads SEC EDGAR's name, US country and website domain from the ticker index and submissions", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": emptyGleif,
      "company_tickers.json": () => ok(secTickers),
      "data.sec.gov/submissions/CIK0000320193.json": () => ok(appleSubmissions),
      "data.sec.gov/submissions/CIK0001418726.json": () => ok(hospitalitySubmissions),
      [COMPANIES_HOUSE_API_HOST]: emptyCompaniesHouse,
    });
    const outcome = await lookupCompanyRegistries({ name: "Apple" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.companies).toEqual([
      {
        registry: "sec-edgar",
        registryId: "0000320193",
        legalName: "Apple Inc.",
        country: "US",
        domain: "apple.com",
        status: null,
        sourceUrl: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0000320193&type=&dateb=&owner=include&count=40",
      },
      {
        registry: "sec-edgar",
        registryId: "0001418726",
        legalName: "Apple Hospitality REIT, Inc.",
        country: "US",
        domain: null,
        status: null,
        sourceUrl: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001418726&type=&dateb=&owner=include&count=40",
      },
    ]);
    // AppLovin's title carries no word of the query, so its submissions are never read.
    expect(urlsOf(fetchImpl).some(url => url.includes("CIK0001824270"))).toBe(false);
    const tickersCall = callTo(fetchImpl, "company_tickers.json");
    expect(tickersCall?.[1]?.headers?.["User-Agent"]).toBe(REGISTRY_USER_AGENT);
  });

  it("leaves EDGAR's country unguessed for a foreign filer's state code", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": emptyGleif,
      "company_tickers.json": () => ok({ "0": { cik_str: 937966, ticker: "ASML", title: "ASML HOLDING NV" } }),
      "data.sec.gov/submissions/CIK0000937966.json": () => ok(asmlSubmissions),
      [COMPANIES_HOUSE_API_HOST]: emptyCompaniesHouse,
    });
    const outcome = await lookupCompanyRegistries({ name: "ASML" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.companies[0]).toMatchObject({ legalName: "ASML HOLDING NV", country: null, domain: null });
  });

  it("fails only the EDGAR source when the ticker index is not a company index", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": () => ok({ data: [gleifRecord(STRIPE_LEI, "Stripe", "US")] }),
      "company_tickers.json": () => ok([]),
      [COMPANIES_HOUSE_API_HOST]: emptyCompaniesHouse,
    });
    const outcome = await lookupCompanyRegistries({ name: "Stripe" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.sources).toEqual({ gleif: "ok", "sec-edgar": "failed", "companies-house": "ok" });
    expect(outcome.degraded).toBe(true);
    expect(outcome.companies.map(item => item.registry)).toEqual(["gleif"]);
  });

  it("skips Companies House without a key, reads no UK host and says the answer is incomplete", async () => {
    vi.stubEnv(COMPANIES_HOUSE_API_KEY_ENV, "");
    const fetchImpl = fakeFetch({
      "api.gleif.org": emptyGleif,
      "company_tickers.json": emptyTickers,
      [COMPANIES_HOUSE_API_HOST]: () => ok(companiesHouseSearch),
    });
    const outcome = await lookupCompanyRegistries({ name: "Example Payments" }, { fetchImpl });
    expect(urlsOf(fetchImpl).some(url => hostOf(url) === COMPANIES_HOUSE_API_HOST)).toBe(false);
    expect(outcome.sources).toEqual({ gleif: "ok", "sec-edgar": "ok", "companies-house": "no_key" });
    expect(outcome.degraded).toBe(true);
    expect(outcome.companies).toEqual([]);
  });

  it("reads the Companies House key from COMPANIES_HOUSE_API_KEY when no key is passed", async () => {
    vi.stubEnv(COMPANIES_HOUSE_API_KEY_ENV, "env-key");
    const fetchImpl = fakeFetch({
      "api.gleif.org": emptyGleif,
      "company_tickers.json": emptyTickers,
      [COMPANIES_HOUSE_API_HOST]: () => ok(companiesHouseSearch),
    });
    const outcome = await lookupCompanyRegistries({ name: "Example Payments" }, { fetchImpl });
    expect(outcome.sources["companies-house"]).toBe("ok");
    expect(outcome.companies.map(item => item.registry)).toEqual(["companies-house", "companies-house"]);
    const call = callTo(fetchImpl, COMPANIES_HOUSE_API_HOST);
    expect(call?.[1]?.headers?.Authorization).toBe(`Basic ${Buffer.from("env-key:").toString("base64")}`);
  });

  it("reads Companies House with the key as basic auth and maps its UK country and status", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": emptyGleif,
      "company_tickers.json": emptyTickers,
      [COMPANIES_HOUSE_API_HOST]: () => ok(companiesHouseSearch),
    });
    const outcome = await lookupCompanyRegistries({ name: "Example Payments" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.companies).toEqual([
      {
        registry: "companies-house",
        registryId: "01234567",
        legalName: "EXAMPLE PAYMENTS LTD",
        country: "GB",
        domain: null,
        status: "active",
        sourceUrl: "https://find-and-update.company-information.service.gov.uk/company/01234567",
      },
      {
        registry: "companies-house",
        registryId: "02345678",
        legalName: "EXAMPLE PAYMENTS (HOLDINGS) LIMITED",
        country: null,
        domain: null,
        status: "dissolved",
        sourceUrl: "https://find-and-update.company-information.service.gov.uk/company/02345678",
      },
    ]);
    const call = callTo(fetchImpl, COMPANIES_HOUSE_API_HOST);
    const params = new URL(call?.[0] ?? "").searchParams;
    expect(params.get("q")).toBe("Example Payments");
    expect(call?.[1]?.headers?.Authorization).toBe(`Basic ${Buffer.from("test-key:").toString("base64")}`);
    expect(call?.[1]?.headers?.["User-Agent"]).toBe(REGISTRY_USER_AGENT);
  });

  it("drops a malformed Companies House item and keeps the valid one", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": emptyGleif,
      "company_tickers.json": emptyTickers,
      [COMPANIES_HOUSE_API_HOST]: () => ok({
        items: [
          { title: "EXAMPLE PAYMENTS LTD", company_number: "not a number", company_status: "active" },
          companiesHouseSearch.items[0],
        ],
      }),
    });
    const outcome = await lookupCompanyRegistries({ name: "Example Payments" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.sources["companies-house"]).toBe("ok");
    expect(outcome.companies.map(item => item.registryId)).toEqual(["01234567"]);
  });

  it("reports a failed source without dropping the other sources' answers", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": () => ok({ data: [] }),
      "company_tickers.json": () => ok(secTickers),
      "data.sec.gov/submissions/CIK0000320193.json": () => ok(appleSubmissions),
      "data.sec.gov/submissions/CIK0001418726.json": () => ok(hospitalitySubmissions),
      [COMPANIES_HOUSE_API_HOST]: () => ok(companiesHouseSearch),
    }, ["api.gleif.org"]);
    const outcome = await lookupCompanyRegistries({ name: "Apple" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.sources).toEqual({ gleif: "failed", "sec-edgar": "ok", "companies-house": "ok" });
    expect(outcome.degraded).toBe(true);
    expect(outcome.companies.map(item => item.registry)).toEqual(["sec-edgar", "sec-edgar"]);
  });

  it("returns an honest empty answer that is not degraded when every source answers nothing", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": emptyGleif,
      "company_tickers.json": emptyTickers,
      [COMPANIES_HOUSE_API_HOST]: emptyCompaniesHouse,
    });
    const outcome = await lookupCompanyRegistries({ name: "No Such Company" }, { fetchImpl, companiesHouseKey: "test-key" });
    expect(outcome.companies).toEqual([]);
    expect(outcome.degraded).toBe(false);
    expect(outcome.sources).toEqual({ gleif: "ok", "sec-edgar": "ok", "companies-house": "ok" });
  });

  it("reads only the registry hosts, never a job board", async () => {
    const fetchImpl = fakeFetch({
      "api.gleif.org": () => ok({ data: [gleifRecord(STRIPE_LEI, "Stripe", "US")] }),
      "company_tickers.json": emptyTickers,
      [COMPANIES_HOUSE_API_HOST]: emptyCompaniesHouse,
    });
    await lookupCompanyRegistries({ name: "Stripe" }, { fetchImpl, companiesHouseKey: "test-key" });
    const hosts = new Set(urlsOf(fetchImpl).map(hostOf));
    expect([...hosts].sort()).toEqual(["api.company-information.service.gov.uk", "api.gleif.org", "www.sec.gov"]);
  });
});

describe("company registry ranking", () => {
  it("puts an exact legal name with country and domain first, then same-country, active matches", () => {
    const ranked = rankRegistryCompanies({ name: "Acme Payments", country: "GB", domain: "acme.com" }, [
      company("companies-house", "01234567", "ACME PAYMENTS HOLDINGS LIMITED", { country: "GB", status: "active" }),
      company("gleif", STRIPE_LEI, "Acme Payments", { country: "GB", domain: "acme.com", status: "ACTIVE" }),
      company("sec-edgar", "0001234567", "ACME PAYMENTS INC", { country: "US" }),
      company("gleif", OTHER_LEI, "Acme Payroll Ltd", { country: "GB", status: "ACTIVE" }),
      company("companies-house", "01234567", "ACME PAYMENTS HOLDINGS LIMITED", { country: "GB", status: "dissolved" }),
    ]);
    expect(ranked.map(item => `${item.registry}:${item.registryId}`)).toEqual([
      `gleif:${STRIPE_LEI}`,
      "companies-house:01234567",
      "sec-edgar:0001234567",
    ]);
  });

  it("prefers an active registry record over a dissolved one with the same name", () => {
    const ranked = rankRegistryCompanies({ name: "Acme Payments" }, [
      company("companies-house", "01234567", "ACME PAYMENTS LTD", { status: "dissolved" }),
      company("gleif", STRIPE_LEI, "Acme Payments Ltd", { status: "ACTIVE" }),
    ]);
    expect(ranked.map(item => item.registry)).toEqual(["gleif", "companies-house"]);
  });

  it("caps the merged answer at REGISTRY_MAX_RESULTS and drops names missing a query word", () => {
    const many = Array.from({ length: REGISTRY_MAX_RESULTS + 4 }, (_, index) =>
      company("gleif", `5493001KJTIIGC8Y1R${String(index).padStart(2, "0")}`, `Acme Payments ${index}`));
    const ranked = rankRegistryCompanies({ name: "Acme Payments" }, [
      ...many,
      company("gleif", OTHER_LEI, "Acme Payroll Ltd"),
    ]);
    expect(ranked).toHaveLength(REGISTRY_MAX_RESULTS);
    expect(ranked.some(item => item.legalName === "Acme Payroll Ltd")).toBe(false);
  });
});
