import { DrizzleQueryError, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, companyDomains, profiles, users } from "../drizzle/schema";
import { unmatchedWorkDomainsResponseSchema } from "../shared/companies";
import { getDb } from "./db";
import { CompanyConflictError, createCompany, loadUnmatchedWorkDomainReport, planDomainChanges, planUnmatchedWorkDomainReport, updateCompany } from "./companyDirectoryAdmin";

vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return { ...actual, getDb: vi.fn() };
});

/** The shape drizzle 0.45 throws: the mysql2 error sits on `.cause`, not on top. */
function wrappedDuplicate(table: string): DrizzleQueryError {
  const driver = Object.assign(new Error(`Duplicate entry for ${table}`), { code: "ER_DUP_ENTRY", errno: 1062, sqlState: "23000" });
  return new DrizzleQueryError(`insert into \`${table}\``, [], driver);
}

const createInput = {
  name: "Acme Corporation",
  industry: "Technology",
  location: "Global",
  functions: ["Engineering"],
  blurb: "Acme builds things.",
  primaryDomain: "acme.com",
};

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe("company directory admin duplicate fidelity (FND-3)", () => {
  it("answers a create that races another writer with its intended conflict when the driver error is wrapped", async () => {
    vi.mocked(getDb).mockResolvedValue({ transaction: async () => { throw wrappedDuplicate("companyDomains"); } } as never);
    await expect(createCompany(createInput)).rejects.toBeInstanceOf(CompanyConflictError);
  });

  it("answers an update that races another writer with its intended conflict when the driver error is wrapped", async () => {
    vi.mocked(getDb).mockResolvedValue({ transaction: async () => { throw wrappedDuplicate("companyDomains"); } } as never);
    await expect(updateCompany(1, { addDomains: ["acme.com"] })).rejects.toBeInstanceOf(CompanyConflictError);
  });
});

const verifiedAt = new Date("2026-10-01T00:00:00.000Z");
const referrer = (domain: string | null, date: Date | null = verifiedAt) => ({ domain, verifiedAt: date });
const owned = (domain: string, companyId = 1, isPrimary = true, status: "listed" | "hidden" = "listed") => ({ domain, companyId, isPrimary, status, name: companyId === 1 ? "Acme" : "Acme Labs" });
const suggestion = { id: 1, name: "Acme", primaryDomain: "acme.com", matchedDomain: "acme.com" };
const clockMs = Date.parse("2026-10-20T00:00:00Z");

describe("unmatched work-domain contract", () => {
  const domain = { domain: "alumni.acme.com", verifiedReferrers: 2, firstVerifiedAt: verifiedAt.toISOString() };

  it("accepts the legacy aggregate and the explicit hint/count without inventing absent counts", () => {
    expect(unmatchedWorkDomainsResponseSchema.parse({ domains: [domain] })).toEqual({ domains: [domain] });
    const report = { domains: [{ ...domain, suggestedCompany: suggestion }], secondaryDomainReferrers: 0 };
    expect(unmatchedWorkDomainsResponseSchema.parse(report)).toEqual(report);
  });

  it.each([
    { domains: [domain], secondaryDomainReferrers: -1 },
    { domains: [domain], secondaryDomainReferrers: 1.5 },
    { domains: [domain], secondaryDomainReferrers: "2" },
    { domains: [{ ...domain, verifiedReferrers: 0 }] },
    { domains: [{ ...domain, firstVerifiedAt: "yesterday" }] },
    { domains: [{ ...domain, emails: ["private@alumni.acme.com"] }] },
    { domains: [{ ...domain, suggestedCompany: { ...suggestion, id: 0 } }] },
    { domains: [{ ...domain, suggestedCompany: { ...suggestion, ownerEmail: "private@acme.com" } }] },
    { domains: [{ ...domain, domain: "unrelated.example", suggestedCompany: suggestion }] },
    { domains: [], referrerIds: [1] },
  ])("refuses malformed counts, unrelated suggestions and private fields (%j)", report => {
    expect(unmatchedWorkDomainsResponseSchema.safeParse(report).success).toBe(false);
  });
});

