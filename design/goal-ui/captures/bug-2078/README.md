# #2078: the referrer's page after Step back

**Before** (`before-live-stepped-back-*.png`): the referrer-journey Live QA run on https://skipwait.me
([run 47284719130](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47284719130), web `3de088f7`, API `33c96375`)
pressed "I can’t refer this after all", then "Step back", with the demo referrer on a run-owned demo request. The step
back succeeded, but the page reloaded a request that was no longer this referrer's: the refusal "This private request
is not assigned to your verified employee account" sat above the stale Accepted screen, which still offered Mark as
referred, the seeker's name, the resume and the message box.

**After** (`referrer-stepped-back-*.png`): the page closes in place, as Pass already does. "You stepped back.", one
next step ("They’ve been told kindly, and the request is open to your colleagues. No fault.") with All requests as the
one black commit, the seeker's identity hidden again, and no name, resume, message box or error. Captured from the
local dev server with mocked API answers (the step back accepted, every later read refused, as live), at 1280 and 390:
no horizontal overflow, no page errors, no alert.

Regression: `client/src/pages/referralConversation.test.tsx`, "closes the page kindly after Step back".
