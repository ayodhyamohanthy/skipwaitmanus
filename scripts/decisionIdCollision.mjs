#!/usr/bin/env node
// Two branches can each take the next free decision id and nothing notices until one of them merges: each
// branch's own tree is consistent, so every check passes on both. That happened on 22 Dec 2026 - a lane
// landed D-1093 while another branch carried a different D-1093 - and it was caught only when the second
// merge collided.
//
// The rule (docs/decisions/README.md) is that a decision is a file, so a claimed id is visible as an added
// docs/decisions/D-<id>.md. This compares the ids this pull request adds against every other open pull
// request's, and fails the one that loses: the earlier claimant keeps the id, the later one renumbers before
// merge. A tie on creation time fails both, so a person breaks it rather than a guess.
//
// On a merge_group run (PROCESS-merge-group-queue-checks, D-1266) there is no pull request number: the
// checked-out commit is main merged with every entry in the group. The entries are the open pull requests
// whose head commits are reachable from merge_group.head_sha and not from merge_group.base_sha; the same
// rule then applies inside the group (two entries claiming one id) and against open pull requests outside it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { decisionIdFromFileName } from "./nextTaskCore.mjs";

/** Decision files a set of changed-file entries adds, as ids. */
export function addedDecisionIds(files) {
  // BUG-7994: the id comes from the file name, which is D-<id>.md or, past 255 bytes, D-z<base36>.md.
  return files.flatMap(file => {
    if (file.status !== "added" || !String(file.filename).startsWith("docs/decisions/")) return [];
    const name = file.filename.slice("docs/decisions/".length);
    const id = name.includes("/") ? null : decisionIdFromFileName(name);
    return id ? [id] : [];
  });
}

/**
 * Who keeps a contested id. `mine` is {number, createdAt, added}; `others` the same for every other open
 * pull request. Returns the ids this pull request must renumber, with the claimant that already has them.
 * A pull request never loses to itself, and a tie (the same createdAt to the second) fails both claimants.
 */
export function contestedIds({ mine, others }) {
  const contested = [];
  for (const id of mine.added) {
    for (const other of others) {
      if (other.number === mine.number || !other.added.includes(id)) continue;
      if (other.createdAt < mine.createdAt) {
        contested.push({ id, against: other.number, keep: other.number });
      } else if (other.createdAt === mine.createdAt) {
        contested.push({ id, against: other.number, keep: null });
      }
    }
  }
  return contested;
}

const SHA = /^[0-9a-f]{40}$/;

function isAncestorOf(ancestor, descendant) {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", ancestor, descendant], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/**
 * The entries of a merge group: the open pull requests whose head commit the group combined - reachable
 * from the group head and not already part of the base main snapshot. A merge_group payload carries no
 * pull request number, so this is how the group's pull requests are recovered.
 */
export function entriesInGroup({ open = [], baseSha, headSha, isAncestor = isAncestorOf } = {}) {
  if (!SHA.test(baseSha ?? "") || !SHA.test(headSha ?? "")) return [];
  return open.filter(pr => {
    const sha = pr?.head?.sha;
    if (!SHA.test(sha ?? "")) return false;
    return isAncestor(sha, headSha) && !isAncestor(sha, baseSha);
  });
}

/**
 * Decision-id collisions a merge group must fail on: two entries in the group claiming one id (the
 * later-opened entry renumbers; a tie fails both), and an entry claiming an id an open pull request
 * outside the group already claimed when it was opened earlier (or at the same moment, a tie).
 * `entries` and `others` are { number, createdAt, added } records. Returns [{ id, loser, against, keep }]:
 * loser is the pull request that must renumber, against the one it collides with, keep the pull request
 * that keeps the id or null when neither was opened earlier.
 */
export function mergeGroupCollisions({ entries = [], others = [] } = {}) {
  const groupNumbers = new Set(entries.map(entry => entry.number));
  const outside = others.filter(other => !groupNumbers.has(other.number));
  const collisions = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i];
      const b = entries[j];
      for (const id of a.added ?? []) {
        if (!(b.added ?? []).includes(id)) continue;
        if (a.createdAt < b.createdAt) {
          collisions.push({ id, loser: b.number, against: a.number, keep: a.number });
        } else if (b.createdAt < a.createdAt) {
          collisions.push({ id, loser: a.number, against: b.number, keep: b.number });
        } else {
          collisions.push({ id, loser: a.number, against: b.number, keep: null });
          collisions.push({ id, loser: b.number, against: a.number, keep: null });
        }
      }
    }
  }
  for (const entry of entries) {
    const mine = { number: entry.number, createdAt: entry.createdAt, added: entry.added ?? [] };
    for (const hit of contestedIds({ mine, others: outside })) {
      collisions.push({ id: hit.id, loser: entry.number, against: hit.against, keep: hit.keep });
    }
  }
  return collisions;
}

