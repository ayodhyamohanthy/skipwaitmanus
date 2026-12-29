# PUBLIC-profile-copy-feedback

| Field | Value |
| --- | --- |
| Task / tier | `PUBLIC-profile-copy-feedback` / Tier 2 |
| Lane / branch | `public-profile-copy-feedback` / `agent/queue/public-profile-copy-feedback` |
| Depends on | none |
| Authority | D-019 failure feedback, D-153 truthful copy, D-064 supply, D-437 first-use proof, D-200 decomposition, D-085/D-515 audit |
| Checked | `origin/main` `c5454a6cd0`, 30 December 2026; decisions through D-41000 |

## Person and problem

The first-use referrer home and the setup completion step send the employee to their public
profile to share it. The profile owner's **Copy your link** button reports **Link copied**
before the clipboard write completes, including when the clipboard is missing or denied.
The owner cannot trust that confirmation when sending their link to a colleague or seeker.
The same control also serves seeker profiles; its owner-only visibility stays unchanged.

This is a bounded D-019/D-153 correction, like the existing invite-copy repair D-3002. It
changes neither what is shared nor who can read a profile. Rating: **4/10**. Strongest
counterargument: clipboard failures may be uncommon on the canonical HTTPS origin and the
profile path is already displayed above the button, so manual copying is possible. Failure
frequency, live supply and conversion impact are unmeasured; no business uplift is claimed.

## Evidence and read receipt

- Session `Codex GPT-6 · e327`; the official picker returned a D-515 CEO audit focused on
  referrer supply, with no eligible build to take. The prior audit registration #6916 merged
  as `1520ad8eaf`; its runtime row is held by another session and was not taken over.
- Current main `c5454a6cd0`. Read `AGENTS.md`, `COLLABORATION.md`, `docs/BRIEF.md`,
  `docs/PRD.md`, `docs/BUILD_CONTINUITY.md`, the queue rules and owner-actions section,
  `docs/SYSTEM_MAP.md`, the decision register and D-40000/D-41000. Neither new decision
  changes this copy behavior or grants new sharing authority.
- `client/src/pages/goal/public-profile/GoalPublicProfile.tsx`, `copyLink`, calls
  `void navigator.clipboard?.writeText(publicUrl)`, immediately sets `copied` true and starts
  its 1.5-second timer. It neither awaits the write nor handles its rejection. The button
  and the `role="status"` sentence both announce success from that state.
- `client/src/pages/goal/public-profile/publicProfile.goal.test.tsx` tests native sharing
  and owner/visitor isolation, but has no clipboard-completion test. The tested entrypoint
  is the released `client/src/pages/PublicProfile.tsx`, not a forced surface.
- Audit instrument: Node 22.21.1, Vitest 4.1.12, jsdom, one worker, on `c5454a6cd0`;
  30 December 2026. A temporary Vite pre-transform appended four cases to the existing
  profile suite in memory; no application or committed test file changed. Each awaited
  the real owner's Copy button, clicked it and inspected its confirmation after a microtask.
  Result: **4 audit cases passed; 18 existing cases skipped**. A rejected mock promise was
  independently consumed by the harness, so the audit could inspect false success without
  treating the handler's unhandled rejection as a separate product measurement.
- The initial audit used a non-unique `getByRole("status")` selector and failed on the
  giving-card status as well. Narrowing it to the exact profile-copy confirmation made
  the instrument measure the intended state; that initial harness failure is not a defect.

| Clipboard fixture | Completed write at inspection | Reports copied |
| --- | --- | --- |
| Clipboard absent | no call | yes: false success |
| Write still pending | no | yes: premature success |
| Write resolved | yes | yes: expected |
| Write rejected | no | yes: false success |

Before: **3 false or premature confirmations / 4 deliberately selected cases**. Target on
the same instrument: **0/4**, with resolved writes still confirmed. This is a fixture matrix,
not a production error rate. Internal comparable: `ColleagueInviteCard.tsx`, `copy`, already
awaits the clipboard write and distinguishes failure from success. External peer measurements
are unavailable; no comparative performance claim is made.

