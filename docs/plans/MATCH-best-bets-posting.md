# MATCH-best-bets-posting

## Seeker review · 29 Dec 2026 IST · D-085, D-515

**7/10.** Let a signed-in seeker read a recommended job without replacing an unfinished referral request. Apply the owner's D-562 title rule (issue #3031) to Best Bets on both /explore and /jobs. Only **Ask for a referral** should start the D-1347 handoff. The strongest case for deferring this is that the explicit Ask action works and only signed-in seekers with recommendations see these rows. The number of affected people and the effect on payment conversion are unmeasured.

The public company-demand response showed one company (Sigmoid, “few”) in one read on 29 Dec IST. The private D-018, D-054 and D-065 data were unavailable for this review. The decision rests on observed draft loss before the request step. In the same day's scorecard sample, 99 of 100 PRs had merged, 41 changed product code and 53 changed only docs. Median time to merge was 0.2 h. Of 1,000 board reports, 34 were blocked and 2 red. Existing higher-priority work keeps its place under D-509. The queue, packets and 122 open PRs checked on 29 Dec contained no competing fix. MATCH-best-bets delivered recommendations and ASK-fresh-link-wins fixed the explicit handoff.

## Reproduction and target

On main `be1b5f84ad`, Explore.tsx and JobsResultsPage.tsx render the same BestBets component. In BetRow the heading and button both use the encoded Ask URL and the same save handler. BestBets.test.tsx expects that shared destination. The deployed /jobs HTML identified web build `faba2b3790a1`. Following index-6aF-c8lJ.js through Explore-S8qZyjdc.js to BestBets-DDbQnwzY.js confirmed both controls share the handler that saves an empty note.

On 29 Dec IST, bundle the component with the deployed CSS and a signed-in fixture returning one recommendation for job 9. Seed job 4 and a nonempty note with saveAskPrefill. In a fresh Playwright context, wait for the heading, click it, await navigation or a new tab and compare skipwait-ask-prefill in both stores byte for byte. Repeat separately with Ask and with GoalJobTitleLink from the regular results as the control. Chromium 151.0.7922.34, three runs each at 390×844 touch emulation and 1280×900 desktop.

| Outcome | Best Bets before | Regular title control | Target |
| --- | ---: | ---: | ---: |
| Title opens the original posting in a new tab | 0/6 | 6/6 | 6/6 |
| Title replaces the saved URL and note in both stores | 6/6 | 0/6 | 0/6 |
| Explicit Ask opens /ask?jobUrl= with job 9 and a blank note | 6/6 | n/a | 6/6 |

The first phone sample measured a 17 px title link against 44 px for the control. Aim for at least 44 px on phones and preserve the inline desktop title. These are local fixture observations. Real-device coverage is unverified. BrowserStack run 52371786122 skipped, and the quick Wipro journey in e2e/devices/journeys.ts does not select a Best Bets result. No device session covered this interaction. External peer performance is unmeasured.

## Implementation and acceptance · Tier 2

1. Change the existing expectation in client/src/components/home/BestBets.test.tsx first. Seed a saved draft. Prove the title has the original href, title name, employer and new-tab description, target and rel. Clicking it must leave both stores intact. Cover a non-HTTP URL accepted by the response schema as plain heading text. Verify Ask still saves the new link with a blank note and opens the encoded Ask destination.
2. In client/src/components/home/BestBets.tsx render GoalJobTitleLink inside the existing h3 with the bet's title, companyName and applyUrl. It already handles invalid and credential-bearing URLs, new-tab isolation, focus and phone sizing. Keep the prefill handler on Ask and the onboarding Link. This requires only a client change.
3. Exercise the job title and Ask destinations in client/src/pages/bestBets.integration.test.tsx and retain coverage of both placements. Run both suites, pnpm check, the design-token audit, pnpm build and required CI. Repeat the table's experiment on the fix and record the results and build SHA.
4. After web delivery, verify both routes with a recommended job on BrowserStack where available. Record session IDs, phone target height and the original tab's saved draft after returning. Identify any uncovered route or device. Roll back by reverting the component change and its tests.

## Status

- MATCH-best-bets-posting: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 50ef — 2026-12-29 — branch agent/queue/match-best-bets-posting
- Verification (local Vite probe of the branch merged with main `fb6637655`, build `fb6637655`, mocked `/api/*`, 29 Dec 2026): 6/6 title clicks open `https://example.com/jobs/9` in a new tab (`target="_blank"`, `rel="noopener noreferrer"`, aria description `Original posting at Acme, opens in a new tab`) at 390x844 (box 123.4x44) and 1280x900 (box 123.4x17 inline), leaving `skipwait-ask-prefill` byte-identical in both localStorage and sessionStorage; 6/6 Ask clicks save job 9 with note `""` and open `/ask?jobUrl=https%3A%2F%2Fexample.com%2Fjobs%2F9` with both stores equal; 17/17 BestBets unit/integration tests pass; `pnpm check`, design-token audit and `pnpm build` pass. BrowserStack real-device coverage of a Best Bets result is unverified: the recorded quick Wipro journey does not select a Best Bets result and run 52371786122 skipped.
