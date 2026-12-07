# An agent-operated company, built one bottleneck at a time

Owner direction: **2026-12-07, D-479**, recorded in [the decision register](DECISIONS.md).
The authenticated instruction was to “push this to repo”: go from “zero to 50 mil ARR”,
use hundreds of agents and a few hundred skill files, and repeat the loop until the
company runs on files. “Every roadblock becomes a markdown file. A few hundred of
those files are the team.” The owner also named “$15M ARR or more” as a milestone.

**$50M ARR is the main ambition; $15M+ ARR is a milestone.** Neither is reported
revenue, a forecast or a verified zero starting baseline. The owner's phrase “this
months” leaves the time horizon unresolved; no month count or deadline is inferred.
This guide records operating direction and proposed applications. It installs no
skills, launches no agents and activates no cron jobs.

## Start with the person and the constraint

A seeker choosing a job wants a useful referral request, privacy for their data and
an honest explanation of cost and what happens next. A referrer opening a request
wants to protect their reputation and time, follow their employer's rules and decide
freely. Automate work that improves those moments and earns durable trust.

Use [PSYCHOLOGY.md](PSYCHOLOGY.md): Fogg's “Effort is the enemy” supports reducing
review effort; Ryan & Deci's autonomy principle preserves the employee's choice.
Neither justifies pressure, fabricated social proof or promises of a referral.

The current **strategic candidate** is referrer supply and reach, following
[Growth strategy v3](GROWTH_STRATEGY.md) and D-429. Recheck dated evidence before
selecting a bottleneck: historical readings in that strategy are not today's live
metrics, and a registered dashboard is not proof of collection or adoption.

## The operating loop

**Bottleneck → Skill File → Agent → Verified result → authorized Cron/trigger →
measured user/revenue outcome → repeat.**

1. **Diagnose.** Name the person, friction, baseline, source/date and observation
   window. Separate missing evidence from a measured failure; pick one constraint.
2. **Write the skill.** Turn each recurring roadblock into a versioned Markdown
   file with a narrow job, evidence, allowed tools, output, test and stop rule.
   Reuse or revise an existing skill when it covers the same problem.
3. **Run one bounded attempt.** Give one agent the file and only the inputs and
   authority it needs. Start with a manual/read-only rehearsal or a fixture run.
4. **Verify the result.** Compare the output with the success test and baseline.
   Keep proof of failure too; a file's existence or an agent's assertion proves no win.
5. **Promote deliberately.** Only a repeatable result with an authorized job path
   can move to a capped schedule or event trigger; see the promotion path below.
6. **Measure and revise.** Judge user success, reach, retained conversion and margin.
   Each weekly review keeps, changes or retires the skill, then finds the next constraint.

Hundreds of agents and skills are the owner's desired eventual scale, serving
independent, real bottlenecks. File count is no quota; concurrency follows available
owned work, safe resource capacity and authorized cost, with no new picker session cap.
Prefer the smallest workflow that passes its test before adding autonomous branches.

**Assessment: 8/10 for the operating loop**, because versioned instructions,
bounded tools and repeatable evaluations make recurring work easier to reproduce
and improve (see the agent workflow and tool-evaluation references below).
The strongest objection: files do not create referrer supply, retention or ARR;
maintenance and coordination can consume the gains unless outcomes decide what survives.

## Proposed skill applications — not installed

| Candidate and existing loop | Bounded output | Outcome to measure, privately |
| --- | --- | --- |
| Reach diagnosis (L1, D-429) | Dated supply/reach diagnosis from authorized aggregates; unknowns explicit | Reach under the dashboard's exact denominator; reachable verified referrers gained |
| Referrer pitch preparation (L1/L4) | **DRAFT only**, grounded in [POSITIONING.md](POSITIONING.md); founder sends with per-item approval | Approved outreach → verification → first decision; complaints and review time |
| Repeated quality/recovery checks (L4/L6) | Deterministic check results and a scoped repair handoff, with no blind production retry | Failed journeys, duplicate effects, recovery time and paid-send integrity |
| Factual SEO and agent-readable company pages (L1/L2) | Source-and-date-backed page checks or proposed changes using real public facts | Eligible discovery → useful company visit → request; false claims and stale facts |
| Conversion, retention and margin review (L3/L6) | Private cohort review distinguishing recurring revenue from one-off sales | Retained conversion, four-week retention, paid sends and contribution margin |