Duplicate check on that main: all **1,856 register rows** were inspected, including ownership
of the profile directory and copy/clipboard task titles. The previous public-profile build,
release and retirement rows are done. `REFER-invite-copy-false-copied`,
`REFER-giving-card-copy-failure` and `REFER-copy-failure-message` own different components.
The open-PR set was enumerated through REST pages **100 + 14 = 114**, reconciled with the
113-PR GraphQL snapshot plus newly opened #6920 (company empty-source copy). GraphQL's
largest changed-file list had 41 files, below its 100-file boundary. None touches the public
profile directory or claims this clipboard fix.

**Device and live proof: unverified.** The default BrowserStack production journey does not
exercise this owner's profile-copy control or simulate denied/pending clipboard writes. No
BrowserStack session id exists for these fixture cases. Registration is not a device pass or
a runtime fix. The builder owes the following acceptance.

## Build scope

1. `@client/src/pages/goal/public-profile/publicProfile.goal.test.tsx`: write failing tests
   first for absent, rejected and unresolved clipboard writes. A pending write must not
   render either copied confirmation; resolving it must announce success. A rejection or
   missing method must show an honest, accessible manual-copy message, never copied. A
   later successful retry clears that failure. Keep the exact canonical profile URL assertion.
2. `@client/src/pages/goal/public-profile/GoalPublicProfile.tsx`: await the clipboard promise
   inside a guarded async handler. Show success only after resolution, preserve the
   existing success timeout, and make failure visible beside a selectable profile link.
   Clear prior feedback before retrying. Do not silently swallow or leak the rejection.
3. Keep native sharing, the owner/visitor toggle, the visibility write, public/link/private
   states and the single primary action unchanged. No new dependency, API, tracking,
   clipboard read, automatic share, sign-in or privacy rule is needed.
4. Update only this packet and its own row with actual build and proof outcomes.

## Acceptance and gates

- Run the new tests red, then the full existing public-profile suite, affected profile tests,
  `pnpm check`, token audit, migration/deploy-trigger checks, `pnpm build` and required CI
  on the current-main integrated head. Preserve all visibility and native-sharing pins.
- Repeat the four-case matrix: before **3/4**, after **0/4** false or premature successes.
- BrowserStack is the default user-facing proof: run the production quick lane on the
  released build and record its actual build/session ids. Prove successful profile copying
  and pasting through a fixed D-393 owner identity where the protected harness supports it.
  Retain a failed device finding rather than rerunning it to green.
- Inspect the profile at 1280, 390 and 320 pixels, including failure guidance. Missing,
  pending and denied clipboard states need a safe run-owned harness; if the production
  device lane cannot construct them without changing user data, name the missing proof
  and leave those device states unverified. Component fixtures do not replace that proof.
- No server, route, schema, migration, switch, environment key, dependency, price, money,
  identity, legal text or ranking-order change. No priority override or new policy decision.

## Status

- `PUBLIC-profile-copy-feedback`: done — c112e0e945 — DeepSeek V4.1 Flash 1214 · 5f84 — 2026-12-30 — branch agent/queue/public-profile-copy-feedback. `GoalPublicProfile.tsx` awaits `navigator.clipboard.writeText` in a guarded async handler, announces copied only after resolution (1.5 s timer preserved), and on a missing or rejected clipboard shows an alert with the selectable canonical link; retry clears prior feedback. Red-first 5 new pins: 4 failed before (missing, rejected, pending, retry) and the full profile suite passes 23/23 after (`profileWork.test.tsx` 44/44); `pnpm check`, token audit, migration lint, deploy-trigger check and `pnpm build` pass. Exact-head CI, BrowserStack/live copy proof and 1280/390/320 pixel inspection pending.
