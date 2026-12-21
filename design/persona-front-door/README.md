# persona-front-door — reference prototype

Four first screens for four people, in the goal-UI language (`design/goal-ui/DOCTRINE.md`).
Design reference only: not mounted in the app, no switch flipped, no route registered.

Open with the persona in the query string:

```
index.html?p=early         early-career seeker
index.html?p=senior        mid-to-senior seeker
index.html?p=referrer      verified employee
index.html?p=institution   cohort buyer
```

No parameter falls back to `early`. One file, one CSS block, no build step, no dependencies
beyond the two product fonts.

## What is deliberate

- **One header for all four.** Navigation consistency is the lowest score on the 19 Dec
  scorecard (5.7) and its #1 High item; four headers would make it worse.
- **One black commit per screen**, inside the bordered "Your next step" block.
- **Trust blue on the verified word only.** No blue buttons, no yellow, no pills.
- **No counts, logos or proof metrics.** Nothing on these screens is a number we cannot
  show truthfully today.
- **The referrer screen has no price.** Referrer plans charge nothing until routing exists
  (D-219 (7)).
- **The early-career screen does not mention a card.** `FREE_CREDITS_REQUIRE_CARD_VALIDATION`
  is off in production (D-079); the day it is turned on, that line gains the card sentence.
- **The institution screen's 10% line is not shippable yet.** No admin institution-approval
  store exists, so no buyer can be approved (GROUP-qa gap 3). See §6 of
  `docs/plans/PERSONA-front-door.md`.

## Captures

Rendered headless Chrome, viewport 1280x800 and 390x844, one per persona.
