import { describe, expect, it, vi } from "vitest";
import type { PublicCompany } from "../shared/companies";
import { aliasResolution, correctedMixedCompanyQuery, correctedRoleQuery, hasLeadingCompanySearchPhrase, inCompanyAtQuery, mixedQueryWords, normalizeCompanyName, searchCompanies, searchCompaniesForgiving, stripCompanySearchWord } from "./companySearch";

const make = (slug: string, name: string, extra: Partial<PublicCompany> = {}): PublicCompany => ({ slug, name, initials: name.slice(0, 2), industry: "Technology", location: "Global", functions: ["Data"], blurb: "x", domains: [`${slug}.com`], openToReferrals: true, ...extra });
const tcs = make("tcs", "TCS");
const sg = make("sg", "Société Générale");
const dataCo = make("dataco", "Acme Analytics", { industry: "Data", functions: ["Data"] });

describe("normalizeCompanyName", () => {
  it("folds accents, case and punctuation and drops legal suffixes", () => {
    expect(normalizeCompanyName("Société Générale")).toBe("societe generale");
    expect(normalizeCompanyName("Acme Pvt. Ltd.")).toBe("acme");
    expect(normalizeCompanyName("Foo GmbH")).toBe("foo");
  });
});

describe("searchCompanies", () => {
  it("finds TCS by the alias 'tata'", () => { expect(searchCompanies([tcs, sg], "tata").map(c => c.slug)).toEqual(["tcs"]); });
  it("matches accent-folded names", () => { expect(searchCompanies([tcs, sg], "Societe Generale").map(c => c.slug)).toEqual(["sg"]); });
  it("never matches industry or functions", () => { expect(searchCompanies([tcs, sg, dataCo], "Data")).toEqual([]); });
  it("returns at most 10", () => {
    const many = Array.from({ length: 25 }, (_, i) => make(`co-${i}`, `Acme ${i}`));
    expect(searchCompanies(many, "acme")).toHaveLength(10);
  });
  it("ranks name prefix before alias before contains", () => {
    const a = make("a", "Zeta Tata Works");
    const b = make("b", "Tata Steel");
    const c = make("c", "Other");
    const out = searchCompanies([a, c, b], "tata", { c: ["Tata Other"] }).map(x => x.slug);
    expect(out).toEqual(["b", "c", "a"]);
  });
  it("empty query returns nothing", () => { expect(searchCompanies([tcs], "  ")).toEqual([]); });

  it("finds directory companies by common long and short name aliases", () => {
    const companies = [
      make("openai", "OpenAI"),
      make("servicenow", "ServiceNow"),
      make("cognizant", "Cognizant"),
      make("ibm", "IBM"),
      make("societe-generale", "Societe Generale"),
      make("sofi", "SoFi"),
      make("ford", "Ford"),
      make("maersk", "Maersk"),
      make("mongodb", "MongoDB"),
      make("citiustech", "CitiusTech"),
      make("korn-ferry", "Korn Ferry"),
      make("blackrock", "BlackRock"),
      make("capgemini", "Capgemini"),
    ];

    const probes: Record<string, string> = {
      "Open AI": "openai",
      "Service Now": "servicenow",
      "CTS": "cognizant",
      "Cognizant Technology Solutions": "cognizant",
      "International Business Machines": "ibm",
      "SocGen": "societe-generale",
      "Social Finance": "sofi",
      "Ford Motor Company": "ford",
      "Moller Maersk": "maersk",
      "Mongo DB": "mongodb",
      "Citius Tech": "citiustech",
      "Kornferry": "korn-ferry",
      "Black Rock": "blackrock",
      "Cap Gemini": "capgemini",
    };

    for (const [query, expectedSlug] of Object.entries(probes)) {
      const results = searchCompanies(companies, query);
      expect(results.map(c => c.slug), `query "${query}" should find "${expectedSlug}"`).toContain(expectedSlug);
    }
  });
});

