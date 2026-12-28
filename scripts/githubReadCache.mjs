// PICKER-read-allowance (D-470 (3)(d)): conditional ETag read cache shared by every clone on the machine,
// plus GraphQL fallback queries when the shared GitHub account's REST allowance is exhausted.
//
// D-085 preserved: a cached body is NEVER used without GitHub's own 304 on this run's request;
// any corrupt/partial cache entry is ignored; no token or header other than ETag is ever stored.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";

export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const CACHE_MAX_ENTRIES = 2_000;
export const RATE_LIMIT_WAIT_MAX_MS = 10 * 60 * 1000;

/**
 * The cache belongs to the machine, not to one clone.
 *
 * It used to live in the clone's Git common directory, so every fresh clone started cold and paid full
 * price for its first run: unchanged data was fetched again instead of answering 304 from cache, and the
 * shared 5,000-request hourly allowance drained as sessions started. Every agent session clones, so the
 * cold start was the normal case, not the exception. The entries are keyed by repo and path and each one
 * is revalidated by GitHub's own ETag before it is used, so a shared directory is as safe as a per-clone one.
 *
 * `SKIPWAIT_GITHUB_READ_CACHE` overrides the location; without a usable home directory it returns null and
 * the caller falls back to the clone directory.
 */
export function sharedGithubCacheDir(env = process.env) {
  const explicit = typeof env.SKIPWAIT_GITHUB_READ_CACHE === "string" ? env.SKIPWAIT_GITHUB_READ_CACHE.trim() : "";
  if (explicit) return path.resolve(explicit);
  const xdg = typeof env.XDG_CACHE_HOME === "string" ? env.XDG_CACHE_HOME.trim() : "";
  const home = typeof env.HOME === "string" ? env.HOME.trim() : "";
  const base = xdg ? path.resolve(xdg) : home ? path.join(path.resolve(home), ".cache") : null;
  if (!base) return null;
  return path.join(base, "skipwait", "github-read-cache");
}

export function cacheEntryPath(cacheDir, repo, reqPath) {
  const key = `${repo}:${reqPath}`;
  const digest = createHash("sha256").update(key).digest("hex");
  return path.join(cacheDir, `${digest}.json`);
}

export function readCachedEntry(cacheDir, repo, reqPath, nowMs = Date.now()) {
  if (!cacheDir) return null;
  const file = cacheEntryPath(cacheDir, repo, reqPath);
  try {
    const st = statSync(file);
    if (nowMs - st.mtimeMs > CACHE_TTL_MS) {
      rmSync(file, { force: true });
      return null;
    }
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.version !== 1 || parsed.repo !== repo || parsed.path !== reqPath) return null;
    if (typeof parsed.etag !== "string" || !parsed.etag.trim()) return null;
    if (!Object.prototype.hasOwnProperty.call(parsed, "body") || parsed.body === undefined) return null;
    // Touch mtime so active entries stay warm across runs.
    try {
      const nowDate = new Date(nowMs);
      utimesSync(file, nowDate, nowDate);
    } catch { /* ignore touch errors */ }
    return { etag: parsed.etag, body: parsed.body };
  } catch {
    return null;
  }
}

export function writeCachedEntry(cacheDir, repo, reqPath, { etag, body }, nowMs = Date.now()) {
  if (!cacheDir || typeof etag !== "string" || !etag.trim() || body === undefined) return null;
  const file = cacheEntryPath(cacheDir, repo, reqPath);
  mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  const payload = JSON.stringify({
    version: 1,
    repo,
    path: reqPath,
    etag,
    savedAt: new Date(nowMs).toISOString(),
    body,
  });
  writeFileSync(tmp, `${payload}\n`);
  renameSync(tmp, file);
  return file;
}

export function pruneGithubReadCache(cacheDir, { nowMs = Date.now(), maxEntries = CACHE_MAX_ENTRIES, ttlMs = CACHE_TTL_MS } = {}) {
  if (!cacheDir) return { removed: 0, remaining: 0 };
  let names;
  try { names = readdirSync(cacheDir); } catch { return { removed: 0, remaining: 0 }; }
  let removed = 0;
  const valid = [];
  for (const name of names) {
    const full = path.join(cacheDir, name);
    if (name.endsWith(".tmp")) {
      try {
        if (nowMs - statSync(full).mtimeMs > 60_000) { rmSync(full, { force: true }); removed += 1; }
      } catch { /* ignore */ }
      continue;
    }
    if (!name.endsWith(".json")) continue;
    try {
      const st = statSync(full);
      if (nowMs - st.mtimeMs > ttlMs) {
        rmSync(full, { force: true });
        removed += 1;
      } else {
        valid.push({ full, mtimeMs: st.mtimeMs });
      }
    } catch { /* ignore */ }
  }
  if (valid.length > maxEntries) {
    valid.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const excess = valid.splice(0, valid.length - maxEntries);
    for (const item of excess) {
      try { rmSync(item.full, { force: true }); removed += 1; } catch { /* ignore */ }
    }
  }
  return { removed, remaining: valid.length };
}

