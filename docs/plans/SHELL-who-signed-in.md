# Show who is signed in and in which role (D-493)

**Owner, Dec 9 2026:** "Landing page post signup! What is the role and who has logged in the platform use should show".

## Status

SHELL-who-signed-in: in progress — DeepSeek V4.1 Flash · bfc6 — 2026-12-16 — takeover `753269906` (main `d4529ed88` merged as `c893c3c92`); UI and focused tests built: SignedInAs sidebar identity, SignedInWelcome first-landing line, AccountMenu header + two-role switch, auth sign-out reset, SignedInHintSync observer; 315 focused tests, typecheck and token audit pass. Signed-in captures at 1280/390, full gate and CI pending.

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
- `client/src/components/AppShell.tsx` (referrer-home caller)
- `client/src/components/SignedInHintSync.tsx` (global loaded signed-out observer)
- `client/src/_core/auth.tsx` (UI welcome reset after successful sign-out only; no session/API change)
- `client/src/pages/goal/home/HomeSignedIn.tsx`
- `client/src/components/goal/SignedInAs.tsx`
- `client/src/components/goal/SignedInWelcome.tsx`
- `client/src/lib/signedInWelcome.ts`
- `client/src/components/goal/signedInAs.test.tsx`
- `client/src/components/goal/signedInWelcome.test.tsx`
- `client/src/lib/signedInWelcome.test.ts`
- `client/src/components/goal/goalAppShell.identity.test.tsx`
- `client/src/components/accountMenu.identity.test.tsx`
- `client/src/components/SignedInHintSync.test.tsx`
- `client/src/_core/authWelcome.test.tsx`
- `client/src/components/appShell.test.tsx`
- this packet

What to build:

1. **Role, from server verdicts only.** Use `useReferrerAccess` (`shared/referrerAccess.ts`: status plus `companyName`) and the signed-in user. Existing navigation gives every account seeker actions: `unverified` supports "Job seeker"; `verified` or `code_required` supports "Job seeker and referrer · <server company>". There is no reliable referrer-only field, so do not emit "Referrer · <Company>" alone or infer a role from an email domain or route. Checking/error shows the name only (D-153); `code_required` never grants review access.
2. **Desktop sidebar account slot** (bottom-left, D-477): show the person's name, or their email's local part when there is no name, beside the avatar. Put the role line under it in `text-g-meta`. Truncate with a full-text `title` and keep an accessible name such as "Signed in as Priya Sharma, job seeker".
3. **Account menu, desktop and phone:** open with a header showing the name, available account email and role line. Email fallback: non-empty `user.primaryEmailAddress.emailAddress`, then the first non-empty `user.emailAddresses[].emailAddress`; omit if absent. Canonical-cookie aliases cannot prove the exact credential address: never label this as the address used for this sign-in. For a two-role person, add one switch link: "Go to referring" (`/referrer-home`) or "Go to asking" (`/explore`), whichever surface they are not on. Sign out stays last.
4. **First page after sign-up or sign-in:** show one quiet line, for example "Welcome, Priya. You're signed in as a job seeker." with the same switch link for two-role people.
   - Mount in the destination shell: `HomeSignedIn` redirects and cannot own the welcome display. Use a per-tab `sessionStorage` flag keyed only by `userId`, no email, token, server write or new table.
   - Reset centrally in `auth.tsx` only after successful `signOut`, before redirect; a loaded signed-out observer in global `SignedInHintSync` covers alternate exits. `AccountMenu` alone misses other sign-out callers. Failed sign-out must not reset the flag.
   - `sessionStorage` has no actual session ID: once-per-sign-in is best effort. Prove and document new-tab/duplicated-tab behavior, silent expiry without an observed signed-out state, storage failure, same-user re-sign-in and account changes; do not claim exact auth-session detection.
   - It must not add a second black button to the next-step block (D-150). Close it with its × or let it go on the next navigation.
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