describe("stripCompanySearchWord (SEARCH-company-careers-query, D-765)", () => {
  it.each([
    ["stripe careers", "stripe", ["careers"]],
    ["stripe jobs", "stripe", ["jobs"]],
    ["stripe openings", "stripe", ["openings"]],
    ["stripe hiring", "stripe", ["hiring"]],
    ["stripe vacancies", "stripe", ["vacancies"]],
    ["stripe positions", "stripe", ["positions"]],
    ["jobs at stripe", "stripe", ["jobs"]],
    ["careers at stripe", "stripe", ["careers"]],
    ["Jobs at Stripe", "Stripe", ["jobs"]],
    ["stripe careers india", "stripe india", ["careers"]],
    ["stripe jobs in bengaluru", "stripe in bengaluru", ["jobs"]],
    ["stripe careers jobs", "stripe", ["careers", "jobs"]],
  ] as const)("strips the company-search word from %j", (query, expected, words) => {
    expect(stripCompanySearchWord(query)).toEqual({ query: expected, words });
  });

  it.each(["stripe", "jobs", "careers", "Remote roles", "stripe roles", "software engineer", "  ", "careers at"])("leaves %j unchanged", query => {
    expect(stripCompanySearchWord(query)).toBeNull();
  });

  it.each([
    ["openings at stripe", "stripe", ["openings"]],
    ["hiring at stripe", "stripe", ["hiring"]],
    ["vacancies at stripe", "stripe", ["vacancies"]],
    ["positions at stripe", "stripe", ["positions"]],
    ["Openings at SoFi", "SoFi", ["openings"]],
  ] as const)("D-843: strips the leading company-search word from %j", (query, expected, words) => {
    expect(stripCompanySearchWord(query)).toEqual({ query: expected, words });
  });

  it.each(["openings at", "hiring at", "vacancies at", "positions at"])("D-843: leaves %j unchanged", query => {
    expect(stripCompanySearchWord(query)).toBeNull();
  });
});

describe("SEARCH-company-work-phrases (D-870): jobs for, work at and working at a company", () => {
  it.each([
    ["jobs for stripe", "stripe", ["jobs"]],
    ["Jobs for Stripe", "Stripe", ["jobs"]],
    ["work at stripe", "stripe", ["work"]],
    ["work at google", "google", ["work"]],
    ["working at stripe", "stripe", ["working"]],
    ["stripe job", "stripe", ["job"]],
    ["stripe job openings", "stripe", ["job", "openings"]],
    ["google job openings", "google", ["job", "openings"]],
    ["jobs for stripe in bengaluru", "stripe in bengaluru", ["jobs"]],
    ["work at stripe india", "stripe india", ["work"]],
  ] as const)("strips the phrase from %j", (query, expected, words) => {
    expect(stripCompanySearchWord(query)).toEqual({ query: expected, words });
  });

  it.each(["jobs for", "work at", "working at", "work", "working", "job at"])("leaves %j unchanged", query => {
    expect(stripCompanySearchWord(query)).toBeNull();
  });

  it.each([
    ["jobs for google", true],
    ["work at google", true],
    ["working at stripe", true],
    ["jobs at sofi", true],
    ["careers at stripe", true],
    ["jobs for", false],
    ["work at", false],
    ["working at", false],
    ["jobs", false],
    ["careers", false],
    ["work", false],
    ["working", false],
    ["stripe job", false],
    ["jobs in phoenix", false],
  ] as const)("hasLeadingCompanySearchPhrase(%j) is %s", (query, expected) => {
    expect(hasLeadingCompanySearchPhrase(query)).toBe(expected);
  });
});

