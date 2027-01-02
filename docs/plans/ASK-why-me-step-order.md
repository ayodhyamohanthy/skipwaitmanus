# ASK-why-me-step-order: the /ask "03 · Strong-fit note" eyebrow must sit above its "Why me" title, like 01 and 02

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** Decision: `docs/decisions/D-zzdzlpv2j2blmsepaovegkdis10h2re2xpfdis9g7p6ww20eu40msaer12ee5lzg2nt4y8ww031165eogttdjdjuuflx0ojkg6akaov1g24f807qhnpwtcicu456ayoohykavon43jdszv69plsdkugqqvnj0enwb3p4eugplzgqoetq5c61hsdij62efw9vgqns37vkem1czlrct4y26i2x0vu1w9e2r3orsppgdrucr01hpdxak6rg1s.md` (388 digits; base36 file name).

**Human:** A seeker filling in the referral request form at `/ask` reads three numbered steps. Step 1 shows `01 · OFFICIAL JOB POSTING` above `Job link`; step 2 shows `02 · RESUME (LOCKED UNTIL ACCEPTED)` above `Resume`; step 3 shows `Why me` above `03 · STRONG-FIT NOTE`. The third number sits below its title instead of above it, so the 01/02/03 sequence reads out of order where the seeker writes the reasons that decide their request.

## Evidence (2 Jan 2027; origin/main `0a97a69747878e6acd1017870af28fe98746dbf4`; live API `291263d7ac70de72e727ffea19f67186ce4f543d`, live web `291263d7ac70de72e727ffea19f67186ce4f543d`; code, tests and live probes read)

- **Measured live on `https://skipwait.me/ask` signed out (headless Chromium):**

| Viewport | `<p>01 · Official job posting</p>` vs `Job link` label | `<p>02 · Resume (locked until accepted)</p>` vs `Resume` label | `<legend>Why me</legend>` vs `<p>03 · Strong-fit note</p>` |
|---|---|---|---|
| 1280x900 | y=545 above y=569 | y=726 above y=750 | **y=850 above y=890** (title above number) |
| 390x844 | eyebrow above label | eyebrow above label | **y=906 above y=946** (title above number) |

- Screenshots at 1280x900 and 390x844 show the visible order `Why me` then `03 · STRONG-FIT NOTE`; the DOM text order is `03 · Strong-fit note` then `Why me` (the text a screen reader reads).
- **Cause.** `client/src/pages/Ask.tsx:332-334`:

```tsx
<fieldset data-ask-send-field="reasons" className="grid gap-2 border-t border-g-hairline pt-5">
  <p className="font-g-mono text-g-badge uppercase tracking-[0.08em] text-g-ink-3">03 · Strong-fit note</p>
  <legend className="text-g-label text-g-ink">Why me</legend>
```

