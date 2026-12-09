import { beforeEach, describe, expect, it } from "vitest";
import type { BoardIo } from "../discoveredJobBoards";
import { lookupDiscoveredCompanyJobs, resetDiscoveredJobsCache } from "../discoveredCompanyJobs";
import { noBoardHere, probeCareerBoard } from "./careerBoards";
import { nothingToReadHere } from "./officialCareers";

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

// Follow-up to P0-discovered-empty-board (D-500). Replayed from the real providers on Dec 9 2026: with the empty
// Workable tenant treated as absent, Microsoft, Razorpay, Google and Deloitte still answered "degraded" ("We
// couldn't reach the careers board just now"), never "none", because one provider's "no such tenant" answer was
// read as a failed read.
type Refusal = { ok: false; reason: "redirect_refused" | "http_error" | "network_error"; status?: number };
const isRefusal = (hit: unknown): hit is Refusal => typeof hit === "object" && hit !== null && "ok" in hit && hit.ok === false;
/** Like fixtureIo, and a URL may also answer with a refused read. Anything unlisted is a 404. */
function refusingIo(world: Record<string, string | object>): { io: BoardIo; calls: string[] } {
  const calls: string[] = [];
  const io: BoardIo = {
    text: async url => { calls.push(url); const hit = world[url]; return isRefusal(hit) ? hit : typeof hit === "string" ? { ok: true, text: hit, bytes: hit.length } : { ok: false, reason: "http_error", status: 404 }; },
    json: async url => { calls.push(url); const hit = world[url]; return isRefusal(hit) ? hit : typeof hit === "object" && hit !== null ? { ok: true, payload: hit, bytes: 1 } : { ok: false, reason: "http_error", status: 404 }; },
    leverPace: async () => undefined,
  };
  return { io, calls };
}
/** What Recruitee answers for every tenant it does not host: robots.txt -> 301 recruitee.com/careers_not_hosted. */
const NOT_HOSTED: Refusal = { ok: false, reason: "redirect_refused", status: 301 };
const widget = (token: string) => `https://apply.workable.com/api/v1/widget/accounts/${token}`;
const EMPTY_WIDGET = (name: string) => ({ name, description: "", jobs: [] });
const microsoft = { name: "Microsoft", domain: "microsoft.com" };
const razorpay = { name: "Razorpay", domain: "razorpay.com" };
const swiggy = { name: "Swiggy", domain: "swiggy.com" };

describe("a tenant the provider does not host is absent, not a failed read (D-500 follow-up)", () => {
  beforeEach(() => resetDiscoveredJobsCache());

  it("reads a definitive answer as no board, and anything a retry could change as a failure", () => {
    expect(noBoardHere({ reason: "redirect_refused", status: 301 })).toBe(true);
    expect(noBoardHere({ reason: "refused_host" })).toBe(true);
    expect(noBoardHere({ reason: "http_error", status: 404 })).toBe(true);
    expect(noBoardHere({ reason: "http_error", status: 410 })).toBe(true);
    for (const failure of [{ reason: "network_error" }, { reason: "http_error", status: 500 }, { reason: "http_error", status: 429 }, { reason: "http_error", status: 403 }, { reason: "over_cap" }, { reason: "invalid_json" }, { reason: "unsafe_destination" }]) {
      expect(noBoardHere(failure)).toBe(false);
    }
  });

  it("is absent when its robots.txt redirects away, as Recruitee does for an unknown tenant", async () => {
    const { io, calls } = refusingIo({ "https://microsoft.recruitee.com/robots.txt": NOT_HOSTED });
    expect(await probeCareerBoard(io, { provider: "recruitee", token: "microsoft", boardUrl: "https://microsoft.recruitee.com" }, microsoft)).toEqual({ status: "absent" });
    expect(calls).toEqual(["https://microsoft.recruitee.com/robots.txt"]);
  });

  it("still fails, never absent, when the provider could not be reached", async () => {
    const { io } = refusingIo({ "https://microsoft.recruitee.com/robots.txt": { ok: false, reason: "network_error" } });
    expect(await probeCareerBoard(io, { provider: "recruitee", token: "microsoft", boardUrl: "https://microsoft.recruitee.com" }, microsoft)).toEqual({ status: "failed", reason: "network_error" });
  });

  it.each([
    ["Microsoft", microsoft],
    ["Razorpay", razorpay],
  ])("lets the %s lookup settle on none instead of degraded (the live Dec 9 answers, replayed)", async (name, company) => {
    const token = company.domain.split(".")[0] ?? "";
    const { io } = refusingIo({ [widget(token)]: EMPTY_WIDGET(name), [`https://${token}.recruitee.com/robots.txt`]: NOT_HOSTED });
    expect(await lookupDiscoveredCompanyJobs(company, { io })).toMatchObject({ state: "none", source: null, jobs: [], total: 0 });
  });

  it("caches that settled none, so the same company is not re-read on every visit", async () => {
    const { io, calls } = refusingIo({ [widget("microsoft")]: EMPTY_WIDGET("Microsoft"), "https://microsoft.recruitee.com/robots.txt": NOT_HOSTED });
    await lookupDiscoveredCompanyJobs(microsoft, { io });
    const reads = calls.length;
    expect((await lookupDiscoveredCompanyJobs(microsoft, { io })).state).toBe("none");
    expect(calls).toHaveLength(reads);
  });

  it("keeps the lookup degraded while a provider is genuinely unreachable", async () => {
    const { io } = refusingIo({ [widget("microsoft")]: EMPTY_WIDGET("Microsoft"), "https://microsoft.recruitee.com/robots.txt": { ok: false, reason: "network_error" } });
    expect((await lookupDiscoveredCompanyJobs(microsoft, { io })).state).toBe("degraded");
  });
});

describe("a company site that will not serve our crawler is skipped, not a failed read (D-500 follow-up)", () => {
  beforeEach(() => resetDiscoveredJobsCache());

  it("skips a page the site refuses or does not have, and fails only on what a retry could fix", () => {
    for (const status of [401, 403, 404, 410, 451]) expect(nothingToReadHere({ reason: "http_error", status })).toBe(true);
    for (const reason of ["refused_host", "unsafe_destination", "redirect_refused"]) expect(nothingToReadHere({ reason })).toBe(true);
    for (const failure of [{ reason: "network_error" }, { reason: "http_error", status: 500 }, { reason: "http_error", status: 503 }, { reason: "http_error", status: 429 }, { reason: "http_error" }, { reason: "over_cap" }]) {
      expect(nothingToReadHere(failure)).toBe(false);
    }
  });

  it("settles on none when robots.txt answers 403, as www.swiggy.com does", async () => {
    const { io } = refusingIo({
      "https://www.swiggy.com/robots.txt": { ok: false, reason: "http_error", status: 403 },
      "https://swiggy.com/robots.txt": NOT_HOSTED,
      "https://careers.swiggy.com/robots.txt": NOT_HOSTED,
      "https://swiggy.recruitee.com/robots.txt": NOT_HOSTED,
    });
    expect(await lookupDiscoveredCompanyJobs(swiggy, { io })).toMatchObject({ state: "none", source: null, jobs: [], total: 0 });
  });

  it("stays degraded when the company site is failing, so a later visit checks it again", async () => {
    const { io, calls } = refusingIo({ "https://www.swiggy.com/careers": { ok: false, reason: "http_error", status: 503 } });
    expect((await lookupDiscoveredCompanyJobs(swiggy, { io })).state).toBe("degraded");
    const reads = calls.length;
    await lookupDiscoveredCompanyJobs(swiggy, { io });
    expect(calls.length).toBeGreaterThan(reads);
  });
});
