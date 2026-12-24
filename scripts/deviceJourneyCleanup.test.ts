import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEVICE_LEFTOVER_AGE_MS, deviceRunCleanup, deviceRunMarker, sweepDeviceRun } from "./deviceJourneyCleanup.mjs";

// BUG-5226: the real-device journey left its demo request pending when the send's answer was never seen (requestId
// stayed null, so nothing was withdrawn and nothing was logged) or when Accept went through but the device never showed
// it (so the referrer never stepped back and the seeker could not withdraw). Fictional ids and uuids only.
const RUN = "3f2b8c1e-5a4d-4e6f-9b7a-0c1d2e3f4a5b";
const OTHER = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const marker = deviceRunMarker(RUN);
const note = (uuid: string) => `QA device ${uuid} I build and operate reliable services, and I test their recovery paths.\nI explain.`;
const row = (id: number, status: string, over: Record<string, unknown> = {}) => ({ id, status, pitch: note(RUN), companyDomain: "wipro.com", ...over });

describe("which requests are this run's own", () => {
  it("names the run by its uuid", () => {
    expect(marker).toBe(`QA device ${RUN}`);
    expect(() => deviceRunMarker("not-a-uuid")).toThrow();
  });

  it("plans a step back for an accepted request and a withdraw for a pending one", () => {
    expect(deviceRunCleanup([row(41, "approved"), row(42, "pending"), row(43, "withdrawn"), row(44, "intro_made")], marker))
      .toEqual({ stepBack: [41], withdraw: [42], referred: [44] });
  });

  it("never touches another request of the demo seeker's", () => {
    const rows = [
      row(51, "pending", { pitch: note(OTHER) }),
      row(52, "pending", { pitch: "QA referrer journey request: accepted, stepped back or passed by this run, then withdrawn." }),
      row(53, "pending", { companyDomain: "example.com" }),
      row(54, "pending", { pitch: `Earlier line\n${note(RUN)}` }),
      row(55, "pending", { pitch: `QA device ${RUN}0 longer token` }),
      row(56, "pending", { pitch: null }),
      { id: "57", status: "pending", pitch: note(RUN), companyDomain: "wipro.com" },
    ];
    expect(deviceRunCleanup(rows, marker)).toEqual({ stepBack: [], withdraw: [], referred: [] });
    expect(deviceRunCleanup(null, marker)).toEqual({ stepBack: [], withdraw: [], referred: [] });
    expect(deviceRunCleanup([row(58, "pending")], "QA device")).toEqual({ stepBack: [], withdraw: [], referred: [] });
  });
});

describe("leftovers of earlier device runs (the 13 left before this fix)", () => {
  const NOW = Date.parse("2026-12-24T07:00:00.000Z");
  const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
  const old = (id: number, status: string, over: Record<string, unknown> = {}) => row(id, status, { pitch: note(OTHER), createdAt: ago(180), ...over });

  it("waits longer than the device job's 60-minute limit, so a run still going is never touched", () => {
    expect(DEVICE_LEFTOVER_AGE_MS).toBe(2 * 60 * 60_000);
  });

  it("also clears another device run's request once it is older than that", () => {
    const rows = [old(101, "pending"), old(102, "approved"), old(103, "withdrawn"), row(104, "pending")];
    expect(deviceRunCleanup(rows, marker, { nowMs: NOW })).toEqual({ stepBack: [102], withdraw: [101, 104], referred: [] });
  });

  it("leaves a younger, undated or unreadable one, and every request that is not a device run's", () => {
    const rows = [
      old(111, "pending", { createdAt: ago(119) }),
      old(112, "pending", { createdAt: null }),
      old(113, "pending", { createdAt: "yesterday" }),
      old(114, "pending", { createdAt: ago(-5) }),
      old(115, "pending", { pitch: "QA referrer journey request: accepted, stepped back or passed by this run, then withdrawn." }),
      old(116, "pending", { pitch: "QA device not-a-uuid I build" }),
      old(117, "pending", { companyDomain: "example.com" }),
      old(118, "intro_made"),
    ];
    expect(deviceRunCleanup(rows, marker, { nowMs: NOW })).toEqual({ stepBack: [], withdraw: [], referred: [] });
  });

  it("never clears another run's request without a clock", () => {
    expect(deviceRunCleanup([old(121, "pending")], marker)).toEqual({ stepBack: [], withdraw: [], referred: [] });
  });

  it("sweeps older leftovers with the run's own, and counts them apart", async () => {
    const fake = server([old(131, "pending"), old(132, "approved"), row(133, "pending")]);
    const result = await sweepDeviceRun({ marker, as: fake.as, get: fake.get, post: fake.post, nowMs: NOW });
    expect(result.problems).toEqual([]);
    expect(result.undone).toEqual([132, 131, 133]);
    expect(result.earlier).toBe(2);
    expect([...fake.rows.values()].map(entry => entry.status)).toEqual(["withdrawn", "withdrawn", "withdrawn"]);
  });
});

type Reply = { status: number; body: unknown };

