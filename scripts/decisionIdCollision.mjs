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
import { execFileSync } from "node:child_process";

/** Decision files a set of changed-file entries adds, as ids. */
export function addedDecisionIds(files) {
  return files
    .filter(file => file.status === "added" && /^docs\/decisions\/D-\d+\.md$/.test(file.filename))
    .map(file => file.filename.slice("docs/decisions/".length, -".md".length));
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

const API = process.env.GITHUB_API_URL || "https://api.github.com";

async function github(path, token) {
  const res = await fetch(`${API}${path}`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} reading ${path}`);
  return res.json();
}

async function main() {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const number = Number(process.env.PR_NUMBER);
  if (!token || !repo || !Number.isInteger(number) || number <= 0) {
    console.error("::error::decisionIdCollision needs GH_TOKEN, GITHUB_REPOSITORY and PR_NUMBER");
    process.exit(1);
  }
  const minePr = await github(`/repos/${repo}/pulls/${number}`, token);
  const mine = { number, createdAt: minePr.created_at, added: addedDecisionIds(await github(`/repos/${repo}/pulls/${number}/files?per_page=100`, token)) };
  if (!mine.added.length) {
    console.error("decision ids: this pull request adds no decision file; nothing to compare");
    return;
  }
  const open = await github(`/repos/${repo}/pulls?state=open&per_page=100`, token);
  const others = [];
  for (const pr of open) {
    if (pr.number === number) continue;
    const files = await github(`/repos/${repo}/pulls/${pr.number}/files?per_page=100`, token);
    const added = addedDecisionIds(files);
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
