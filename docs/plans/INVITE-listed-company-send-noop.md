# INVITE-listed-company-send-noop: on /invite a listed company typed or picked from the suggestions makes Send company request a silent dead tap

| Field | Value |
|---|---|
| Task / tier | `INVITE-listed-company-send-noop` / Tier 2 |
| Lane / branch | `invite-listed-company-send-noop` / `agent/queue/invite-listed-company-send-noop` |
| Depends on | none |
| Tracked issue | none open (D-1506; measured on main `4ed110eb1`, 28 Dec 2026) |
| Checked | main `4ed110eb1`, D-1506, D-153, D-437 |

**Human:** A signed-in seeker opens `/invite` ("Tell us where you want to work.") to ask for a company that is not on skipwait.me yet. They pick a suggestion from the company field or type a name exactly matching a company already listed ("wipro"). The page shows "Wipro already has a door on skipwait.me. Open it" and the primary **Send company request** button stays enabled. They tap it — and nothing happens: no request is filed, no sentence appears, nothing moves.

## Why

- `RequestPanel` in `client/src/pages/goal/invite/GoalInvite.tsx`: `const listed = findListedCompanyByName(companies, name, "exact")` (`:57`) matches the trimmed input case-insensitively against the loaded public directory (`client/src/lib/companyDirectory.ts:137-141`).
- `submit` (`:58-63`): `event.preventDefault(); if (listed || request.isPending) return; if (name.length < 2) { setTooShort(true); return; } request.mutate({ name, jobFunction });`. The `listed` branch returns before anything is set: `request` stays idle, `tooShort` is untouched, the error sentence (`:97`) does not render, and the primary button (`:98`) stays enabled — the tap has no visible effect at all.
- The only hint is the note at `:96` rendered before the tap: `${listed.name} already has a door on skipwait.me.` with the `Open it` link to `/explore/${listed.slug}`.
- The input's `list="goal-launch-companies"` (`:86`) feeds the `<datalist>` (`:87`) with `companies.map(item => <option key={item.slug} value={item.name} />)` — exactly the listed company names that trigger the early return, so choosing a suggestion is the expected path into the silent tap.
- The existing test `client/src/pages/goal/invite/goalInvite.test.tsx:99-110` ("points a listed company to its door instead of filing a request") fills `wipro`, checks the note and link, clicks `Send company request`, and only asserts `suggestionPosts(fetchMock)` has length 0 — it pins the silence rather than a response.

**Not covered** (checked 28 Dec 2026, main `4ed110eb1`; `docs/plans/rows/` and every open pull request): no row, packet, decision or open pull request names the listed-company early return or the silent tap. `D-048-p3-invite` built the panel; `REFER-invite-copy-target` (D-1470) is the invite-mode copy/share button; `REFER-invite-mode-shell-entry` (D-1391) is the shell on `/invite?mode=invite`.

## What to build (`owns`)

`client/src/pages/goal/invite/GoalInvite.tsx`, `client/src/pages/goal/invite/goalInvite.test.tsx`, this packet and its row file.

- **`client/src/pages/goal/invite/GoalInvite.tsx`** — in `RequestPanel`, make the listed-company tap answer visibly:
  - add `const [listedTapped, setListedTapped] = useState(false)` and clear it in the company input's `onChange` beside `setTooShort(false)` (`:86`), and when a submit succeeds;
  - in `submit`, split the early return: `if (listed) { setListedTapped(true); return; } if (request.isPending) return;` (still no `request.mutate` for a listed company);
  - when `listed && listedTapped`, render one `role="alert"` sentence beside the existing note/button that names the company and points to the door link, e.g. `Wipro already has a door on skipwait.me. Use “Open it” above to go to its page.`; keep the existing note (`:96`), the `Open it` link, the error alert (`:97`) and every other state unchanged.
- **Red-first tests in `client/src/pages/goal/invite/goalInvite.test.tsx`**:
  - with `wipro` typed, there is no `role="alert"` before the tap; after clicking `Send company request`, the alert reads the listed-company sentence (fails before: no alert is rendered) and `suggestionPosts` stays 0;
  - changing the company to an unlisted name (`Acme Labs`) clears the alert;
  - the existing listed-company, unlisted-company, directory-error, duplicate and error cases stay green.

**Not in scope:** no change to the datalist, `findListedCompanyByName`, the request API or `requestCompany`, the note's sentence or `Open it` link, `/invite?mode=invite`, `GoalButton`, the shell, or any server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Truth (D-153):** the sentence says only what is true — the company already has a door on skipwait.me and the `Open it` link goes to its page; no request is filed and no referral outcome is promised.
- **Any seeker, desktop and phone:** the alert sits under the same field at every width with the same copy and no layout shift beyond one line; the form's tab order and button name are unchanged.
- **Empty, error, offline:** the directory-error path (suggestions off, requests still allowed) is untouched, as are the mutation error, pending and success states.
- **Keyboard and screen reader:** the alert is announced with `role="alert"` on the tap; the existing note and link keep their text and roles; no new focus stop.
- **Privacy:** no data change.

## Acceptance

- Red-first `client/src/pages/goal/invite/goalInvite.test.tsx` fails before the change (no alert after the listed-company tap) and passes after; existing cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/pages/goal/invite/goalInvite.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Measured readback after the change at 390x844 and 1280x900 signed in on `/invite` with `wipro` typed: tapping Send shows the alert, sends no POST, and the alert clears when the company changes; or state plainly it is unverified live.
- No server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `4ed110eb1`: `client/src/pages/goal/invite/GoalInvite.tsx:57-63,86-87,96-98`; `client/src/lib/companyDirectory.ts:137-141`; `client/src/pages/goal/invite/goalInvite.test.tsx:26,99-110`.
- Decisions and packets: D-1506, D-048-p3-invite, D-1391, D-1470, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- INVITE-listed-company-send-noop: in progress — verification re-sync by DeepSeek V4.1 Flash 1214 · aebe, 2026-12-28 — PR #6354 merged as f4966c586 (in main aa86ba09c): GoalInvite.tsx listedTapped alert + red-first test; focused goalInvite.test.tsx 18/18 green on main aa86ba09c; PR checks green on exact head 733a9950e. Live leg unverified: live web/API measured at 5dd25410e (still older than f4966c586; deployed GoalInvite chunk has only the pre-fix note, no alert sentence) while main is a277c5d98 and the deploy pipeline lags behind main; the signed-in 390x844/1280x900 readback on /invite with wipro typed needs the demo-account sign-in held in repository secrets (Live QA workflow). Row stays open on fresh carrier agent/queue/invite-listed-company-send-noop-20261228; next session verifies the live readback once the deploy carries f4966c586 and does not rebuild.
