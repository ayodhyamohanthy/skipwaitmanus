# FIRSTVISIT-polish local proof (2026-12-18)

Session: `new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 1051` (took over `DeepSeek V4.1 Flash 1214 Free · 0aad`'s quiet claim).
Branch: `agent/queue/firstvisit-polish`. Packet: `docs/plans/FIRSTVISIT-fixes.md` §2.11.

These captures come from a production build (`pnpm build`) served locally, with every `/api` call answered by
fictional fixtures in the capture script and every other host aborted. No real account, network or production
database was touched. Signed-in routing uses a fictional `auth.me` user (`QA Seeker`, `QA Referrer`).

Run: `node design/goal-ui/captures/firstvisit-polish/capture.mjs`.
Raw results: `capture-results.json`.

| Scenario | Viewports | Check | Evidence |
|---|---|---|---|
| Seeker `/requests` | 1280×900, 390×844 | Fills the laptop content column (main width 1040 px of the 1040 px column beside the 240 px sidebar; was capped at 440 px with a right hairline) and no horizontal overflow. Phone keeps the full-width list (390 px). | `requests-seeker-1280.png`, `requests-seeker-390.png` |
| Verified referrer `/share` | 1280×900, 390×844 | Shows "Invite someone inside." with the neutral `/verify` invitation link, Copy link and Email invite; never shows the seeker "first paid invoice" lock. | `share-referrer-1280.png`, `share-referrer-390.png` |
| Non-referrer seeker `/share` | 1280×900 | Keeps the seeker copy and the D-155 paid-invoice lock line unchanged. | `share-seeker-locked-1280.png` |
| Settings → Notifications | 1280×900, 390×844 | Email row reads "Accepts, declines and Referred"; no "replies" promise while chat-reply email is off. | `settings-notifications-1280.png`, `settings-notifications-390.png` |
| Ask sent state | 1280×900, 390×844 | Heading reads "Referral request sent to Wipro." and the primary link is "See my referrals" → `/requests`; no horizontal overflow. | `ask-sent-1280.png`, `ask-sent-390.png` |

Every scenario returned zero page errors, zero unmocked API calls and zero horizontal overflow.

Unit/component red-first proof lives on the branch:

- `client/src/pages/ask*.test.tsx` and `client/src/pages/explore/ask.pinnedWork.test.tsx` pin the new sent-state strings.
- `client/src/pages/myRequests.goal.test.tsx` pins the full-width laptop main (no `max-w-[var(--g-asks-list-w)]` / `gdesk:border-r`).
- `client/src/pages/goal/seeker-small/shareHubGoal.test.tsx` pins the verified-referrer invite and the unlocked `/verify?invite=` link.
- `client/src/pages/settingsGoal.test.tsx` pins "Accepts, declines and Referred" and no reply promise.

Unverified here: production build/deploy and a real signed-in session (pipeline-owned, D-373 (3)).
