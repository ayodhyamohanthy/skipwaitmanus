import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildGazetteer, downloadSource, writeGazetteer } from "./build-gazetteer.mjs";

const country = (code: string, name: string, id: number) => [code, code + "X", "001", "", name, "", "0", "1000000", "AS", "", "", "", "", "", "", "en", String(id), "", ""].join("\t");
const city = (id: number, population = 100000, feature = "PPLA", lat = "12.97194") => [id, "Bengaluru", "Bengaluru", "Bangalore,ಬೆಂಗಳೂರು", lat, "77.59369", "P", feature, "IN", "", "19", "", "", "", population, "", "0", "Asia/Kolkata", "2026-01-01"].join("\t");
const inputs = (cities = city(1277333)) => ({
  "cities15000.zip": zipSync({ "cities15000.txt": strToU8(cities + "\n") }, { mtime: new Date("2026-01-01T00:00:00Z") }),
  "admin1CodesASCII.txt": strToU8("IN.19\tKarnataka\tKarnataka\t1267701\n"),
  "countryInfo.txt": strToU8("# public source\n" + country("IN", "India", 1269750) + "\n"),
});
const dirs: string[] = [];
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

it("builds a versioned hierarchy deterministically and drops small cities and neighbourhoods", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  const rows = [city(1277333), city(10, 15000), city(11, 100000, "PPLX"), city(12, 200, "PPLC")];
  const result = buildGazetteer(inputs(rows.join("\n")));
  expect(result.version).toBe(1);
  expect(result.attribution).toBe("Place data: GeoNames");
  expect(result.sources).toHaveLength(3);
  expect(result.sources.every(source => /^[a-f0-9]{64}$/.test(source.sha256))).toBe(true);
  expect(result.places.map(place => place.id)).toEqual([12, 1267701, 1269750, 1277333]);
  expect(result.places.find(place => place.id === 1277333)).toMatchObject({ aliases: ["Bangalore", "ಬೆಂಗಳೂರು"], regionCode: "IN.19", latitude: 12.97, longitude: 77.59, featureCode: "PPLA" });
  const reordered = buildGazetteer(inputs([...rows].reverse().join("\n")));
  expect(reordered.places).toEqual(result.places);
  vi.setSystemTime(new Date("2026-01-01T00:00:02Z"));
  expect(buildGazetteer(inputs(rows.join("\n")))).toEqual(result);
});

it("keeps an unavailable region null rather than inventing one", () => {
  const result = buildGazetteer({ ...inputs(), "admin1CodesASCII.txt": strToU8("IN.20\tOther\tOther\t99\n") });
  expect(result.places.find(place => place.id === 1277333)).toMatchObject({ regionCode: null });
});

it.each([
  ["truncated city", () => inputs("1\tBengaluru")],
  ["non-numeric coordinate", () => inputs(city(1, 100000, "PPLA", "NaN"))],
  ["out-of-range coordinate", () => inputs(city(1, 100000, "PPLA", "91"))],
  ["duplicate source id", () => inputs(city(1) + "\n" + city(1))],
  ["unknown country", () => ({ ...inputs(), "countryInfo.txt": strToU8(country("US", "United States", 6252001)) })],
  ["duplicate region", () => ({ ...inputs(), "admin1CodesASCII.txt": strToU8("IN.19\tKarnataka\tKarnataka\t1267701\nIN.19\tOther\tOther\t1") })],
  ["empty source", () => ({ ...inputs(), "countryInfo.txt": strToU8("") })],
  ["wrong archive entry", () => ({ ...inputs(), "cities15000.zip": zipSync({ "wrong.txt": strToU8(city(1)) }) })],
])("refuses %s before replacing the last good output", (_label, source) => {
  const dir = mkdtempSync(join(tmpdir(), "gazetteer-test-")); dirs.push(dir);
  const output = join(dir, "gazetteer.json"); writeFileSync(output, "last good output");
  expect(() => writeGazetteer(source(), output)).toThrow();
  expect(readFileSync(output, "utf8")).toBe("last good output");
});

it("runs the CLI offline and produces byte-identical schema-valid data on replay", () => {
  const dir = mkdtempSync(join(tmpdir(), "gazetteer-cli-")); dirs.push(dir);
  for (const [file, bytes] of Object.entries(inputs())) writeFileSync(join(dir, file), bytes);
  const output = join(dir, "gazetteer.json");
  const args = [new URL("./build-gazetteer.mjs", import.meta.url).pathname, "--input-dir", dir, "--output", output];
  const first = spawnSync(process.execPath, args, { encoding: "utf8" });
  expect(first.stderr).toBe(""); expect(first.status).toBe(0);
  const bytes = readFileSync(output, "utf8");
  const second = spawnSync(process.execPath, args, { encoding: "utf8" });
  expect(second.status).toBe(0); expect(readFileSync(output, "utf8")).toBe(bytes);
  expect(JSON.parse(bytes).places).toHaveLength(3);
});

describe("bounded source download", () => {
  it("refuses HTTP errors, redirects and oversized source responses", async () => {
    for (const response of [new Response("down", { status: 503 }), new Response("moved", { status: 302 }), new Response("x", { headers: { "content-length": "999999999" } })]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      await expect(downloadSource("countryInfo.txt")).rejects.toThrow();
    }
  });
  it("never accepts an arbitrary source URL and uses a timeout", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("ok")); vi.stubGlobal("fetch", fetcher);
    expect(new TextDecoder().decode(await downloadSource("countryInfo.txt"))).toBe("ok");
    expect(fetcher).toHaveBeenCalledWith("https://download.geonames.org/export/dump/countryInfo.txt", expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) }));
    await expect(downloadSource("https://example.com/private")).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
