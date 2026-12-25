import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GazetteerIndex } from "./gazetteer";

const mocks = vi.hoisted(() => ({
  loadGazetteer: vi.fn<() => Promise<GazetteerIndex>>(),
  captureServerError: vi.fn(),
}));
vi.mock("./gazetteer", async importOriginal => ({
  ...await importOriginal<typeof import("./gazetteer")>(),
  loadGazetteer: mocks.loadGazetteer,
}));
vi.mock("./sentry", () => ({ captureServerError: mocks.captureServerError }));

async function fixture(): Promise<GazetteerIndex> {
  const { createGazetteer } = await import("./gazetteer");
  return createGazetteer({
    version: 1,
    attribution: "Place data: GeoNames",
    license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: (["cities15000.zip", "admin1CodesASCII.txt", "countryInfo.txt"] as const).map(file => ({
      file, url: `https://download.geonames.org/export/dump/${file}`, sha256: "a".repeat(64),
    })),
    places: [{ kind: "country", id: 1269750, name: "India", asciiName: "India", aliases: ["IN"], countryCode: "IN", population: 1_400_000_000 }],
  });
}

beforeEach(() => {
  vi.resetModules();
  mocks.loadGazetteer.mockReset();
  mocks.captureServerError.mockReset();
});

describe("bundled job place resolver loader", () => {
  it("shares the in-flight load and caches the successful resolver", async () => {
    const index = await fixture();
    const pending = Promise.withResolvers<GazetteerIndex>();
    mocks.loadGazetteer.mockReturnValueOnce(pending.promise);
    const { loadJobPlaceResolver } = await import("./jobPlaces");
    const loading = loadJobPlaceResolver();
    expect(loadJobPlaceResolver()).toBe(loading);
    expect(mocks.loadGazetteer).toHaveBeenCalledTimes(1);

    pending.resolve(index);
    const resolver = await loading;
    expect(resolver.resolve(["India"]).placeIds).toEqual([1269750]);
    expect(loadJobPlaceResolver()).toBe(loading);
    expect(await loadJobPlaceResolver()).toBe(resolver);
    expect(mocks.loadGazetteer).toHaveBeenCalledTimes(1);
  });

  it("shares a failed load and lets a later caller retry and cache success", async () => {
    const index = await fixture();
    const pending = Promise.withResolvers<GazetteerIndex>();
    const failure = new Error("fixture loader unavailable");
    mocks.loadGazetteer.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(index);
    const { loadJobPlaceResolver } = await import("./jobPlaces");
    const loading = loadJobPlaceResolver();
    const concurrent = loadJobPlaceResolver();
    expect(concurrent).toBe(loading);
    const failed = Promise.allSettled([loading, concurrent]);
    pending.reject(failure);
    expect(await failed).toEqual([
      { status: "rejected", reason: failure }, { status: "rejected", reason: failure },
    ]);
    expect(mocks.loadGazetteer).toHaveBeenCalledTimes(1);

    const retry = loadJobPlaceResolver();
    expect(retry).not.toBe(loading);
    expect(loadJobPlaceResolver()).toBe(retry);
    const resolver = await retry;
    expect(resolver.matcher("India")(["Bengaluru, IN"])).toBe(true);
    expect(loadJobPlaceResolver()).toBe(retry);
    expect(mocks.loadGazetteer).toHaveBeenCalledTimes(2);
    expect(mocks.captureServerError).not.toHaveBeenCalled();
  });

  it("warms in the background while callers share the pending load", async () => {
    const index = await fixture();
    const pending = Promise.withResolvers<GazetteerIndex>();
    mocks.loadGazetteer.mockReturnValueOnce(pending.promise);
    const { loadJobPlaceResolver, warmJobPlaceResolver } = await import("./jobPlaces");

    expect(warmJobPlaceResolver()).toBeUndefined();
    const loading = loadJobPlaceResolver();
    expect(loadJobPlaceResolver()).toBe(loading);
    expect(mocks.loadGazetteer).toHaveBeenCalledTimes(1);
    expect(mocks.captureServerError).not.toHaveBeenCalled();

    pending.resolve(index);
    const resolver = await loading;
    expect(resolver.resolve(["India"]).placeIds).toEqual([1269750]);
    expect(await loadJobPlaceResolver()).toBe(resolver);
    expect(mocks.captureServerError).not.toHaveBeenCalled();
  });

  it("reports a warmup failure once with closed context, then retries only on demand", async () => {
    const index = await fixture();
    const pending = Promise.withResolvers<GazetteerIndex>();
    const failure = new Error("ENOENT: /private/loader-path/resume.json?token=secret");
    mocks.loadGazetteer.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(index);
    const { loadJobPlaceResolver, warmJobPlaceResolver } = await import("./jobPlaces");
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      expect(warmJobPlaceResolver()).toBeUndefined();
      pending.reject(failure);
      await new Promise<void>(resolve => setImmediate(resolve));

      expect(unhandled).not.toHaveBeenCalled();
      expect(mocks.loadGazetteer).toHaveBeenCalledTimes(1);
      expect(mocks.captureServerError).toHaveBeenCalledExactlyOnceWith(
        new Error("Job place resolver warmup failed"),
        { component: "search", phase: "startup", reason: "job_place_resolver_warmup_failed" },
      );
      const [reported] = mocks.captureServerError.mock.calls[0];
      expect(reported).not.toBe(failure);
      expect(reported).not.toHaveProperty("cause");

      const resolver = await loadJobPlaceResolver();
      expect(resolver.matcher("India")(["Bengaluru, IN"])).toBe(true);
      expect(await loadJobPlaceResolver()).toBe(resolver);
      expect(mocks.loadGazetteer).toHaveBeenCalledTimes(2);
      expect(mocks.captureServerError).toHaveBeenCalledTimes(1);
    } finally {
      process.removeListener("unhandledRejection", unhandled);
    }
  });
});
