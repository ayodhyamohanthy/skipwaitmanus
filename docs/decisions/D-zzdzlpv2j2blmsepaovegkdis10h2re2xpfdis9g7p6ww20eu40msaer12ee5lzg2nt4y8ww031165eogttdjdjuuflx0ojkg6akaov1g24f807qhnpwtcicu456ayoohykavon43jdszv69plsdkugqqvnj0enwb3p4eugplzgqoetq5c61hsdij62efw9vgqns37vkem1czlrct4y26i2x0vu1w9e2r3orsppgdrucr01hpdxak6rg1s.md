---
id: D-3250000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
date: 2027-01-02
status: active
affects: ASK-why-me-step-order
---
**CEO review (D-085, D-515 stand-in — the seeker journey: search, request, pay on desktop and phone): on `/ask` the "Why me" legend renders above the "03 · Strong-fit note" eyebrow while 01 and 02 sit above their titles, because the eyebrow `<p>` precedes the fieldset `<legend>`; register ASK-why-me-step-order to put the 03 eyebrow above the group title like the other two**

CEO review under D-085 and D-515 (stand-in — seeker journey: search, request, pay), with D-153, D-437, D-434 and D-200. Registers [ASK-why-me-step-order](../plans/ASK-why-me-step-order.md) only; no runtime change.

## (1) Evidence, 2 Jan 2027 (origin/main `0a97a69747878e6acd1017870af28fe98746dbf4`; live API `291263d7ac70de72e727ffea19f67186ce4f543d`, live web `291263d7ac70de72e727ffea19f67186ce4f543d`; code, tests and live probes read)

- **Measured on `https://skipwait.me/ask` signed out (headless Chromium, 1280x900 and 390x844):** the first two numbered request sections read eyebrow above title, the third reads title above eyebrow.
  - `01 · Official job posting` (`<p>`, `client/src/pages/Ask.tsx:260`) is above the `Job link` label: measured y=545 vs y=569 at 1280x900.
  - `02 · Resume (locked until accepted)` (`<p>`, `Ask.tsx:303`) is above the `Resume` label: measured y=726 vs y=750 at 1280x900.
  - `03 · Strong-fit note` (`<p>`, `Ask.tsx:333`) is **below** the `Why me` group title (`<legend>`, `Ask.tsx:334`): measured `<legend>Why me</legend>` at y=850 and `<p>03 · Strong-fit note</p>` at y=890 at 1280x900; at 390x844 the legend is at y=906 and the eyebrow at y=946. Screenshots confirm the visible order `Why me` then `03 · STRONG-FIT NOTE`, while the DOM text order is `03 · Strong-fit note` then `Why me`.
- **Cause.** `client/src/pages/Ask.tsx:332-334` renders `<fieldset data-ask-send-field="reasons" className="grid gap-2 border-t border-g-hairline pt-5"><p className="font-g-mono text-g-badge uppercase tracking-[0.08em] text-g-ink-3">03 · Strong-fit note</p><legend className="text-g-label text-g-ink">Why me</legend>`. HTML paints a fieldset's `<legend>` at the top of the fieldset's border box regardless of its position among the children, so the legend appears above the eyebrow paragraph. Sections 01 (`Ask.tsx:258-260`) and 02 (`Ask.tsx:302-303`) are plain `<div>`s, so their eyebrow always stays above the label. The drawer's reasons fieldset (`client/src/pages/explore/AskDrawer.tsx:415-416`) has its legend first and no eyebrow; `AskContactFields.tsx:25-26` and `PinnedWorkPicker.tsx:32-33` also put their legend first.
- **Not covered** (origin/main `0a97a69747878e6acd1017870af28fe98746dbf4`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files read): no row, packet, decision or open PR names the Ask fields' eyebrow/legend order or `Ask.tsx:332-334`. `ASK-insider-layout` (done) landed the numbered 01/02/03 cards; `ASK-touch-targets` (done) is target sizes; `ASK-signin-label` (done) is the "Sign in and send" control; `CONSENT-320-ask-how` (open PR #8135) is the 320x568 consent card on /ask; `AGENT-READ-ask-joburl-html` (open PR #8145) is the plain-HTML read of `/ask?jobUrl=`.