These are candidates for existing packets or future scoped proposals. None changes
a queue row, takes another holder's work or authorizes outreach. Founder pitching
still follows the current journey gates (D-430 and later rulings in the strategy).

## A compact SKILL.md contract

Example to adapt within an assigned packet: a fixture-only reach diagnosis.
The frontmatter describes a skill; the tool signature below is a proposed adapter
contract, not an installed tool or permission grant. Runtime enforcement must match it.

```markdown
---
name: reach-evidence-review
description: Diagnose missing reach evidence from one approved aggregate fixture.
---
# Reach evidence review
Purpose: distinguish unavailable evidence from a measured supply gap.
Person moment: a seeker finds a company; an employee needs a manageable inbox.
Evidence: D-429 (2026-12-01); GROWTH_STRATEGY v3; checked 2026-12-07.
Sources/dates: retain the input's source, observedAt and exact UTC window.
Inputs: one approved, schema-validated aggregate ReachReport fixture; no identities.
Typed tool allowlist: readReachFixture(path: ApprovedFixturePath): ReachReport.
Scope: that fixture only; no network, database, shell, messaging or provider writes.
Output: private ReachDiagnosis with status verified/unavailable, source/window,
  denominator, unknowns, evidence references and one next action; no public figures.
Success test: valid/empty/degraded fixtures retain their meaning; unavailable never
  becomes zero; repeated input produces the same diagnosis and no external effect.
Cost cap: zero new spend or credit draw; no external model/provider calls; one report per run.
Failure/retry: stop on invalid data; at most one retry for transient fixture I/O.
Timeout: 30 seconds; a timeout produces unavailable, never a fabricated diagnosis.
Idempotency: skill version + input digest + UTC window identify the result;
  identical replays reuse it, changed inputs create a separate revision.
Owner: assigned REACH packet holder; record the exact session before execution.
Trigger: one manual fixture rehearsal; no schedule until separate promotion passes.
Stop rule: missing authority, source/window, valid contract or private output path.
```

Version the file with its tests and source references through the protected PR
path. Fetch current instructions through [BUILD_CONTINUITY.md](BUILD_CONTINUITY.md),
then use the official picker and assigned packet for execution. The
[D-426 version ladder](plans/ROADMAP-versions.md), FIFO within its ordering, file
ownership and release gates remain; this loop introduces no competing work scheduler.

## From rehearsal to a recurring job

1. Run **one bounded manual/read-only rehearsal or fixture run**. Record inputs,
   skill version, source dates, output and whether its success test passed.
2. Add the packet's deterministic checks for success, empty/missing input, failure,
   timeout, replay and authorization boundaries; attach actual test/journey proof.
3. Use the **authorized job path** in the assigned packet. For server recurring
   work, fit the existing scheduled-job runner and registry; no standalone daemon
   or cron file bypasses queue ownership, protected CI or release acceptance.
4. Before an authorized schedule starts, record its hard cost/work caps, lease,
   idempotency key, timeout, maximum retries and reconciliation for uncertain writes.
   Make every result observable with scrubbed status/evidence, an accountable owner,
   pause and kill switch. Start at a capped cadence justified by the rehearsal.
5. Review weekly: **keep / change / retire**, using measured benefit, failures,
   maintenance effort and margin. Pause on a breached cap, lost authority or unsafe
   result; unknown delivery is reconciled before any retry.

