import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readFile: vi.fn<() => Promise<string>>() }));
vi.mock("node:fs/promises", () => ({ readFile: mocks.readFile }));

const fixture = () => JSON.stringify({
  version: 1,
  attribution: "Place data: GeoNames",
  license: "https://creativecommons.org/licenses/by/4.0/",
  modified: "Filtered, normalized and coordinates rounded to two decimals.",
  sources: ["cities15000.zip", "admin1CodesASCII.txt", "countryInfo.txt"].map(file => ({
    file, url: `https://download.geonames.org/export/dump/${file}`, sha256: "a".repeat(64),
  })),
  places: [{ kind: "country", id: 1269750, name: "India", asciiName: "India", aliases: ["IN"], countryCode: "IN", population: 1_400_000_000 }],
});

beforeEach(() => {
  vi.resetModules();
  mocks.readFile.mockReset();
});

describe("bundled gazetteer loader", () => {
  it("shares the in-flight load and caches the successful index", async () => {
    const pending = Promise.withResolvers<string>();
    mocks.readFile.mockReturnValueOnce(pending.promise);
    const { loadGazetteer } = await import("./gazetteer");
    const loading = loadGazetteer();
    expect(loadGazetteer()).toBe(loading);
    expect(mocks.readFile).toHaveBeenCalledTimes(1);

    pending.resolve(fixture());
    const index = await loading;
    expect(index.search("IN", { exact: true })[0]?.place.name).toBe("India");
    expect(loadGazetteer()).toBe(loading);
    expect(await loadGazetteer()).toBe(index);
    expect(mocks.readFile).toHaveBeenCalledTimes(1);
  });

  it("shares a failed read, then allows one later load to recover", async () => {
    const failure = new Error("fixture read unavailable");
    const pending = Promise.withResolvers<string>();
    mocks.readFile.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(fixture());
    const { loadGazetteer } = await import("./gazetteer");
    const loading = loadGazetteer();
    const concurrent = loadGazetteer();
    expect(concurrent).toBe(loading);
    const failed = Promise.allSettled([loading, concurrent]);
    pending.reject(failure);
    expect(await failed).toEqual([
      { status: "rejected", reason: failure }, { status: "rejected", reason: failure },
    ]);
    expect(mocks.readFile).toHaveBeenCalledTimes(1);

    const retry = loadGazetteer();
    expect(retry).not.toBe(loading);
    expect(loadGazetteer()).toBe(retry);
    const index = await retry;
    expect(index.get(1269750)?.name).toBe("India");
    expect(loadGazetteer()).toBe(retry);
    expect(mocks.readFile).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["JSON", "{"],
    ["schema", JSON.stringify({ version: 2 })],
  ])("retries after invalid %s without caching the rejection", async (_kind, invalid) => {
    mocks.readFile.mockResolvedValueOnce(invalid).mockResolvedValueOnce(fixture());
    const { loadGazetteer } = await import("./gazetteer");
    await expect(loadGazetteer()).rejects.toThrow();
    const index = await loadGazetteer();
    expect(index.get(1269750)?.name).toBe("India");
    expect(await loadGazetteer()).toBe(index);
    expect(mocks.readFile).toHaveBeenCalledTimes(2);
  });
});