HTML renders a fieldset's `<legend>` at the top of the fieldset's border box regardless of its position among the children, so the legend is painted above the eyebrow `<p>`. Sections 01 (`Ask.tsx:258-260`) and 02 (`Ask.tsx:302-303`) are plain `<div>`s: their eyebrow always stays above the label.
- The other asks fieldsets do it correctly: `client/src/pages/explore/AskDrawer.tsx:415-416` has `<legend>Why me</legend>` as the first child and no eyebrow; `client/src/components/ask/AskContactFields.tsx:25-26` and `client/src/components/ask/PinnedWorkPicker.tsx:32-33` also put their legend first.
- **Not covered** (origin/main `0a97a69747878e6acd1017870af28fe98746dbf4`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files read): no row, packet, decision or open PR names this order or `Ask.tsx:332-334`. `ASK-insider-layout` (done) landed the numbered 01/02/03 cards; `ASK-touch-targets` (done) is target sizes; `ASK-signin-label` (done) is the "Sign in and send" control; `CONSENT-320-ask-how` (open PR #8135) is the 320x568 consent card on /ask; `AGENT-READ-ask-joburl-html` (open PR #8145) is the plain-HTML read of `/ask?jobUrl=`.

## What to build (`owns`)

`client/src/pages/Ask.tsx`, `client/src/pages/askFieldsOrder.test.tsx`, this packet and its row file.

- **`client/src/pages/Ask.tsx:332-334`** — take the `03 · Strong-fit note` eyebrow out of the fieldset's child flow so the legend is the fieldset's first child, mirroring 01 and 02:

```tsx
<div className="grid gap-2 border-t border-g-hairline pt-5">
  <p className="font-g-mono text-g-badge uppercase tracking-[0.08em] text-g-ink-3">03 · Strong-fit note</p>
  <fieldset data-ask-send-field="reasons" className="grid gap-2">
    <legend className="text-g-label text-g-ink">Why me</legend>
    ...
  </fieldset>
</div>
```

Keep every class, word, `data-ask-send-field="reasons"`, the "Three reasons, up to 140 characters each…" sentence, the three reason inputs, the coach, pitch builder, pitch card and the section spacing. Only the eyebrow moves; no copy, order or behaviour change inside the fieldset.
- **`client/src/pages/askFieldsOrder.test.tsx`** — red-first pins: in the rendered `/ask` form the `03 · Strong-fit note` eyebrow precedes the `[data-ask-send-field="reasons"]` fieldset in DOM order, and the fieldset's first element child is the `Why me` legend (fails on origin/main `0a97a69747878e6acd1017870af28fe98746dbf4`, passes after). Existing `ask.test.tsx`, `askSignIn.test.tsx`, `askCta.test.tsx` and `exploreDrawer.test.tsx` stay green (the reasons fieldset keeps its `data-ask-send-field` and its legend).
- **This packet** and its row file — row state only.

**Not in scope:** no change to route, copy, form fields, validation, upload, send flow, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy text, legal text or ranking order; no change to the drawer's fieldset.

## 10/10 precheck (D-437)

- **Any seeker, screen-reader and sighted:** both read the section in the intended order — 01, 02, 03 each above its title; the group keeps its `Why me` accessible name.
- **Any device:** 390x844, 320x568 and 1280x900 keep the same order and spacing; no horizontal scroll.
- **Truth (D-153):** no copy changes; every word the page shows today stays.
- **No new cost or risk:** one element moves in the DOM, classes preserved.

## Acceptance

- Red-first: `client/src/pages/askFieldsOrder.test.tsx` fails on origin/main `0a97a69747878e6acd1017870af28fe98746dbf4` (in the reasons fieldset the first element child is the `03 · Strong-fit note` `<p>`, the legend is second) and passes after the move.
- Focused ask tests (`askFieldsOrder.test.tsx`, `ask.test.tsx`, `askSignIn.test.tsx`, `askCta.test.tsx`, `exploreDrawer.test.tsx`), `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers, `pnpm build` and required CI on the exact head are green (D-082).
- Live readback after release at 390x844, 320x568 and 1280x900 on `/ask`: `<p>03 · Strong-fit note</p>` sits above `<legend>Why me</legend>` by box measurement; no horizontal overflow.
- No change to route, copy, form fields, validation, send flow, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy text, legal text or ranking order.

## Sources

- Code on origin/main `0a97a69747878e6acd1017870af28fe98746dbf4`: `client/src/pages/Ask.tsx:258-260` (01 eyebrow), `:302-303` (02 eyebrow), `:332-334` (03 fieldset, eyebrow before legend), `:335` (reasons sentence); `client/src/pages/explore/AskDrawer.tsx:415-416`; `client/src/components/ask/AskContactFields.tsx:25-26`; `client/src/components/ask/PinnedWorkPicker.tsx:32-33`; `client/src/pages/ask.test.tsx:545-547`.
- Decisions: D-477 (ASK-insider-layout numbered 01/02/03 cards), D-153, D-437, D-434, D-200, D-085, D-515.
- Rows: `ASK-insider-layout` (done), `ASK-touch-targets` (done), `ASK-signin-label` (done), `CONSENT-320-ask-how` (open PR #8135), `AGENT-READ-ask-joburl-html` (open PR #8145).
- Live probes 2027-01-02T05:50Z: `https://skipwait.me/ask` signed out at 1280x900 and 390x844 (box measurements and screenshots).

## Status

- ASK-why-me-step-order: registered by CEO review (D-085, D-515 stand-in, seeker journey focus) on `docs/ceo-review-ask-why-me-step-order-20270102`. `todo`, no build yet.