export class GithubRateLimitError extends Error {
  constructor(message, { resetEpochSec = null, waitMs = null } = {}) {
    super(message);
    this.name = "GithubRateLimitError";
    this.code = 2;
    this.rateLimited = true;
    this.resetEpochSec = resetEpochSec;
    this.waitMs = waitMs;
  }
}

/**
 * Why the stop message names the authentication it used.
 *
 * On 20 Dec 2026 a session reported "the shared GitHub account's hourly read limit" for an hour, and the
 * merge it was waiting on was never blocked: the picker had no token, so it was running unauthenticated on
 * 60 requests per hour per IP, and the message named a 5,000/hour account bucket it was not touching. A stop
 * message that misnames its own cause teaches everyone to wait, so it says which limit it hit.
 */
export function formatRateLimitStop(resetEpochSec, nowMs = Date.now(), { authenticated = true } = {}) {
  const which = authenticated
    ? "This is the shared GitHub account's hourly read limit, not a task block"
    : "NO TOKEN: this run is unauthenticated, so it is limited to 60 requests per hour per IP, not the account's 5,000; set GH_TOKEN (or GITHUB_TOKEN, or git config github.token) and rerun now instead of waiting";
  if (Number.isFinite(resetEpochSec) && resetEpochSec > 0) {
    const resetMs = resetEpochSec * 1000;
    const utc = new Date(resetMs).toISOString().replace(/\.\d{3}Z$/, " UTC").replace("T", " ");
    const mins = Math.max(1, Math.ceil((resetMs - nowMs) / 60_000));
    return `STOP: GitHub REST read allowance is spent; resets at ${utc} (in ${mins} min). ${which}; rerun after the reset.`;
  }
  return `STOP: GitHub REST read allowance is spent; ${which}; rerun after the reset.`;
}

function splitRepo(repo) {
  const [owner, name] = String(repo ?? "").split("/");
  return owner && name ? { owner, name } : null;
}

function mapStatus(s) {
  return String(s ?? "").toLowerCase();
}

async function runGraphql(fetchImpl, token, query, variables, signal) {
  if (!token) return null;
  const res = await fetchImpl("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "skipwait-next-task",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
  });
  if (!res?.ok) return null;
  const json = await res.json().catch(() => null);
  if (!json?.data?.repository || (Array.isArray(json.errors) && json.errors.length)) return null;
  return json.data.repository;
}

function extractWorkflowRunsFromCommit(commitNode, { workflowFile, headBranch = null, eventFilter = null }) {
  const oid = commitNode?.oid;
  if (!oid) return [];
  const nodes = commitNode?.statusCheckRollup?.contexts?.nodes ?? [];
  const byRunId = new Map();
  for (const ctx of nodes) {
    if (ctx?.__typename !== "CheckRun") continue;
    const suite = ctx.checkSuite;
    const wfRun = suite?.workflowRun;
    if (!wfRun?.databaseId) continue;
    const fileMatch = wfRun.file
      ? String(wfRun.file).endsWith(`/${workflowFile}`) || wfRun.file === workflowFile
      : workflowFile === "ci.yml" && wfRun.workflow?.name === "CI";
    if (!fileMatch) continue;
    if (eventFilter && wfRun.event && wfRun.event !== eventFilter) continue;
    if (!byRunId.has(wfRun.databaseId)) {
      byRunId.set(wfRun.databaseId, {
        id: wfRun.databaseId,
        head_sha: oid,
        head_branch: headBranch,
        status: mapStatus(suite.status),
        conclusion: suite.conclusion ? mapStatus(suite.conclusion) : null,
        created_at: wfRun.createdAt ?? commitNode.committedDate ?? new Date(0).toISOString(),
        updated_at: wfRun.updatedAt ?? commitNode.committedDate ?? new Date(0).toISOString(),
        html_url: wfRun.url ?? `https://github.com/actions/runs/${wfRun.databaseId}`,
      });
    }
  }
  return [...byRunId.values()];
}

