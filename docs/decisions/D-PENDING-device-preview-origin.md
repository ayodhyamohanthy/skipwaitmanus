---
id: D-PENDING
date: 2026-12-30
status: active
affects: DEVICE-preview-origin
---
**Every device journey runs against production, so a journey that needs a seeded state can only get it by writing that state into the production database; what the owner is being asked is what a preview origin with its own database would cost, not how one would be designed.**

**(1) Why.** The device journeys in `e2e/devices/` run against `ORIGIN`, which is skipwait.me. There is no second URL and no second database in the repository for them to point at, so every device journey is either an assertion about production or an untested path.

**(2) The evidence.** Live QA run 52748083104 (30 Dec 2026, commit 705ce4d06) failed the suspended-account journey on both devices after 45 seconds on a locator that could never appear, because `suspended@reviewer.skipwait.me` is not suspended and signs in as an ordinary demo account. The only ways to make that journey pass are to seed a suspension into the production database (`scripts/seed-suspended-reviewer.ts --apply`) or to stop testing the notice. Seeding production was refused, and #7181 makes the journey say so in its first seconds rather than reading as flake.

**(3) What the owner is being asked.** A second environment with its own database, its own reviewer secrets, the seed scripts run against it, and the device lane's origin pointed at it. The decision is money and effort, not design: which provider, what it costs per month to keep a second database and container running, who keeps it migrated and deployed, and how the lane detects that it has drifted from production.

**(4) The drift rule, stated plainly.** A preview origin that quietly diverges from production gives green that means nothing. That is worse than having no second environment, because it converts an honest "untested" into a false "passed". Any environment bought here has to come with a way to see that divergence, or it should not be bought.

**(5) The cost shape.** A second database, a second container, a second set of secrets, and a person to keep all three migrated and deployed. He decides money, so the row gives him the shape of what he is buying rather than the word "staging", which sounds free and is not.

**(6) What this does not decide.** It does not choose a provider, does not design the environment, does not change the device lane, and does not seed anything anywhere. It does not touch product behaviour, money, login, identity or privacy surfaces.

**(7) One thing this row is not about, recorded because it belongs with it.** The scroll-lock probe that started this day inferred product state from an action the harness could perform regardless of that state, which is a class of assertion that can only lie. It is the same shape as a dispatch that reports a deploy and a shard that skips and calls itself a pass. The detail is in `docs/plans/DEVICE-preview-origin.md`.
