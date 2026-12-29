import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  adminCompanyCreateSchema,
  adminCompanyUpdateSchema,
  companyDetailResponseSchema,
  companyDirectoryResponseSchema,
  companyDomainSchema,
  companyIdentityOf,
  companySearchResponseSchema,
  adminCompanySchema,
  companySlugSchema,
  deriveCompanyInitials,
  deriveCompanySlug,
  publicCompanySchema,
  type PublicCompany,
} from "../shared/companies";
import { LAUNCH_COMPANY_SEED, type CompanySeed } from "../shared/companyDirectorySeed";
import { isCorporateEmailDomain } from "../shared/const";

const migration = readFileSync(join(__dirname, "..", "drizzle", "deploy", "0076_company_directory.sql"), "utf8");
const renameMigration = readFileSync(join(__dirname, "..", "drizzle", "deploy", "0097_brand_rename_skipwait_me.sql"), "utf8");
// 0076 inserted the operator row under the old brand; 0097 renames it to the seed name.
// 0098 rebrands go-neutrinos the same way (name, initials, primary domain).
const insertedName = (seed: CompanySeed) => (seed.slug === "skipwait" ? "SkipWait" : seed.slug === "go-neutrinos" ? "Go Neutrinos" : seed.name);
const insertedInitials = (seed: CompanySeed) => (seed.slug === "go-neutrinos" ? "GN" : seed.initials);
const insertedDomain = (seed: CompanySeed) => (seed.slug === "go-neutrinos" ? "goneutrinos.com" : seed.domains[0]!);
const neutrinosMigration = readFileSync(join(__dirname, "..", "drizzle", "deploy", "0098_neutrinos_rebrand.sql"), "utf8");
const sqlText = (value: string) => `'${value.replace(/'/g, "''")}'`;
const toPublic = (seed: CompanySeed, openToReferrals = false): PublicCompany => ({ slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals });

describe("company directory seed", () => {
  it("is the five launch companies in kit order", () => {
    expect(LAUNCH_COMPANY_SEED.map(company => company.name)).toEqual(["skipwait.me", "Wipro", "Neutrinos", "TCS", "Merkle"]);
    expect(LAUNCH_COMPANY_SEED.map(company => company.domains[0])).toEqual(["skipwait.me", "wipro.com", "neutrinos.com", "tcs.com", "merkle.com"]);
    const orders = LAUNCH_COMPANY_SEED.map(company => company.sortOrder);
    expect([...orders].sort((a, b) => a - b)).toEqual(orders);
    expect(new Set(LAUNCH_COMPANY_SEED.map(company => company.slug)).size).toBe(LAUNCH_COMPANY_SEED.length);
    expect(new Set(LAUNCH_COMPANY_SEED.flatMap(company => company.domains)).size).toBe(LAUNCH_COMPANY_SEED.flatMap(company => company.domains).length);
  });

  it("every seed row is a valid public directory entry", () => {
    for (const seed of LAUNCH_COMPANY_SEED) expect(publicCompanySchema.parse(toPublic(seed))).toEqual(toPublic(seed));
  });

  it("the deploy migration inserts exactly the seed rows and primary domains", () => {
    for (const [index, seed] of LAUNCH_COMPANY_SEED.entries()) {
      const values = [sqlText(seed.slug), sqlText(insertedName(seed)), sqlText(insertedInitials(seed)), sqlText(seed.industry), sqlText(seed.location), sqlText(JSON.stringify(seed.functions)), sqlText(seed.blurb)];
      const row = index === 0
        ? `SELECT ${values[0]} AS slug, ${values[1]} AS name, ${values[2]} AS initials, ${values[3]} AS industry, ${values[4]} AS location, ${values[5]} AS functions, ${values[6]} AS blurb, ${seed.sortOrder} AS sortOrder`
        : `UNION ALL SELECT ${values.join(", ")}, ${seed.sortOrder}`;
      expect(migration).toContain(row);
      const domain = index === 0 ? `SELECT ${sqlText(seed.slug)} AS slug, ${sqlText(insertedDomain(seed))} AS domain` : `UNION ALL SELECT ${sqlText(seed.slug)}, ${sqlText(insertedDomain(seed))}`;
      expect(migration).toContain(domain);
    }
    expect(migration.match(/UNION ALL SELECT/g)).toHaveLength((LAUNCH_COMPANY_SEED.length - 1) * 2);
    expect(migration).toContain("SET NAMES utf8mb4;");
    expect(neutrinosMigration).toContain("SET `name` = 'Neutrinos', `initials` = 'N' WHERE `slug` = 'go-neutrinos' AND `name` = 'Go Neutrinos'");
    expect(neutrinosMigration).toContain("'neutrinos.com'");
    expect(LAUNCH_COMPANY_SEED.find(company => company.slug === "go-neutrinos")!.domains).toEqual(["neutrinos.com", "goneutrinos.com"]);
    expect(renameMigration).toContain("UPDATE `companies` SET `name` = 'skipwait.me' WHERE `slug` = 'skipwait'");
    expect(migration).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM `companies` c WHERE c\.slug = v\.slug\)/);
    expect(migration).toMatch(/WHERE NOT EXISTS \(SELECT 1 FROM `companyDomains` d WHERE d\.domain = v\.domain\)/);
  });
});

