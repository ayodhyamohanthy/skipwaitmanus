import { describe, expect, it } from "vitest";
import type { BoardIo } from "../discoveredJobBoards";
import { careerTargets, probeCareerBoard, TERMS_FORBID_READING } from "./careerBoards";
import { ripplingBoard } from "./ripplingBoard";

const company = { name: "Example", domain: "example.com" };
const id = "96501a74-e7b6-469d-8c69-6fdfd1c83bc0";
const jobs = [{ uuid: id, name: "Engineer", url: `https://ats.rippling.com/example/jobs/${id}` }];
const detailUrl = `https://ats.rippling.com/api/v1/board/example/jobs/${id}`;

function fixtureIo(world: Record<string, string | object>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    text: async url => { calls.push(url); const hit = world[url]; return typeof hit === "string" ? { ok: true, text: hit, bytes: hit.length } : { ok: false, reason: "http_error", status: 404 }; },
    json: async url => { calls.push(url); const hit = world[url]; return typeof hit === "object" ? { ok: true, payload: hit, bytes: 1 } : { ok: false, reason: "http_error", status: 404 }; },
    leverPace: async () => undefined,
  };
  return { io, calls };
}

describe("career sources whose terms forbid automated reading (D-423, D-424 (4))", () => {
  it("lists exactly BambooHR and Rippling", () => {
    expect(Array.from(TERMS_FORBID_READING).sort()).toEqual(["bamboohr", "rippling"]);
  });
  it.each(["bamboohr", "rippling"] as const)("answers absent for %s without any request, robots.txt included", async provider => {
    const target = careerTargets("example").find(candidate => candidate.provider === provider);
    if (!target) throw new Error(`Expected a ${provider} target`);
    const { io, calls } = fixtureIo({
      "https://ats.rippling.com/robots.txt": "User-agent: *\nAllow: /",
      "https://ats.rippling.com/api/v1/board/example/jobs": jobs,
      [detailUrl]: { uuid: id, companyName: "Example", unlistedFromSearch: false, board: { slug: "example" } },
    });
    expect(await probeCareerBoard(io, target, company)).toEqual({ status: "absent" });
    expect(await probeCareerBoard(io, { ...target, officialLink: true }, company)).toEqual({ status: "absent" });
    expect(calls).toEqual([]);
  });
});

describe("Rippling ownership witness (kept fixture-tested while unread)", () => {
  it("takes the board's name and website from its own job detail", async () => {
    const { io } = fixtureIo({ [detailUrl]: { uuid: id, companyName: "Example", unlistedFromSearch: false, board: { slug: "example", boardURL: "https://example.com/careers" } } });
    expect(await ripplingBoard(io, jobs, "example")).toMatchObject({ name: "Example", website: "https://example.com/careers", jobs: [{ title: "Engineer" }] });
  });
  it("asserts no name from an empty list and makes no detail request", async () => {
    const { io, calls } = fixtureIo({});
    expect(await ripplingBoard(io, [], "example")).toEqual({ jobs: [] });
    expect(calls).toEqual([]);
  });
  it.each([
    ["a different board", { slug: "other" }, false],
    ["a test board", { slug: "example", isTest: true }, false],
    ["a board unlisted from search", { slug: "example" }, true],
  ] as const)("rejects a detail for %s", async (_label, board, unlistedFromSearch) => {
    const { io } = fixtureIo({ [detailUrl]: { uuid: id, companyName: "Example", unlistedFromSearch, board } });
    expect(await ripplingBoard(io, jobs, "example")).toEqual({ status: "failed", reason: "invalid_board_evidence" });
  });
});
