import { describe, expect, it } from "vitest";
import type { BoardIo } from "../discoveredJobBoards";
import { probeCareerBoard } from "./careerBoards";

const company = { name: "Example", domain: "example.com" };
const target = { provider: "teamtailor", token: "example", boardUrl: "https://example.teamtailor.com" } as const;
function feed(start: number, count: number): string {
  return `<rss><channel><title>Example</title>${Array.from({ length: count }, (_, i) => `<item><guid>${start + i}</guid><title>Engineer</title><link>https://example.teamtailor.com/jobs/${start + i}</link></item>`).join("")}</channel></rss>`;
}
function ioFor(pages: Record<string, string>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  return { calls, io: {
    json: async () => ({ ok: false, reason: "http_error", status: 404 }),
    text: async url => {
      calls.push(url);
      const text = pages[url];
      return text === undefined ? { ok: false, reason: "http_error", status: 404 } : { ok: true, text, bytes: text.length };
    },
    leverPace: async () => undefined,
  } };
}
describe("Teamtailor complete RSS board", () => {
  it("loads the next page after the provider's 100-job default", async () => {
    const { io, calls } = ioFor({
      "https://example.teamtailor.com/jobs.rss": feed(0, 100),
      "https://example.teamtailor.com/jobs.rss?offset=100": feed(100, 1),
    });
    const result = await probeCareerBoard(io, target, company);
    expect(result.status).toBe("found");
    if (result.status !== "found") throw new Error("Expected complete RSS board");
    expect(result.jobs).toHaveLength(101);
    expect(calls).toContain("https://example.teamtailor.com/jobs.rss?offset=100");
  });
  it("does not present an unreadable later page as a complete first page", async () => {
    const { io } = ioFor({ "https://example.teamtailor.com/jobs.rss": feed(0, 100) });
    expect(await probeCareerBoard(io, target, company)).toMatchObject({ status: "failed" });
  });
  it("refuses a server that ignores the offset instead of duplicating jobs", async () => {
    const { io } = ioFor({
      "https://example.teamtailor.com/jobs.rss": feed(0, 100),
      "https://example.teamtailor.com/jobs.rss?offset=100": feed(0, 100),
    });
    expect(await probeCareerBoard(io, target, company)).toMatchObject({ status: "failed" });
  });
});