A scheduler grants no spending, messaging, provider, legal or account authority.
D-434/D-447 reserve money/credit spend, real payments, live prices, Terms/Privacy,
anything in the founder's name, founder-locked login and super-administrator changes.
Founder-only device/account steps remain with the founder; D-087/D-089 require per-item approval
for founder outreach. User grants, identity/privacy rules and required CI still apply.

Use **already wired tools first**, then suitable free/student/startup-credit tools
(D-031/D-204/D-428/D-466). Credit use needs existing owner approval for that spend
and a hard stop before card spillover; expiry stops the service or moves it to free.
Prepare and test up to any spending boundary; the founder handles that step.
These references authorize no installs, subscriptions, paid activation or credit draw.

## Private weekly scoreboard

| Field | Record in the approved private workspace |
| --- | --- |
| Bottleneck | Named seeker/referrer moment, accountable owner and skill version |
| Baseline | Source, checked date, exact window, denominator and known gaps |
| Outcome/metric | Comparable user result, reach, retained conversion/retention, paid sends and margin |
| Test/evidence | Actual check output or journey/release proof; label missing proof unverified |
| Next action | Keep/change/retire, next bounded attempt, review date and stop trigger |

ARR uses verified **recurring** revenue under a documented consistent definition;
exclude one-off sales and keep actual financial numbers private. Do not present
bookings, a hypothetical multiplication or annualized hopes as achieved ARR.
Protect paid sends under D-457: any proposal that could reduce them names the
metric and review point in its packet; this guide changes no allowance or price.
Trust, voluntary referrals and honest cost/recovery statements remain success criteria.
No customer data, business balances, credentials or private evidence enters this public repo.

## Optional references supplied with the owner direction

Canonical links checked **2026-12-07** by read-only verification: all eleven returned
HTTP 200; installation and runtime behavior were not tested. These are references,
not newly adopted instructions or authority. Recheck the exact version, license,
data terms and total operating cost before any reuse.

| Resource | Useful for and limits at the checked date |
| --- | --- |
| [gstack — Garry Tan](https://github.com/garrytan/gstack) | Agent code-review/QA skills; MIT. Model usage is separate. |
| [gbrain — Garry Tan](https://github.com/garrytan/gbrain) | Open-source knowledge/second-brain MCP/CLI; MIT. Default local retrieval needs no API key; synthesis, optional embeddings and hosting compute are separate. |
| [Anthropic skills](https://github.com/anthropics/skills) | Official examples; Apache-2.0 skills including document skills at checked versions. Check each skill's license before copying; runtime costs are separate. |
| [Claude Code skill docs](https://code.claude.com/docs/en/skills) | Define/invoke skills; public documentation. Claude access is separate. |
| [Agent Skills standard](https://agentskills.io/home) | Open skill format; public documentation. A compatible runtime is separate. |
| [Agent Skills with Anthropic course](https://www.deeplearning.ai/courses/agent-skills-with-anthropic) | Public course outline; full free enrolled access was not verified. Graded/accomplishment features are PRO. |
| [Building effective agents](https://www.anthropic.com/research/building-effective-agents) | Workflow versus autonomous-agent design; canonical research URL after the engineering redirect. |
| [Effective context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) | Context retrieval and maintenance; guidance to evaluate against our own tasks. |
| [Writing tools for agents](https://www.anthropic.com/research/writing-tools-for-agents) | Tool design and evaluation; useful when bounding inputs, outputs and success tests. |
| [Claude Agent SDK for Python](https://github.com/anthropics/claude-agent-sdk-python) | MIT repository; use is additionally subject to Anthropic Commercial Terms. Model access is separate. |
| [Graphiti](https://github.com/getzep/graphiti) | Apache-2.0 temporal graph: changing facts with provenance/history, preserving superseded facts. “Newest fact wins” is not unconditional truth; database, model, embeddings and hosting costs are separate. |
