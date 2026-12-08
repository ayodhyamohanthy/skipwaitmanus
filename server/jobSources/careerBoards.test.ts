import { describe, expect, it } from "vitest";
import type { BoardIo } from "../discoveredJobBoards";
import { careerTargetOf, careerTargets, probeCareerBoard, readCareerBoard } from "./careerBoards";

const company = { name: "Official Company", domain: "official.example" };

function teamtailorFeed(start: number, count: number, name = "Board Vendor"): string {
  const jobs = Array.from({ length: count }, (_, index) => {
    const id = start + index;
    return `<item><guid>${id}</guid><title>Engineer ${id}</title><link>https://careers.official.example/jobs/${id}</link></item>`;
  }).join("");
  return `<rss><channel><title>${name}</title>${jobs}</channel></rss>`;
}

function fixtureIo(responses: Record<string, string | object>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    json: async (url) => {
      calls.push(url);
      const payload = responses[url];
      return payload === undefined || typeof payload === "string"
        ? { ok: false, reason: "http_error", status: 404 }
        : { ok: true, payload, bytes: 1 };
    },
    text: async (url) => {
      calls.push(url);
      const text = responses[url];
      if (url.endsWith("/robots.txt") && text === undefined) {
        const robots = "User-agent: *\nAllow: /";
        return { ok: true, text: robots, bytes: robots.length };
      }
      return text === undefined || typeof text !== "string"
        ? { ok: false, reason: "http_error", status: 404 }
        : { ok: true, text, bytes: text.length };
    },
    leverPace: async () => undefined,
  };
  return { io, calls };
}

