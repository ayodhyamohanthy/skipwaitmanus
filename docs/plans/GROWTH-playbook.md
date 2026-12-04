# GROWTH playbook: what the biggest companies did to reach the top, as a checklist agents execute (D-451)

> Owner, Dec 3 2026: "have a checkliswt what trillion dollar startups did to gain growth and moved to top. we should have all those strategies and our agents should execute those to get groth".

**How agents use this.** Every unchecked item names a queue row. The picker (`node scripts/next-task.mjs --claim`) hands those rows out in queue order; no agent works from this file directly. An item is ticked only when its row is `done` and its metric has a dated number next to it (D-087). Items marked **founder** need his hands or his name (D-434 reserved list, D-089); agents draft and prepare everything up to that step. Items marked **rejected** are here so nobody re-proposes them.

**The one number every item answers to:** weekly reach, the share of searches that end at a company with a reachable verified referrer (D-429). Next to it: verified referrers gained, requests sent, and requests answered.

## A. Get dense before going wide

- [ ] **1. One network at a time** (Facebook: Harvard first, then campus by campus; Uber: city by city). Get 3 verified referrers at one company, then the next. **Founder** sends the first messages (GROWTH engine 1); agents pick the companies and draft the messages from the reach report. Rows: `REACH-backend`, `REACH-ui`, `REACH-dashboard`. Metric: companies with 3 or more verified referrers.
- [ ] **2. Do things that don't scale** (Airbnb photographing listings, Stripe's founders installing it by hand). Personal one-to-one onboarding for the first referrers at each company. **Founder**, with agent-drafted scripts in `docs/SUPPLY_SPRINT.md`. Metric: messages sent and referrers verified each week.
- [ ] **3. Spread inside each company** (Slack and Zoom: one team, then the whole company). A referrer invites colleagues to share the waiting requests. Row: `FLYWHEEL-colleague-invite`. Metric: referrers per covered company.

## B. Make every user a distributor

