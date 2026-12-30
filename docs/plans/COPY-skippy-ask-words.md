# COPY-skippy-ask-words: the live /skippy chat still calls the referral request an "ask"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-910000.md) · `agent/queue/copy-skippy-ask-words` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in seeker opens `/skippy` (live: `SKIPPIE_SEEKER_ENABLED: "true"` in `wrangler.jsonc:134`) and the first chat bubble says "I'll help you make the strongest **ask**". Through the chat, the restart, tailored-resume and done replies repeat the retired internal noun **"ask"**, while the same page's H1 and buttons, and the rest of the request path, already say **referral request**.

## Evidence (28 Dec 2026, origin/main `f14fc7825`; live https://skipwait.me/skippy and `assets/Skippy-ByP6rMyw.js`; code read)

- **The rule.** `docs/BRIEF.md:18`: "Referral-only words (D-173, D-180): no page says 'credit(s)' or the noun 'ask'". D-180: "User-facing surfaces, seeker and referrer, use referral vocabulary; the ask/referral split (waiting queue, first look, pools) is internal routing only." Verbs such as "Ask for a referral" and internal identifiers stay; the replacement noun used across prior copy rows is "referral request".
- **`/skippy` is live and open to signed-in seekers.** `wrangler.jsonc:134` `SKIPPIE_SEEKER_ENABLED: "true"`; `client/src/App.tsx:285` mounts `/skippy` → `client/src/pages/Skippy.tsx` → `GoalSkippy` (`client/src/pages/goal/skippy/GoalSkippy.tsx`). The signed-in view renders the initial `messages` list in the chat panel before any turn is sent (`GoalSkippy.tsx:85`, messages rendered around `:288-300`); signed out shows the sign-in gate.
- **Opening chat message (`GoalSkippy.tsx:85`):** `text: "Hi, I'm Skippy. Which company do you want a referral at? Paste the job link and I'll help you make the strongest ask - I never send anything without your yes."`
- **Server chat replies (`server/skippieSeeker.ts`):**
  - `:213` `const ASK_ANYWAY = "You can still send your ask with your own note.";` — used at `:313` when the uploaded resume text cannot be read ("I couldn't read the text in that file … " + `ASK_ANYWAY`).
  - `:255` restart reply: `"Fresh start. Which company do you want a referral at? Paste the job link and I'll help you make the strongest ask."` (the "Ask at another company" button on the done step sends `{ kind: "restart" }`).
  - `:365` tailored-resume build reply: `"… Read it, then choose: use it for this ask, or keep your original."`
  - `:376` tailored-resume guard: `"Use the tailored resume for this ask, or keep your original?"`
  - `:388` tailored-resume saved reply: ``Saved "${saved.fileName}" and set it as the resume for this ask. Your original "${originalName}" is untouched.``
  - `:465` done reply: `"Your ask is already in. Start over if you want to ask at another company."` (the first "ask" is the noun; the verb "ask at another company" stays).
- **Live proof (28 Dec 2026).** `curl -sS https://skipwait.me/skippy` answers HTTP 200, 24,107 bytes; its snapshot H1 is already "Get your referral request ready." (the D-1750 fix). The page loads `/assets/index-DMAmvcJ4.js`, which names the lazy chunk `Skippy-ByP6rMyw.js`; `https://skipwait.me/assets/Skippy-ByP6rMyw.js` (16,321 bytes) contains `strongest ask - I never send anything without your yes.` — the deployed bundle carries the defect. The six server replies were verified in source on main `f14fc7825`; no signed-in session was available for a live API probe and that limit is stated for the builder.
- **Why it matters.** Skippy's first bubble is the first sentence a seeker reads on `/skippy`, and the restart, tailored-resume and done replies repeat the retired noun through the chat; the page H1, its entry buttons and the sibling `/ask`, `/requests` and `/request` surfaces were already moved to referral-request wording, so the chat is the last place the internal noun shows to a seeker.
- **Not covered** (28 Dec 2026, origin/main `f14fc7825`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): no row, packet, decision or open pull request names the Skippy opening message or these six server replies. `COPY-ask-words-request-path` (D-1750) fixed the `/skippy` H1, `/request` description, `/requests` slots-full notice and `/ask` company-cap refusal and left Skippy chat lines to `COPY-referral-words`; `COPY-ask-words-public` (D-791) fixed `/sign-in`, `/guidelines`, `/ask` and named `useAskComposer.tsx` strings; `COPY-referral-words` (row 1063) fixed only the two Skippy buttons "Use it for this referral request" and "Track it under My referrals" (its own live check says so); no open pull request touches `GoalSkippy.tsx` or `server/skippieSeeker.ts`.

## What to build (`owns`)

`client/src/pages/goal/skippy/GoalSkippy.tsx`, `server/skippieSeeker.ts`, `client/src/pages/Skippy.test.tsx`, `server/skippieSeeker.test.ts`, this packet and its row file.

