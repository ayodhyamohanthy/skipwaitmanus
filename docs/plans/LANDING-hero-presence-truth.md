# LANDING-hero-presence-truth: the hero names only companies that really have a referrer

| Field | Value |
|---|---|
| Task / tier | `LANDING-hero-presence-truth` / Tier 2 |
| Lane / branch | `landing-hero-presence-truth` / `agent/queue/landing-hero-presence-truth` |
| Depends on | none (`referrerPresence` is live on `GET /api/companies/:slug`) |
| Checked | origin/main `159e17651`, live API release `443e9dbf5`, D-588 |

## Why

The landing hero finishes its heading with a rotating company wordmark, so the rendered sentence reads
**"Get referred by people who work at Stripe"** (then OpenAI, Coinbase, Pinterest). Today that sentence is not
true for any of the four.

Measured on 2026-12-18 against the live API:

- `GET /api/companies/{stripe,openai,coinbase,pinterest}` → `company.referrerPresence: "none"` on all four.
- `server/companyDirectory.ts` defines presence as "at least one verified, unsuspended referrer" joined at one
  of the company's exact domains, so `none` means *no referrer at that company at all*, not "none free right now".
- `GET /api/company-demand` → `{"companies":[]}`; `GET /api/opportunities` → `{"opportunities":[]}`.

`shared/landingContent.ts` sets `h1Lines: ["Get referred by", "people who work at"]` and
`client/src/pages/goal/home/HeroLogoSlot.tsx` rotates `GLOBAL_LANDING.wordmarks`. The only honesty curb is
`GLOBAL_LANDING.h1Sr` ("Company logos below are illustrative."), which is `.sw-sr` — clipped to 1×1 px and read
only by assistive technology (`client/src/index.css:261`). A sighted visitor reads the claim and never the
caveat.

This breaks the standing truth rules at once: D-430 ("no untrue sentence"), D-086/D-087 (zero fake data),
D-454 ("never fake … social proof") and D-153 ("promise only what works today"). It is the same defect class
as D-582, which registered a P0 for a false "65 decisions" claim on `/explore/wipro`; a wordmark asserting a
referrer where there is none is the same claim made on the most-visited page.

Issue #3325 filed the measurement; it has no row and the badge does not show as P0, so it is unregistered
and unpickable. D-508 (owner, Dec 10) approves the globe hero and its form; this row keeps that form and the
owner's two heading lines verbatim, and changes only *which* wordmark may appear.

## What to build (`owns`)

- **`shared/landingContent.ts`**: keep `h1Lines`, `h1Sr`, `h1Sr`, `wordmarks` and `qualifier` verbatim (the
  pinned concept, `shared/landingGlobalTrust.test.ts`). Add the neutral fallback label the slot already
  supports (`SlotCompany.known === false`) so the "no company proven" path has one named constant instead of a
  literal at the call site.
- **`client/src/pages/goal/home/HeroLogoSlot.tsx`**: accept an optional `presentWordmarks: readonly string[]`.
  With no pasted link, rotate only wordmarks in `presentWordmarks`; when that list is empty, hold the neutral
  slot (the `known: false` stand-in text) instead of any wordmark, so the heading never names a company with
  no referrer. A pasted job link keeps its current behaviour unchanged (D-508 (2)): its own proven domain may
  still show that wordmark, because the visitor brought the link and the sentence is about their company, not
  a supply claim.
- **`client/src/pages/goal/home/GlobalLandingHero.tsx`** and the landing data hook it already uses: read the
  presence list once and pass it down. Use the existing public read; if it does not exist yet, add
  `GET /api/landing/presence` (no auth, `cache-control: public, max-age=300`) returning
  `{ companies: [{ slug, present }] }` for the four landing wordmarks, computed with the live
  `isJoinedReferrer` predicate — never availability, count, name or an inferred value, and absent means
  unknown, exactly as D-174/D-360 (5) requires for `referrerPresence`.
- **Prerendered snapshot** (`scripts/prerender-public-pages.tsx` and the shipped landing HTML): the static
  first paint must already carry the honest slot. When presence is unknown at build time, render the neutral
  stand-in, never an unproven wordmark.
- **Tests** (red first): `HeroLogoSlot` shows a wordmark only when it is in `presentWordmarks`; shows the
  neutral stand-in when the list is empty; keeps the pasted-link behaviour; `shared/landingGlobalTrust.test.ts`
  still pins the heading lines verbatim; the snapshot parity test proves the prerendered heading contains no
  unproven company name.
- **This packet** and **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No schema, migration, switch, env key, dependency, price, money, refund, login,
identity, privacy or legal-text change, and no copy change to the owner's two heading lines.

## Done when

The red-first tests pass, `pnpm check` and the focused suites are green, and required CI is green on the final
current-main composition (D-370). After the deploy: `curl -s https://skipwait.me/ | grep -o 'Get referred by.*'`
shows the neutral slot (not `stripe`/`openai`/`coinbase`/`pinterest`) while all four still read
`referrerPresence: "none"`; then a company that *does* have a referrer appears in the slot, proven by one live
read. Issue #3325 closes only on that readback (D-547), with `Refs #3325` in the PR body — never a closing
keyword in a commit that has not been verified live.

## Owner question (none blocking)

The heading wording itself is the owner's (D-508), and this row does not change it: the two lines stay
verbatim. If the owner would rather change the wording instead of gating the wordmark, that replaces the
preferred fix below and is recorded here before it is built.

## Why 9/10

It removes a false supply claim from the most-visited page with a bounded, client-side change that reuses the
presence predicate the company pages already use, and it keeps the owner-approved hero untouched.
**Strongest counterargument:** with no company currently qualifying, the hero loses its rotating wordmark and
goes visually quieter on the page that has to earn the first 30 seconds (D-442). The counter is that the
wordmark returns automatically the moment a real referrer joins one of those companies, and a false logo costs
more trust than a quiet one buys.
