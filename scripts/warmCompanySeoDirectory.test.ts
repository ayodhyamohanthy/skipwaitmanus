import { describe, expect, it } from "vitest";
import { orderCompanySeoWarmSlugs as serverOrder } from "../shared/companySeoWarmOrder";
import { checkDirectoryPages, orderCompanySeoWarmSlugs, readPrioritySlugs, warmCompanySeoDirectory } from "./warmCompanySeoDirectory.mjs";

const page = (slugs: Array<{ slug: string; total: number | null }>, nextCursor: string | null = null) => ({
  ok: true,
  status: 200,
  json: async () => ({
    version: 1,
    nextCursor,
    publications: slugs.map(entry => ({
      version: 1,
      lastmod: null,
      document: { state: "ready", identity: { version: 1, kind: "directory", slug: entry.slug, domain: `${entry.slug}.com` }, total: entry.total },
    })),
  }),
});

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });

describe("post-deploy company SEO warm check", () => {
  it("orders the pages the same way the process does", () => {
    const candidates = [
      { slug: "zebra", jobs: 0 },
      { slug: "acme", jobs: 12 },
      { slug: "beta", jobs: 12 },
      { slug: "stripe", jobs: 707 },
    ];
    expect(orderCompanySeoWarmSlugs(candidates)).toEqual(serverOrder(candidates));
    expect(orderCompanySeoWarmSlugs(candidates)).toEqual(["stripe", "acme", "beta", "zebra"]);
  });

  it("reads every publication page and keeps the top twenty by inventory", async () => {
    const seen: string[] = [];
    const fetchImpl = async (url: string) => {
      seen.push(url);
      if (url.includes("cursor=page-2")) return page([{ slug: "last", total: 1 }]);
      if (url.includes("/publications")) return page([{ slug: "small", total: 2 }, { slug: "big", total: 900 }], "page-2");
      throw new Error(`unexpected ${url}`);
    };
    const slugs = await readPrioritySlugs("https://example.test", { fetchImpl, count: 3 });
    expect(slugs).toEqual(["big", "small", "last"]);
    expect(seen).toHaveLength(2);
  });

  it("requires 200 and state ready, and names what a page answered instead", async () => {
    const fetchImpl = async (url: string) => url.endsWith("/stripe")
      ? json(200, { state: "ready" })
      : json(503, { state: "unavailable", error: "not warm yet" });
    let clock = 0;
    const results = await checkDirectoryPages("https://example.test", ["stripe", "acme"], { fetchImpl, now: () => (clock += 40) });
    expect(results.map(result => result.ok)).toEqual([true, false]);
    expect(results[1]).toMatchObject({ status: 503, state: "unavailable" });
    expect(results[1]?.detail).toContain("not warm yet");
  });

  it("fails the run when a priority page is not ready", async () => {
    const fetchImpl = async (url: string) => url.includes("/publications")
      ? page([{ slug: "stripe", total: 707 }, { slug: "acme", total: 12 }])
      : url.endsWith("/stripe") ? json(200, { state: "ready" }) : json(200, { state: "empty" });
    const lines: string[] = [];
    const summary = await warmCompanySeoDirectory({ base: "https://example.test", count: 2, fetchImpl, log: line => lines.push(line) });
    expect(summary).toMatchObject({ checked: 2, failed: 1 });
    expect(lines[0]).toContain("2 pages, 1 not ready");
  });

  it("throws rather than passing when the publications list is empty", async () => {
    await expect(warmCompanySeoDirectory({ base: "https://example.test", fetchImpl: async () => page([]), log: () => {} }))
      .rejects.toThrow(/no published directory pages/);
  });
});
