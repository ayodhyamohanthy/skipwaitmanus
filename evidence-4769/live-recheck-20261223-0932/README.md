# #4769 independent live confirmation, 23 Dec 2026 09:32 UTC

Build 9419cc7d6f2b3a88b925868f54a5eef28eea120b (meta git-commit on the same document
as each capture; build-info.json builtAt 2026-12-23T09:23:06Z).

Signed in as the demo seeker through /reviewer-sign-in, landed on /plans. The
availability check had failed on its own, not by anything I did to the network.
The page showed:

    We couldn't check availability just now.
    Nothing is charged. Try again in a moment.
    You can still claim a plan; we check availability again before you pay.
    [Try again]

and the plan cards still carried their actions: Claim Early to Mid, Claim Mid to
Senior (the featured black commit) and Apply, with the note "We check availability
again before you pay." under the two priced cards.

Seen on four consecutive loads at 1280 and again at 390, so this is a steady state
on this build, not a lucky frame. It is not a reproduction of the 20-second stall:
the stall was reproduced in CI against the parent commit (workflow "QA plans slow
offer (harness proof)", run 51245640921). This is what a real signed-in visitor saw
on live when the check failed.
