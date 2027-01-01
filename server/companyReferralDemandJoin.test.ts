// KEYWORD-demand-join-email (D-1700000): the demand reader and its pure selection rules.
// Pure selector tests plus real Drizzle queries over server/inMemoryDrizzle.testkit.ts; no network or database.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canonicalPeople, companies, companyDomains, operationalActivityLogs, profiles, users,
} from "../drizzle/schema";
import { companyReferralDemandJoinedLine, companyReferralDemandMessage } from "../shared/companyReferralDemand";
import { COMPANY_REFERRAL_DEMAND_ACTION, COMPANY_REFERRAL_DEMAND_RESOURCE } from "./companyReferralDemandRoutes";
import {
  COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION, readCompanyReferralDemandJoinNotices,
  selectCompanyReferralDemandJoinNotices, type CompanyReferralDemandJoinEmployee,
} from "./companyReferralDemandJoin";
import { createInMemoryDrizzle, type Row, type Seed } from "./inMemoryDrizzle.testkit";

const VERIFIED_AT = new Date("2026-12-10T12:00:00.000Z");
const NOW = Date.parse("2026-12-17T10:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const OPERATOR = ["skipwait.me", "reviewer.skipwait.me"] as const;

const employee = (domain: string, extra: Partial<CompanyReferralDemandJoinEmployee> = {}): CompanyReferralDemandJoinEmployee => ({
  workEmailDomain: domain, workEmailVerifiedAt: VERIFIED_AT, workEmailBouncedAt: null, userSuspended: false, personSuspended: false,
  reviewReason: null, accountEmail: `ref@${domain}`, ...extra,
});

describe("company referral demand join: the shared sentences", () => {
  it("promises only what a wish can be told and pins both sentences", () => {
    expect(companyReferralDemandMessage("Acme")).toBe("Saved. We will email you when a verified Acme employee joins SkipWait.");
    expect(companyReferralDemandMessage("Acme")).not.toMatch(/your request/i);
    expect(companyReferralDemandJoinedLine("Acme")).toBe("A verified Acme employee has joined SkipWait, so referral requests there can now reach a verified employee.");
  });
});

describe("selectCompanyReferralDemandJoinNotices (pure)", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  const base = {
    demands: [{ userId: 40, companySlug: "newco", companyName: "NewCo" }],
    companies: [{ slug: "newco", name: "NewCo", domains: ["newco.example", "newco-alt.example"] }],
    users: [{ id: 40, email: "wisher@example.test" }],
    employees: [employee("newco.example")],
    operatorDomains: OPERATOR,
    nowMs: NOW,
  };

  it("returns one notice per person and company once a verified employee exists", () => {
    expect(selectCompanyReferralDemandJoinNotices(base)).toEqual([{ userId: 40, companySlug: "newco", companyName: "NewCo" }]);
  });

  it("uses the directory name, then the saved name, then the slug", () => {
    expect(selectCompanyReferralDemandJoinNotices({ ...base, companies: [{ slug: "newco", name: "", domains: ["newco.example"] }] })[0].companyName).toBe("NewCo");
    expect(selectCompanyReferralDemandJoinNotices({ ...base, demands: [{ userId: 40, companySlug: "newco", companyName: null }], companies: [{ slug: "newco", name: "", domains: ["newco.example"] }] })[0].companyName).toBe("Newco");
  });

  it("sends nothing while no verified employee is eligible at the company", () => {
    expect(selectCompanyReferralDemandJoinNotices({ ...base, employees: [] })).toEqual([]);
    expect(selectCompanyReferralDemandJoinNotices({ ...base, employees: [employee("newco.example", { workEmailVerifiedAt: null })] })).toEqual([]);
    expect(selectCompanyReferralDemandJoinNotices({ ...base, employees: [employee("newco.example", { userSuspended: true })] })).toEqual([]);
    expect(selectCompanyReferralDemandJoinNotices({ ...base, employees: [employee("newco.example", { personSuspended: true })] })).toEqual([]);
    expect(selectCompanyReferralDemandJoinNotices({ ...base, employees: [employee("newco.example", { reviewReason: "identity_review" })] })).toEqual([]);
    expect(selectCompanyReferralDemandJoinNotices({ ...base, employees: [employee("newco.example", { accountEmail: "referrer@reviewer.skipwait.me" })] })).toEqual([]);
    expect(selectCompanyReferralDemandJoinNotices({ ...base, employees: [employee("other.example")] })).toEqual([]);
  });

  it("excludes sandbox actors, operator-domain companies, unknown companies and already-notified pairs", () => {
    expect(selectCompanyReferralDemandJoinNotices({ ...base, users: [{ id: 40, email: "seeker@reviewer.skipwait.me" }] })).toEqual([]);
    expect(selectCompanyReferralDemandJoinNotices({ ...base, companies: [{ slug: "newco", name: "NewCo", domains: ["reviewer.skipwait.me", "skipwait.me"] }], employees: [employee("reviewer.skipwait.me"), employee("skipwait.me")] })).toEqual([]);
    expect(selectCompanyReferralDemandJoinNotices({ ...base, companies: [] })).toEqual([]);
    expect(selectCompanyReferralDemandJoinNotices({ ...base, notified: [{ userId: 40, companySlug: "newco" }] })).toEqual([]);
  });

  it("deduplicates and returns notices in a stable order", () => {
    const notices = selectCompanyReferralDemandJoinNotices({
      ...base,
      demands: [
        { userId: 41, companySlug: "newco", companyName: "NewCo" },
        { userId: 40, companySlug: "newco", companyName: "NewCo" },
        { userId: 40, companySlug: "newco", companyName: "NewCo" },
      ],
      users: [{ id: 40, email: "wisher@example.test" }, { id: 41, email: "second@example.test" }],
    });
    expect(notices).toEqual([
      { userId: 40, companySlug: "newco", companyName: "NewCo" },
      { userId: 41, companySlug: "newco", companyName: "NewCo" },
    ]);
  });

  it("excludes stale and bounced employees while REVERIFY_ENFORCE=true (D-494, D-90000000)", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const stale = new Date(NOW - 45 * DAY_MS);
    const bounced = new Date("2026-12-15T00:00:00.000Z");
    expect(selectCompanyReferralDemandJoinNotices({ ...base, employees: [employee("newco.example", { workEmailVerifiedAt: stale })] })).toEqual([]);
    expect(selectCompanyReferralDemandJoinNotices({ ...base, employees: [employee("newco.example", { workEmailBouncedAt: bounced })] })).toEqual([]);
    // Control: a fresh referrer (verified 7 days ago, no bounce) still produces the notice under the enforced rule.
    expect(selectCompanyReferralDemandJoinNotices(base)).toEqual([{ userId: 40, companySlug: "newco", companyName: "NewCo" }]);
  });

  it("keeps counting a stale referrer while REVERIFY_ENFORCE is off (dry-run unchanged)", () => {
    vi.stubEnv("REVERIFY_ENFORCE", "");
    expect(selectCompanyReferralDemandJoinNotices({
      ...base, employees: [employee("newco.example", { workEmailVerifiedAt: new Date(NOW - 45 * DAY_MS) })],
    })).toEqual([{ userId: 40, companySlug: "newco", companyName: "NewCo" }]);
  });
});

