import { afterEach, expect, it, vi } from "vitest";
import { companies, companyBonusReports, companyReferralBonuses } from "../drizzle/schema";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { defaultReferralBonusStore } from "./referralBonusStore";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
afterEach(() => vi.unstubAllEnvs());

it("includes the stored source host in administrator figures and preserves companies without one", async () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  const checkedAt = new Date("2026-11-29T12:00:00.000Z");
  const fixture = createInMemoryDrizzle([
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
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(fixture.db);

  const store = await defaultReferralBonusStore();
  if (!store) throw new Error("The fixture database was not installed");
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
