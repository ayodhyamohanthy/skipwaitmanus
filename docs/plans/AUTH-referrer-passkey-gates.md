# AUTH-referrer-passkey-gates: the remaining referrer sign-in gates still offer no passkey

| Field | Value |
|---|---|
| Task / tier | `AUTH-referrer-passkey-gates` / Tier 2 |
| Lane / branch | `referrer-passkey-gates` / `agent/queue/referrer-passkey-gates` |
| Depends on | none (shares `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx` with the done `AUTH-referrer-passkey-surfaces` row; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-495, D-494, D-408, D-030) |
| Checked | main `87ba4ed5e` (live read 2026-12-20), D-838 |

## Why

D-495 (owner, Dec 9 2026): "every later sign-in leads with 'Sign in with Face ID / fingerprint',
password and code as fallbacks" — for seekers and referrers (item 4: "Referrers get the same, bound to
the work email"). D-792 (`AUTH-referrer-passkey-first`) fixed `ReferrerPasswordForm.tsx` and
`GoalReferrerCodeForm.tsx`; D-817 (`AUTH-referrer-passkey-surfaces`) fixed the `/referrer` dialog
(`GoalOtpSignIn.tsx`) and the `/referrer-home`, `/referrer-setup`, `/verify` and `/referrer/impact`
gates. The remaining referrer sign-in gates still offer no passkey at all:

- the `/email-review/:token` review-email link gate shows only "Sign in with work email";
- the `/queue` gate shows only "Use company email";
- the `/inbox` and `/conversation/:id` gates show only the "sign in with your work email" link.

Live on 20 Dec 2026 (main `87ba4ed5e`, API `4834fab27`):

| Read | Answer |
|---|---|
| Signed-out `/email-review/<48 a's>` at 1280 and 390 | "PRIVATE REVIEW / Use your company email. / Sign in with the verified work email that received this notification." + link "Sign in with work email" → `/sign-in?intent=referrer&returnTo=%2Femail-review%2F<token>`; **no Use a passkey button** |
| Signed-out `/queue` at 1280 and 390 | "Give referrals with control. / Use a company email to see only matching private requests. Your identity stays hidden." + link "Use company email" → `/sign-in?intent=referrer&returnTo=%2Fqueue`; **no Use a passkey button** |
| Signed-out `/inbox` at 1280 | "Sign in to read and reply. Conversations stay private until a referrer accepts." + "Sign in" button + "Give referrals? You can sign in with your work email." link; **no Use a passkey button** |
| Signed-out `/conversation/1` at 1280 | "Sign in to see this conversation." + "Sign in" button + "Give referrals? You can sign in with your work email." link; **no Use a passkey button** |
| `GET https://skipwait.me/api/auth/passkey/referrer/availability` | `{"enabled":true}` |

Source on main `87ba4ed5e`:

- `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:292` — the signed-out gate renders
  `<a href={referrerSignInHref(returnTo)}>Sign in with work email</a>` only; no `ReferrerPasskeySignInLink`.
- `client/src/pages/MyCompanyInbox.tsx:293` — `if (!isSignedIn) return shell(<GoalEmptyState ... action={{ label: "Use company email", href: referrerSignInHref("/queue") }} />);`; no passkey link.
- `client/src/pages/goal/inbox/GoalInbox.tsx:143-151` — the signed-out gate renders the "Sign in" button
  and the `referrerSignInHref("/inbox")` line; no passkey link.
- `client/src/pages/conversation/SeekerConversation.tsx:274-300` — `ConversationSignInGate` renders the
  "Sign in" button and the `referrerSignInHref(conversationPath)` line; no passkey link.
- `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx` — `ReferrerPasskeySignInLink` and
  `useReferrerPasskeyLead` (D-817) exist and are used by `GoalReferrerHome`, `GoalReferrerSetup`,
  `GoalVerify`, `GoalReferrerImpact` and `GoalOtpSignIn`.

No open row or pull request covers it: `AUTH-referrer-passkey-surfaces` (D-817) is done and its packet
named only `GoalOtpSignIn.tsx`, `ReferrerPasskeySignIn.tsx`, `GoalReferrerHome.tsx`,
`GoalReferrerSetup.tsx`, `GoalVerify.tsx` and `GoalReferrerImpact.tsx`; `AUTH-referrer-passkey-first`
(D-792) is done; `REFER-surface-signin-intent` (D-721) is the AppShell/find-candidates sign-in link
intent; `REFER-inbox-conversation-signin` (D-716) added the work-email link to the inbox and
conversation gates.