describe("SEARCH-in-company-query (D-896): a trailing 'in <listed company>' becomes the company reader", () => {
  const listed = new Set(["stripe", "google", "sofi", "general motors"]);
  const knownPlaces = new Set(["phoenix", "google", "sofi"]);
  const aliasOnlyPlaces = new Set(["google", "sofi"]);
  const checks = () => ({
    isListedCompany: vi.fn(async (tail: string) => listed.has(tail.toLowerCase())),
    isKnownPlace: vi.fn(async (tail: string) => knownPlaces.has(tail.toLowerCase())),
    isPlaceAliasOnly: vi.fn(async (foldedTail: string) => aliasOnlyPlaces.has(foldedTail)),
  });

  it.each([
    ["jobs in stripe", "jobs at stripe"],
    ["jobs in general motors", "jobs at general motors"],
    ["jobs in google", "jobs at google"],
    ["jobs in Google", "jobs at Google"],
    ["jobs in sofi", "jobs at sofi"],
    ["engineer in stripe", "engineer at stripe"],
  ] as const)("%j rewrites to %j for the at reader", async (query, expected) => {
    const read = checks();
    await expect(inCompanyAtQuery(query, read)).resolves.toBe(expected);
    expect(read.isListedCompany).toHaveBeenCalled();
    expect(read.isListedCompany.mock.calls[0]?.[0]).toBe(query.slice(query.lastIndexOf(" in ") + 4));
  });

  it("keeps a real place for a company-word head without reading companies", async () => {
    const read = checks();
    await expect(inCompanyAtQuery("jobs in phoenix", read)).resolves.toBeNull();
    expect(read.isPlaceAliasOnly).toHaveBeenCalledWith("phoenix");
    expect(read.isListedCompany).not.toHaveBeenCalled();
  });

  it("keeps a known place for a role-only head, even when the place is only an alias (D-868)", async () => {
    const read = checks();
    await expect(inCompanyAtQuery("engineer in sofi", read)).resolves.toBeNull();
    expect(read.isKnownPlace).toHaveBeenCalledWith("sofi");
    expect(read.isPlaceAliasOnly).not.toHaveBeenCalled();
    expect(read.isListedCompany).not.toHaveBeenCalled();
  });

  it("leaves words with no company or job-title head alone", async () => {
    const read = checks();
    await expect(inCompanyAtQuery("stripe in india", read)).resolves.toBeNull();
    expect(read.isKnownPlace).not.toHaveBeenCalled();
  });

  it("leaves a tail with no listed company unchanged", async () => {
    const read = checks();
    await expect(inCompanyAtQuery("jobs in unknown", read)).resolves.toBeNull();
    expect(read.isListedCompany).toHaveBeenCalledWith("unknown");
  });

  it("leaves a job-search phrase for the D-845 word reader", async () => {
    const read = checks();
    await expect(inCompanyAtQuery("engineer in india jobs", read)).resolves.toBeNull();
    expect(read.isKnownPlace).not.toHaveBeenCalled();
    expect(read.isListedCompany).not.toHaveBeenCalled();
  });
});

describe("searchCompaniesForgiving (SEARCH-company-typos, D-498)", () => {
  const infosys = make("infosys", "Infosys Ltd");
  const infosysBpm = make("infosys-bpm", "Infosys BPM");
  const infor = make("infor", "Infor");
  const meta = make("meta", "Meta Platforms Inc");
  const beta = make("beta", "Beta");
  const neutrinos = make("go-neutrinos", "Go Neutrinos");

  it("answers a real match exactly as searchCompanies does, with no correction", () => {
    expect(searchCompaniesForgiving([beta, meta], "Meta")).toEqual({ companies: [meta] });
    expect(searchCompaniesForgiving([infosys, infosysBpm], "infos")).toEqual({ companies: [infosys, infosysBpm] });
  });

  it("corrects a clear typo to the company, which leads the answer", () => {
    expect(searchCompaniesForgiving([infosysBpm, infor, infosys], "infosis")).toEqual({ companies: [infosys, infosysBpm], correctedQuery: "Infosys Ltd", correctedSlug: "infosys" });
    // Joined words: "Acme Labs" has no listed other name, so "acmelabs" needs the correction.
    expect(searchCompaniesForgiving([make("acme-labs", "Acme Labs")], "acmelabs").correctedQuery).toBe("Acme Labs");
    // "goneutrinos" is a listed other name of Go Neutrinos, so it is a real match, not a correction.
    expect(searchCompaniesForgiving([neutrinos], "goneutrinos")).toEqual({ companies: [neutrinos] });
  });

  it("offers up to three names when no one company is clearly meant, and changes no result", () => {
    const acmd = make("acmd", "Acmd");
    const acmf = make("acmf", "Acmf");
    expect(searchCompaniesForgiving([acmd, acmf], "acme")).toEqual({ companies: [], suggestions: [{ slug: "acmd", name: "Acmd" }, { slug: "acmf", name: "Acmf" }] });
  });

  it("returns nothing extra when nothing is close, and never corrects with exact", () => {
    expect(searchCompaniesForgiving([infosys], "quantumbanana")).toEqual({ companies: [] });
    expect(searchCompaniesForgiving([infosys], "infosis", { exact: true })).toEqual({ companies: [] });
  });

  it("corrects through a listed other name", () => {
    expect(searchCompaniesForgiving([make("tcs", "TCS")], "tata consultancy servics").correctedSlug).toBe("tcs");
  });

  it("a failing typo lookup never fails the search: it answers as before, with no correction (D-499)", () => {
    const broken = ["acme labs"];
    Object.defineProperty(broken, Symbol.iterator, { value: () => { throw new Error("typo index broke"); } });
    expect(searchCompaniesForgiving([make("acme", "Acme")], "acmr labz", { aliases: { acme: broken } })).toEqual({ companies: [] });
    expect(searchCompaniesForgiving([make("acme", "Acme")], "acme labs", { aliases: { acme: broken } })).toEqual({ companies: [make("acme", "Acme")] });
  });
});

