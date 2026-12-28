# QUEUE-read-cache-shared: the ETag cache belongs to the machine, not to one clone

Owner direction, 20 Dec 2026: agents waiting is the complaint, so find the waits nobody designed and
remove them. This is the third one found today, after the register collisions and the queue-row churn.

## Problem

`scripts/githubReadCache.mjs` keeps conditional-request entries (ETag plus the body GitHub returned) in
the clone's Git common directory. A `304 Not Modified` does not count against the shared allowance, so the
cache is the mechanism that keeps repeated reads cheap. But every agent session starts in a fresh clone,
and a fresh clone has an empty cache, so its first runs re-read everything instead of answering 304.

Measured context, 20 Dec 2026: one shared personal allowance of 5,000 requests/hour across every personal
access token the account holds (GitHub docs, "Rate limits for the REST API"); ~25 lanes running the picker;
290 task agents in the record. The bucket was spent twice in one afternoon, and a green, conflict-free pull
request (#3909) waited an hour for the reset because no lane could call the merge endpoint.

## Change

- `sharedGithubCacheDir()` in `scripts/githubReadCache.mjs`: the cache lives at
  `$XDG_CACHE_HOME/skipwait/github-read-cache` (else `~/.cache/skipwait/github-read-cache`), overridable
  with `SKIPWAIT_GITHUB_READ_CACHE`, created owner-only (`0700`).
- `defaultGithubCacheDir()` in `scripts/next-task.mjs` prefers it and keeps the clone directory as the
  fallback when there is no usable home directory.
- Entries are still keyed by repo and path, still revalidated by GitHub's own ETag before use, and still
  ignored when corrupt: a shared directory is as safe as a per-clone one (D-085 preserved).
- `scripts/githubReadCacheShared.test.ts`: 5 tests (XDG, HOME, override, no home, two clones share a
  directory, repo/path keying, `0700`).

## Measurement

`node scripts/next-task.mjs --status` prints `GitHub reads: N counted REST, M from cache (304)`. The
before/after runs and their counts go in the pull request, not in this file, so the number is the one the
tool actually reported.

## What this does not do

It does not add capacity. A GitHub App installation would (5,000/hour per installation, the only documented
second budget), but that is an account-level change and needs the owner's yes; this change is free and comes
first.
