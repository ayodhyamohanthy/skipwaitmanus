# REFER-giving-card-copy-failure: "Copy LinkedIn line" fails silently on /referrer/impact

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3502.md) · `agent/queue/refer-giving-card-copy-failure` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer turns on the giving card's LinkedIn placement on `/referrer/impact` and presses **Copy LinkedIn line**. The browser refuses or lacks clipboard access; the button stays "Copy LinkedIn line", no message appears, and the referrer cannot tell whether the line was copied.

## Evidence (28 Dec 2026, origin/main `84202f5fd`; code read and a vitest probe on the real `GivingCardShareLine`)

- **The copy handler.** `client/src/components/giving-card/GivingCardShareLine.tsx:14-15`: `const copy = () => { void navigator.clipboard?.writeText(line).then(() => setCopied(true)).catch(() => undefined); };` — a missing `navigator.clipboard` short-circuits the optional chain and does nothing; a rejected `writeText` is swallowed by `.catch(() => undefined)`. `copied` stays false, so the button stays "Copy LinkedIn line" (`:21`) and the `role="status"` "Copied to your clipboard." line (`:26`) never renders.
- **Where it is shown.** `GivingCardSettings` renders `GivingCardShareLine` when the giving card is enabled and `showOnLinkedIn` is on (`GivingCardSettings.tsx:143`), and `GoalReferrerImpact.tsx:138,174` renders `GivingCardSettings` on `/referrer/impact` (both the zero and the full view).
- **Probe.** A vitest probe on the real `GivingCardShareLine` with `navigator.clipboard.writeText` rejecting: after clicking "Copy LinkedIn line" the write was called, and the rendered page had **0** `role="status"` and **0** `role="alert"` elements; the button still read "Copy LinkedIn line". No failure sentence appears anywhere.
- **Why it matters.** The sibling copy controls show a plain failure sentence when the clipboard is unavailable or refused (`GoalReferralLinkPanel.tsx:127` "Copy is unavailable in this browser. Select the link above and copy it.", `GoalWallLink.tsx:112`, `ColleagueInviteCard.tsx:54`, `ReferrerDmKit.tsx:22`), and D-3002 just fixed a false "Copied" on `/invite?mode=invite`; here the failure is silent, so the referrer cannot tell whether the line is on their clipboard (D-019: silent failure is a defect; D-437: failures shown in plain words).
- **Not covered** (28 Dec 2026, origin/main `84202f5fd`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): `GIVING-card` (D-557) built the card and the share line; `REFER-invite-copy-false-copied` (D-3002) is the `/invite?mode=invite` false "Copied" in `GoalInvite.tsx`; `givingCard.test.tsx:54-70` covers only the successful copy and the no-link case; no row, packet, decision or open pull request names the `GivingCardShareLine` copy failure.

## What to build (`owns`)

`client/src/components/giving-card/GivingCardShareLine.tsx`, `client/src/components/giving-card/givingCard.test.tsx`, this packet and its row file.

- In `GivingCardShareLine.tsx:14-15`, handle a missing `navigator.clipboard` and a rejected `writeText` the same way: keep `copied` false and show a plain failure sentence (for example "Copy is unavailable in this browser. Select the line above and copy it.") in a `role="alert"` or `role="status"` line; clear it when a later copy succeeds or the card/shareUrl changes; keep the success "Copied" button label and "Copied to your clipboard." status unchanged.
- Red-first test in `client/src/components/giving-card/givingCard.test.tsx`: with `navigator.clipboard.writeText` rejecting, clicking "Copy LinkedIn line" shows the failure sentence and no "Copied" (fails before: no status or alert renders); a missing `navigator.clipboard` shows the same sentence; the existing success and no-link cases stay green.
- **Not in scope:** no change to the API, server, copy outside this failure line, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** a refused or missing clipboard says the copy is unavailable and tells the person to select the line; a successful copy still says "Copied" and "Copied to your clipboard.".
- **Any referrer, any device:** 390, 320 and 1280 on `/referrer/impact` with the giving card enabled and LinkedIn placement on; the message wraps in the existing card and adds no control.
- **Accessibility and phone rules:** the message is a live status/alert line; the button keeps its existing phone box.
- **Empty, error, offline:** the no-link case and the card's load/save states are unchanged.

## Acceptance

- Red-first pin in `client/src/components/giving-card/givingCard.test.tsx`: fails before (no status or alert after a rejected copy) and passes after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/components/giving-card/givingCard.test.tsx` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/referrer/impact` with the giving card enabled and LinkedIn placement on, clipboard refused: the failure sentence shows and the button does not claim "Copied"; 0 horizontal overflow.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `84202f5fd`: `client/src/components/giving-card/GivingCardShareLine.tsx:8-26`; `client/src/components/giving-card/GivingCardSettings.tsx:143`; `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:138,174`; `client/src/components/giving-card/givingCard.test.tsx:54-70`; sibling copy failure lines `GoalReferralLinkPanel.tsx:127`, `GoalWallLink.tsx:112`, `ColleagueInviteCard.tsx:54`, `ReferrerDmKit.tsx:22`.
- Vitest probe: real `GivingCardShareLine` with `navigator.clipboard.writeText` rejecting, 28 Dec 2026.
- Related rows: D-557 (`GIVING-card`), D-3002 (`REFER-invite-copy-false-copied`), D-019, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-giving-card-copy-failure: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 0af4 — 2026-12-28 — branch agent/queue/refer-giving-card-copy-failure
- REFER-giving-card-copy-failure: done — 5e68cae51 — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 2da5 — 2026-12-28 — D-986 verification re-sync of PR #6574 (merged, 18 checks pass, 2 skipped): GivingCardShareLine.tsx:9-30 shows `<p role="alert">Copy is unavailable in this browser. Select the line above and copy it.</p>` on a missing or rejected clipboard, keeps the button "Copy LinkedIn line" and clears on later success; givingCard.test.tsx 17/17 passes; local readback on the merged tree (Vite 5199, mocked fixture, navigator.clipboard.writeText rejecting) at 390x844 and 1280x900 shows the alert sentence, button "Copy LinkedIn line", no "Copied", 0 horizontal overflow; owned files only, no server/API/switch/money/privacy/legal change.
