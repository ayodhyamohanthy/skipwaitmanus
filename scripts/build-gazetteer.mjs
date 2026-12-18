#!/usr/bin/env node
// GeoNames CC BY 4.0; deterministic rebuilds use cached source bytes and their recorded SHA-256.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { unzipSync } from "fflate";
import { tsImport } from "tsx/esm/api";
const { gazetteerSchema } = await tsImport("../server/gazetteer.ts", import.meta.url);

export const SOURCE_FILES = ["cities15000.zip", "admin1CodesASCII.txt", "countryInfo.txt"];
const BASE = "https://download.geonames.org/export/dump/";
const MAX_BYTES = 30 * 1024 * 1024;
const CURRENT_CITY_CODES = new Set(["PPL", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLA5", "PPLC", "PPLG"]);
const decoder = new TextDecoder("utf-8", { fatal: true });
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const aliases = (values, canonical) => [...new Set(values.map(value => value.trim()).filter(value => value && value.length <= 160 && value !== canonical))].sort(compare);
const integer = (value, field) => {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(`Invalid ${field}`);
  return Number(value);
};
const coordinate = (value, bound) => {
  if (!/^-?\d+(?:\.\d+)?$/.test(value) || Math.abs(Number(value)) > bound) throw new Error("Invalid coordinate");
  return Number(Number(value).toFixed(2));
};
function rows(bytes, file, columns) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_BYTES) throw new Error(`Missing or oversized source: ${file}`);
  const lines = decoder.decode(bytes).split(/\r?\n/).filter(line => line && !line.startsWith("#"));
  if (!lines.length) throw new Error(`Empty source: ${file}`);
  return lines.map((line, index) => {
    const fields = line.split("\t");
    if (fields.length !== columns) throw new Error(`${file}:${index + 1}: expected ${columns} columns`);
    return fields;
  });
}

/** Parse the documented dump format, then validate the entire artifact before publishing it. */
export function buildGazetteer(inputs) {
  if (Object.keys(inputs).sort().join() !== [...SOURCE_FILES].sort().join()) throw new Error("Expected the three GeoNames sources");
  const sources = SOURCE_FILES.map(file => {
    const bytes = inputs[file];
    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_BYTES) throw new Error(`Missing or oversized source: ${file}`);
    return { file, url: BASE + file, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
  const countries = rows(inputs["countryInfo.txt"], "countryInfo.txt", 19).map(row => ({
    kind: "country", id: integer(row[16], "country id"), name: row[4], asciiName: row[4],
    aliases: aliases([row[0], row[1]], row[4]), countryCode: row[0], population: integer(row[7], "country population"),
  }));
  const regions = rows(inputs["admin1CodesASCII.txt"], "admin1CodesASCII.txt", 4).map(row => ({
    kind: "region", id: integer(row[3], "region id"), name: row[1], asciiName: row[2],
    aliases: aliases([row[2]], row[1]), countryCode: row[0].split(".")[0], regionCode: row[0], population: 0,
  }));
  const regionCodes = new Set(regions.map(region => region.regionCode));
  const archive = inputs["cities15000.zip"];
  const files = unzipSync(archive, { filter: file => {
    if (file.name !== "cities15000.txt") return false;
    if (file.originalSize > MAX_BYTES) throw new Error("Oversized city archive entry");
    return true;
  } });
  if (!files["cities15000.txt"]) throw new Error("Missing cities15000.txt archive entry");
  const sourceIds = new Set();
  const cities = rows(files["cities15000.txt"], "cities15000.txt", 19).flatMap(row => {
    const id = integer(row[0], "city id");
    if (sourceIds.has(id)) throw new Error(`Duplicate source city id ${id}`);
    sourceIds.add(id);
    const population = integer(row[14], "city population");
    const latitude = coordinate(row[4], 90), longitude = coordinate(row[5], 180);
    if (row[6] !== "P") throw new Error("Unexpected city feature class");
    if (!CURRENT_CITY_CODES.has(row[7]) || population <= 15000 && row[7] !== "PPLC") return [];
    const regionCode = `${row[8]}.${row[10]}`;
    return [{ kind: "city", id, name: row[1], asciiName: row[2], aliases: aliases(row[3].split(","), row[1]),
      countryCode: row[8], regionCode: regionCodes.has(regionCode) ? regionCode : null,
      population, latitude, longitude, featureCode: row[7] }];
  });
  return gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.", sources,
    places: [...countries, ...regions, ...cities].sort((a, b) => a.id - b.id),
  });
}

export function writeGazetteer(inputs, output) {
  const data = buildGazetteer(inputs);
  const temporary = `${output}.${randomUUID()}.tmp`;
  mkdirSync(dirname(output), { recursive: true });
  try {
    writeFileSync(temporary, JSON.stringify(data) + "\n", { flag: "wx" });
    renameSync(temporary, output);
  } finally { rmSync(temporary, { force: true }); }
  return data;
}


export async function downloadSource(file) {
  if (!SOURCE_FILES.includes(file)) throw new Error("Unsupported GeoNames source");
  const response = await fetch(BASE + file, { redirect: "error", signal: AbortSignal.timeout(60000) });
  if (!response.ok || !response.body) throw new Error(`${file}: HTTP ${response.status}`);
  if (Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error(`${file}: oversized source`);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) throw new Error(`${file}: oversized source`);
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

async function main(args) {
  let inputDir;
  let output = fileURLToPath(new URL("../server/data/gazetteer.json", import.meta.url));
  for (let index = 0; index < args.length; index += 2) {
    const option = args[index], value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error("Usage: node scripts/build-gazetteer.mjs [--input-dir <cached sources>] [--output <json>]");
    if (option === "--input-dir" && !inputDir) inputDir = resolve(value);
    else if (option === "--output") output = resolve(value);
    else throw new Error(`Unexpected option: ${option}`);
  }
  const inputs = {};
  for (const file of SOURCE_FILES) inputs[file] = inputDir ? new Uint8Array(await readFile(resolve(inputDir, file))) : await downloadSource(file);
  const data = writeGazetteer(inputs, output);
  console.log(`Wrote ${data.places.length} GeoNames places to ${output}`);
  for (const source of data.sources) console.log(`${source.file}: sha256 ${source.sha256}`);
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { await main(process.argv.slice(2)); }
  catch (error) { console.error(`build-gazetteer: ${error.message}`); process.exitCode = 1; }
}
