# DEPLOY-web-catch-up-no-retry: a skipped catch-up must re-arm itself

| Field | Value |
|---|---|
| Task / status location | `DEPLOY-web-catch-up-no-retry`; this packet |
| Risk / lane | Tier 1: release convergence; `release-readiness` |
| Runtime carrier | `agent/bug/web-catch-up-no-retry` |
| Dependencies | None |
| Authority | D-019 restoration, D-200 packet registration, D-212 incident repair, D-370 required CI, D-497 release proof without date gates |

## 1. What is not the defect

The web deploys the commit the live API served when its Pages run started (`REL-web-follows-api`,
owner 21 Dec 2026), and `deploy-pages.yml` resolves that target itself, builds it and verifies the
live site carries **that** commit. So a Pages run that concludes success is truthful about what it
deployed, and a web commit behind main's tip is the design rather than drift. Measured on
21 Dec 2026: Pages run 50810817545 (head `d18064495`) deployed target `433200ca9` and the site
correctly served `433200ca9`. A first reading of that as "a green deploy that did not deploy" was
wrong, and this packet replaces it.

## 2. The defect

`deploy-web-catch-up.yml` raises itself **only** on a CI completion on `main`. When it runs and finds
that main has moved on, it skips with "main moved on to `<tip>`; that commit's own CI decides" — but
if that tip's CI has already completed, nothing raises the workflow again, and the live web can stay
behind a green API until an unrelated push to main completes CI.

Measured 21 Dec 2026:

- catch-up **50815635702** skipped at 13:53 UTC: "main moved on to `169cbe2dc`; that commit's own CI decides";
- no Deploy Web run of any kind after **50810817545** (13:26);
- at 19:26 IST the API served `663880d9e` and the web served `433200ca9`, with main still on `169cbe2dc`.

## 2b. The step that decides nothing, and why

The first step of `deploy-web-catch-up.yml` is **`Decide this head once`** (`scripts/catchUpOncePerHead.mjs`,
D-865): it lists this workflow's runs for the event's `head_sha` and skips when **any** earlier run exists
for that head, ignoring only a cancelled one. It cannot tell a decision that acted from a decision that
skipped. So on 21 Dec 2026 the 13:53 run skipped head `169cbe2dc` ("main moved on"), and run **50816707942**
at 13:59 skipped at that guard: `Decide this head once` succeeded and
`Decide whether the live web is owed a deploy`, `Report the decision` and `Dispatch Deploy Web on main` all
read **skipped**. The head was spent, so no later catch-up for it can ever deploy, and the pair cannot
converge for that head. The guard's intent is right - one head once carried three dispatch batches - so the
fix is in its meaning: a run that skipped does not consume the head, or the skip re-arms on a timer.

## 3. What done looks like

A skipped catch-up re-arms itself **on its own timer as well as on a CI completion**, because the next
occurrence may have no merge available to break the deadlock: a system that can only be unstuck by a
human pushing is the thing this row exists to remove. It is proven by the pair converging **with no
push**: the run id, the two shas, and the time between them. No change to the release gate, the
required checks, or the rule that the web follows the API.

## 4. The shape of the mistake, recorded

This row was registered twice. The first version blamed a Pages run that "concluded success without
publishing its commit"; it had published — its target, which was not its head. That was the third
time on 21 Dec 2026 that a label on an artefact was trusted over what the artefact does:

- a **run's head** is not its **target** (Pages deploys the commit the live API served, not the run's head);
- the Workers **events view** is not the **request log** (one request appeared as two events 85 ms apart);
- a **report's status** is not the **row** (32 rows disagreed with their latest report; the row was right every time).

Read the artefact's own output before naming a defect: the resolved target, the HTTP requests dataset,
the merged sha.
