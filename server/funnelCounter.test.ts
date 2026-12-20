import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb }));

import { funnelDayKey, incrementFunnelStep, isFunnelCounterStep, isJourneyDevice, isJourneySource } from "./funnelCounter";

const NOW = Date.parse("2026-12-21T23:30:00.000Z");

function sqlText(query: unknown): string {
  const chunks = (query as { queryChunks?: unknown[] }).queryChunks ?? [];
  return chunks.map(chunk => {
    const value = chunk && typeof chunk === "object" ? (chunk as { value?: unknown }).value : undefined;
    return Array.isArray(value) ? value.join("") : String(chunk);
  }).join("");
}

beforeEach(() => {
  mocks.getDb.mockReset();
});

describe("funnel counter (D-937)", () => {
  it("validates the closed step, source and device labels", () => {
    expect(isFunnelCounterStep("landing_link_valid")).toBe(true);
    expect(isFunnelCounterStep("ask_link_valid")).toBe(true);
    expect(isFunnelCounterStep("visit")).toBe(false);
    expect(isJourneySource("search")).toBe(true);
    expect(isJourneySource("carrier_pigeon")).toBe(false);
    expect(isJourneyDevice("mobile")).toBe(true);
    expect(isJourneyDevice("toaster")).toBe(false);
  });

  it("computes the UTC day key in JS, never the database clock", () => {
    expect(funnelDayKey(NOW)).toBe("2026-12-21");
    expect(funnelDayKey(Date.parse("2026-12-22T00:00:00.000Z"))).toBe("2026-12-22");
  });

  it("issues one upsert for the UTC day, closed labels and a count of one", async () => {
    const execute = vi.fn(async () => [[], []]);
    mocks.getDb.mockResolvedValue({ execute });
    await expect(incrementFunnelStep("landing_link_valid", "search", "mobile", NOW)).resolves.toBe(true);
    expect(execute).toHaveBeenCalledTimes(1);
    const text = sqlText(execute.mock.calls[0][0]);
    expect(text).toContain("INSERT INTO funnelDaily (`day`, `step`, `source`, `device`, `count`)");
    expect(text).toContain("2026-12-21");
    expect(text).toContain("landing_link_valid");
    expect(text).toContain("search");
    expect(text).toContain("mobile");
    expect(text).toContain("ON DUPLICATE KEY UPDATE `count` = `count` + 1");
    expect(text).not.toMatch(/NOW\(\)|CURRENT_TIMESTAMP|userId|email|ip|userAgent|referrer/i);
  });

  it("does nothing for a label outside its closed set", async () => {
    const execute = vi.fn(async () => [[], []]);
    mocks.getDb.mockResolvedValue({ execute });
    await expect(incrementFunnelStep("visit" as never, "search", "mobile", NOW)).resolves.toBe(false);
    await expect(incrementFunnelStep("landing_link_valid", "carrier_pigeon" as never, "mobile", NOW)).resolves.toBe(false);
    await expect(incrementFunnelStep("landing_link_valid", "search", "toaster" as never, NOW)).resolves.toBe(false);
    expect(execute).not.toHaveBeenCalled();
  });

  it("swallows a write failure and a missing database so a preview never fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.getDb.mockResolvedValue({ execute: vi.fn(async () => { throw new Error("table missing"); }) });
    await expect(incrementFunnelStep("ask_link_valid", "direct", "desktop", NOW)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledWith("[funnelCounter] visit increment failed", "table missing");
    mocks.getDb.mockResolvedValue(null);
    await expect(incrementFunnelStep("ask_link_valid", "direct", "desktop", NOW)).resolves.toBe(false);
    warn.mockRestore();
  });
});
