// JOBS-smartrecruiters (D-1095): the public postings API as a catalog provider. The live proof is Freshworks'
// own board; these tests pin the mapping, the pagination and the refusals so the live read cannot drift.
import { describe, expect, it, vi } from "vitest";
import { fetchSmartRecruitersJobBoard, parseSmartRecruitersPostings, smartRecruitersApplyUrl, smartRecruitersPageBudget, SMARTRECRUITERS_MAX_PAGES } from "./smartRecruiters";
import { companyJobSourceSchema } from "../../shared/jobCatalog";

const posting = (id: string, name: string, extra: object = {}) => ({
  id, name, releasedDate: "2026-12-21T19:17:41.045Z",
  department: { label: "Engineering" }, function: { label: "Product" },
  location: { city: "Bengaluru", region: "KA", country: "in", fullLocation: "Bengaluru, KA, India", remote: false, hybrid: true },
  ...extra,
});
const page = (total: number, items: object[]) => ({ totalFound: total, content: items });

describe("mapping a posting", () => {
  it("carries the fields the catalog needs and the public page a person opens", () => {
    const [job] = parseSmartRecruitersPostings(page(1, [posting("744000168162185", "Senior Account Management")]), "Freshworks");
    expect(job).toMatchObject({
      externalId: "744000168162185",
      title: "Senior Account Management",
      rawLocation: "Bengaluru, KA, India",
      workMode: "hybrid",
      department: "Engineering",
      applyUrl: "https://jobs.smartrecruiters.com/Freshworks/744000168162185",
      snippet: "",
      publishedAt: "2026-12-21T19:17:41.045Z",
    });
    expect(job.locations[0]).toContain("Bengaluru");
  });
  it("reads a remote posting as remote and keeps Remote in its places", () => {
    const [job] = parseSmartRecruitersPostings(page(1, [posting("1", "Staff Engineer", { location: { city: null, country: null, fullLocation: null, remote: true, hybrid: false } })]), "Freshworks");
    expect(job.workMode).toBe("remote");
    expect(job.locations).toEqual(["Remote"]);
  });
  it("uses the API's own id for the page, encoded", () => {
    expect(smartRecruitersApplyUrl("Freshworks", "744000168162185")).toBe("https://jobs.smartrecruiters.com/Freshworks/744000168162185");
  });
});

describe("reading a board", () => {
  const respond = (pages: object[]) => vi.fn(async (url: string) => {
    const offset = Number(new URL(url).searchParams.get("offset") ?? 0);
    const body = pages[offset / 100];
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
  it("reads every page up to the board's own totalFound", async () => {
    const first = page(150, Array.from({ length: 100 }, (_, i) => posting(String(i), `Role ${i}`)));
    const second = page(150, Array.from({ length: 50 }, (_, i) => posting(String(100 + i), `Role ${100 + i}`)));
    const read = await fetchSmartRecruitersJobBoard({ provider: "smartrecruiters", boardToken: "Freshworks" }, { fetchImpl: respond([first, second]) as never });
    expect(read.ok).toBe(true);
    if (read.ok && !read.notModified) expect(read.jobs).toHaveLength(150);
  });
  it("refuses a read that stopped short of the board's total, rather than publishing part of it", async () => {
    // A board whose own total is larger than the page cap: every page answers 100, and the read still stops
    // short, so it is refused rather than published as a partial board.
    const full = Array.from({ length: SMARTRECRUITERS_MAX_PAGES }, () => page(5000, Array.from({ length: 100 }, (_, i) => posting(String(i), `Role ${i}`))));
    const read = await fetchSmartRecruitersJobBoard({ provider: "smartrecruiters", boardToken: "Freshworks" }, { fetchImpl: respond(full) as never });
    expect(read).toEqual({ ok: false, reason: "budget_exhausted" });
  });
  it("refuses a token that is not a company identifier before reading anything", async () => {
    const fetchImpl = vi.fn();
    expect(await fetchSmartRecruitersJobBoard({ provider: "smartrecruiters", boardToken: "not a company" }, { fetchImpl: fetchImpl as never })).toEqual({ ok: false, reason: "invalid_input" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("keeps its page cap a refusal, not a truncation", () => {
    expect(SMARTRECRUITERS_MAX_PAGES).toBeGreaterThan(0);
  });
});

describe("the admin boundary", () => {
  it("accepts smartrecruiters as a catalog provider", () => {
    expect(companyJobSourceSchema.safeParse({ companyId: 1, provider: "smartrecruiters", boardToken: "Freshworks", evidenceUrl: "https://jobs.smartrecruiters.com/Freshworks", status: "unverified" }).success).toBe(true);
  });
});

// JOBS-smartrecruiters-page-budget (25 Dec 2026): Bosch's board answers totalFound 4,426, which is 45 pages of 100,
// so the shared 12-page cap refused it with budget_exhausted. The override is per board and changes nothing for
// any other tenant - that is the property worth pinning, because a global bump would raise request volume for
// every board in exchange for one.
describe("a board's page budget", () => {
  it("gives Bosch 45 pages and every other tenant the shared cap", () => {
    expect(smartRecruitersPageBudget("boschgroup")).toBe(45);
    expect(smartRecruitersPageBudget("BoschGroup")).toBe(45);
    expect(smartRecruitersPageBudget("freshworks")).toBe(SMARTRECRUITERS_MAX_PAGES);
    expect(SMARTRECRUITERS_MAX_PAGES).toBe(12);
  });

  it("reads Bosch's 4,426 postings whole instead of refusing at the shared cap", async () => {
    const total = 4426;
    const fetchImpl = vi.fn(async (input: string) => {
      const offset = Number(new URL(String(input)).searchParams.get("offset") ?? 0);
      const count = Math.min(100, total - offset);
      return new Response(JSON.stringify(page(total, Array.from({ length: count }, (_, i) => posting(String(offset + i), `Role ${offset + i}`)))), { status: 200 });
    });
    const read = await fetchSmartRecruitersJobBoard({ companyId: 1, provider: "smartrecruiters", boardToken: "boschgroup", evidenceUrl: "https://jobs.smartrecruiters.com/BoschGroup" } as never, { fetchImpl } as never);
    expect(read.ok).toBe(true);
    if (read.ok && !read.notModified) expect(read.jobs).toHaveLength(total);
  });
});
