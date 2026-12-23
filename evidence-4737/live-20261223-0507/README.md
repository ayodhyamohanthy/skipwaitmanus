# #4737 live probe, 23 Dec 2026 05:07 UTC

Signed in as the demo seeker through /reviewer-sign-in, then https://skipwait.me/groups.
The buyer surface renders (client VITE_GROUP_PLAN is on in this build), two candidate
emails accepted, plan per candidate chosen, "Get a quote" pressed.

The server refused the draft:

    POST /api/group-plans/orders -> 404
    {"code":"not_available","error":"Group Plan is not available."}

and the page showed "Group Plan is not available right now." under the form.

So the draft-cancel path in #4737 cannot be exercised on live: there is no draft to
cancel because no draft can be created. The client surface being on while the server
switch is off is itself worth a look, because the page invites the whole flow and only
fails at the last step.

Build at capture: web ae88c1517 (meta git-commit), API b0c1d9476 (/api/health commitSha).
No draft, order, payment or email was created: the request was refused.