/** The demo seeker's list as the server keeps it, with the two routes the cleanup buttons call. */
function server(initial: ReturnType<typeof row>[], options: { listFails?: boolean; withdrawFails?: number[]; signInFails?: string; startAs?: string } = {}) {
  const rows = new Map(initial.map(entry => [entry.id, { ...entry }]));
  let role: string | null = options.startAs ?? null;
  const calls: string[] = [];
  const as = async (next: "seeker" | "referrer") => {
    if (options.signInFails === next) throw new Error(`${next} sign-in failed`);
    calls.push(`as ${next}`);
    role = next;
  };
  const get = async (path: string): Promise<Reply> => {
    calls.push(`GET ${path} as ${role}`);
    if (path !== "/api/company-referrals/mine" || role !== "seeker" || options.listFails) return { status: 500, body: null };
    return { status: 200, body: { requests: [...rows.values()] } };
  };
  const post = async (path: string): Promise<Reply> => {
    calls.push(`POST ${path} as ${role}`);
    const match = /^\/api\/company-referrals\/(\d+)\/(step-back|withdraw)$/.exec(path);
    const target = match ? rows.get(Number(match[1])) : undefined;
    if (!match || !target) return { status: 404, body: { error: "not found" } };
    if (match[2] === "step-back") {
      if (role !== "referrer" || target.status !== "approved") return { status: 409, body: { error: "no" } };
      target.status = "pending";
      return { status: 200, body: { steppedBack: true, reason: "stepped_back" } };
    }
    if (role !== "seeker" || target.status !== "pending" || options.withdrawFails?.includes(target.id)) return { status: 409, body: { error: "no" } };
    target.status = "withdrawn";
    return { status: 200, body: { withdrawn: true } };
  };
  return { rows, calls, as, get, post };
}

describe("the sweep after the on-screen cleanup", () => {
  it("withdraws the request a send created when its answer was never seen", async () => {
    const fake = server([row(61, "pending"), row(62, "pending", { pitch: note(OTHER) })]);
    const result = await sweepDeviceRun({ marker, as: fake.as, get: fake.get, post: fake.post });
    expect(result).toEqual({ undone: [61], remaining: [], referred: [], earlier: 0, problems: [] });
    expect(fake.rows.get(61)?.status).toBe("withdrawn");
    expect(fake.rows.get(62)?.status).toBe("pending");
  });

  it("steps back an Accept the device never confirmed, then withdraws it", async () => {
    const fake = server([row(71, "approved")]);
    const result = await sweepDeviceRun({ marker, as: fake.as, get: fake.get, post: fake.post });
    expect(result).toEqual({ undone: [71], remaining: [], referred: [], earlier: 0, problems: [] });
    expect(fake.calls).toEqual([
      "as seeker", "GET /api/company-referrals/mine as seeker",
      "as referrer", "POST /api/company-referrals/71/step-back as referrer",
      "as seeker", "GET /api/company-referrals/mine as seeker",
      "POST /api/company-referrals/71/withdraw as seeker",
      "GET /api/company-referrals/mine as seeker",
    ]);
  });

  it("only reads when the on-screen cleanup already withdrew it, and signs in only when needed", async () => {
    const fake = server([row(81, "withdrawn")]);
    const result = await sweepDeviceRun({ marker, as: fake.as, get: fake.get, post: fake.post });
    expect(result).toEqual({ undone: [], remaining: [], referred: [], earlier: 0, problems: [] });
    expect(fake.calls).toEqual(["as seeker", "GET /api/company-referrals/mine as seeker"]);
  });

  it("reports what is still open after a refused withdraw, by the list it reads again", async () => {
    const fake = server([row(91, "pending")], { withdrawFails: [91] });
    const result = await sweepDeviceRun({ marker, as: fake.as, get: fake.get, post: fake.post });
    expect(result.remaining).toEqual([91]);
    expect(result.undone).toEqual([]);
    expect(result.problems.join(" ")).toContain("1 request of this run is still open");
  });

  it("reports a referred request it cannot undo", async () => {
    const fake = server([row(92, "intro_made")]);
    const result = await sweepDeviceRun({ marker, as: fake.as, get: fake.get, post: fake.post });
    expect(result.referred).toEqual([92]);
    expect(result.problems.join(" ")).toContain("marked referred");
  });

  it("says the cleanup is unverified when the list cannot be read or a sign-in fails, and never throws", async () => {
    const unread = server([row(93, "pending")], { listFails: true });
    expect((await sweepDeviceRun({ marker, as: unread.as, get: unread.get, post: unread.post })).problems.join(" "))
      .toContain("could not be listed; cleanup is unverified");
    const locked = server([row(94, "approved")], { signInFails: "referrer" });
    const result = await sweepDeviceRun({ marker, as: locked.as, get: locked.get, post: locked.post });
    expect(result.problems.join(" ")).toContain("referrer sign-in failed");
    expect(locked.rows.get(94)?.status).toBe("approved");
  });

  it("skips the first sign-in when the page is already the seeker's", async () => {
    const fake = server([row(95, "pending")], { startAs: "seeker" });
    const result = await sweepDeviceRun({ marker, as: fake.as, get: fake.get, post: fake.post, signedInAs: "seeker" });
    expect(result.undone).toEqual([95]);
    expect(fake.calls).toEqual([
      "GET /api/company-referrals/mine as seeker",
      "POST /api/company-referrals/95/withdraw as seeker",
      "GET /api/company-referrals/mine as seeker",
    ]);
  });
});

describe("the device journey wiring", () => {
  const journeys = readFileSync(path.join(__dirname, "..", "e2e/devices/journeys.ts"), "utf8");

  it("starts the note with the run's marker and sweeps after every tapped send", () => {
    expect(journeys).toContain("const marker = deviceRunMarker(randomUUID());");
    expect(journeys).toContain("`${marker} I build and operate reliable services");
    expect(journeys.indexOf("sendTapped = true;")).toBeGreaterThan(-1);
    expect(journeys.indexOf("sendTapped = true;")).toBeLessThan(journeys.indexOf('name: "Send referral request"'));
    expect(journeys).toMatch(/if \(sendTapped\) \{\s+const swept = await sweepDeviceRun\(/);
    expect(journeys).toContain("nowMs: Date.now(),");
  });
});