describe("admin-only unmatched-domain suggestions and historical scope", () => {
  beforeEach(() => { vi.stubEnv("REVERIFY_ENFORCE", "true"); });
  it("keeps unmatched subdomains unowned while suggesting the listed company with counts only", () => {
    const report = planUnmatchedWorkDomainReport([
      referrer(" Alumni.Acme.COM "), referrer("alumni.acme.com", new Date("2026-10-02T00:00:00.000Z")), referrer("other.example"),
    ], [owned("acme.com")], { nowMs: clockMs });
    expect(report).toEqual({ domains: [
      { domain: "alumni.acme.com", verifiedReferrers: 2, firstVerifiedAt: verifiedAt.toISOString(), suggestedCompany: suggestion },
      { domain: "other.example", verifiedReferrers: 1, firstVerifiedAt: verifiedAt.toISOString(), suggestedCompany: null },
    ], secondaryDomainReferrers: 0 });
    expect(unmatchedWorkDomainsResponseSchema.parse(report)).toEqual(report);
  });

  it("uses the longest exact owned suffix, including explicitly owned secondary domains", () => {
    const report = planUnmatchedWorkDomainReport([referrer("staff.labs.acme.com"), referrer("staff.acme.co.in")], [
      owned("acme.com"), owned("acme.co.in", 1, false), owned("labs.acme.com", 2),
    ], { nowMs: clockMs });
    expect(report.domains.find(row => row.domain === "staff.labs.acme.com")?.suggestedCompany).toEqual({ id: 2, name: "Acme Labs", primaryDomain: "labs.acme.com", matchedDomain: "labs.acme.com" });
    expect(report.domains.find(row => row.domain === "staff.acme.co.in")?.suggestedCompany).toEqual({ ...suggestion, matchedDomain: "acme.co.in" });
  });

  it("does not guess a root domain, cross a label boundary or suggest hidden owners", () => {
    const report = planUnmatchedWorkDomainReport([
      referrer("notacme.com"), referrer("acme.com.attacker.example"), referrer("acme.net"), referrer("acme.com"), referrer("staff.secret.example"),
    ], [owned("careers.acme.com"), owned("secret.example", 2, true, "hidden")], { nowMs: clockMs });
    expect(report.domains).toHaveLength(5);
    expect(report.domains.every(row => row.suggestedCompany === null)).toBe(true);
  });

  it("withholds an ambiguous longest suffix instead of falling back to a broader owner", () => {
    const report = planUnmatchedWorkDomainReport([referrer("staff.labs.acme.com")], [
      owned("acme.com"), owned("labs.acme.com", 1, false), owned("labs.acme.com", 2),
    ], { nowMs: clockMs });
    expect(report.domains[0]?.suggestedCompany).toBeNull();
  });

  it("counts only verified referrer profiles on explicitly owned non-primary domains of listed companies", () => {
    const report = planUnmatchedWorkDomainReport([
      referrer("acme.com"), referrer("ACME.CO.IN"), referrer("acme.co.in"), referrer("acme.co.in", null),
      referrer("hidden.example"), referrer("staff.acme.co.in"), referrer("unmapped.example"), referrer(null),
    ], [owned("acme.com"), owned("acme.co.in", 1, false), owned("hidden.example", 2, false, "hidden")], { nowMs: clockMs });
    expect(report.secondaryDomainReferrers).toBe(2);
    expect(report.domains.map(row => row.domain)).toEqual(["staff.acme.co.in", "unmapped.example"]);
    expect(Object.keys(report).sort()).toEqual(["domains", "secondaryDomainReferrers"]);
  });

  it("retries attachment as an unchanged unique domain addition", () => {
    expect(planDomainChanges([{ domain: "acme.com", isPrimary: true }], ["staff.acme.com"], [])).toEqual({ insert: ["staff.acme.com"], delete: [] });
    expect(planDomainChanges([{ domain: "acme.com", isPrimary: true }, { domain: "staff.acme.com", isPrimary: false }], ["staff.acme.com"], [])).toEqual({ insert: [], delete: [] });
  });

  it("loads the report with the page's verified-referrer rule and joins the suspension flags", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const now = new Date("2026-12-28T12:00:00.000Z");
    const day = 24 * 60 * 60 * 1000;
    const ago = (days: number) => new Date(now.getTime() - days * day);
    const rows = [
      { domain: "stale.example", verifiedAt: ago(40), bouncedAt: null, userSuspended: false, personSuspended: false },
      { domain: "bounced.example", verifiedAt: ago(2), bouncedAt: ago(1), userSuspended: false, personSuspended: false },
      { domain: "suspended.example", verifiedAt: ago(2), bouncedAt: null, userSuspended: true, personSuspended: false },
      { domain: "person-suspended.example", verifiedAt: ago(2), bouncedAt: null, userSuspended: false, personSuspended: true },
      { domain: "reviewer.skipwait.me", verifiedAt: ago(2), bouncedAt: null, userSuspended: false, personSuspended: false },
      { domain: "fresh.example", verifiedAt: ago(8), bouncedAt: null, userSuspended: false, personSuspended: false },
      { domain: "fresh.example", verifiedAt: ago(2), bouncedAt: null, userSuspended: false, personSuspended: false },
      { domain: "acme.co.in", verifiedAt: ago(2), bouncedAt: null, userSuspended: false, personSuspended: false },
      { domain: "acme.co.in", verifiedAt: ago(40), bouncedAt: null, userSuspended: false, personSuspended: false },
    ];
    const filters: SQL[] = [];
    const joins: unknown[] = [];
    const from = vi.fn((table: typeof profiles | typeof companyDomains) => {
      if (table === profiles) {
        return {
          innerJoin: (joined: unknown) => {
            joins.push(joined);
            return { leftJoin: (person: unknown) => { joins.push(person); return { where: async (predicate: SQL) => { filters.push(predicate); return rows; } }; } };
          },
        };
      }
      return { innerJoin: async () => [owned("acme.com"), owned("acme.co.in", 1, false)] };
    });
    const select = vi.fn(() => ({ from }));
    vi.mocked(getDb).mockResolvedValue({ select } as never);
    const report = await loadUnmatchedWorkDomainReport(now);
    expect(report.domains.map(row => row.domain)).toEqual(["fresh.example"]);
    expect(report.domains[0]).toMatchObject({ verifiedReferrers: 2, firstVerifiedAt: ago(8).toISOString(), suggestedCompany: null });
    expect(report.secondaryDomainReferrers).toBe(1);
    expect(select).toHaveBeenCalledTimes(2);
    expect(from.mock.calls.map(([table]) => table)).toEqual([profiles, companyDomains]);
    expect(joins).toEqual([users, canonicalPeople]);
    expect(filters.map(predicate => new MySqlDialect().sqlToQuery(predicate))).toEqual([expect.objectContaining({
      sql: expect.stringMatching(/`profiles`\.`accountType` = \? and `profiles`\.`workEmailVerifiedAt` is not null/), params: ["referrer"],
    })]);
  });
});