describe("readCompanyReferralDemandJoinNotices (in-memory Drizzle)", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  const personRow = (id: number, extra: Row = {}): Row => ({ id, normalizedVerifiedEmail: null, suspended: false, reviewReason: null, ...extra });
  const userRow = (id: number, canonicalPersonId: number | null, email: string, extra: Row = {}): Row => ({ id, openId: `open-${id}`, canonicalPersonId, email, suspended: false, ...extra });
  const demandRow = (id: number, actorUserId: number, resourceId: string, extra: Row = {}): Row => ({
    id, actorUserId, action: COMPANY_REFERRAL_DEMAND_ACTION, outcome: "success",
    resourceType: COMPANY_REFERRAL_DEMAND_RESOURCE, resourceId,
    metadata: JSON.stringify({ source: "company_page", roleUrl: null, companyName: "NewCo" }),
    createdAt: new Date("2026-12-01T00:00:00.000Z"), ...extra,
  });
  const seed = (options: { withReferrer?: boolean; actorEmail?: string; domain?: string; extraActivities?: Row[]; verifiedAt?: Date; bouncedAt?: Date | null } = {}): Seed => [
    [canonicalPeople, [personRow(40), personRow(50)]],
    [users, [userRow(40, 40, options.actorEmail ?? "wisher@example.test"), userRow(50, 50, "referrer@example.test")]],
    [profiles, options.withReferrer === false ? [] : [{
      id: 1, userId: 50, accountType: "referrer", workEmailDomain: options.domain ?? "newco.example",
      workEmailVerifiedAt: options.verifiedAt ?? VERIFIED_AT, workEmailBouncedAt: options.bouncedAt ?? null, paused: false,
    }]],
    [companies, [{ id: 80, slug: "newco", name: "NewCo", status: "listed", initials: "NC", industry: "Tech", location: "Remote", functions: "[]", blurb: "", sortOrder: 80 }]],
    [companyDomains, [{ id: 10, companyId: 80, domain: options.domain ?? "newco.example", isPrimary: true }]],
    [operationalActivityLogs, [demandRow(1, 40, "newco"), ...(options.extraActivities ?? [])]],
  ];

  it("returns nothing while no verified employee exists at the company", async () => {
    const f = createInMemoryDrizzle(seed({ withReferrer: false }));
    expect(await readCompanyReferralDemandJoinNotices(f.db as never, { nowMs: NOW })).toEqual([]);
  });

  it("returns the notice once a verified employee exists and skips an already-notified pair", async () => {
    const f = createInMemoryDrizzle(seed());
    expect(await readCompanyReferralDemandJoinNotices(f.db as never, { nowMs: NOW })).toEqual([{ userId: 40, companySlug: "newco", companyName: "NewCo" }]);

    const notified = createInMemoryDrizzle(seed({ extraActivities: [{ id: 2, actorUserId: 40, action: COMPANY_REFERRAL_DEMAND_NOTIFIED_ACTION, outcome: "success", resourceType: COMPANY_REFERRAL_DEMAND_RESOURCE, resourceId: "newco", metadata: null, createdAt: new Date("2026-12-17T10:00:00.000Z") }] }));
    expect(await readCompanyReferralDemandJoinNotices(notified.db as never, { nowMs: NOW })).toEqual([]);
  });

  it("excludes a sandbox actor and an operator-domain company", async () => {
    const sandbox = createInMemoryDrizzle(seed({ actorEmail: "seeker@reviewer.skipwait.me" }));
    expect(await readCompanyReferralDemandJoinNotices(sandbox.db as never, { nowMs: NOW })).toEqual([]);
    const operator = createInMemoryDrizzle(seed({ domain: "skipwait.me" }));
    expect(await readCompanyReferralDemandJoinNotices(operator.db as never, { nowMs: NOW })).toEqual([]);
  });

  it("excludes stale and bounced referrers while REVERIFY_ENFORCE=true (D-494, D-90000000)", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "true");
    const stale = createInMemoryDrizzle(seed({ verifiedAt: new Date(NOW - 45 * DAY_MS) }));
    expect(await readCompanyReferralDemandJoinNotices(stale.db as never, { nowMs: NOW })).toEqual([]);
    const bounced = createInMemoryDrizzle(seed({ bouncedAt: new Date("2026-12-15T00:00:00.000Z") }));
    expect(await readCompanyReferralDemandJoinNotices(bounced.db as never, { nowMs: NOW })).toEqual([]);
    // Control: a fresh referrer still produces the notice under the enforced rule.
    const fresh = createInMemoryDrizzle(seed());
    expect(await readCompanyReferralDemandJoinNotices(fresh.db as never, { nowMs: NOW }))
      .toEqual([{ userId: 40, companySlug: "newco", companyName: "NewCo" }]);
  });

  it("keeps counting a stale referrer while REVERIFY_ENFORCE is off (dry-run unchanged)", async () => {
    vi.stubEnv("REVERIFY_ENFORCE", "");
    const stale = createInMemoryDrizzle(seed({ verifiedAt: new Date(NOW - 45 * DAY_MS) }));
    expect(await readCompanyReferralDemandJoinNotices(stale.db as never, { nowMs: NOW }))
      .toEqual([{ userId: 40, companySlug: "newco", companyName: "NewCo" }]);
  });

  it("returns nothing and never throws when the store read fails", async () => {
    const failing = { select: () => { throw new Error("store down"); } } as never;
    await expect(readCompanyReferralDemandJoinNotices(failing)).resolves.toEqual([]);
  });
});