describe("reusable raw career board reader", () => {
  it("returns provider evidence without injecting official company identity", async () => {
    const target = {
      provider: "teamtailor",
      token: "vendor",
      boardUrl: "https://careers.official.example",
      officialLink: true,
    } as const;
    const feedUrl = "https://careers.official.example/jobs.rss";
    const { io } = fixtureIo({ [feedUrl]: teamtailorFeed(1, 1, "Board Vendor") });

    const raw = await readCareerBoard(io, target);
    expect(raw).toMatchObject({
      status: "found",
      evidence: { name: "Board Vendor", jobHosts: ["careers.official.example"] },
    });
    if (raw.status === "found") expect(raw.evidence.website).toBeUndefined();

    const wrapped = await probeCareerBoard(io, target, company);
    expect(wrapped).toMatchObject({
      status: "found",
      evidence: { name: "Board Vendor", website: "https://official.example" },
    });
  });

  it("reads a Teamtailor feed on a custom official company domain", async () => {
    const target = {
      provider: "teamtailor",
      token: "vendor",
      boardUrl: "https://careers.official.example",
      officialLink: true,
    } as const;
    const feedUrl = "https://careers.official.example/jobs.rss";
    const { io, calls } = fixtureIo({ [feedUrl]: teamtailorFeed(1, 1, company.name) });

    expect(await probeCareerBoard(io, target, company)).toMatchObject({
      status: "found",
      boardUrl: "https://careers.official.example",
      evidence: { website: "https://official.example" },
    });
    expect(calls).toContain(feedUrl);
  });

  it("keeps an empty custom Recruitee board nameless and raw until wrapper enrichment", async () => {
    const target = { provider: "recruitee", token: "vendor", boardUrl: "https://careers.official.example", officialLink: true } as const;
    const { io, calls } = fixtureIo({ "https://careers.official.example/api/offers/": { offers: [] } });

    expect(await readCareerBoard(io, target)).toMatchObject({
      status: "found", jobs: [], evidence: { name: undefined, website: undefined, jobHosts: [] },
    });
    expect(await probeCareerBoard(io, target, company)).toMatchObject({
      status: "found", jobs: [], evidence: { name: undefined, website: "https://official.example", jobHosts: [] },
    });
    expect(calls).not.toContain(target.boardUrl);
  });

  it("uses only observed page names and job hosts for speculative boards", async () => {
    const target = { provider: "recruitee", token: "vendor", boardUrl: "https://vendor.recruitee.com" } as const;
    const { io, calls } = fixtureIo({
      "https://vendor.recruitee.com/api/offers/": { offers: [
        { id: 1, title: "Engineer", careers_url: "https://JOBS.Source.Example/one" },
        { id: 2, title: "Designer", careers_url: "https://jobs.source.example/two" },
        { id: 3, title: "Analyst", careers_url: "https://another.example/three" },
      ] },
      [target.boardUrl]: "<title>Jobs at Observed Employer</title>",
    });

    const raw = await readCareerBoard(io, target);
    expect(raw).toMatchObject({
      status: "found", evidence: { name: "Observed Employer", website: undefined, jobHosts: ["jobs.source.example", "another.example"] },
    });
    expect(await probeCareerBoard(io, target, company)).toEqual(raw);
    expect(calls).toContain(target.boardUrl);
  });

  it("preserves the Workable feed's name without substituting the company or slug", async () => {
    const target = { provider: "workable", token: "vendor", boardUrl: "https://apply.workable.com/vendor/" } as const;
    const { io } = fixtureIo({
      "https://apply.workable.com/api/v1/widget/accounts/vendor": {
        name: "Observed Employer", jobs: [{ shortcode: "one", title: "Engineer", url: "https://jobs.source.example/one" }],
      },
    });
    const raw = await readCareerBoard(io, target);
    expect(raw).toMatchObject({
      status: "found", evidence: { name: "Observed Employer", website: undefined, jobHosts: ["jobs.source.example"] },
    });
    expect(await probeCareerBoard(io, target, company)).toEqual(raw);
  });

  it.each([
    ["de", "https://vendor.jobs.personio.de/job/1"],
    ["com", "https://vendor.jobs.personio.com/job/1"],
  ])("retains the observed Personio .%s board origin through reading and job links", async (region, url) => {
    const origin = `https://vendor.jobs.personio.${region}`;
    const target = careerTargetOf(url);
    expect(target).toEqual({ provider: "personio", token: "vendor", boardUrl: origin });
    if (!target) throw new Error("Expected observed Personio target");
    const { io, calls } = fixtureIo({
      [`${origin}/xml?language=en`]: "<workzag-jobs><position><id>1</id><subcompany>Observed Employer</subcompany><name>Engineer</name></position></workzag-jobs>",
    });
    expect(await readCareerBoard(io, target)).toMatchObject({
      status: "found", boardUrl: origin, jobs: [{ applyUrl: url }],
      evidence: { name: "Observed Employer", website: undefined, jobHosts: [`vendor.jobs.personio.${region}`] },
    });
    expect(calls).toEqual([`${origin}/robots.txt`, `${origin}/xml?language=en`]);
  });

  it("returns null for malformed target URLs", () => {
    expect(careerTargetOf("not a URL")).toBeNull();
    expect(careerTargetOf("https://%")).toBeNull();
  });

  it("returns the complete Teamtailor result only after every page succeeds", async () => {
    const target = { provider: "teamtailor", token: "vendor", boardUrl: "https://vendor.teamtailor.com" } as const;
    const root = "https://vendor.teamtailor.com/jobs.rss";
    const { io, calls } = fixtureIo({
      [root]: teamtailorFeed(0, 100, "Vendor"),
      [`${root}?offset=100`]: teamtailorFeed(100, 1, "Vendor"),
    });

    const result = await readCareerBoard(io, target);
    expect(result).toMatchObject({ status: "found", jobs: expect.arrayContaining([expect.objectContaining({ externalId: "100" })]) });
    if (result.status === "found") expect(result.jobs).toHaveLength(101);
    expect(calls).toContain(`${root}?offset=100`);
  });

  it("does not return the first page when a later Teamtailor page fails", async () => {
    const target = { provider: "teamtailor", token: "vendor", boardUrl: "https://vendor.teamtailor.com" } as const;
    const root = "https://vendor.teamtailor.com/jobs.rss";
    const { io } = fixtureIo({ [root]: teamtailorFeed(0, 100, "Vendor") });

    expect(await readCareerBoard(io, target)).toEqual({ status: "failed", reason: "http_error" });
  });

  it.each(["bamboohr", "rippling"] as const)("makes no reads for prohibited %s boards", async provider => {
    const target = careerTargets("vendor").find(candidate => candidate.provider === provider);
    if (!target) throw new Error(`Expected a ${provider} target`);
    const { io, calls } = fixtureIo({});

    expect(await readCareerBoard(io, target)).toEqual({ status: "absent" });
    expect(calls).toEqual([]);
  });
});
