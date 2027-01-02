import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createStore: vi.fn() }));
vi.mock("./companyReferralDemandRoutes", () => ({ createDrizzleCompanyReferralDemandStore: mocks.createStore }));

import {
  formatWishDemandEmail, readWishDemandRanking,
  WISH_DEMAND_EMAIL_LIMIT, WISH_DEMAND_EMAIL_UNAVAILABLE,
} from "./wishDemandEmail";

const firstAskedAt = "2026-12-01T10:00:00.000Z";
const lastAskedAt = "2026-12-03T11:30:00.000Z";
const rows = [
  { companySlug: "acme", seekers: 2, firstAskedAt, lastAskedAt },
  { companySlug: "globex", seekers: 1, firstAskedAt: "2026-12-02T09:15:00.000Z", lastAskedAt: "2026-12-02T09:15:00.000Z" },
];

describe("formatWishDemandEmail (D-064 Monday wish-demand ranking)", () => {
  it("renders the header, each ranked row with singular/plural wording and dates, and the panel link", () => {
    const text = formatWishDemandEmail(rows);
    expect(text.split("\n")).toEqual([
      "Wish demand (D-064)",
      "Signed-in people who asked to be referred at a company where no verified employee has joined yet, most first. Counts and dates only.",
      `- acme: 2 people asked, first asked ${firstAskedAt}, last asked ${lastAskedAt}`,
      "- globex: 1 person asked, first asked 2026-12-02T09:15:00.000Z, last asked 2026-12-02T09:15:00.000Z",
      "Live panel: https://skipwait.me/admin/flow-health",
    ]);
  });

  it("prints only the section header, the none line and the panel link for an empty ranking", () => {
    expect(formatWishDemandEmail([]).split("\n")).toEqual([
      "Wish demand (D-064)",
      "Signed-in people who asked to be referred at a company where no verified employee has joined yet, most first. Counts and dates only.",
      "Wish demand: none.",
      "Live panel: https://skipwait.me/admin/flow-health",
    ]);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["non-array", { companies: rows }],
    ["negative seekers", [{ ...rows[0], seekers: -1 }]],
    ["unknown key", [{ ...rows[0], email: "private-canary@example.test" }]],
    ["bad slug", [{ ...rows[0], companySlug: "Acme Corp" }]],
    ["non-ISO date", [{ ...rows[0], lastAskedAt: "3 Dec 2026" }]],
    ["missing date", [{ companySlug: "acme", seekers: 1, firstAskedAt }]],
  ])("answers the unavailable sentence and no counts for %s input", (_name, input) => {
    const text = formatWishDemandEmail(input);
    expect(text).toBe(WISH_DEMAND_EMAIL_UNAVAILABLE);
    expect(text).not.toMatch(/person asked|people asked|acme|globex|Live panel/);
  });

  it("carries no email address, user id or request text", () => {
    const text = formatWishDemandEmail(rows);
    expect(text).not.toMatch(/@|userId|seeker@|candidate|request/i);
  });

  it("reads the ranked store with the limit it was given and defaults to the admin route's 50", async () => {
    const ranked = vi.fn(async () => rows);
    mocks.createStore.mockResolvedValue({ ranked });
    expect(await readWishDemandRanking(12)).toEqual(rows);
    expect(ranked).toHaveBeenCalledWith(12);
    expect(await readWishDemandRanking()).toEqual(rows);
    expect(ranked).toHaveBeenLastCalledWith(WISH_DEMAND_EMAIL_LIMIT);
    expect(WISH_DEMAND_EMAIL_LIMIT).toBe(50);
  });
});

describe("readWishDemandRanking", () => {
  beforeEach(() => { mocks.createStore.mockReset(); });
  it("rejects when the ranked store or its read is unavailable so the caller renders the unavailable sentence", async () => {
    mocks.createStore.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(readWishDemandRanking()).rejects.toThrow("database unavailable");
    mocks.createStore.mockResolvedValueOnce({ ranked: vi.fn(async () => { throw new Error("ranking read failed"); }) });
    await expect(readWishDemandRanking()).rejects.toThrow("ranking read failed");
  });
});