- [ ] **4. The product carries the link** (Hotmail's signature line, Calendly and Zoom links). The referrer's own request link (live), the impact card, and the share post. Rows: `SHARE-impact-card-release`, the `SHARE-*` chain. Metric: visits from shared links.
- [ ] **5. Two-sided invite reward** (PayPal, Dropbox). 1 + 1 friend invite (live); the bigger reward for bringing a referrer waits for the owner's yes on the amount. Row: `FLYWHEEL-supply-reward`. Metric: invites sent, and the share of invitees who send a first request.
- [ ] **6. A one-time invite to someone you know inside** (WhatsApp group invites, LinkedIn invites sent by the person). Row: `BYOR-release`. Metric: invite links claimed by verified employees.

## C. Be found everywhere people already look

- [x] **7. Public pages search can index** (LinkedIn profiles, Amazon product pages, Pinterest). A company page for every company with its live jobs, readable without JavaScript. Done Dec 3: a crawler fetch of `/explore/openai` returns "Get referred at OpenAI" with its jobs (D-443).
- [ ] **8. Pages that answer the exact question** (TripAdvisor, Yelp). "Get referred at <Company>" pages with honest referrer presence, published only when they are useful. Rows: `SEO-company-*`, `SEO-company-pages`. Metric: search impressions and clicks per company page.
- [x] **9. Be the answer inside AI assistants** (today's version of Google search). Public MCP and `llms.txt` (D-448). Done.
- [ ] **10. Get listed where assistants find tools** (app-store featuring for Apple and Google). Agents prepare the listing text for MCP registries and AI tool directories; **founder** submits, because the listing is in the company's name. Row: `GROWTH-assistant-listings`. Metric: calls to the public MCP each week.
- [ ] **11. Let others build on you** (Microsoft's developers, Stripe, Shopify apps). Agent API under the person's own grant. Row: `AGENT-release`. Metric: active agent grants.

## D. Win the first 30 seconds, then the next day

- [ ] **12. A fast "aha"** (Facebook's "7 friends in 10 days", Slack's 2,000 messages). Define our aha moments (a seeker's first request sent; a referrer's first decision), measure the time to each, and report them weekly with consent-respecting analytics. Row: `GROWTH-activation-metric`. Metric: median time to aha, and the share of visitors who reach it.
- [ ] **13. Speed is the product** (Google and Amazon: every 100 ms costs users). A budget: the real page is visible within 2.5 s on a throttled 4G phone, checked in CI. Row: `GROWTH-perf-budget`. Metric: phone time to the real page, per route.
- [ ] **14. A reason to come back** (WhatsApp and Facebook notifications, Duolingo's daily habit; the hook loop, D-455). Honest updates when something happens to your request, and job alerts for companies you watch or a saved title-plus-location search, as one opt-in daily digest; never streaks or false urgency. Rows: `ALERTS-referrer-joins` (job alerts folded in, D-456), the `PUSH-*` chain; email per D-060. Metric: share of seekers who return within 7 days.
- [x] **15. Free to start** (Dropbox, Zoom, Gmail). 3 free referrals every month (live, D-219).

## E. Moats that get deeper with every user

- [ ] **16. Data that improves with use** (Google search, Amazon recommendations). Private outcomes per request; only aggregate company facts are shown, at 3 or more. Rows: `OUTCOME-*`, `OUTCOME-tracking`. Metric: share of requests with a recorded outcome.
- [ ] **17. A record the user owns** (LinkedIn connections, Apple's ecosystem). A referrer's private track record moves with them to a new employer. Rows: the D-057 continuity rows. Metric: referrers who keep their record across a job change.
- [x] **18. Trust as the brand** (Amazon's returns, Airbnb's guarantee). Verified employees only, private, nobody paid to say yes (D-323, D-055). Ongoing: every change keeps it.
- [ ] **19. Speak everyone's language** (Facebook's crowd translations, Netflix). Hindi first, then more. Rows: `I18N-hindi`, `D-093-language`. Metric: share of sessions in a non-English language.
- [ ] **20. One number the whole company moves** (Facebook's monthly actives, Airbnb's nights booked). Weekly reach, reported every Monday. Row: `REACH-dashboard`.

## F. Rejected, so nobody re-proposes them

- **Paying the supply side** (Uber's driver bonuses). Paying referrers breaks employer rules and trust (D-055). Our version is item 2: make referring 10x easier than LinkedIn DMs.
- **Address-book import and auto-invite emails** (LinkedIn's early growth). It's spam, and SkipWait never messages anyone a user didn't choose to contact (D-087).
- **Fake scarcity and waitlists** (Gmail's invites, Clubhouse). False urgency is a dark pattern (AGENTS.md).
- **Cross-posting bots** (Airbnb on Craigslist). Only people share, under each community's rules (GROWTH v3.1).
- **Broad launches before supply** (Product Hunt, big Reddit posts). They send people to companies with nobody to refer them (D-426 go-live gate).

## Status

- Dec 3 2026: registered by a Claude Code session (D-447). New rows: `GROWTH-activation-metric`, `GROWTH-perf-budget` (agents) and `GROWTH-assistant-listings` (prepared by agents, submitted by the founder).
- JOURNEY-seeker-10: in progress — Cline GPT-6 · 6f94 — 2026-12-04 — branch `agent/queue/journey-seeker-10`; [precheck and proof](../../design/goal-ui/captures/journey-seeker-10/PROOF.md), signed-in/live acceptance unverified.
- JOURNEY-referrer-10: in progress — Claude Code · db76 — 2026-12-04 — run 1 not yet 10/10: every QA-drivable step passed; 3 findings and 6 untested steps are rows `JOURNEY-ref-signin-footer`, `JOURNEY-ref-allowance-pill`, `JOURNEY-ref-label-spacing` and `QA-referrer-journey-live` (D-467), then re-run. Warm referrer outreach waits. Proof: `design/goal-ui/captures/journey-referrer-10/PROOF.md`.
