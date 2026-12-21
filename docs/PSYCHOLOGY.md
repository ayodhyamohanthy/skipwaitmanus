# Human nature: how SkipWait thinks about people (D-454)

> Owner, Dec 3 2026: "always consider human nature psychology into all our thinking. implement what helps us grow".

Every change, proposal and line of copy starts from a person, not a feature. This page is the shared playbook: what job seekers and referrers feel, the principles proven to move them, what each means here, and the lines we never cross. It extends the D-434 method (start from a named moment) and the 30-second gauge (D-442).

## The rule for every change

Write these four lines before building, and again in the pull request as `Human: …`:

1. **Who and when:** the person (seeker or referrer) and the exact moment, for example "a seeker who just sent a first request and is waiting".
2. **Want, fear, expect:** what they want right now, what they're afraid of, and what they expect to happen next.
3. **Principle:** the behavioural principle the change uses, named and cited below, and the honest version of it.
4. **Would they thank us?** If the person saw exactly how this works, would they thank us or feel played? If they'd feel played, it doesn't ship.

## Who we're building for

**Job seekers** are often anxious, rejected repeatedly and ghosted. They want certainty, speed and a real person on the other side. They fear being ignored, being judged, wasting money and looking desperate. They expect to know what happens next and when.

**Referrers** are busy employees who want to help but protect their reputation at work. They want low effort, control and to see that their help mattered. They fear spam, weak candidates, breaking their employer's rules and being used. They expect to decide freely and never be pressured.

## Principles we use, and what each means here

| Principle (source) | What it says | SkipWait's honest version | Where it applies |
|---|---|---|---|
| Uncertainty hurts more than bad news (Hirsh, Mar & Peterson 2012, "psychological entropy") | Not knowing is stressful; clarity calms | Always say what happens next and by when: "Usually hears back in 2 days", "Waiting for the first verified employee at Stripe" | Sent screen, My Requests, emails (D-060) |
| Overjustification (Deci, Koestner & Ryan 1999, meta-analysis of 128 studies) | Paying people for something they do out of kindness reduces their own motivation | Referrers are never paid; they're thanked privately and shown their impact. Pay would crowd out the helpfulness that makes referrals trustworthy | D-055, impact page and card |
| Descriptive social norms (Goldstein, Cialdini & Griskevicius 2008) | People follow what people like them actually do | "4 colleagues at Stripe review requests here", shown only when true and at 3 or more | `FLYWHEEL-colleague-invite`, referrer home |
| Effort is the enemy (Fogg Behavior Model, B = MAP) | Behaviour happens when motivation, ability and a prompt meet; lowering effort beats raising motivation | One link instead of a DM pile; one tap to review; search before sign-in | Referrer review, search, `GROWTH-perf-budget` |
| Autonomy, competence, relatedness (Ryan & Deci 2000, self-determination theory) | People sustain what they choose freely, feel good at and do with others | The referrer always decides; we show them their skill (good picks) and their colleagues | Referrer flow, D-057 track record |
| Goal gradient (Kivetz, Urminsky & Zheng 2006) | People speed up as they get closer to a goal | Show real progress: "Your request is ready to send: 3 of 3 strong reasons" | Reasons coach, request composer |
| Endowed progress (Nunes & Drèze 2006) | A head start increases completion | Pre-fill what we already know (job link, company, role) so the first step feels started | `/ask` prefill, agent drafts (D-444) |
| Reciprocity (Cialdini, *Influence*) | People return favours | A referred seeker is invited to thank the referrer and to refer at their own company later | Thank-yous, seeker-to-referrer path |
| Social currency (Berger 2013, *Contagious*, STEPPS) | People share what makes them look good or helpful | Share copy is about helping friends ("I'm helping friends get referred at Stripe"), not about rewards | Share post, invite links (D-450) |
| Peak-end rule (Kahneman et al. 1993; Fredrickson & Kahneman 1993) | People judge an experience by its best moment and its end | Make the end moments warm and clear: "Request sent to verified Stripe employees", "You helped Priya" | Sent screen, accept confirmation, emails |
| Fresh start (Dai, Milkman & Riis 2014) | New weeks, months and jobs trigger new effort | Monthly free referrals reset with a gentle note on the 1st; the job-change moment invites a referrer to verify the new employer | Free allowance (D-219), D-057 |
| Loss aversion (Kahneman & Tversky 1979) | Losses feel about twice as strong as gains | Used only truthfully: "Your 3 free referrals this month are unused" is fine; invented deadlines are not | Monthly note |
| Labour illusion (Buell & Norton 2011) | People value results more when they see the work behind them | Show what we checked: "Verified Stripe employee", "Read 2,140 jobs from Stripe's careers page, updated 12 min ago" | Search results (D-452 (8)), trust marks |
| IKEA effect (Norton, Mochon & Ariely 2012) | People value what they helped build | A seeker who writes their own reasons values the request more; AI suggests, the person decides (D-443) | Reasons coach, agent drafts |