## What to build (`owns`)

- **`client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`**: in the signed-out gate, render
  `ReferrerPasskeySignInLink returnTo={returnTo}` beside "Sign in with work email" and make the
  work-email link outline when `useReferrerPasskeyLead(!isSignedIn)` is true (primary otherwise).
- **`client/src/pages/MyCompanyInbox.tsx`**: in the signed-out gate, render
  `ReferrerPasskeySignInLink returnTo="/queue"` beside the "Use company email" action and make that
  action outline when the passkey leads.
- **`client/src/pages/goal/inbox/GoalInbox.tsx`** and
  **`client/src/pages/conversation/SeekerConversation.tsx`**: in the signed-out gates, render
  `ReferrerPasskeySignInLink returnTo="/inbox"` / `returnTo={conversationPath}` beside the "sign in
  with your work email" line (outline; the seeker "Sign in" stays primary because these gates are
  shared with seekers).
- **`client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx`**: reuse `ReferrerPasskeyButton`,
  `ReferrerPasskeySignInLink` and `useReferrerPasskeyLead`; never call a seeker passkey route (D-408 (2)).
- **Tests**: red-first in `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.test.tsx` (or a new test
  beside it) for the email-review, queue, inbox and conversation gates with the passkey hint (passkey
  button shown; primary where the gate is referrer-only) and without the hint (outline), availability
  off (hidden); `loginRule.test.tsx` and `signIn.test.tsx` stay green.
- **`docs/plans/AUTH-referrer-passkey-gates.md`** and **`docs/plans/assignments.json`**: this packet
  and the row.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer** returning on a device that signed in with a passkey sees "Use a passkey" on the
  review-email link gate, the queue gate, the inbox gate and the conversation gate, with the
  work-email sign-in as the fallback; a device without the hint keeps the work-email link primary.
- **Truth:** the button only appears when the server says passkeys are enabled and the browser
  supports WebAuthn; it opens only the referrer work-email passkey routes; no personal email, social
  login or seeker passkey route.
- **Phone and desktop:** the 390 and 1280 gates both show the button; keyboard and screen-reader names
  are the existing "Use a passkey".
- **Failure stays honest:** a cancelled sheet stays quiet; an unavailable server hides the button; the
  work-email sign-in and the seeker sign-in stay unchanged.
- **No new cost or risk:** the existing passkey link and lead hook on four gates; no new provider,
  dependency, table, key or paid service.

## Acceptance

- Red-first tests; affected sign-in suites pass; `pnpm check`, design-token audit, migration lint,
  deploy-trigger check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, live `/email-review/<token>` and `/queue` at 1280 and 390 show the passkey button when
  the device's last confirmed sign-in was a referrer passkey; `/inbox` and `/conversation/<id>` show it
  beside the work-email line; `GET /api/auth/passkey/referrer/availability` still gates it.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy,
  legal or ranking-order change.

## Sources

- Live reads 2026-12-20 (main `87ba4ed5e`, API `4834fab27`): signed-out `/email-review/<48 a's>` at
  1280 and 390; `/queue` at 1280 and 390; `/inbox` and `/conversation/1` at 1280;
  `GET https://skipwait.me/api/auth/passkey/referrer/availability` → `{"enabled":true}`.
- `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:292`;
  `client/src/pages/MyCompanyInbox.tsx:293`;
  `client/src/pages/goal/inbox/GoalInbox.tsx:143-151`;
  `client/src/pages/conversation/SeekerConversation.tsx:274-300`;
  `client/src/pages/goal/sign-in/ReferrerPasskeySignIn.tsx`.
- D-495, D-494, D-408, D-030, D-153, D-437, D-434, D-200, D-085.

## Status

- AUTH-referrer-passkey-gates: done — 62aada470 — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · fc04 — 2026-12-20 — branch agent/queue/referrer-passkey-gates. Signed-out `/email-review/:token`, `/queue`, `/inbox` and `/conversation/:id` gates render `ReferrerPasskeySignInLink`; referrer-only gates lead with the passkey when the device's last confirmed sign-in was a referrer passkey, shared gates keep the seeker `Sign in` primary, and availability off hides it; 11 new cases in `ReferrerPasskeySignIn.test.tsx`; affected suites 293 tests pass; live readback pending deploy.
