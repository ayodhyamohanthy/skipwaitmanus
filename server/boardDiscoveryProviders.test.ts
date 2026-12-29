import { describe, expect, it } from "vitest";
import { readDiscoveryBoard, fetchDiscoveryJobBoard, discoveryBoardTargetSchema } from "./boardDiscoveryProviders";
import type { BoardIo } from "./discoveredJobBoards";
import { fetchJobBoard } from "./jobSources/greenhouse";

const root = "https://apply.workable.com/acme/";
const source = { provider: "workable", boardToken: "acme", evidenceUrl: `${root}#skipwait-jobs-index-proof-v1` };
function fixture(responses: Record<string, object | string>) {
  const calls: string[] = [];
  const io: BoardIo = {
    async json(url) {
      calls.push(url);
      const payload = responses[url];
      return payload && typeof payload === "object" ? { ok: true, payload, bytes: JSON.stringify(payload).length }
        : { ok: false, reason: "http_error", status: 404 };
    },
    async text(url) {
      calls.push(url);
      const text = responses[url] ?? (url.endsWith("/robots.txt") ? "User-agent: *\nAllow: /" : undefined);
      return typeof text === "string" ? { ok: true, text, bytes: text.length } : { ok: false, reason: "http_error", status: 404 };
    },
    leverPace: async () => undefined,
  };
  return { io, calls };
}
const workable = { name: "Acme", jobs: [{ shortcode: "one", title: "Engineer", url: "https://careers.acme.com/one", description: "<p>Build tools.</p>" }] };