## (2) Ruling

**(a) Register Tier 2 row `ASK-why-me-step-order`** (row file `docs/plans/rows/202701020700-ASK-why-me-step-order.json`, lane `ask-why-me-step-order`, branch `agent/queue/ask-why-me-step-order`, packet `docs/plans/ASK-why-me-step-order.md`, `status: "todo"`, `syncedTo: "D-3250000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000"`, tier 2, ROADMAP, `dependsOn: []`, owns `client/src/pages/Ask.tsx`, `client/src/pages/askFieldsOrder.test.tsx`, the packet and its row file).

- The row moves the `03 · Strong-fit note` eyebrow out of the `<fieldset>`'s child flow so the group's legend is its first child, mirroring 01 and 02: an outer `<div className="grid gap-2 border-t border-g-hairline pt-5">` with the eyebrow `<p>` above the `<fieldset data-ask-send-field="reasons" className="grid gap-2">` whose first child is `<legend className="text-g-label text-g-ink">Why me</legend>`. Every class, word, `data-ask-send-field="reasons"`, the three reason inputs, the coach, pitch builder, pitch card and the section spacing stay as they are.
- A red-first test (`client/src/pages/askFieldsOrder.test.tsx`) pins that in the reasons section the `03 · Strong-fit note` eyebrow precedes the `data-ask-send-field="reasons"` fieldset in DOM order and that the fieldset's first element child is the `Why me` legend; it fails on origin/main `0a97a69747878e6acd1017870af28fe98746dbf4` and passes after. Existing ask tests stay green.
- Acceptance: focused ask tests and `pnpm check` pass; required CI on the exact head is green (D-082); live readback after release at 390x844, 320x568 and 1280x900 on `/ask` shows `03 · Strong-fit note` above `Why me` by box measurement with no horizontal overflow.

**(b) No runtime, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.** Registration is not a release or a change in authority.

## (3) Rating and the case against

Rated 3/10: a visible numbering inconsistency on the primary request form — 01 and 02 read as numbered steps above their titles while 03 reads with its title above its number — caused by browser legend rendering; a small, certain, one-file fix with a red-first pin. **Strongest counterargument:** it is cosmetic and a seeker may not notice the step-number order. **Answer:** the numbered layout is the approved ASK-insider-layout pattern (D-477) and a broken 01/02/03 order in the main request form undercuts that guidance; the fix is small and carries no behaviour change. Rated 3, not higher: no blocker, no money or trust impact.

## Unchanged

No product behaviour, code, switch, environment key, price, money, login rule, identity, privacy, legal text, schema, migration, dependency or ranking-order change.

Affects tasks: ASK-why-me-step-order

## Read receipt

- Current main at registration: `0a97a69747878e6acd1017870af28fe98746dbf4` (2 Jan 2027); live API `291263d7ac70de72e727ffea19f67186ce4f543d`, live web `291263d7ac70de72e727ffea19f67186ce4f543d`, read 2027-01-02T05:50Z.
- Read `AGENTS.md`, `docs/BRIEF.md`, newest decisions in `docs/decisions/` (including the 2 Jan entries), `client/src/pages/Ask.tsx`, `client/src/pages/explore/AskDrawer.tsx`, `client/src/components/ask/EvidenceChoices.tsx`, `client/src/components/ask/AskContactFields.tsx`, `client/src/components/ask/PinnedWorkPicker.tsx`, `client/src/pages/ask.test.tsx`, `client/src/pages/askSignIn.test.tsx`, live probes at 1280x900/390x844/320x568, rows, decisions and every open pull request's file list.
- Previous outcome (repo-only, this session): none held; picker CEO review stand-in (D-085, D-515) claim `new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · b7ea`.
- Goal contribution: the seeker request form's numbered steps read in order, keeping the 01/02/03 guidance consistent while a seeker writes their request.
- Conflicts or missing evidence: none.