## The hook loop, built on real value (D-455)

> Owner, Dec 3 2026: "all trtillion dollar companies have worked from human nature human psychology and hooke humans we should use those tactics too".

The habit loop behind the biggest consumer products (Nir Eyal, *Hooked*, 2014; Charles Duhigg, *The Power of Habit*, 2012) has four steps. We use all four, and only with real value. Eyal's own test, the manipulation matrix, is ours: build a habit only around something that truly improves the person's life and that we would use ourselves.

| Step | What it means | SkipWait seeker | SkipWait referrer |
|---|---|---|---|
| 1. Trigger | External: a message or notification. Internal: a feeling the product relieves | One message when something real happens: a reply, a new verified employee at a company they watch (live), new jobs for their saved search (`ALERTS-referrer-joins`). Internal: "I need a referral" means open SkipWait | One review email when a request reaches them (D-060), at most one a day. Internal: "someone asked me for a referral" means send them my SkipWait link |
| 2. Action | The simplest behaviour in anticipation of reward | Search with a title and city, one tap to ask | One tap to open a request, one to decide |
| 3. Variable reward | Rewards that vary keep attention; Eyal's three kinds are the tribe, the hunt and the self | The hunt: fresh jobs and new referrers that are genuinely new each time. The tribe: a real person answered | The tribe: a private thank-you from the person they helped. The self: their private track record grows (D-057) |
| 4. Investment | Something the person puts in that makes the product better and loads the next trigger | Saved companies and searches, their profile and reasons, which bring better matches and the next alert | Their track record, their personal request link and their preferences, which bring better-matched requests |

**What we don't copy:** slot-machine rewards with nothing real behind them, infinite feeds, streaks that guilt, fake "someone viewed you" alerts, push notifications for things that didn't happen, dark-pattern unsubscribes. They raise usage for a while and destroy the trust the product is made of.

**The right habit for each side:** a job search comes and goes, so for seekers the goal is "the moment I need a referral, SkipWait is the first place I go", not daily scrolling; measure return visits when they have a real reason. Referrers stay employed and keep receiving requests, so they're the side for a light, steady habit; measure the median time to a decision.

## Lines we never cross

These come from the same science, used against people. Each one costs trust, and trust is the product (D-323).

- **No fake scarcity or urgency:** no countdowns, "only 2 spots left" or invented deadlines.
- **No fake social proof:** every count is real, dated and at least 3 where it could identify someone.
- **No confirmshaming:** no "No thanks, I don't want a job" buttons.
- **No guilt or pressure on referrers:** no "You've ignored 5 requests", no nagging streaks, no public rankings (D-057).
- **No hidden costs:** the cost is shown before every request (D-150).
- **No paying for outcomes:** nobody is paid to refer or to say yes (D-055).
- **No messaging people the user didn't choose:** no address-book auto-invites (D-087).

## How agents use this

- Every pull request that changes something a person sees or receives writes a `Human:` line (template in `.github/pull_request_template.md`).
- A proposal without the four lines above isn't ready.
- When two options both work, pick the one the person would thank us for (AGENTS.md "Decision compass").
- Growth ideas go into the queue only with a named principle and a measurable outcome, and are judged by reach (D-429).
