import { describe, expect, it } from "vitest";
import type { BoardIo } from "../discoveredJobBoards";
import { probeOfficialCareers } from "./officialCareers";

// D-1211/D-1253: the worldwide lookup's official-careers probe reads through the shared career reader, so a
// refused host (HCLTech, Wipro, SAP jobs) gets no request at all — robots.txt included — while an allowed
// company's own site is still probed as today.
function recordingIo(): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    text: async (url, host) => {
      calls.push(url);
      return url.endsWith("/robots.txt") ? { ok: true as const, text: "", bytes: 0 } : { ok: true as const, text: "<html></html>", bytes: 13 };
    },
    json: async (url, host) => { calls.push(url); return { ok: false as const, reason: "http_error" as const, status: 404 }; },
    leverPace: async () => undefined,
  };
  return { io, calls };
}

describe("probeOfficialCareers refuses hosts D-1211 refuses", () => {
  it.each(["wipro.com", "hcltech.com"])("makes zero io calls for %s", async domain => {
    const { io, calls } = recordingIo();
    const probes = await probeOfficialCareers(io, { name: domain, domain });
    expect(calls).toEqual([]);
    expect(probes).toEqual([]);
  });

  it("still probes a non-refused domain as today", async () => {
    const { io, calls } = recordingIo();
    await probeOfficialCareers(io, { name: "Example", domain: "example.com" });
    expect(calls).toContain("https://example.com/robots.txt");
    expect(calls).toContain("https://example.com/careers");
  });
});
