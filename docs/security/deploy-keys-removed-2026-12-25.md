# Deploy keys removed, 25 December 2026

Four repository deploy keys were removed from `ayodhyamohanthy/skipwaitmanus` on 25 Dec 2026. All four had
**write access**, all four were unused, and none was referenced by any workflow, script or secret. They were recorded
here before they were deleted so that a deleted key can still be proven gone: a fingerprint that was never written
down cannot be checked against anything later.

Read from `GET /repos/ayodhyamohanthy/skipwaitmanus/keys` at 19:06 IST, before deletion:

| id | title | SHA256 fingerprint | access | added | last used |
| --- | --- | --- | --- | --- | --- |
| 163527852 | `Instinct temporary SkipWait engineering 2026-09-17` | `SHA256:mxE5Rfv/CnWr4lIGUNw3lxIyKW9nOyU+e8hvRbon7vI` | **write** | 2026-09-16T19:39:21Z | 2026-09-16T19:39:25Z |
| 166864948 | `claude-code-skipwait-deploy-2026-10-18` | `SHA256:LdnzhWhLRl0hd+aQMR7aV2+/gQSH9UBGsDXGISwuf0U` | **write** | 2026-10-18T18:13:49Z | 2026-10-18T18:15:22Z |
| 166883782 | `claude-code-` | `SHA256:FdZhi/TGM9Ce68S91EII3S0efIBbzQZDK/UywtMXdtQ` | **write** | 2026-10-18T23:48:44Z | 2026-10-18T23:50:15Z |
| 172614397 | `claude-audit-fixes@vibecode-sandbox` | `SHA256:i2djbzxzmwhEEhMlTS+4krjp/3hDGc/GYJ1zMe19GW4` | **write** | 2026-12-09T07:17:06Z | 2026-12-09T07:17:10Z |

## Why they went

- **Nothing uses them.** No workflow mentions `ssh`, `git@`, `GIT_SSH`, `ssh-key`, `DEPLOY_KEY`, `SSH_KEY` or
  `webfactory`; every checkout in both deploy workflows is `actions/checkout@v4` on the workflow token. The only
  `ssh` string in `scripts/` is a test fixture parsing remote URLs (`scripts/branchHygiene.test.ts:174`). None of the
  22 Actions secrets is an SSH key.
- **Nothing has used them.** Each key's `last_used` is within minutes of its own `created_at`, and never again: 4
  seconds, 2 minutes, 2 minutes, and 4 seconds respectively.
- **One of them belongs to a banned vendor.** `claude-audit-fixes@vibecode-sandbox` was created on 9 Dec 2026 by a
  Vibecode sandbox session. A vendor ban does not revoke a deploy key, so it would have stayed live indefinitely.

## What was not touched

The 22 Actions secrets are untouched: removing a key nothing uses is hygiene, rotating a secret a workflow does use is
an outage. Personal access tokens are not visible from the repository side and are the owner's to revoke.

## Proof the deploy path still works

The next catch-up deploy on CI completion is the proof: it authenticates with the workflow token, not with any of these
keys. If a deploy fails on authentication after this change, the removal is the first thing to suspect and this file is
the record to compare against.