describe("mixed company-and-role queries (SEARCH-company-role-typos, D-835)", () => {
  const directory = [
    make("stripe", "Stripe"),
    make("google", "Google"),
    make("amazon", "Amazon"),
    make("microsoft", "Microsoft"),
  ];

  it("splits a mixed query into its company words and its role words as typed", () => {
    expect(mixedQueryWords("stirpe engineer")).toEqual({ companyWords: ["stirpe"], titleWords: ["engineer"] });
    expect(mixedQueryWords("stirpe software engineer")).toEqual({ companyWords: ["stirpe"], titleWords: ["software", "engineer"] });
    // D-790: the connector "at" is a separator, not a company word.
    expect(mixedQueryWords("engineer at stirpe")).toEqual({ companyWords: ["stirpe"], titleWords: ["engineer"] });
    // D-775: a skill spelling is a title word, never a company word.
    expect(mixedQueryWords("googel C++ developer")).toEqual({ companyWords: ["googel"], titleWords: ["C++", "developer"] });
  });

  it("keeps a query with no role words or no company words on its own path", () => {
    expect(mixedQueryWords("engineer")).toBeNull();
    expect(mixedQueryWords("stirpe")).toBeNull();
    expect(mixedQueryWords("  ")).toBeNull();
  });

  it("corrects the company words and keeps the typed role words", () => {
    expect(correctedMixedCompanyQuery(directory, "stirpe engineer")).toEqual({ correctedSlug: "stripe", correctedQuery: "Stripe engineer" });
    expect(correctedMixedCompanyQuery(directory, "stirpe software engineer")?.correctedQuery).toBe("Stripe software engineer");
    expect(correctedMixedCompanyQuery(directory, "googel engineer")?.correctedQuery).toBe("Google engineer");
    expect(correctedMixedCompanyQuery(directory, "amazn manager")?.correctedQuery).toBe("Amazon manager");
    expect(correctedMixedCompanyQuery(directory, "microsft manager")?.correctedQuery).toBe("Microsoft manager");
    expect(correctedMixedCompanyQuery(directory, "engineer at googel")?.correctedQuery).toBe("Google engineer");
  });

  it("does not forgive a company-position role-word typo as a company (SEARCH-role-typo-company-match)", () => {
    // A clear role-word typo ("desiner" -> "designer") never becomes a company correction such as
    // "Deliveroo ux" through the Deliveroo prefix match; the role-word correction owns that word.
    const withDeliveroo = [...directory, make("deliveroo", "Deliveroo")];
    expect(correctedMixedCompanyQuery(withDeliveroo, "ux desiner")).toBeNull();
    expect(correctedMixedCompanyQuery(withDeliveroo, "stirpe engineer")).toEqual({ correctedSlug: "stripe", correctedQuery: "Stripe engineer" });
  });

  it("leaves a query that already names a listed company, has no role words, or has no clear correction unchanged", () => {
    // The whole-query match always wins: a company the seeker already spelled is never "corrected".
    expect(correctedMixedCompanyQuery(directory, "stripe engineer")).toBeNull();
    expect(correctedMixedCompanyQuery(directory, "stripe engineeer")).toBeNull();
    // A bare company name keeps the D-498/D-773 path.
    expect(correctedMixedCompanyQuery(directory, "stirpe")).toBeNull();
    expect(correctedMixedCompanyQuery(directory, "xyzzy engineer")).toBeNull();
    expect(correctedMixedCompanyQuery(directory, "stirpe engineer", { exact: true })).toBeNull();
  });
});

