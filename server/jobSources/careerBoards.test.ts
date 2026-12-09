import { describe, expect, it } from "vitest";
import type { BoardIo } from "../discoveredJobBoards";
import { probeCareerBoard } from "./careerBoards";

function fixtureIo(world: Record<string, string | object>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    text: async url => {
      calls.push(url);
      const hit = world[url];
      return typeof hit === "string"
        ? { ok: true, text: hit, bytes: hit.length }
        : { ok: false, reason: "http_error", status: 404 };
    },
    json: async url => {
      calls.push(url);
      const hit = world[url];
      return typeof hit === "object" && hit !== null
        ? { ok: true, payload: hit, bytes: 1 }
        : { ok: false, reason: "http_error", status: 404 };
    },
    leverPace: async () => undefined,
  };
  return { io, calls };
}

describe("probeCareerBoard empty and self-named guessed boards (P0-discovered-empty-board, D-500)", () => {
  it("treats empty Workable widget boards for Microsoft and Razorpay as absent when guessed by slug", async () => {
    const microsoft = { name: "Microsoft", domain: "microsoft.com" };
    const razorpay = { name: "Razorpay", domain: "razorpay.com" };
    const { io } = fixtureIo({
      "https://apply.workable.com/api/v1/widget/accounts/microsoft": {
        name: "Microsoft",
        description: "",
        jobs: [],
      },
      "https://apply.workable.com/api/v1/widget/accounts/razorpay": {
        name: "Razorpay",
        description: null,
        jobs: [],
      },
    });

    expect(
      await probeCareerBoard(
        io,
        { provider: "workable", token: "microsoft", boardUrl: "https://apply.workable.com/microsoft/" },
        microsoft,
      ),
    ).toEqual({ status: "absent" });

    expect(
      await probeCareerBoard(
        io,
        { provider: "workable", token: "razorpay", boardUrl: "https://apply.workable.com/razorpay/" },
        razorpay,
      ),
    ).toEqual({ status: "absent" });
  });

  it("still accepts an empty career board when the official careers page links to it directly", async () => {
    const company = { name: "Example", domain: "example.com" };
    const { io } = fixtureIo({
      "https://apply.workable.com/api/v1/widget/accounts/example": {
        name: "Example",
        description: "",
        jobs: [],
      },
    });

    const result = await probeCareerBoard(
      io,
      {
        provider: "workable",
        token: "example",
        boardUrl: "https://apply.workable.com/example/",
        officialLink: true,
      },
      company,
    );
    expect(result).toMatchObject({
      status: "found",
      provider: "workable",
      boardUrl: "https://apply.workable.com/example/",
      jobs: [],
    });
  });

  it("treats an empty guessed Recruitee or Personio feed as absent without fetching the HTML page for name evidence", async () => {
    const company = { name: "Swiggy", domain: "swiggy.com" };
    const { io, calls } = fixtureIo({
      "https://swiggy.recruitee.com/api/offers/": { offers: [] },
    });

    const result = await probeCareerBoard(
      io,
      { provider: "recruitee", token: "swiggy", boardUrl: "https://swiggy.recruitee.com" },
      company,
    );
    expect(result).toEqual({ status: "absent" });
    expect(calls).not.toContain("https://swiggy.recruitee.com");
  });
});