- **`client/src/pages/goal/skippy/GoalSkippy.tsx:85`** — opening message becomes: `"Hi, I'm Skippy. Which company do you want a referral at? Paste the job link and I'll help you make the strongest referral request - I never send anything without your yes."`
- **`server/skippieSeeker.ts`** — replace the noun in the six reply strings, keeping every sentence's meaning, structure and the kept verbs:
  - `:213` `ASK_ANYWAY` = `"You can still send your referral request with your own note."`
  - `:255` restart = `"Fresh start. Which company do you want a referral at? Paste the job link and I'll help you make the strongest referral request."`
  - `:365` tailored-resume build = `"Here's the tailored resume. It's your original resume plus only the skills you confirmed - nothing else changed. Read it, then choose: use it for this referral request, or keep your original."`
  - `:376` guard = `"Use the tailored resume for this referral request, or keep your original?"`
  - `:388` saved = ``Saved "${saved.fileName}" and set it as the resume for this referral request. Your original "${originalName}" is untouched.``
  - `:465` done = `"Your referral request is already in. Start over if you want to ask at another company."`
- **Red-first pins.** `client/src/pages/Skippy.test.tsx`: add a signed-in render assertion that the opening chat bubble contains `referral request` and matches no `/\basks?\b/i` (fails before, passes after); keep the existing flow tests green. `server/skippieSeeker.test.ts`: add an assertion across the restart, unreadable-resume, tailored-resume build/guard/saved and done replies that the noun "ask" is gone and `referral request` is used where replaced (keep the verb "ask at another company" allowed); keep the existing `skippieSeeker.test.ts` cases green.
- **Not in scope:** no change to chat turns, the state machine, API shapes, routes, schema, migration, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order; verbs such as "Ask for a referral" / "Ask at another company" and internal identifiers (`ASK_ANYWAY` constant name, turn kinds, routes) stay.

## 10/10 precheck (D-437)

- **Truth (D-153):** every replaced sentence says the same thing in referral-request words; no turn, gate or state changes.
- **Any entry path and account:** signed-in `/skippy` on 390, 320 and 1280 shows the new opening bubble; signed-out gate unchanged; every reply path in the chat uses the new wording.
- **Accessibility and phone rules:** no control, label, box or layout change.
- **Privacy:** no new link, read, field or stored value.

## Acceptance

- Red-first pins in `client/src/pages/Skippy.test.tsx` and `server/skippieSeeker.test.ts` fail before and pass after; focused vitest on both files stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI on the exact head pass (D-082).
- The served `/skippy` page's snapshot or built `Skippy-*.js` chunk carries no noun "ask" in the opening message after deploy; the new server reply wordings are proven by the server test (D-547).
- No server-behaviour, API-shape, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `f14fc7825`: `client/src/pages/goal/skippy/GoalSkippy.tsx:85,288-300`; `server/skippieSeeker.ts:213,255,313,365,376,388,465`; `client/src/App.tsx:285`; `client/src/pages/Skippy.tsx`; `wrangler.jsonc:134`; `docs/BRIEF.md:18`.
- Live 28 Dec 2026: `curl -sS https://skipwait.me/skippy` → HTTP 200, 24,107 bytes; `/assets/index-DMAmvcJ4.js` names `Skippy-ByP6rMyw.js`; `https://skipwait.me/assets/Skippy-ByP6rMyw.js` (16,321 bytes) contains `strongest ask - I never send anything without your yes.`.
- D-180, D-173, D-1750, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- COPY-skippy-ask-words: registered — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 2f2b — 2026-12-28 — branch docs/ceo-review-copy-skippy-ask-words-20261228
- COPY-skippy-ask-words: in progress — DeepSeek · 191c — 2026-12-30 — branch agent/queue/copy-skippy-ask-words.
- COPY-skippy-ask-words: done — 33eb5f118 — DeepSeek · 191c — 2026-12-30 — branch agent/queue/copy-skippy-ask-words — `GoalSkippy.tsx:85` opening bubble now says "the strongest referral request"; `server/skippieSeeker.ts` `ASK_ANYWAY` (:213), restart (:255), tailored-resume build (:365), guard (:376), saved (:388) and done (:465, keeping the verb "ask at another company") now say referral request, with every other word, turn, state and API shape unchanged; red-first pins in `client/src/pages/Skippy.test.tsx` (opening bubble contains "referral request", no `/\basks?\b/i`) and `server/skippieSeeker.test.ts` (restart, unreadable-resume, tailored build/guard/saved, done) failed 5 new tests on the old copy and now pass with all existing cases (59/59 on both files); built `dist/public/assets/Skippy-Cn36xqj9.js` carries "strongest referral request" and no "strongest ask"; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with main `e309722b1`; full suite 1964/1979 files pass (5 server/client files flaked under parallel load and pass serially 104/104; 3 script tests reproduce on unmodified main in this macOS checkout); exact-head required CI and post-deploy `/skippy` live check pending (unverified).
