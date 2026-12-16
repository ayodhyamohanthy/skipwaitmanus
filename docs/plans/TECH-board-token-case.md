# TECH-board-token-case

**Status:** todo · **Lane:** tech-board-token-case · **Branch:** agent/instinct/board-token-case

## Problem

A seeker who opens a job from our own list on a board whose org slug keeps its display
capitalisation gets "We could not reach this job link." from `/api/job-link/preview`, and
the composer stops at the first step.

Observed on production (16 Dec, skipwait.tech), on a job that is in our own catalog:

- `https://jobs.ashbyhq.com/ElevenLabs/6b5a902d-.../application` -> `status: "unreachable"`,
  `employerConfidence: "unreachable"`, no `companyDomain`
- `https://jobs.ashbyhq.com/elevenlabs/6b5a902d-.../application` -> `status: "unreachable"`,
  `employerConfidence: "verified"`, `companyDomain: "elevenlabs.io"`

The two URLs name the same Ashby board. The stored source row is
`companyJobSources(provider='ashby', boardToken='elevenlabs', status='verified')` for a
listed company, and `catalogJobs` holds the job under the capitalised URL.

## Cause

`resolveEmployerFromTargetUrl` looks the verified source row up by provider and board
token. MySQL's collation matched `ElevenLabs` to `elevenlabs`, but the guard that accepts
the row compared the two tokens with `===`, so the display-capitalised token was thrown
away and the resolver fell through to the weaker evidence paths, which found nothing.

## Fix

`boardTokenMatches` in `server/employerRouting.ts` compares the stored token with the token
read from the link, ignoring only ASCII case. The SQL predicate now lower-cases the stored
token for the same comparison, so the lookup no longer depends on the column's collation.
Every other difference stays exact: a different token can never match a verified board.

## Proof

- Unit tests in `server/employerRouting.test.ts` cover the case fold and the exactness.
- After deploy: the capitalised Ashby URL from our own catalog returns
  `employerConfidence: "verified"` with `companyDomain: "elevenlabs.io"`, and the composer
  accepts it.