describe("role-word typos (SEARCH-role-typos)", () => {
  const directory = [
    make("stripe", "Stripe"),
    make("google", "Google"),
    make("software", "Software"),
  ];

  it("corrects a clearly misspelled role word and keeps the other words", () => {
    expect(correctedRoleQuery(directory, "sofware engineer")).toBe("software engineer");
    expect(correctedRoleQuery(directory, "software enginer")).toBe("software engineer");
    expect(correctedRoleQuery(directory, "enginer")).toBe("engineer");
    expect(correctedRoleQuery(directory, "product manger")).toBe("product manager");
    expect(correctedRoleQuery(directory, "develper")).toBe("developer");
    expect(correctedRoleQuery(directory, "recruter")).toBe("recruiter");
    expect(correctedRoleQuery(directory, "stirpe enginer")).toBe("stirpe engineer");
  });

  it("leaves a query that already names a listed company, has no role word, or is exact unchanged", () => {
    expect(correctedRoleQuery(directory, "stripe")).toBeNull();
    expect(correctedRoleQuery(directory, "stripe engineer")).toBeNull();
    expect(correctedRoleQuery(directory, "software")).toBeNull();
    expect(correctedRoleQuery(directory, "london engineer")).toBeNull();
    expect(correctedRoleQuery(directory, "engineer")).toBeNull();
    expect(correctedRoleQuery(directory, "xyzzy engineer")).toBeNull();
    expect(correctedRoleQuery(directory, "sofware engineer", { exact: true })).toBeNull();
  });
});

describe("SEARCH-company-alias-abbreviations (owner, 21 Dec 2026)", () => {
  const directory = [
    { slug: "jpmorgan-chase", name: "JPMorgan Chase" },
    { slug: "goldman-sachs", name: "Goldman Sachs" },
    { slug: "bank-of-america", name: "Bank of America" },
    { slug: "morgan-stanley", name: "Morgan Stanley" },
    { slug: "dell-technologies", name: "Dell Technologies" },
    { slug: "gymshark", name: "Gymshark" },
    { slug: "persistent-systems", name: "Persistent Systems" },
    { slug: "tcs", name: "TCS" },
  ];

  it("resolves the US bank shorthand people actually type", () => {
    expect(searchCompanies(directory, "JPMC").map(c => c.slug)).toEqual(["jpmorgan-chase"]);
    expect(searchCompanies(directory, "BofA").map(c => c.slug)).toEqual(["bank-of-america"]);
    expect(searchCompanies(directory, "GS").map(c => c.slug)).toEqual(["goldman-sachs"]);
    expect(searchCompanies(directory, "MS").map(c => c.slug)).toEqual(["morgan-stanley"]);
  });

  it("never returns Dell for L&T: a two-letter shorthand matches only where a word starts", () => {
    // "L&T" normalises to "l t" and used to match inside "delL Technologies" - the wrong company, confidently.
    expect(searchCompanies(directory, "L&T")).toEqual([]);
    // The same rule stops a short query matching mid-word anywhere.
    expect(searchCompanies(directory, "GS")).not.toContainEqual(expect.objectContaining({ slug: "gymshark" }));
    expect(searchCompanies(directory, "MS")).not.toContainEqual(expect.objectContaining({ slug: "persistent-systems" }));
  });

  it("says when an alias resolved the query, and says nothing when the name itself matched", () => {
    expect(aliasResolution(searchCompanies(directory, "JPMC"), "JPMC")).toEqual({ query: "JPMC", slug: "jpmorgan-chase", name: "JPMorgan Chase" });
    expect(aliasResolution(searchCompanies(directory, "jpmorgan"), "jpmorgan")).toBeNull();
    expect(aliasResolution([], "JPMC")).toBeNull();
  });
});