const API = process.env.GITHUB_API_URL || "https://api.github.com";

/**
 * QUEUE-read-is-not-a-verdict (owner, 28 Dec 2026): this check failed a pull request with
 * "decisionIdCollision: GitHub answered 403 reading /repos/.../pulls/6484" - an API refusal reported as a verdict about
 * the code. A 403 or 429 that says the limit is exhausted, a 5xx, or a connection that drops is not a result: it is
 * retried with backoff, and only a run of them is reported, saying which it was. A 403 that says the permission is
 * missing is not retried - that never clears by waiting - and neither is any other 4xx.
 */
export const READ_ATTEMPTS = 4;
export const READ_BACKOFF_MS = [500, 1500, 4000];
/**
 * QUEUE-reset-is-not-a-burst (owner, 28 Dec 2026): an exhausted hourly limit does not clear in six seconds, so a ladder
 * of four attempts over six seconds cannot succeed against it - it turns one honest refusal into four spent reads and
 * the same refusal, which is the opposite of what a scarce pool wants. An exhausted limit is its own case: if the
 * response names a reset within a wait a CI job can afford, wait to it and try once; otherwise fail at once with the
 * reset named. Only a burst, a 5xx, a dropped connection or a 429 with no reset header gets the ladder.
 */
export const MAX_RESET_WAIT_MS = 5 * 60_000;
export const RESET_MARGIN_MS = 2_000;

const headerOf = (headers, name) => (typeof headers?.get === "function" ? headers.get(name) : headers?.[name]) ?? null;
const exhausted = (status, message, headers) =>
  (status === 403 || status === 429) && (/rate limit/i.test(message) || headerOf(headers, "x-ratelimit-remaining") === "0");

