# The extreme version of the vision (D-446, D-448)

> **Owner, Dec 2 2026:** "Picture the most extreme version of our vision idea and bring it to reality."

This is the furthest point we steer by. It is not a promise to users, and no page claims any of it before it works (D-153). Every rung below is gated by evidence. Until the D-426 go-live gate (10 real companies with a verified referrer), the only thing we sell or say is job referrals.

## The picture, at full scale

**Anyone on Earth reaches the right insider in one request, and every AI assistant uses SkipWait to do it.**

- A student in Lagos tells her assistant: "Get me referred for a climate data role." The assistant calls SkipWait. Verified employees at the matching companies each see one private, structured request: the job link, three reasons, nothing else. One of them accepts in a day and refers her through her employer's own process. She never sends a cold message, and nobody was paid for the yes.
- Every organisation in the world has a SkipWait page any person or agent can read. It shows the organisation's open doors (jobs today; later, programmes and partnerships), whether verified insiders are reachable, and how many people are waiting to reach one.
- An insider never loses what they built. Their private record of the people they helped follows them from employer to employer, and only they decide who sees it.
- Underneath, SkipWait is a protocol: **verified membership × a consented, private request × a private outcome record.** Apps and agents call it the way they call payments. "Is this person really at X?" is one consented check. "Ask an insider at X" is one call.

## What never bends, even at full scale

- **The insider decides.** A request is an ask, never an obligation. Nothing buys a yes, a ranking or visibility (D-006, D-040). Referrers are never paid for a referral (D-055); any other kind of introduction gets its own ruling first.
- **Private until accepted.** The person asking stays hidden until the insider accepts (D-019(e)). Verified marks appear only where proof exists.
- **Consent at every step,** for people and for their agents. An agent never gets more than its user (D-141, D-443).
- **The organisation's own process.** We route people into it; we never go around it (D-323).
- **True sentences only** (D-153, D-430).

## The ladder (each rung starts only when the one before is proven)

| Rung | What it is | Gate to start | Where we are (Dec 2) |
|---|---|---|---|
| 0. Wedge | Job referrals that work, end to end | — | Live. A verified referrer at 2 of 39 directory companies |
| 1. Job referrals everywhere | Any company worldwide, any language, any device, agent-native | D-426 go-live gate: 10 real companies with a verified referrer | Worldwide companies and jobs live, agent-readable pages live, agent API built but off, Hindi queued |
| 2. More help from the same insiders | "Is this team good?", interview preparation, internal moves, alumni and boomerang referrals | Rung 1 reach target (D-429 weekly reach) met for 8 weeks | Not started |
| 3. Other introductions on the same rails | Customers, partners, investors, admissions, each with its own rules | Rung 2 proven, plus its own decision | Not started |
| 4. The protocol | Consented "verified member of X" check and "ask an insider at X" as an open API for any app or agent | Rung 3 proven, plus its own decision | The agent API is the seed |

## The building blocks, and how built each is

| Building block | Today | What full scale needs |
|---|---|---|
| Verified membership | Work-email verification, the referrer gate | Every kind of organisation, renewal, portable across employers (`referrerContinuity*`, built, not routed) |
| Every organisation | Directory plus worldwide discovery and careers-board jobs (`DISCOVERED_JOBS_ENABLED` on) | Programmes and other "doors" beyond jobs (rung 2+) |
| Private request rails | Live: waits free, delivered when an insider joins, consent and limits | Generalised request types (rung 3) |
| Demand signal | Waiting-demand counts built (D-086) | Every insider sees, privately, how many people want help at their organisation |
| Agent access | Grants, MCP and REST, send and auto-send built; switch off (D-178, D-444) | Live for everyone, plus a public read-only path for any assistant |
| Agent-readable | Company pages, `llms.txt`, public read endpoints (D-443, live Dec 2) | Every public fact, in every language |
| Outcome record | Planned (`docs/plans/OUTCOME-tracking.md`) | Private, consented, portable |
| Languages | English; Hindi queued (I18N-hindi) | Every language people job-hunt in |

## Bring it to reality: the next builds, by score

These serve the wedge today and become the building blocks of the full picture. They need no new promise, price or rung.
1. **AGENT-release (9/10, in progress):** a seeker's agent sends referral requests within the user's grant, live for everyone after the sandbox proof (D-444). This is the first rung-4 call, already safe at rung 0.
2. **AGENT-PUBLIC-mcp (9/10):** a public, read-only MCP endpoint any AI assistant can call without an account, to search companies and jobs, see whether insiders are reachable, and get the request link. It reads only public data, is rate-limited, and has no writes. Every assistant in the world becomes a way in, at no cost.
3. **INSIDER-demand (8/10, existing D-086 rows):** a verified employee sees how many people are waiting for a referral at their company, and a non-member employee sees it on the company page. Demand pulls in supply, which is the wedge's bottleneck (D-429).

The weekly reach number (D-429) judges all three. A build that doesn't move reach or verified referrers within 4 weeks gets rethought.
