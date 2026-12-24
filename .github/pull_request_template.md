## What and why (evidence; D-096: what seeker, referrer and company each gain, psychology line, necessity test)

## Three-sided simulation (D-096): Seeker / Referrer / Company / Likely failure / Mitigation / Evidence (say "judgement only" and name the cheapest real test if so) / Verdict (ship only if net plus on all sides)

## 30-second gauge (D-442, docs/MAGIC_GAUGE.md; user surfaces only)
Gauge: intent n · win n · trust n · return n = n/8. One line of evidence each (capture, timing or test), with a link. Only 8/8 ships (D-528); a P0 fix writes `P0 exception: <row id>` instead.
Agent: read n · act n = n/4 (D-443, for a user surface or public endpoint). Only 4/4 ships (D-528).
Agent: read n · act n = n/4 (D-443, docs/AGENT_READY.md). Evidence: a plain `curl` of the page showing its facts, and the action done through the agent API or by role-and-name in Playwright.

## 10/10 evidence (D-528, docs/plans/QUALITY-ten.md; any PR that changes `client/` or a public endpoint)
<!-- A score with no evidence link counts as 0. `scripts/ten-gate.mjs` refuses a `client/` or public-endpoint PR without the Gauge: … = 8/8 and Agent: … = 4/4 lines carrying links, or `P0 exception: <row id>`. After editing this body, push again (an empty commit is fine) so required CI re-runs. -->
- [ ] 1. D-437 precheck written before the build: any user, device, entry path, location, network; empty, error and offline states
- [ ] 2. Signed-in journeys pass for each audience on desktop and phone, with 1280 and 390 captures (link)
- [ ] 3. `Gauge: intent n · win n · trust n · return n = n/8` with an evidence link for each check
- [ ] 4. `Agent: read n · act n = n/4` with an evidence link (a plain `curl` of the page; the action by role-and-name or agent API)
- [ ] 5. Every sentence is true today (D-153)
- [ ] 6. Required CI is green on this exact commit
- `P0 exception: <row id>` — only for a live breakage or a money, privacy, safety or sign-in fix; the row stays open until the surface is back at 10/10

## Human (D-454, docs/PSYCHOLOGY.md; anything a person sees or receives)
Human: who and at what moment · what they want, fear and expect · the principle used (named, cited) · would they thank us if they saw how it works?

## Loop (D-087: L1-L6 or none)

## Docs touched (D-088: DECISIONS.md / PRD / AGENTS.md / BRIEF / content.json)

## Ported assertions
<!-- Fill only when a test file ends with fewer assertion lines (expect/assert): a table with columns File and "Where each removed assertion now lives", one row per file, full path. CI reads this from the pull request event, so after editing it push again (an empty commit is fine). Pinned login and money tests need a "test-integrity: <file> — D-<n>" commit instead (D-212). -->

## Checks
- [ ] typecheck + tests + build green on this exact commit
- [ ] before/after captures at 1280 and 390 (UI slices)
- [ ] token audit clean, no kit imports on goal surfaces (goal-UI slices)
- [ ] neighbouring flows regression-checked, desktop and 390 (QA)
- [ ] behind a flag, off until QA verifies (D-097); backward compatible; migrations ship with the slice
- [ ] names what it strengthens on the other sides; QA cross-side regression (seeker, referrer, company core paths) before any flag goes on (D-096)
- [ ] one-tap check done (D-095)
- [ ] green front to back: UI, API, DB and real-path integration tests pass; stays a draft until then; no promote without full green plus QA sign-off (D-097)
- [ ] rollback noted in docs/RELEASES.md if this deploys
