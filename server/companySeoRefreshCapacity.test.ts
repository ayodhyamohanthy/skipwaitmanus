// SEO-refresh-capacity-guard (owner, 2 Jan 2027): capacity too small does not fail, it lapses quietly - a copy drops out
// of the sitemap between two runs and nothing says why. A run whose due window implies a cycle longer than the copy
// validity reports a job-level failure so the alarm fires, and still does its work. Kept in its own file so it does not
// share a hunk with the ordering changes in companySeoRefresh.test.ts.
import { describe, expect, it, vi } from "vitest";
import type { CompanyDomainRecord, CompanyRecord } from "./companyDirectorySource";
import { buildCompanySeoDirectory } from "./companySeoDirectory";
import {
  COMPANY_SEO_REFRESH_BATCH, COMPANY_SEO_REFRESH_CANDIDATES, COMPANY_SEO_REFRESH_MAX_CYCLE_HOURS,
  createCompanySeoRefresh, type CompanySeoRefreshDeps,
} from "./companySeoRefresh";
import type { CompanySeoTarget } from "./companySeoService";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const T0 = Date.parse("2026-12-17T08:00:00.000Z");
const ctx = { nowMs: T0, windowKey: "2026-12-17T08:00Z" };
const company = (id: number, slug: string): CompanyRecord =>
  ({ id, slug, name: slug, initials: "XX", industry: "", location: "", functions: "[]", blurb: "", status: "listed", sortOrder: id, updatedAt: new Date(T0) });
const view = () => buildCompanySeoDirectory(
  [company(1, "cedar-labs")],
  [{ companyId: 1, domain: "cedar-labs.com", isPrimary: true }] satisfies CompanyDomainRecord[],
);

function harness(candidates: string[]) {
  const refresh = vi.fn(async (_target: CompanySeoTarget) => "published" as const);
  const deps: CompanySeoRefreshDeps = {
    enabled: () => true,
    store: () => ({
      listRefreshDue: vi.fn(async () => []),
      listRefreshCandidates: vi.fn(async (limit: number) => candidates.slice(0, limit)),
      reserveRefresh: vi.fn(async () => "1"),
    }),
    service: () => ({ refresh }) as never,
    loadDirectory: vi.fn(async () => view()),
    listUninventoried: vi.fn(async () => []),
  };
  return { run: createCompanySeoRefresh(deps), refresh };
}

describe("capacity guard", () => {
  it("fails the run when the due window implies a cycle longer than the validity, and still does the work", async () => {
    const candidates = Array.from({ length: COMPANY_SEO_REFRESH_CANDIDATES + 100 }, (_, index) => `due${index}.com`);
    const h = harness(candidates);
    const out = await h.run(ctx);
    expect(out.failed).toBe(1);
    expect(out.processed).toBe(COMPANY_SEO_REFRESH_BATCH);
    expect(h.refresh).toHaveBeenCalledTimes(COMPANY_SEO_REFRESH_BATCH);
    expect(String(out.firstError)).toMatch(/implies a [0-9.]+h cycle against a 6h validity/);
    expect(out.notes?.some(line => line.startsWith("capacity: "))).toBe(true);
  });

  it("passes the directory as it stands, 899 due against a batch of 180", async () => {
    const candidates = Array.from({ length: 899 }, (_, index) => `due${index}.com`);
    const out = await harness(candidates).run(ctx);
    expect(899 / COMPANY_SEO_REFRESH_BATCH).toBeLessThan(COMPANY_SEO_REFRESH_MAX_CYCLE_HOURS);
    expect(out.failed).toBe(0);
    expect(out).not.toHaveProperty("firstError");
    expect(out.notes?.some(line => line.startsWith("capacity: ")) ?? false).toBe(false);
  });

  it("does not fail a queue that fits inside one batch", async () => {
    const out = await harness(["a.com", "b.com"]).run(ctx);
    expect(out.failed).toBe(0);
    expect(out.processed).toBe(2);
  });
});
