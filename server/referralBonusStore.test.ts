import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, companies, companyBonusReports, companyReferralBonuses, users } from "../drizzle/schema";
import { BONUS_REPORTS_PER_DAY, type BonusReportInput } from "../shared/referralBonus";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { defaultReferralBonusStore } from "./referralBonusStore";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
const fixture = createInMemoryDrizzle();
const NOW = new Date("2026-12-01T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const reportInput: BonusReportInput = { reason: "figure_changed", note: "Private correction", suggestedSourceUrl: null };

beforeEach(() => {
  fixture.reset([]);
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(fixture.db);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

async function storeForFixture() {
  const store = await defaultReferralBonusStore();
  if (!store) throw new Error("The fixture database was not installed");
  return store;
}

function report(id: number, reporterUserId = 2, overrides: Row = {}): Row {
  return { id, companyId: id % 2 ? 10 : 11, reporterUserId, reason: "other", note: null, status: "open", createdAt: NOW, ...overrides };
}

function seedReports(reports: readonly Row[] = [], personId: number | null = 20) {
  fixture.reset([
    [canonicalPeople, [{ id: 20 }, { id: 30 }]],
    [users, [{ id: 2, canonicalPersonId: personId }, { id: 3, canonicalPersonId: 20 }, { id: 4, canonicalPersonId: 30 }, { id: 5, canonicalPersonId: null }]],
    [companyBonusReports, reports],
  ]);
}

it("includes the stored source host in administrator figures and preserves companies without one", async () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  const checkedAt = new Date("2026-11-29T12:00:00.000Z");
  fixture.reset([
    [companies, [
      { id: 10, slug: "fixture-company", name: "Fixture Company", initials: "FC", status: "listed", sortOrder: 0 },
      { id: 11, slug: "other-company", name: "Other Company", initials: "OC", status: "listed", sortOrder: 1 },
    ]],
    [companyReferralBonuses, [{
      id: 1, companyId: 10, amountMinor: 1234, currency: "KWD", upTo: false,
      scopeNote: null, sourceUrl: "https://careers.example.com/referrals", checkedAt,
      status: "published", updatedByUserId: 1, createdAt: checkedAt, updatedAt: checkedAt,
    }]],
    [companyBonusReports, [{ id: 1, companyId: 10, status: "open" }]],
  ]);
  const store = await storeForFixture();
  const rows = await store.listAdmin(now);
  expect(rows).toEqual([
    {
      company: { id: 10, slug: "fixture-company", name: "Fixture Company", initials: "FC", status: "listed" },
      bonus: {
        companyId: 10, amountMinor: 1234, currency: "KWD", upTo: false, scopeNote: null,
        sourceUrl: "https://careers.example.com/referrals", sourceHost: "careers.example.com",
        checkedAt, status: "published", stale: false,
      },
      openReports: 1,
    },
    {
      company: { id: 11, slug: "other-company", name: "Other Company", initials: "OC", status: "listed" },
      bonus: null,
      openReports: 0,
    },
  ]);
});

describe("transactional report admission", () => {
  it("creates the fifth report using app time and READ COMMITTED", async () => {
    seedReports(Array.from({ length: BONUS_REPORTS_PER_DAY - 1 }, (_, index) => report(index + 1)));
    const transaction = vi.spyOn(fixture.db, "transaction");
    const store = await storeForFixture();
    expect(await store.createReport(11, 2, reportInput, NOW)).toBe("created");
    expect(fixture.rows(companyBonusReports)).toHaveLength(BONUS_REPORTS_PER_DAY);
    expect(fixture.rows(companyBonusReports).at(-1)).toMatchObject({ companyId: 11, reporterUserId: 2, ...reportInput, status: "open", createdAt: NOW });
    expect(transaction.mock.calls).toHaveLength(1);
    expect(transaction.mock.calls[0]?.slice(1)).toEqual([{ isolationLevel: "read committed" }]);
  });

  it("counts all companies, statuses and canonical aliases without counting another person", async () => {
    seedReports([
      report(1, 2), report(2, 3, { status: "fixed" }), report(3, 3, { status: "dismissed" }), report(4, 2),
      ...Array.from({ length: BONUS_REPORTS_PER_DAY }, (_, index) => report(index + 10, 4)),
    ]);
    const store = await storeForFixture();
    expect(await store.createReport(10, 3, reportInput, NOW)).toBe("created");
    const before = fixture.rows(companyBonusReports);
    expect(await store.createReport(11, 2, reportInput, NOW)).toBe("limited");
    expect(fixture.rows(companyBonusReports)).toEqual(before);
  });

  it("includes the exact rolling cutoff and ignores older reports", async () => {
    const cutoff = new Date(NOW.getTime() - DAY_MS);
    seedReports([
      report(1, 2, { createdAt: cutoff }), report(2, 3), report(3, 2), report(4, 3),
      ...Array.from({ length: BONUS_REPORTS_PER_DAY }, (_, index) => report(index + 10, 2, { createdAt: new Date(cutoff.getTime() - 1) })),
    ]);
    const store = await storeForFixture();
    expect(await store.createReport(10, 2, reportInput, NOW)).toBe("created");
    expect(await store.createReport(11, 3, reportInput, NOW)).toBe("limited");
  });

  it("applies the legacy null-person limit without including other null accounts", async () => {
    seedReports([
      ...Array.from({ length: BONUS_REPORTS_PER_DAY - 1 }, (_, index) => report(index + 1)),
      ...Array.from({ length: BONUS_REPORTS_PER_DAY }, (_, index) => report(index + 10, 5)),
    ], null);
    const store = await storeForFixture();
    expect(await store.createReport(10, 2, reportInput, NOW)).toBe("created");
    expect(await store.createReport(11, 2, reportInput, NOW)).toBe("limited");
  });

  it.each([999, 77])("fails closed for unavailable actor/person binding %i", async actor => {
    seedReports();
    if (actor === 77) await fixture.db.insert(users).values({ id: actor, canonicalPersonId: 999 });
    const store = await storeForFixture();
    await expect(store.createReport(10, actor, reportInput, NOW)).rejects.toThrow("identity is unavailable");
    expect(fixture.rows(companyBonusReports)).toEqual([]);
  });

  it.each([20, null])("rechecks a %s person binding after identity discovery", async personId => {
    seedReports([], personId);
    const transaction = fixture.db.transaction;
    let reads = 0;
    vi.spyOn(fixture.db, "transaction").mockImplementation(run => transaction(tx => run({
      ...tx, select: projection => {
        if (++reads === 2) seedReports([], 30);
        return tx.select(projection);
      },
    })));
    const store = await storeForFixture();
    await expect(store.createReport(10, 2, reportInput, NOW)).rejects.toThrow("Canonical identity changed during bonus reporting");
    expect(fixture.rows(companyBonusReports)).toEqual([]);
  });

  it("rolls back an insert failure without consuming admission; a retry succeeds", async () => {
    seedReports(Array.from({ length: BONUS_REPORTS_PER_DAY - 1 }, (_, index) => report(index + 1)));
    const before = fixture.rows(companyBonusReports);
    const transaction = fixture.db.transaction;
    const failure = vi.spyOn(fixture.db, "transaction").mockImplementation(run => transaction(tx => run({
      ...tx, insert: () => { throw new Error("Report insert failed"); },
    })));
    const store = await storeForFixture();
    await expect(store.createReport(10, 2, reportInput, NOW)).rejects.toThrow("Report insert failed");
    expect(fixture.rows(companyBonusReports)).toEqual(before);
    failure.mockRestore();
    expect(await store.createReport(10, 2, reportInput, NOW)).toBe("created");
    expect(fixture.rows(companyBonusReports)).toHaveLength(BONUS_REPORTS_PER_DAY);
  });
});