describe("unmatched work-domain verified-referrer freshness and scope (D-5100)", () => {
  const nowMs = Date.parse("2026-12-28T12:00:00Z");
  const day = 24 * 60 * 60 * 1000;
  const ago = (days: number) => new Date(nowMs - days * day);
  const row = (domain: string | null, patch: { verifiedAt?: Date | null; bouncedAt?: Date | null; userSuspended?: boolean; personSuspended?: boolean; paused?: boolean } = {}) => ({
    domain, verifiedAt: patch.verifiedAt === undefined ? ago(2) : patch.verifiedAt, bouncedAt: patch.bouncedAt ?? null,
    userSuspended: patch.userSuspended ?? false, personSuspended: patch.personSuspended ?? false, paused: patch.paused ?? false,
  });
  const operator = ["skipwait.me", "reviewer.skipwait.me"];

  it("excludes stale, bounced, suspended user/person and operator-domain profiles and keeps fresh external referrers", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const report = planUnmatchedWorkDomainReport([
      row("stale.example", { verifiedAt: ago(40) }),
      row("bounced.example", { bouncedAt: ago(1) }),
      row("suspended.example", { userSuspended: true }),
      row("person-suspended.example", { personSuspended: true }),
      row("reviewer.skipwait.me"),
      row("skipwait.me"),
      row("fresh.example", { verifiedAt: ago(8) }),
      row("fresh.example"),
      row("paused.example", { paused: true }),
      row("acme.co.in", { verifiedAt: ago(5) }),
      row("ACME.CO.IN"),
      row("acme.co.in", { verifiedAt: ago(40) }),
    ], [owned("acme.com"), owned("acme.co.in", 1, false)], { nowMs, operatorDomains: operator });
    expect(report.domains.map(item => item.domain)).toEqual(["fresh.example", "paused.example"]);
    expect(report.domains[0]).toMatchObject({ verifiedReferrers: 2, firstVerifiedAt: ago(8).toISOString(), suggestedCompany: null });
    expect(report.domains[1]).toMatchObject({ verifiedReferrers: 1, suggestedCompany: null });
    expect(report.secondaryDomainReferrers).toBe(2);
  });

  it("keeps a fresh paused or at-capacity referrer counted as verified", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const report = planUnmatchedWorkDomainReport([row("paused.example", { paused: true })], [], { nowMs, operatorDomains: operator });
    expect(report.domains).toEqual([{ domain: "paused.example", verifiedReferrers: 1, firstVerifiedAt: ago(2).toISOString(), suggestedCompany: null }]);
  });

  it("counts every verified external referrer while REVERIFY_ENFORCE is off", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "");
    const report = planUnmatchedWorkDomainReport([row("stale.example", { verifiedAt: ago(40) })], [], { nowMs, operatorDomains: operator });
    expect(report.domains.map(item => item.domain)).toEqual(["stale.example"]);
  });
});
