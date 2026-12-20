#!/usr/bin/env tsx
// JOBS-sources-open-lists (D-609, packet docs/plans/JOBS-engine.md §3.15): the monthly open-list run.
//
//   pnpm exec tsx scripts/jobs-discovery/open-lists.mts --csv .discovery/storesignal-boards.csv \
//     [--limit 0] [--min-jobs 0] [--concurrency 4] [--out .discovery/open-lists-proven.json] [--print]
//
// Reads an openly licensed ATS board directory (StoreSignal ATS job boards directory, CC BY 4.0, or any
// list with the same columns), keeps the boards on the permitted systems the D-570 seed records
// (Greenhouse, Ashby, Lever), reads each board with the sweep's own polite reader (robots.txt, the
// catalog crawler name, per-host pacing and back-off), ties it to the official domain its own board
// evidence names (D-570 proof, "domain" arm only), and writes the proven entries for
// server/jobsIndexSeedBoards.ts. Nothing here writes to the database or the seed file.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { readDiscoveryBoard } from "../../server/boardDiscoveryProviders.ts";
import { guardedBoardIo, type BoardEvidence } from "../../server/discoveredJobBoards.ts";
import { fetchGuardedText } from "../../server/jobSources/fetch.ts";
import { HOST_MIN_GAP_MS, ROBOTS_MAX_BYTES, createHostGuard, createHostPacer, createPoliteBoardIo, createRobotsGate } from "../../server/jobsIndexSweep.ts";
import { JOBS_INDEX_SEED_ENTRIES } from "../../server/jobsIndexSeed.ts";
import { JOBS_INDEX_SEED_BOARD_ENTRIES } from "../../server/jobsIndexSeedBoards.ts";
import {
  STORESIGNAL_CREDIT,
  STORESIGNAL_CREDIT_LINE,
  boardWebsiteFromEvidence,
  dedupeProvenEntries,
  openListCandidates,
  openListEntryLine,
  openListExisting,
  parseOpenListCsv,
  provenOpenListEntry,
  type OpenListCandidate,
  type OpenListProvenEntry,
} from "./openLists.ts";

const argv = process.argv.slice(2);
const option = (name: string, fallback: string | null = null): string | null => {
  const index = argv.indexOf(`--${name}`);
  if (index !== -1 && argv[index + 1] && !argv[index + 1].startsWith("--")) return argv[index + 1];
  const inline = argv.find(arg => arg.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
};
const flag = (name: string) => argv.includes(`--${name}`);

const csvPath = option("csv", ".discovery/storesignal-boards.csv")!;
const limit = Number(option("limit", "0"));
const minJobs = Number(option("min-jobs", "0"));
const concurrency = Math.max(1, Math.min(8, Number(option("concurrency", "4"))));
const outPath = option("out", ".discovery/open-lists-proven.json")!;
const boardDeadlineMs = Number(option("deadline-ms", "30000"));

const guard = createHostGuard({ pace: createHostPacer() });
const robots = createRobotsGate({ fetchText: (url, host) => guard.request(host, HOST_MIN_GAP_MS, () => fetchGuardedText(url, { allowedHost: host, maxBytes: ROBOTS_MAX_BYTES })) });
const io = createPoliteBoardIo(guardedBoardIo, robots, guard);

const rows = parseOpenListCsv(readFileSync(csvPath, "utf8"));
const existing = openListExisting(JOBS_INDEX_SEED_ENTRIES, JOBS_INDEX_SEED_BOARD_ENTRIES);
const allCandidates = openListCandidates(rows, existing).filter(candidate => candidate.openJobs >= minJobs);
const candidates = limit > 0 ? allCandidates.slice(0, limit) : allCandidates;

console.log(STORESIGNAL_CREDIT_LINE);
console.log(`open-lists: ${rows.length} rows, ${allCandidates.length} candidates after filters, checking ${candidates.length} (concurrency ${concurrency})`);

type Outcome = { kind: "proven"; entry: OpenListProvenEntry } | { kind: "absent" } | { kind: "failed"; reason: string } | { kind: "unproven" };

async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const CANONICAL_BOARD_HOST = { greenhouse: "job-boards.greenhouse.io", ashby: "jobs.ashbyhq.com", lever: "jobs.lever.co" } as const;

async function check(candidate: OpenListCandidate): Promise<Outcome> {
  const boardUrl = `https://${CANONICAL_BOARD_HOST[candidate.system]}/${candidate.slug}`;
  const target = { provider: candidate.system, token: candidate.slug, boardUrl };
  const probe = await withDeadline(readDiscoveryBoard(target, { io }), boardDeadlineMs);
  if (!probe) return { kind: "failed", reason: "deadline" };
  if (probe.status === "absent") return { kind: "absent" };
  if (probe.status === "failed") return { kind: "failed", reason: probe.reason };
  let pageHtml: string | undefined;
  if (candidate.system === "greenhouse" && !boardWebsiteFromEvidence(probe.evidence)) {
    const page = await withDeadline(io.text(boardUrl, "job-boards.greenhouse.io"), boardDeadlineMs);
    if (page && page.ok) pageHtml = page.text;
  }
  const entry = provenOpenListEntry({
    provider: candidate.system, token: candidate.slug, openJobs: candidate.openJobs,
    csvName: candidate.companyName, evidence: probe.evidence as BoardEvidence, pageHtml,
  });
  return entry ? { kind: "proven", entry } : { kind: "unproven" };
}

const outcomes: Outcome[] = [];
let next = 0;
let done = 0;
const startedAt = Date.now();
async function worker() {
  while (next < candidates.length) {
    const index = next;
    next += 1;
    const candidate = candidates[index];
    let outcome: Outcome;
    try { outcome = await check(candidate); } catch (error) { outcome = { kind: "failed", reason: error instanceof Error ? error.message.slice(0, 80) : "error" }; }
    outcomes[index] = outcome;
    done += 1;
    if (done % 25 === 0 || done === candidates.length) {
      const proven = outcomes.filter(o => o?.kind === "proven").length;
      console.log(`open-lists: ${done}/${candidates.length} checked, ${proven} proven (${Math.round((Date.now() - startedAt) / 1000)}s)`);
    }
  }
}
await Promise.all(Array.from({ length: concurrency }, () => worker()));

const proven = dedupeProvenEntries(outcomes.flatMap(o => (o?.kind === "proven" ? [o.entry] : [])), existing);
const totals = {
  rows: rows.length,
  candidates: allCandidates.length,
  checked: candidates.length,
  proven: proven.length,
  absent: outcomes.filter(o => o?.kind === "absent").length,
  failed: outcomes.filter(o => o?.kind === "failed").length,
  unproven: outcomes.filter(o => o?.kind === "unproven").length,
  byProvider: Object.fromEntries(["greenhouse", "ashby", "lever"].map(provider => [provider, proven.filter(e => e.board.provider === provider).length])),
};
const result = {
  credit: STORESIGNAL_CREDIT,
  generatedAt: new Date().toISOString(),
  source: csvPath,
  totals,
  entries: proven,
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(`open-lists: ${JSON.stringify(totals)}`);
console.log(`open-lists: wrote ${outPath}`);
if (flag("print")) for (const entry of proven) console.log(openListEntryLine(entry));