export async function github(path, token, { fetchImpl = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now } = {}) {
  const read = async () => {
    const response = await fetchImpl(`${API}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(30_000),
    });
    let body = "";
    if (!response.ok) { try { body = (await response.text()).slice(0, 300); } catch { body = ""; } }
    return { response, body };
  };
  const failure = (status, body, headers) => {
    const limit = exhausted(status, body, headers);
    const reset = headerOf(headers, "x-ratelimit-reset");
    const resetsAt = reset && /^\d+$/.test(reset) ? Number(reset) * 1000 : null;
    const why = limit ? "the limit is exhausted" : (status === 403 ? "permission denied, not a limit" : "");
    const when = limit && resetsAt !== null ? `, it resets at ${new Date(resetsAt).toISOString()}` : "";
    return Object.assign(new Error(`GitHub answered ${status} reading ${path}${why ? `: ${why}` : ""}${when}${body ? ` (${body.replace(/\s+/g, " ").slice(0, 160)})` : ""}`), { status, limit, resetsAt });
  };

  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
    let outcome;
    try {
      outcome = await read();
    } catch (error) {
      if (attempt === READ_ATTEMPTS - 1) throw new Error(`GitHub could not be read for ${path} (${error instanceof Error ? error.message : String(error)})`);
      await sleep(READ_BACKOFF_MS[Math.min(attempt, READ_BACKOFF_MS.length - 1)]);
      continue;
    }
    const { response, body } = outcome;
    if (response.ok) return response.json();
    const error = failure(response.status, body, response.headers);
    if (error.limit && error.resetsAt !== null) {
      // An exhausted limit with a reset: wait once if that is affordable, otherwise say when it resets and stop.
      const wait = error.resetsAt - now();
      if (wait > MAX_RESET_WAIT_MS || wait < 0) throw error;
      await sleep(wait + RESET_MARGIN_MS);
      const retried = await read();
      if (retried.response.ok) return retried.response.json();
      throw failure(retried.response.status, retried.body, retried.response.headers);
    }
    if (!error.limit && response.status !== 429 && response.status < 500) throw error;
    if (attempt === READ_ATTEMPTS - 1) throw error;
    await sleep(READ_BACKOFF_MS[Math.min(attempt, READ_BACKOFF_MS.length - 1)]);
  }
  throw new Error(`GitHub could not be read for ${path}`);
}

/** Every page of a list endpoint, so a long open-pull list cannot hide the pull request that matters. */
async function pages(path, token) {
  const all = [];
  for (let page = 1; ; page++) {
    const batch = await github(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`, token);
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

const openPullRequests = (repo, token) => pages(`/repos/${repo}/pulls?state=open`, token);
const pullFiles = (repo, number, token) => pages(`/repos/${repo}/pulls/${number}/files`, token);

function addedDecisionIdsInDiff(baseSha, headSha) {
  const out = execFileSync("git", ["diff", "--name-status", baseSha, headSha, "--", "docs/decisions"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return addedDecisionIds(out.split("\n").filter(Boolean).map(line => {
    const [code, ...paths] = line.split("\t");
    return { status: code === "A" ? "added" : "modified", filename: paths[paths.length - 1] };
  }));
}

/** The merge_group path: no PR_NUMBER, so the entries are found from the group's commit range. Returns the collision count. */
export async function checkMergeGroup(repo, token) {
  let payload;
  try {
    payload = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? "", "utf8"));
  } catch {
    throw new Error("merge_group run needs a readable GITHUB_EVENT_PATH payload");
  }
  const group = payload?.merge_group;
  const baseSha = group?.base_sha;
  const headSha = group?.head_sha;
  if (!SHA.test(baseSha ?? "") || !SHA.test(headSha ?? "")) {
    throw new Error("merge_group payload carries no base_sha/head_sha");
  }
  let localHead;
  try {
    localHead = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error("cannot read the checked-out commit; the job needs the repository checkout");
  }
  if (localHead !== headSha) {
    throw new Error(`checked-out HEAD ${localHead.slice(0, 8)} is not the merge group head ${headSha.slice(0, 8)}`);
  }
  const open = await openPullRequests(repo, token);
  const entryPrs = entriesInGroup({ open, baseSha, headSha });
  const entryNumbers = new Set(entryPrs.map(pr => pr.number));
  const entries = [];
  for (const pr of entryPrs) {
    entries.push({ number: pr.number, createdAt: pr.created_at, added: addedDecisionIds(await pullFiles(repo, pr.number, token)) });
  }
  const claimed = entries.flatMap(entry => entry.added);
  if (!claimed.length) {
    const inDiff = addedDecisionIdsInDiff(baseSha, headSha);
    if (inDiff.length) {
      throw new Error(`could not resolve the pull request(s) in this merge group while its diff adds ${inDiff.join(", ")}`);
    }
    console.error("decision ids: this merge group adds no decision file; nothing to compare");
    return 0;
  }
  const latest = entries.reduce((max, entry) => (entry.createdAt > max ? entry.createdAt : max), "");
  const others = [];
  for (const pr of open) {
    if (entryNumbers.has(pr.number) || pr.created_at > latest) continue; // opened after every entry: it cannot keep an id over the group
    const added = addedDecisionIds(await pullFiles(repo, pr.number, token));
    if (added.length) others.push({ number: pr.number, createdAt: pr.created_at, added });
  }
  const collisions = mergeGroupCollisions({ entries, others });
  if (!collisions.length) {
    console.error(`decision ids: the merge group's ${claimed.join(", ")} (from ${entries.map(entry => `#${entry.number}`).join(", ")}) are not claimed by another entry or an earlier open pull request (${others.length} checked)`);
    return 0;
  }
  for (const hit of collisions) {
    const keep = hit.keep === null ? "both were opened at the same time, so neither keeps it by rule" : `#${hit.keep} was opened first and keeps it`;
    console.error(`::error::${hit.id} is also added by #${hit.against} and ${keep}. Renumber #${hit.loser}'s ${hit.id} to the next free id before merging (docs/decisions/README.md).`);
  }
  return collisions.length;
}

async function main() {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo) {
    console.error("::error::decisionIdCollision needs GH_TOKEN, GITHUB_REPOSITORY and PR_NUMBER");
    process.exit(1);
  }
  if (process.env.GITHUB_EVENT_NAME === "merge_group") {
    if (await checkMergeGroup(repo, token)) process.exit(1);
    return;
  }
  const number = Number(process.env.PR_NUMBER);
  if (!Number.isInteger(number) || number <= 0) {
    console.error("::error::decisionIdCollision needs GH_TOKEN, GITHUB_REPOSITORY and PR_NUMBER");
    process.exit(1);
  }
  const minePr = await github(`/repos/${repo}/pulls/${number}`, token);
  const mine = { number, createdAt: minePr.created_at, added: addedDecisionIds(await pullFiles(repo, number, token)) };
  if (!mine.added.length) {
    console.error("decision ids: this pull request adds no decision file; nothing to compare");
    return;
  }
  const open = await openPullRequests(repo, token);
  const others = [];
  for (const pr of open) {
    if (pr.number === number) continue;
    const added = addedDecisionIds(await pullFiles(repo, pr.number, token));
    if (added.length) others.push({ number: pr.number, createdAt: pr.created_at, added });
  }
  const contested = contestedIds({ mine, others });
  if (!contested.length) {
    console.error(`decision ids: ${mine.added.join(", ")} not claimed by any other open pull request (${others.length} checked)`);
    return;
  }
  for (const hit of contested) {
    const keep = hit.keep === null ? "both were opened at the same time, so neither keeps it by rule" : `#${hit.keep} was opened first and keeps it`;
    console.error(`::error::${hit.id} is also added by #${hit.against} and ${keep}. Renumber this pull request's ${hit.id} to the next free id before merging (docs/decisions/README.md).`);
  }
  process.exit(1);
}

if (process.argv[1] && process.argv[1].endsWith("decisionIdCollision.mjs")) {
  main().catch(error => {
    console.error(`::error::decisionIdCollision: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