describe("canonical discovery provider adapter", () => {
  it.each([
    ["greenhouse", "https://job-boards.greenhouse.io/acme"], ["ashby", "https://jobs.ashbyhq.com/acme"],
    ["lever", "https://jobs.eu.lever.co/acme"], ["workable", root],
    ["personio", "https://acme.jobs.personio.de"], ["personio", "https://acme.jobs.personio.com"],
    ["teamtailor", "https://acme.teamtailor.com"], ["recruitee", "https://acme.recruitee.com"],
  ])("validates the exact %s board root %s", (provider, boardUrl) => {
    expect(discoveryBoardTargetSchema.safeParse({ provider, token: "acme", boardUrl }).success).toBe(true);
  });

  it("rejects mismatched identity, URL normalization and prohibited providers before I/O", async () => {
    const { io, calls } = fixture({});
    for (const boardUrl of ["https://apply.workable.com/other/", "https://apply.workable.com:443/acme/", "https://apply.workable.com/acme/?x=1", "https://evil.example/acme/"]) {
      expect(await readDiscoveryBoard({ provider: "workable", token: "acme", boardUrl }, { io })).toEqual({ status: "failed", reason: "invalid_input" });
    }
    for (const provider of ["bamboohr", "rippling", "smartrecruiters", "workday"]) {
      expect(discoveryBoardTargetSchema.safeParse({ provider, token: "acme", boardUrl: root }).success).toBe(false);
    }
    expect(calls).toEqual([]);
  });

  it("reads observed evidence without supplying an employer's identity", async () => {
    const { io } = fixture({ "https://apply.workable.com/api/v1/widget/accounts/acme": workable });
    expect(await readDiscoveryBoard({ provider: "workable", token: "acme", boardUrl: root }, { io })).toMatchObject({
      status: "found", boardUrl: root, evidence: { name: "Acme", jobHosts: ["careers.acme.com"] },
      jobs: [{ externalId: "one", snippet: "Build tools." }],
    });
  });

  it("requires matching durable catalog evidence before any read", async () => {
    const { io, calls } = fixture({});
    for (const evidenceUrl of [undefined, root, `${root}#other`, `https://other.jobs.personio.com#skipwait-jobs-index-proof-v1`]) {
      expect(await fetchDiscoveryJobBoard({ ...source, evidenceUrl }, { io })).toEqual({ ok: false, reason: "invalid_input" });
    }
    expect(calls).toEqual([]);
  });

  it("never treats a denied feed as an empty complete catalog", async () => {
    const { io, calls } = fixture({ "https://apply.workable.com/robots.txt": "User-agent: *\nDisallow: /api/" });
    expect(await fetchDiscoveryJobBoard(source, { io })).toMatchObject({ ok: false });
    expect(calls).toEqual(["https://apply.workable.com/robots.txt"]);
  });

  it("returns a genuine complete empty board without inventing an ETag", async () => {
    const { io } = fixture({ "https://apply.workable.com/api/v1/widget/accounts/acme": { name: "Acme", jobs: [] } });
    expect(await fetchDiscoveryJobBoard(source, { io })).toMatchObject({ ok: true, notModified: false, jobs: [], etag: null });
  });

  it("reads the same empty board as absent when nothing has proved it yet (D-500)", async () => {
    const { io } = fixture({ "https://apply.workable.com/api/v1/widget/accounts/acme": { name: "Acme", jobs: [] } });
    expect(await readDiscoveryBoard({ provider: "workable", token: "acme", boardUrl: root }, { io })).toEqual({ status: "absent" });
  });

  it("rejects duplicate provider IDs instead of publishing an ambiguous full list", async () => {
    const { io } = fixture({ "https://apply.workable.com/api/v1/widget/accounts/acme": { ...workable, jobs: [workable.jobs[0], workable.jobs[0]] } });
    expect(await fetchDiscoveryJobBoard(source, { io })).toEqual({ ok: false, reason: "invalid_payload" });
  });

  it("does not publish a partial Teamtailor list after a later-page failure", async () => {
    const items = Array.from({ length: 100 }, (_, id) => `<item><guid>${id}</guid><title>Engineer</title><link>https://acme.teamtailor.com/jobs/${id}</link></item>`).join("");
    const { io } = fixture({ "https://acme.teamtailor.com/jobs.rss": `<rss><channel><title>Acme</title>${items}</channel></rss>` });
    expect(await fetchDiscoveryJobBoard({ provider: "teamtailor", boardToken: "acme", evidenceUrl: "https://acme.teamtailor.com#skipwait-jobs-index-proof-v1" }, { io })).toMatchObject({ ok: false });
  });

  it("backs a throttled host off across repeated board reads", async () => {
    let calls = 0;
    const target = { provider: "recruitee", token: "throttle-case", boardUrl: "https://throttle-case.recruitee.com" } as const;
    const io: BoardIo = {
      text: async () => { calls += 1; return { ok: false, reason: "http_error", status: 429 }; },
      json: async () => { throw new Error("feed must not be read"); }, leverPace: async () => undefined,
    };
    expect(await readDiscoveryBoard(target, { io })).toMatchObject({ status: "failed" });
    expect(await readDiscoveryBoard(target, { io })).toMatchObject({ status: "failed" });
    expect(calls).toBe(1);
  });

  it("dispatches a verified Workable source through the actual catalog entry point", async () => {
    const calls: string[] = [];
    const result = await fetchJobBoard(source, { fetchImpl: async url => {
      calls.push(String(url));
      return new Response(String(url).endsWith("/robots.txt") ? "User-agent: *\nAllow: /" : JSON.stringify(workable));
    } });
    expect(result).toMatchObject({ ok: true, notModified: false, jobs: [{ externalId: "one", title: "Engineer" }] });
    expect(calls).toEqual(["https://apply.workable.com/robots.txt", "https://apply.workable.com/api/v1/widget/accounts/acme"]);
  });

  // D-1108: smartrecruiters is read through its own adapter, not the career-board readers. The transport is
  // injected so this proves the wiring without the network; the adapter's own pagination and refusal rules are
  // covered by server/jobSources/smartRecruiters.test.ts.
  it("reads a smartrecruiters board through its own adapter", async () => {
    const payload = {
      totalFound: 2,
      content: [
        { id: "744000168299699", name: "RVP, Sales (Enterprise/Strategic)", releasedDate: "2026-12-20T00:00:00Z", location: { city: "Boston", country: "us", fullLocation: "Boston, MA, United States", remote: false, hybrid: true }, department: { label: "Sales" } },
        { id: "744000168299700", name: "Staff Engineer", releasedDate: "2026-12-19T00:00:00Z", location: { city: "Chennai", country: "in", fullLocation: "Chennai, India", remote: true }, department: { label: "Engineering" } },
      ],
    };
    const fetchImpl = (async () => new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } })) as never;
    const probe = await readDiscoveryBoard(
      { provider: "smartrecruiters", token: "Freshworks", boardUrl: "https://api.smartrecruiters.com/v1/companies/Freshworks/postings" },
      { smartRecruitersFetch: fetchImpl },
    );
    expect(probe.status).toBe("found");
    if (probe.status !== "found") return;
    expect(probe.jobs).toHaveLength(2);
    expect(probe.jobs[0]).toMatchObject({ externalId: "744000168299699", title: "RVP, Sales (Enterprise/Strategic)" });
    expect(probe.jobs[1]).toMatchObject({ workMode: "remote" });
    expect(probe.evidence.jobHosts).toEqual(["api.smartrecruiters.com"]);
  });
});
