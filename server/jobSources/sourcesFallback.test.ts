import { describe, expect, it } from "vitest";
import { fetchJobBoard } from "./greenhouse";
import { syncOneSource, type CatalogSourceRow, type CatalogSyncStore } from "./sync";

describe("both provider routes fail: the last good list stays within the grace day (D-609)", () => {
  const now = new Date("2026-12-19T00:00:00Z");
  const sources: CatalogSourceRow[] = [
    { id: 1, companyId: 1, provider: "greenhouse", boardToken: "acme", status: "verified", lastFetchedAt: new Date(now.getTime() - 3_600_000) },
    { id: 2, companyId: 2, provider: "ashby", boardToken: "acme", status: "verified", lastFetchedAt: new Date(now.getTime() - 3_600_000) },
    { id: 3, companyId: 3, provider: "lever", boardToken: "acme", status: "verified", lastFetchedAt: new Date(now.getTime() - 3_600_000) },
    { id: 4, companyId: 4, provider: "workable", boardToken: "acme", status: "verified", lastFetchedAt: new Date(now.getTime() - 3_600_000), evidenceUrl: "https://apply.workable.com/acme/#skipwait-jobs-index-proof-v1" },
    { id: 5, companyId: 5, provider: "recruitee", boardToken: "acme", status: "verified", lastFetchedAt: new Date(now.getTime() - 3_600_000), evidenceUrl: "https://acme.recruitee.com#skipwait-jobs-index-proof-v1" },
    { id: 6, companyId: 6, provider: "personio", boardToken: "acme", status: "verified", lastFetchedAt: new Date(now.getTime() - 3_600_000), evidenceUrl: "https://acme.jobs.personio.de#skipwait-jobs-index-proof-v1" },
    { id: 7, companyId: 7, provider: "teamtailor", boardToken: "acme", status: "verified", lastFetchedAt: new Date(now.getTime() - 3_600_000), evidenceUrl: "https://acme.teamtailor.com#skipwait-jobs-index-proof-v1" },
  ];

  it.each(sources.map(source => [source.provider, source] as const))("%s writes nothing and keeps the source verified when both routes answer 503", async (_provider, source) => {
    const calls: { applied: number; marked: number } = { applied: 0, marked: 0 };
    const store: CatalogSyncStore = {
      async loadSources() { return [source]; },
      async applyFetch() { calls.applied += 1; return { applied: true, closed: 0, count: 0 }; },
      async markFetchFailed() { calls.marked += 1; },
    };
    const fetchImpl = (async url => {
      if (new URL(String(url)).pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\n");
      return new Response("down", { status: 503 });
    }) as NonNullable<Parameters<typeof syncOneSource>[3]>;
    const outcome = await syncOneSource(source, store, now, fetchImpl);
    expect(outcome).toEqual({ ok: false, closed: 0, count: 0 });
    expect(calls).toEqual({ applied: 0, marked: 0 });
  });

  it("dispatches the Workable catalog read through its public careers page when the widget feed fails", async () => {
    const page = `<script type="application/ld+json">${JSON.stringify({
      "@type": "JobPosting", title: "Engineer", url: "https://apply.workable.com/acme/j/one/",
      hiringOrganization: { name: "Acme", sameAs: "https://acme.com" },
    })}</script>`;
    const fetchImpl = (async url => {
      const parsed = new URL(String(url));
      if (parsed.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\n");
      if (parsed.pathname.endsWith("/api/v1/widget/accounts/acme")) return new Response("down", { status: 503 });
      if (parsed.href === "https://apply.workable.com/acme/") return new Response(page);
      return new Response("missing", { status: 404 });
    }) as NonNullable<Parameters<typeof syncOneSource>[3]>;
    const result = await fetchJobBoard({
      provider: "workable", boardToken: "acme", evidenceUrl: "https://apply.workable.com/acme/#skipwait-jobs-index-proof-v1",
    }, { fetchImpl });
    expect(result).toMatchObject({ ok: true, notModified: false, etag: null, jobs: [{ title: "Engineer", locations: [] }] });
  });
});