describe("company directory contract", () => {
  const entry = toPublic(LAUNCH_COMPANY_SEED[1]!, true);

  it("accepts a directory without openToReferrals or openCount (D-174 public-payload; optional for one release)", () => {
    const { openToReferrals: _open, ...bare } = entry;
    const companies = [bare, { ...bare, slug: "tcs", name: "TCS" }];
    expect(companyDirectoryResponseSchema.parse({ companies })).toEqual({ companies });
    expect(companyDirectoryResponseSchema.safeParse({ companies: [] }).success).toBe(true);
    // Expand-then-contract: an older payload that still carries the keys parses, and the count is no longer tied to them.
    expect(companyDirectoryResponseSchema.safeParse({ companies: [entry, toPublic(LAUNCH_COMPANY_SEED[0]!, false)], openCount: 1 }).success).toBe(true);
    expect(companyDirectoryResponseSchema.safeParse({ companies: [entry], openCount: -1 }).success).toBe(false);
    expect(companyDetailResponseSchema.parse({ company: entry }).company.slug).toBe("wipro");
    expect(companyDetailResponseSchema.parse({ company: bare }).company).toEqual(bare);
  });

  it.each(["present", "none"] as const)("a detail payload carries referrerPresence %s and nothing else about referrers", presence => {
    const { openToReferrals: _open, ...bare } = entry;
    const parsed = companyDetailResponseSchema.parse({ company: { ...bare, referrerPresence: presence, referrerCount: 3, referrerNames: ["A"] } });
    expect(parsed.company.referrerPresence).toBe(presence);
    expect(Object.keys(parsed.company).sort()).toEqual(["blurb", "domains", "functions", "industry", "initials", "location", "name", "referrerPresence", "slug"]);
  });

  it.each([["yes"], [true], [1], ["available"], ["unknown"], [null]])("rejects referrerPresence %j", value => {
    expect(publicCompanySchema.safeParse({ ...entry, referrerPresence: value }).success).toBe(false);
  });

  it("search results reject a company carrying openToReferrals or referrerPresence", () => {
    const { openToReferrals: _open, ...bare } = entry;
    expect(companySearchResponseSchema.safeParse({ companies: [bare] }).success).toBe(true);
    expect(companySearchResponseSchema.safeParse({ companies: [{ ...bare, openToReferrals: true }] }).success).toBe(false);
    expect(companySearchResponseSchema.safeParse({ companies: [{ ...bare, referrerPresence: "present" }] }).success).toBe(false);
  });

  it("the admin view still requires availability", () => {
    const { openToReferrals: _open, ...bare } = entry;
    const admin = { ...bare, id: 2, status: "listed", sortOrder: 20, primaryDomain: "wipro.com", updatedAt: "2026-10-01T00:00:00.000Z" };
    expect(adminCompanySchema.safeParse(admin).success).toBe(false);
    expect(adminCompanySchema.parse({ ...admin, openToReferrals: false }).openToReferrals).toBe(false);
  });

  it("strips fields a public reader must never see", () => {
    const parsed = publicCompanySchema.parse({ ...entry, referrerCount: 4, referrerIds: [7], id: 2 });
    expect(Object.keys(parsed).sort()).toEqual(["blurb", "domains", "functions", "industry", "initials", "location", "name", "openToReferrals", "slug"]);
  });

  it.each([
    ["uppercase slug", { slug: "Wipro" }],
    ["slug longer than 48", { slug: "a".repeat(49) }],
    ["initials longer than 4", { initials: "ABCDE" }],
    ["duplicate functions", { functions: ["Data", "data"] }],
    ["no domains", { domains: [] }],
    ["a personal-mail domain", { domains: ["gmail.com"] }],
    ["a domain without a TLD", { domains: ["localhost"] }],
    ["a non-boolean availability", { openToReferrals: "yes" }],
  ])("rejects %s", (_label, patch) => {
    expect(publicCompanySchema.safeParse({ ...entry, ...patch }).success).toBe(false);
  });

  it("keeps undisclosed discovery metadata empty instead of inventing company facts", () => {
    const discovered = { ...entry, industry: "", location: "", functions: [], blurb: "" };
    expect(publicCompanySchema.parse(discovered)).toEqual(discovered);
    expect(adminCompanyCreateSchema.safeParse({ name: entry.name, primaryDomain: entry.domains[0], industry: "", location: "", functions: [], blurb: "" }).success).toBe(false);
  });

  it("reads an official dual-use company domain without authorizing that host for work-email verification", () => {
    // Owner, 21 Dec 2026: the company question and the work-email question are separate lists. zoho.com is a
    // company's own site and a mailbox provider at the same time, so the company schemas accept it while the
    // work-email rule still refuses it. The old assertions here pinned zoho.com as unusable for a company, which
    // was the per-company exception the owner removed.
    expect(publicCompanySchema.parse({ ...entry, domains: ["zoho.com"] }).domains).toEqual(["zoho.com"]);
    expect(companyDomainSchema.safeParse("zoho.com").success).toBe(true);
    expect(adminCompanyCreateSchema.safeParse({ name: "Zoho", industry: "Software", location: "Global", functions: ["Engineering"], blurb: "Software company", primaryDomain: "zoho.com" }).success).toBe(true);
    expect(isCorporateEmailDomain("zoho.com")).toBe(false);
  });

  it("normalizes domains to lowercase and validates slugs", () => {
    expect(companyDomainSchema.parse("  Careers.Wipro.COM ")).toBe("careers.wipro.com");
    expect(companyDomainSchema.safeParse("https://wipro.com").success).toBe(false);
    expect(companySlugSchema.safeParse("go-neutrinos").success).toBe(true);
    expect(companySlugSchema.safeParse("go neutrinos").success).toBe(false);
  });

  it("admin create is strict and requires the descriptors and a primary domain", () => {
    const valid = { name: "Acme", industry: "Retail", location: "Global", functions: ["Engineering"], blurb: "Build retail tools.", primaryDomain: "acme.com" };
    expect(adminCompanyCreateSchema.parse(valid)).toEqual(valid);
    expect(adminCompanyCreateSchema.safeParse({ ...valid, openToReferrals: true }).success).toBe(false);
    expect(adminCompanyCreateSchema.safeParse({ ...valid, primaryDomain: "outlook.com" }).success).toBe(false);
    const { blurb: _blurb, ...missing } = valid;
    expect(adminCompanyCreateSchema.safeParse(missing).success).toBe(false);
    expect(adminCompanyCreateSchema.safeParse({ ...valid, status: "deleted" }).success).toBe(false);
  });

  it("admin update needs at least one known field", () => {
    expect(adminCompanyUpdateSchema.safeParse({}).success).toBe(false);
    expect(adminCompanyUpdateSchema.safeParse({ status: "hidden" }).success).toBe(true);
    expect(adminCompanyUpdateSchema.safeParse({ slug: "renamed" }).success).toBe(false);
    expect(adminCompanyUpdateSchema.safeParse({ addDomains: ["wipro.co.in"], removeDomains: ["wipro.in"] }).success).toBe(true);
  });

  it("a pathological name cannot make the slug regexes do polynomial work (CodeQL js/polynomial-redos)", () => {
    // The real failure mode, not a theoretical one: a name that is a long run of separators. Before the input was
    // bounded this took long enough to pin a request thread; now the worst case is a 256-character scan.
    const startedAt = Date.now();
    expect(deriveCompanySlug("-".repeat(5_000))).toBe("");
    expect(deriveCompanySlug("_".repeat(5_000))).toBe("");
    expect(deriveCompanySlug(" -".repeat(4_000))).toBe("");
    expect(deriveCompanySlug(`${"-".repeat(3_000)}Acme Corp`)).toBe("acme-corp");
    expect(deriveCompanySlug(`Acme Corp${"-".repeat(3_000)}`)).toBe("acme-corp");
    expect(deriveCompanySlug("a".repeat(5_000))).toBe("a".repeat(48));
    expect(Date.now() - startedAt).toBeLessThan(1_000);
  });

  it("derives slugs and initials for admin-created companies", () => {
    expect(deriveCompanySlug("Go Neutrinos")).toBe("go-neutrinos");
    expect(deriveCompanySlug("  Tata Consultancy Services (TCS) ")).toBe("tata-consultancy-services-tcs");
    expect(deriveCompanySlug("!!!")).toBe("");
    expect(deriveCompanyInitials("Go Neutrinos")).toBe("GN");
    expect(deriveCompanyInitials("Merkle")).toBe("M");
    expect(deriveCompanyInitials("   ")).toBe("?");
  });

  it("resolves a row's display identity from server fields, falling back to the domain", () => {
    expect(companyIdentityOf({ companyDomain: "goneutrinos.com", companyName: "Go Neutrinos", companyInitials: "GN" })).toEqual({ name: "Go Neutrinos", mark: "GN" });
    expect(companyIdentityOf({ companyDomain: "acme.io", companyName: null, companyInitials: null })).toEqual({ name: "acme.io", mark: "A" });
    expect(companyIdentityOf({ companyDomain: "acme.io" })).toEqual({ name: "acme.io", mark: "A" });
    expect(companyIdentityOf({ companyDomain: "", companyName: " " })).toEqual({ name: "", mark: "?" });
  });
});
