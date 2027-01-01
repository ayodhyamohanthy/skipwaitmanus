#!/usr/bin/env node
/**
 * GATE-e2e-shard (D-212): split the journey suite into shards of measured duration, not file count.
 *
 * The suite is serial on purpose — one shared database and one seeded referrer (e2e/playwright.config.ts) —
 * so the only lever is running independent shards as separate CI jobs. Round-robin by file would put the
 * 59-second performance budget next to the 0.3-second store tests and hand one job the whole eleven minutes.
 * This reads e2e/shard-times.json (per-file seconds measured from a real run) and balances greedily,
 * longest first, which keeps every shard within one long file of every other.
 *
 *   node scripts/e2eShardPlan.mjs --write [--shards N]   recompute e2e/shard-plan.json
 *   node scripts/e2eShardPlan.mjs --check                fail if the plan is stale, incomplete or lopsided
 *   node scripts/e2eShardPlan.mjs --files N [--shards M]  print shard N's spec files, one per line (M defaults to the committed plan)
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

const TIMES = "e2e/shard-times.json";
const PLAN = "e2e/shard-plan.json";
const DEFAULT_SHARDS = 4;
// Greedy longest-first guarantees every shard is within one file of the ideal share, so that is the bound:
// max load <= ideal + longest file. It is provable rather than a tuned number, and it still catches a plan
// that piles the suite into one shard.

const usage = () => {
  console.error("Usage: node scripts/e2eShardPlan.mjs --write [--shards N] | --check | --files N [--shards M]");
  return 2;
};

/** Every spec on disk, so a new journey cannot quietly never run. */
export function specFiles(directory = "e2e") {
  return readdirSync(directory).filter(name => name.endsWith(".e2e.ts")).map(name => `e2e/${name}`).sort();
}

/**
 * Longest-first greedy balancing: each file goes to the shard that is currently shortest. Deterministic,
 * so the same times and count always produce the same plan and --check can prove it is current.
 */
export function planShards(secondsByFile, files, shards) {
  if (!Number.isSafeInteger(shards) || shards < 1) throw new Error(`shard count must be a positive integer, got ${shards}`);
  const unknown = files.filter(file => !(file in secondsByFile));
  if (unknown.length) throw new Error(`no measured duration for ${unknown.join(", ")}; add it to ${TIMES}`);
  const ordered = [...files].sort((a, b) => secondsByFile[b] - secondsByFile[a] || a.localeCompare(b));
  const load = new Array(shards).fill(0);
  const plan = Object.fromEntries(Array.from({ length: shards }, (_, index) => [String(index + 1), []]));
  for (const file of ordered) {
    let target = 0;
    for (let index = 1; index < shards; index += 1) if (load[index] < load[target]) target = index;
    plan[String(target + 1)].push(file);
    load[target] += secondsByFile[file];
  }
  for (const key of Object.keys(plan)) plan[key].sort();
  return { shards, plan, load };
}

export function checkPlan({ times, plan, files, shards = DEFAULT_SHARDS }) {
  const problems = [];
  const planned = Object.values(plan).flat();
  const missing = files.filter(file => !planned.includes(file));
  const extra = planned.filter(file => !files.includes(file));
  if (missing.length) problems.push(`not in any shard: ${missing.join(", ")}`);
  if (extra.length) problems.push(`planned but no such spec: ${extra.join(", ")}`);
  const duplicates = planned.filter((file, index) => planned.indexOf(file) !== index);
  if (duplicates.length) problems.push(`in more than one shard: ${[...new Set(duplicates)].join(", ")}`);
  const load = Object.fromEntries(Object.entries(plan).map(([key, list]) => [key, list.reduce((sum, file) => sum + (times[file] ?? 0), 0)]));
  const total = Object.values(load).reduce((sum, value) => sum + value, 0);
  const ideal = total / shards;
  const longest = Math.max(0, ...planned.map(file => times[file] ?? 0));
  const limit = ideal + longest;
  for (const [key, seconds] of Object.entries(load)) {
    if (seconds > limit) problems.push(`shard ${key} runs ${seconds.toFixed(0)}s, over ${limit.toFixed(0)}s (ideal ${ideal.toFixed(0)}s plus one ${longest.toFixed(0)}s file)`);
  }
  return { problems, load, total };
}

function main(args) {
  const mode = args[0];
  if (mode === "--write") {
    const index = args.indexOf("--shards");
    const shards = index === -1 ? DEFAULT_SHARDS : Number(args[index + 1]);
    const times = JSON.parse(readFileSync(TIMES, "utf8")).secondsByFile;
    const files = specFiles();
    const { plan, load } = planShards(times, files, shards);
    writeFileSync(PLAN, `${JSON.stringify({ shards, plan }, null, 2)}\n`);
    console.log(`e2e-shard-plan: wrote ${PLAN} with ${shards} shards; loads ${load.map(seconds => seconds.toFixed(0)).join("/")}s`);
    return 0;
  }
  if (mode === "--check") {
    const times = JSON.parse(readFileSync(TIMES, "utf8")).secondsByFile;
    const { shards, plan } = JSON.parse(readFileSync(PLAN, "utf8"));
    const { problems, load, total } = checkPlan({ times, plan, files: specFiles(), shards });
    if (problems.length) {
      for (const problem of problems) console.error(`e2e-shard-plan: ${problem}`);
      console.error("e2e-shard-plan: run node scripts/e2eShardPlan.mjs --write");
      return 1;
    }
    console.log(`e2e-shard-plan: ${shards} shards, ${total.toFixed(0)}s of journeys, loads ${Object.values(load).map(seconds => seconds.toFixed(0)).join("/")}s`);
    return 0;
  }
  if (mode === "--files") {
    const shard = args[1];
    // CI-main-journeys (owner, 31 Dec 2026): a push to main runs the whole suite in ONE shard, so its file list is
    // planned for that count on the spot instead of read from the four-shard plan committed for the default. The
    // committed plan stays four shards, because that is what the pull request, the schedule and the check use.
    const shardsIndex = args.indexOf("--shards");
    const { plan } = shardsIndex === -1
      ? JSON.parse(readFileSync(PLAN, "utf8"))
      : planShards(JSON.parse(readFileSync(TIMES, "utf8")).secondsByFile, specFiles(), Number(args[shardsIndex + 1]));
    const files = plan[shard];
    if (!files?.length) {
      console.error(`e2e-shard-plan: no shard ${shard} in ${PLAN}`);
      return 1;
    }
    process.stdout.write(`${files.join("\n")}\n`);
    return 0;
  }
  return usage();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`e2e-shard-plan: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
