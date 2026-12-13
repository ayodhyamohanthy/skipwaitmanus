import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import assert from "node:assert/strict";
import { options, sha256, sourceFiles } from "./fixture.mjs";
import { receiptSchema } from "./receipt-schema.mjs";

const args = options(["repo", "out", "from"]);
if (!args.from) throw new Error("Usage: node promote-baseline.mjs --from <original-before-directory> [--repo <repo>] [--out <evidence-root>]");
const from = path.resolve(args.from);
const target = path.join(args.out, "before");
if (from === target) throw new Error("Original evidence must be separate from promoted evidence");
const originalBytes = await readFile(path.join(from, "receipt.json"));
assert.equal(sha256(originalBytes), "701797e49a9c60710430c2c1d8369b21e578b0092a83d4dca066d6218c3a8a50", "Expected the exact historical receipt bytes");
const schema = receiptSchema(args.repo);
const original = schema.parse(JSON.parse(originalBytes.toString("utf8")));
const baselineSha = "6873d2863a11bb20232a921a7a659c3010185750";
assert.equal(original.sourceSha, baselineSha);
assert.equal(original.finalSha, baselineSha);
assert.equal(original.sourceHashesUnchanged, true);
for (const file of sourceFiles) {
  const bytes = execFileSync("git", ["show", `${baselineSha}:${file}`], { cwd: args.repo, stdio: ["ignore", "pipe", "ignore"] });
  assert.equal(sha256(bytes), original.sourceHashes[file], `Baseline source hash differs: ${file}`);
}
assert.equal(original.states.every(state => state.horizontalOverflowPx === 0), true);
const suffixes = { full: "page", panel: "panel", initialViewport: "initial-viewport", keyboardFocus: "focus" };
const images = [];
const normalizedStates = [];
for (const state of original.states) {
  const paths = {};
  for (const [kind, oldPath] of Object.entries(state.paths)) {
    const name = `${state.state}-${state.width}-${suffixes[kind]}.png`;
    assert.equal(path.basename(oldPath), name, "Original image path must match its declared state");
    const bytes = await readFile(path.join(from, name));
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    const relative = `before/${name}`;
    paths[kind] = relative;
    images.push({ path: relative, sha256: sha256(bytes), bytes: bytes.length, retained: kind !== "full" || state.state === "methods" });
  }
  // Preserve every raw field and measurement; only explicit image references become portable.
  const normalized = { ...state, paths };
  const standalone = JSON.parse(await readFile(path.join(from, `${state.state}-${state.width}-measurements.json`), "utf8"));
  assert.deepEqual(standalone, state, "Standalone measurement differs from original receipt");
  normalizedStates.push(normalized);
}
assert.equal(images.length, 42);
assert.equal(images.filter(image => image.retained).length, 27);
assert.equal((await readdir(from)).filter(name => name.endsWith(".png")).length, 42);
const receipt = schema.parse({ ...original, states: normalizedStates });
const networkSnapshots = [];
for (const issue of original.issues) {
  const raw = JSON.parse(await readFile(path.join(from, `network-${issue.width}.json`), "utf8"));
  const parsed = schema.parse({ ...original, issues: original.issues.map(value => value.width === issue.width ? raw : value) });
  const snapshot = parsed.issues.find(value => value.width === issue.width);
  assert.deepEqual(snapshot.network, issue.network);
  assert.deepEqual(snapshot.pageErrors, issue.pageErrors);
  // The original generator saved network files before the pending route's abort diagnostic arrived.
  assert.deepEqual(snapshot.consoleMessages, issue.consoleMessages.slice(0, snapshot.consoleMessages.length));
  networkSnapshots.push(snapshot);
}
const evidence = {
  schemaVersion: 1, phase: "before", originalReceiptSha256: sha256(originalBytes),
  originalPngCount: 42, retainedPngCount: 27, images,
  pathPolicy: "All image paths are relative to the evidence root; retained=false full-page images remain only in the original temporary baseline. Raw measurements are unchanged.",
  networkSnapshotPolicy: "Standalone network reports preserve their earlier serialized console-message prefix. The aggregate receipt also contains the later aborted-busy-request diagnostic. Neither snapshot is rewritten to match the other.",
};
// All input validation and byte hashes complete before creating the bounded destination.
try { await mkdir(target, { recursive: false }); }
catch (error) { if (error.code === "EEXIST") throw new Error("Refusing to overwrite existing baseline evidence"); throw error; }
for (const image of images.filter(image => image.retained)) {
  await copyFile(path.join(from, path.basename(image.path)), path.join(args.out, image.path));
  assert.equal(sha256(await readFile(path.join(args.out, image.path))), image.sha256);
}
await writeFile(path.join(target, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
await writeFile(path.join(target, "provenance.json"), `${JSON.stringify(evidence, null, 2)}\n`);
for (const state of receipt.states) await writeFile(path.join(target, `${state.state}-${state.width}-measurements.json`), `${JSON.stringify(state, null, 2)}\n`);
for (const issue of networkSnapshots) {
  await writeFile(path.join(target, `network-${issue.width}.json`), `${JSON.stringify(issue, null, 2)}\n`);
}
schema.parse(JSON.parse(await readFile(path.join(target, "receipt.json"), "utf8")));
console.log(JSON.stringify({ sourceSha: baselineSha, originalPngs: 42, retainedPngs: 27, measurements: receipt.states.length, retainedBytes: images.filter(image => image.retained).reduce((sum, image) => sum + image.bytes, 0), originalReceiptSha256: evidence.originalReceiptSha256 }));
