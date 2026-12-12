# Show who is signed in and in which role (D-493)

**Owner, Dec 9 2026:** "Landing page post signup! What is the role and who has logged in the platform use should show".

## Status

SHELL-who-signed-in: in progress — ZCode GPT-6.1 Sol · aa35 — 2026-12-12 — branch agent/queue/shell-who-signed-in; implementation, current CI and canonical proof unverified.

## The person's moment

- Someone has just signed up or signed in and lands on their first page: a seeker on `/explore`, a referrer on `/referrer-home` (`client/src/pages/goal/home/HomeSignedIn.tsx`).
- They want to know straight away that it worked, which account they are in and what they can do there.
- They worry about being in the wrong account (personal versus work email) or the wrong role. A person who both asks and refers worries most.
- Today the page answers none of this:
  - The shell shows only a two-letter initials circle (`client/src/components/goal/GoalAppShell.tsx:61`, `GoalShell.tsx:123-141`).
  - The account menu (`client/src/components/AccountMenu.tsx`) lists links but no name, email or role.
  - Only the referrer home says "Verified at <Company>".
- Behavioural principle: visibility of system status and recognition over recall (Nielsen heuristics 1 and 6, `docs/PSYCHOLOGY.md`). Confirming identity right after sign-in also builds trust from the first moment (`docs/MAGIC_GAUGE.md`, trust).

## Row: `SHELL-who-signed-in` (Tier 2)

**Owns:**
- `client/src/components/goal/GoalAppShell.tsx`
- `client/src/components/goal/GoalShell.tsx` (the account slot only)
- `client/src/components/AccountMenu.tsx`
- `client/src/pages/goal/home/HomeSignedIn.tsx`
- new `client/src/components/goal/SignedInAs.tsx` plus tests
- `client/src/components/appShell.test.tsx`
- this packet

What to build:

1. **Role, from server verdicts only.** Use `useReferrerAccess` (`shared/referrerAccess.ts`: status plus `companyName`) and the signed-in user. Never guess from the email domain.
   - "Job seeker"
   - "Referrer · <Company>"
   - "Job seeker and referrer · <Company>"
   - While checking, show the name with no role. If the check fails, show the name only. Never show a wrong role (D-153).
2. **Desktop sidebar account slot** (bottom-left, D-477): show the person's name, or their email's local part when there is no name, beside the avatar. Put the role line under it in `text-g-meta`. Truncate with a full-text `title` and keep an accessible name such as "Signed in as Priya Sharma, job seeker".
3. **Account menu, desktop and phone:** open with a header showing the name, the full email signed in with, and the role line. For a two-role person, add one switch link: "Go to referring" (`/referrer-home`) or "Go to asking" (`/explore`), whichever surface they are not on. Sign out stays last.
4. **First page after sign-up or sign-in, once per sign-in:** show one quiet line, for example "Welcome, Priya. You're signed in as a job seeker." with the same switch link for two-role people.
   - Show it only on the first landing of a new session. A session flag is enough: no server write and no new table.
   - It must not add a second black button to the next-step block (D-150).
   - Close it with its × or let it go on the next navigation.
5. **Phone:** the top-bar avatar opens the same menu header. The bottom bar is unchanged. Nothing pushes the page's goal line below the first screen at 390 px.
6. **Privacy:** show only the person's own data to themselves. The full email appears only inside the menu, never permanently on the page, so a screenshot shows name and role, not the address. No new API, field or analytics property carries the email.
7. **Proof:**
   - Focused tests for seeker, referrer, two-role, checking, error, no-name and long-name states.
   - `loginRule.test.tsx` and `signIn.test.tsx` stay green.
   - `node scripts/design-token-audit.mjs`.
   - Captures at 1280 and 390 signed in as both demo accounts: the first landing with the welcome line and the open menu.

No server, schema, sign-in method or money change (D-030).

Gauge to write in the PR:
- intent: they know which account and role they are in before acting
- win: confirmation in under a second
- trust: the right identity, never guessed
- return: the two-role switch is one tap