// Per-process pagination cache for multi-page GraphQL fallbacks within a single run
const pageCursors = new Map();

/**
 * GraphQL fallback for the picker's read paths when REST answers 403/429 rate-limited.
 * Returns the exact JSON shape the REST caller parses, or `undefined` when no equivalent exists.
 */
export async function tryGraphqlReadFallback(repo, reqPath, { fetchImpl = fetch, token, signal } = {}) {
  const parts = splitRepo(repo);
  if (!parts || !token) return undefined;

  const url = new URL(`https://api.github.test${reqPath}`);
  const pathname = url.pathname;

  // 1. Open pull requests: /pulls?state=open&per_page=100&page=N
  if (pathname === "/pulls" && url.searchParams.get("state") === "open") {
    const page = Number(url.searchParams.get("page") || "1");
    const cursorKey = `${repo}:openPrs:${page}`;
    const after = page === 1 ? null : pageCursors.get(cursorKey);
    if (page > 1 && !after) return [];
    const query = `
      query($owner: String!, $name: String!, $after: String) {
        repository(owner: $owner, name: $name) {
          pullRequests(states: OPEN, first: 100, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {
            pageInfo { hasNextPage endCursor }
            nodes {
              number
              url
              isDraft
              updatedAt
              headRefName
              headRefOid
              headRepository { nameWithOwner }
              baseRefName
              baseRepository { nameWithOwner }
            }
          }
        }
      }
    `;
    const r = await runGraphql(fetchImpl, token, query, { ...parts, after }, signal);
    const conn = r?.pullRequests;
    if (!conn || !Array.isArray(conn.nodes)) return undefined;
    if (conn.pageInfo?.hasNextPage && conn.pageInfo?.endCursor) {
      pageCursors.set(`${repo}:openPrs:${page + 1}`, conn.pageInfo.endCursor);
    }
    return conn.nodes.map(n => ({
      number: n.number,
      html_url: n.url,
      draft: Boolean(n.isDraft),
      state: "open",
      updated_at: n.updatedAt,
      head: {
        ref: n.headRefName,
        sha: n.headRefOid,
        repo: n.headRepository ? { full_name: n.headRepository.nameWithOwner } : null,
      },
      base: {
        ref: n.baseRefName,
        repo: n.baseRepository ? { full_name: n.baseRepository.nameWithOwner } : null,
      },
    }));
  }

  // 2. Closed pull requests: /pulls?state=closed&sort=updated&direction=desc&per_page=100[&page=N]
  if (pathname === "/pulls" && url.searchParams.get("state") === "closed") {
    const page = Number(url.searchParams.get("page") || "1");
    const cursorKey = `${repo}:closedPrs:${page}`;
    const after = page === 1 ? null : pageCursors.get(cursorKey);
    if (page > 1 && !after) return [];
    const query = `
      query($owner: String!, $name: String!, $after: String) {
        repository(owner: $owner, name: $name) {
          pullRequests(states: [CLOSED, MERGED], first: 100, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {
            pageInfo { hasNextPage endCursor }
            nodes {
              number
              mergedAt
              updatedAt
              mergeCommit { oid }
              headRefName
              headRefOid
              headRepository { nameWithOwner }
              baseRefName
              baseRepository { nameWithOwner }
            }
          }
        }
      }
    `;
    const r = await runGraphql(fetchImpl, token, query, { ...parts, after }, signal);
    const conn = r?.pullRequests;
    if (!conn || !Array.isArray(conn.nodes)) return undefined;
    if (conn.pageInfo?.hasNextPage && conn.pageInfo?.endCursor) {
      pageCursors.set(`${repo}:closedPrs:${page + 1}`, conn.pageInfo.endCursor);
    }
    return conn.nodes.map(n => ({
      number: n.number,
      merged_at: n.mergedAt ?? null,
      updated_at: n.updatedAt,
      merge_commit_sha: n.mergeCommit?.oid ?? null,
      head: {
        ref: n.headRefName,
        sha: n.headRefOid,
        repo: n.headRepository ? { full_name: n.headRepository.nameWithOwner } : null,
      },
      base: {
        ref: n.baseRefName,
        repo: n.baseRepository ? { full_name: n.baseRepository.nameWithOwner } : null,
      },
    }));
  }

  // 3. Open issues: /issues?state=open[&labels=incident]&per_page=100&page=N
  if (pathname === "/issues" && url.searchParams.get("state") === "open") {
    const page = Number(url.searchParams.get("page") || "1");
    const labelsParam = url.searchParams.get("labels");
    const labels = labelsParam ? labelsParam.split(",").map(s => s.trim()).filter(Boolean) : null;
    const cursorKey = `${repo}:openIssues:${labelsParam ?? ""}:${page}`;
    const after = page === 1 ? null : pageCursors.get(cursorKey);
    if (page > 1 && !after) return [];
    const query = `
      query($owner: String!, $name: String!, $after: String, $labels: [String!]) {
        repository(owner: $owner, name: $name) {
          issues(states: OPEN, first: 100, after: $after, labels: $labels, orderBy: {field: CREATED_AT, direction: DESC}) {
            pageInfo { hasNextPage endCursor }
            nodes {
              number
              title
              url
              body
              createdAt
              updatedAt
              labels(first: 20) { nodes { name } }
            }
          }
        }
      }
    `;
    const r = await runGraphql(fetchImpl, token, query, { ...parts, after, labels }, signal);
    const conn = r?.issues;
    if (!conn || !Array.isArray(conn.nodes)) return undefined;
    if (conn.pageInfo?.hasNextPage && conn.pageInfo?.endCursor) {
      pageCursors.set(`${repo}:openIssues:${labelsParam ?? ""}:${page + 1}`, conn.pageInfo.endCursor);
    }
    return conn.nodes.map(n => ({
      number: n.number,
      title: n.title,
      state: "open",
      html_url: n.url,
      body: n.body ?? "",
      created_at: n.createdAt,
      updated_at: n.updatedAt,
      labels: (n.labels?.nodes ?? []).map(l => ({ name: l.name })),
    }));
  }

  // 4. Workflow runs on main or by head_sha: /actions/workflows/<file>/runs?...
  const wfMatch = /^\/actions\/workflows\/([^/]+)\/runs$/.exec(pathname);
  if (wfMatch) {
    const workflowFile = wfMatch[1];
    const headSha = url.searchParams.get("head_sha");
    const branch = url.searchParams.get("branch");
    const eventFilter = url.searchParams.get("event");

    if (headSha && /^[a-f0-9]{40}$/.test(headSha)) {
      const query = `
        query($owner: String!, $name: String!, $oid: GitObjectID!) {
          repository(owner: $owner, name: $name) {
            object(oid: $oid) {
              ... on Commit {
                oid
                committedDate
                statusCheckRollup {
                  contexts(first: 40) {
                    nodes {
                      __typename
                      ... on CheckRun {
                        checkSuite {
                          status
                          conclusion
                          branch { name }
                          workflowRun {
                            databaseId
                            event
                            createdAt
                            updatedAt
                            url
                            file
                            workflow { name }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      `;
      const r = await runGraphql(fetchImpl, token, query, { ...parts, oid: headSha }, signal);
      if (!r) return undefined;
      const commit = r.object;
      if (!commit) return { workflow_runs: [] };
      const runs = extractWorkflowRunsFromCommit(commit, { workflowFile, headBranch: branch, eventFilter });
      return { workflow_runs: runs };
    }

    if (branch === "main" || !branch) {
      // For main CI / deploy workflows, read recent commits on main; when no branch is given (open PR batch),
      // return empty so the caller's exact-head fallback (lines 1079-1090) queries each open PR's exact tipSha via GraphQL!
      if (!branch) return { workflow_runs: [] };
      const query = `
        query workflowRunsOnMain($owner: String!, $name: String!) {
          repository(owner: $owner, name: $name) {
            object(expression: "main") {
              ... on Commit {
                history(first: 15) {
                  nodes {
                    oid
                    committedDate
                    statusCheckRollup {
                      contexts(first: 30) {
                        nodes {
                          __typename
                          ... on CheckRun {
                            checkSuite {
                              status
                              conclusion
                              workflowRun {
                                databaseId
                                event
                                createdAt
                                updatedAt
                                url
                                file
                                workflow { name }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      `;
      const r = await runGraphql(fetchImpl, token, query, parts, signal);
      const historyNodes = r?.object?.history?.nodes;
      if (!Array.isArray(historyNodes)) return undefined;
      const runs = [];
      for (const c of historyNodes) {
        runs.push(...extractWorkflowRunsFromCommit(c, { workflowFile, headBranch: "main", eventFilter }));
      }
      return { workflow_runs: runs };
    }
  }

  // 5. Single pull request details for auto-land: /pulls/:number
  const singlePrMatch = /^\/pulls\/(\d+)$/.exec(pathname);
  if (singlePrMatch) {
    const number = Number(singlePrMatch[1]);
    const query = `
      query($owner: String!, $name: String!, $number: Int!) {
        repository(owner: $owner, name: $name) {
          pullRequest(number: $number) {
            id
            number
            state
            isDraft
            merged
            mergeable
            mergeStateStatus
            headRefName
            headRefOid
            baseRefName
            autoMergeRequest { enabledAt }
          }
        }
      }
    `;
    const r = await runGraphql(fetchImpl, token, query, { ...parts, number }, signal);
    const p = r?.pullRequest;
    if (!p) return undefined;
    return {
      node_id: p.id,
      number: p.number,
      state: String(p.state ?? "").toLowerCase(),
      draft: Boolean(p.isDraft),
      merged: Boolean(p.merged),
      mergeable: p.mergeable === "MERGEABLE" ? true : p.mergeable === "CONFLICTING" ? false : null,
      mergeable_state: String(p.mergeStateStatus ?? "unknown").toLowerCase(),
      auto_merge: p.autoMergeRequest ? { enabled_at: p.autoMergeRequest.enabledAt } : null,
      head: { ref: p.headRefName, sha: p.headRefOid },
      base: { ref: p.baseRefName },
    };
  }

  // 6. Release tag ref: /git/ref/tags/<tagName>
  const tagRefMatch = /^\/git\/ref\/tags\/([^/]+)$/.exec(pathname);
  if (tagRefMatch) {
    const tagName = decodeURIComponent(tagRefMatch[1]);
    const query = `
      query($owner: String!, $name: String!, $qname: String!) {
        repository(owner: $owner, name: $name) {
          ref(qualifiedName: $qname) {
            target {
              __typename
              oid
              ... on Tag { target { oid } }
            }
          }
        }
      }
    `;
    const r = await runGraphql(fetchImpl, token, query, { ...parts, qname: `refs/tags/${tagName}` }, signal);
    const target = r?.ref?.target;
    if (!target) return undefined;
    const commitSha = target.__typename === "Tag" && target.target?.oid ? target.target.oid : target.oid;
    if (!commitSha) return undefined;
    return { object: { type: "commit", sha: commitSha } };
  }

  // 7. Commit status contexts: /commits/<sha>/status
  const statusMatch = /^\/commits\/([a-f0-9]{40})\/status$/.exec(pathname);
  if (statusMatch) {
    const oid = statusMatch[1];
    const query = `
      query($owner: String!, $name: String!, $oid: GitObjectID!) {
        repository(owner: $owner, name: $name) {
          object(oid: $oid) {
            ... on Commit {
              oid
              status {
                contexts {
                  context
                  state
                  createdAt
                  updatedAt
                }
              }
            }
          }
        }
      }
    `;
    const r = await runGraphql(fetchImpl, token, query, { ...parts, oid }, signal);
    const commit = r?.object;
    if (!commit?.oid) return undefined;
    const contexts = commit.status?.contexts ?? [];
    return {
      sha: commit.oid,
      statuses: contexts.map(c => ({
        context: c.context,
        state: String(c.state ?? "").toLowerCase(),
        created_at: c.createdAt,
        updated_at: c.updatedAt ?? c.createdAt,
      })),
    };
  }

  // 8. Associated pull requests for commit: /commits/<sha>/pulls
  const commitPrsMatch = /^\/commits\/([a-f0-9]{40})\/pulls$/.exec(pathname);
  if (commitPrsMatch) {
    const oid = commitPrsMatch[1];
    const query = `
      query($owner: String!, $name: String!, $oid: GitObjectID!) {
        repository(owner: $owner, name: $name) {
          object(oid: $oid) {
            ... on Commit {
              associatedPullRequests(first: 20) {
                nodes {
                  number
                  mergedAt
                  mergeCommit { oid }
                  headRefName
                  headRefOid
                  baseRefName
                  baseRepository { nameWithOwner }
                }
              }
            }
          }
        }
      }
    `;
    const r = await runGraphql(fetchImpl, token, query, { ...parts, oid }, signal);
    const nodes = r?.object?.associatedPullRequests?.nodes;
    if (!Array.isArray(nodes)) return undefined;
    return nodes.map(n => ({
      number: n.number,
      merged_at: n.mergedAt ?? null,
      merge_commit_sha: n.mergeCommit?.oid ?? null,
      head: { sha: n.headRefOid, ref: n.headRefName },
      base: { ref: n.baseRefName, repo: { full_name: n.baseRepository?.nameWithOwner ?? repo } },
    }));
  }

  return undefined;
}
