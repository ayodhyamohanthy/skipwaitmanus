import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCatalogRowValidator, isTransientCatalogError, readCatalogWithRetry } from "./searchRecovery";
import { captureServerError } from "./sentry";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));
beforeEach(() => vi.mocked(captureServerError).mockClear());

const row = {
  id: 1, companyId: 1, companySlug: "acme", companyName: "Acme", title: "Engineer",
  locations: ["Bengaluru"], applyUrl: "https://acme.example/jobs/1", level: 5,
  publishedAt: "2026-12-01T00:00:00.000Z", closedAt: null,
};
const transientErrors = [
  { code: "ECONNRESET" }, { code: "PROTOCOL_CONNECTION_LOST" }, { code: "ETIMEDOUT" },
  { errno: 2006 }, { errno: 2013 },
  new Error("private SQL and query", { cause: { code: "ECONNRESET" } }),
  { cause: { cause: { errno: 2013 } } },
];

describe("one transient catalog retry", () => {
  it.each(transientErrors)("retries once and returns the recovered value (%j)", async failure => {
    const read = vi.fn<() => Promise<string>>().mockRejectedValueOnce(failure).mockResolvedValue("jobs");
    expect(isTransientCatalogError(failure)).toBe(true);
    expect(await readCatalogWithRetry(read)).toBe("jobs");
    expect(read).toHaveBeenCalledTimes(2);
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it.each(transientErrors)("propagates the second failure without a third attempt or an extra report (%j)", async failure => {
    const read = vi.fn<() => Promise<string>>().mockRejectedValue(failure);
    await expect(readCatalogWithRetry(read)).rejects.toBe(failure);
    expect(read).toHaveBeenCalledTimes(2);
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it.each([
    { code: "ER_BAD_FIELD_ERROR" }, { code: "ER_REGEXP_TIME_OUT" }, { errno: 1045 },
    new Error("ECONNRESET is only message text"), null, "ETIMEDOUT",
  ])("does not retry nontransient errors or infer a code from text (%j)", async failure => {
    const read = vi.fn<() => Promise<string>>().mockRejectedValue(failure);
    expect(isTransientCatalogError(failure)).toBe(false);
    await expect(readCatalogWithRetry(read)).rejects.toBe(failure);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("returns a successful first read without retrying", async () => {
    const read = vi.fn(async () => [row]);
    expect(await readCatalogWithRetry(read)).toEqual([row]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("stops on a nontransient second error and handles cyclic causes", async () => {
    const last = new Error("permanent failure");
    const read = vi.fn<() => Promise<string>>().mockRejectedValueOnce({ errno: 2006 }).mockRejectedValue(last);
    await expect(readCatalogWithRetry(read)).rejects.toBe(last);
    expect(read).toHaveBeenCalledTimes(2);
    const cyclic: { cause?: object } = {};
    cyclic.cause = cyclic;
    expect(isTransientCatalogError(cyclic)).toBe(false);
  });
});

describe("catalog validation before matching", () => {
  it("accepts stored JSON and dates through the same strict job field contract", () => {
    const validator = createCatalogRowValidator();
    expect(validator.validate([{ ...row, locations: JSON.stringify(row.locations), publishedAt: new Date(row.publishedAt) }])).toEqual([row]);
    expect(() => validator.assertAvailable()).not.toThrow();
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it.each([
    { locations: "[invalid private JSON" }, { locations: '["Bengaluru",7]' },
    { locations: "null" }, { locations: '[""]' }, { publishedAt: new Date(NaN) },
    { closedAt: new Date(NaN) }, { publishedAt: "not a date" }, { title: "" },
    { applyUrl: "private invalid link" },
  ])("drops a malformed stored value and keeps good jobs (%j)", malformed => {
    const validator = createCatalogRowValidator();
    expect(validator.validate([{ ...row, id: 2, ...malformed }, row])).toEqual([row]);
    expect(() => validator.assertAvailable()).not.toThrow();
    expect(captureServerError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { route: "/api/search", failure: "catalog_row", id: 2 });
    expect(String(vi.mocked(captureServerError).mock.calls[0]?.[0])).not.toContain("private");
  });

  it("reports each positive row id once per request and never coerces invalid ids into telemetry", () => {
    const validator = createCatalogRowValidator();
    const bad = { ...row, id: 2, title: "" };
    validator.validate([bad, { ...bad }, { ...bad, id: -1 }, { ...bad, id: NaN }]);
    validator.validate([bad]);
    expect(captureServerError).toHaveBeenCalledTimes(2);
    expect(vi.mocked(captureServerError).mock.calls.map(call => call[1])).toEqual([
      { route: "/api/search", failure: "catalog_row", id: 2 },
      { route: "/api/search", failure: "catalog_row" },
    ]);
    expect(() => validator.assertAvailable()).toThrow();
    const nextRequest = createCatalogRowValidator();
    nextRequest.validate([bad]);
    expect(captureServerError).toHaveBeenCalledTimes(3);
  });

  it("distinguishes no rows from all-invalid rows across general and local reads", () => {
    const empty = createCatalogRowValidator();
    expect(empty.validate([])).toEqual([]);
    expect(() => empty.assertAvailable()).not.toThrow();
    const mixed = createCatalogRowValidator();
    expect(mixed.validate([{ ...row, title: "" }])).toEqual([]);
    expect(mixed.validate([row])).toEqual([row]);
    expect(() => mixed.assertAvailable()).not.toThrow();
    const invalid = createCatalogRowValidator();
    invalid.validate([{ ...row, title: "" }]);
    invalid.validate([]);
    expect(() => invalid.assertAvailable()).toThrow();
  });
});
