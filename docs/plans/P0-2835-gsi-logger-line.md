# P0-2835-gsi-logger-line: the release smoke reads Google's own log of the same FedCM "no account" rejection as a page error

Fixes incident: #2835 (and the later reports of the same failure, #2892 and #2896). Registered Dec 17, 2026 by
Claude Code · db76 during hourly supervision; checked through D-546. Follows `P0-2835-fedcm-console`
(`docs/plans/P0-2835-fedcm-console.md`, pull request #2913).

## What failed
`P0-2835-fedcm-console` allows exactly Chrome's own line `Provider's accounts list is empty.`. The two
`release-verify` runs after it was written show a second line on the same pages, printed by Google's sign-in
library (`accounts.google.com/gsi/client`) right after the first:

```
#2892 (run 50065407086, web 184c3f45):
FAIL  page /share loads clean — console: Provider's accounts list is empty.; console: [GSI_LOGGER]: FedCM get() rejects with NetworkError: Error retrieving a token.

#2896 (run 50070592871, web c3254be3):
FAIL  page /share loads clean — console: Provider's accounts list is empty.; console: [GSI_LOGGER]: FedCM get() rejects with NetworkError: Error retrieving a token.
FAIL  page /components loads clean — console: Provider's accounts list is empty.; console: [GSI_LOGGER]: FedCM get() rejects with NetworkError: Error retrieving a token.
```

With only #2913 in place, those pages keep failing, light 7 stays red and every landing but incident fixes and
documentation stays held (D-212, D-520 (5)). The second line arrives late, so which pages show it changes from run to
run (/components had it in #2896 but not in #2892).

## Cause
- Same state as `P0-2835-fedcm-console`: a signed-out headless visitor has no Google account, so Chrome prints
  `Provider's accounts list is empty.` and rejects One Tap's FedCM request
  (`client/src/components/auth/DeviceAutoPrompt.tsx`, `use_fedcm_for_prompt: true`, D-172).
- Chrome rejects that request with a `NetworkError` whose message is `Error retrieving a token.`, and Google's library
  logs the rejection with `console.error` as `[GSI_LOGGER]: FedCM get() rejects with NetworkError: Error retrieving a token.`.
  Page code does not print it and cannot catch it.
- Chrome uses the same `NetworkError` text for other failures too (for example, Google's accounts endpoint not
  answering), so the line alone does not prove the no-account state. The browser's own line before it does.

## Fix (Tier 2, verification-only, no product change)
1. Red first in `scripts/releaseSmoke.test.ts`:
   - `evaluatePage` with `consoleErrors: ["Provider's accounts list is empty.", "[GSI_LOGGER]: FedCM get() rejects with NetworkError: Error retrieving a token."]` passes.
   - The same `[GSI_LOGGER]` line **without** the exact `Provider's accounts list is empty.` line on that page still
     fails (a real FedCM or Google outage must not pass).
   - A line that only resembles it still fails: other text before or after, another rejection (`AbortError`, another
     `NetworkError` message), or the library's other log lines.
   - Every existing case in the file keeps its result.
2. In `scripts/releaseSmokeCore.mjs` `evaluatePage`, treat that exact `[GSI_LOGGER]` line, anchored at both ends, as
   expected only when the same page's `consoleErrors` also hold the exact `Provider's accounts list is empty.` line.
   Keep `isExpectedConsoleError` for single lines and say in the comment why this one needs its pair. Page errors, 5xx
   responses, failed requests and every other console line keep failing the page.
3. If `P0-2835-fedcm-console` (#2913) has not landed when this is built, build on its branch's change after it lands
   (merge main); never take over its holder.

Rejected: allowing the `[GSI_LOGGER]` line on its own (would hide a real Google sign-in outage), ignoring every
`[GSI_LOGGER]` line, switching One Tap or FedCM off under test, or retrying the page until the late line misses the
window.

## Owns
`scripts/releaseSmokeCore.mjs`, `scripts/releaseSmoke.test.ts`, this packet, `docs/plans/assignments.json`.

## Acceptance
- Focused tests: `scripts/releaseSmoke.test.ts` red then green; required CI green on the pull request.
- Live: the first `release-verify` after the landing deploy passes all ten pages, and the open "Release not verified"
  incidents (#2835, #2892, #2896) close; link that run in the pull request and the report.

## Status

- P0-2835-gsi-logger-line: done — c929e5e4d (Claude Code · db76, 2026-12-17); live proof is the first release-verify after the landing deploy, sent in the report (D-520 (4)).
