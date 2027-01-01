# COPY-ask-words-public (D-791) — capture proof

Synthetic local captures of `/sign-in`, `/sign-in?passkeys=manage&intent=referrer`,
`/guidelines` and `/ask?post=123` at 1280×900 and 390×844. Fictional fixtures only; every API
response is intercepted by `capture.mjs`; no account, provider or production write.

Reproduce from the repository root:

```bash
env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/copy-ask-words-public/capture.mjs
```

| Capture | Viewport | Expected copy present | Forbidden wording | Overflow |
|---|---|---|---|---|
| `signin-default-1280.png` | 1280×900 | "By continuing, you agree to the" (default `GoalSignInPage`) | "send your ask", "every ask" | none |
| `signin-default-390.png` | 390×844 | same (compact phone sign-in) | same | none |
| `signin-referrer-1280.png` | 1280×900 | "You choose every referral request." | "every ask" | none |
| `signin-referrer-390.png` | 390×844 | same | same | none |
| `guidelines-1280.png` | 1280×900 | "Don't send identical referral requests in bulk or follow up more than once if there's no reply." | "identical asks" | none |
| `guidelines-390.png` | 390×844 | same | same | none |
| `ask-post-1280.png` | 1280×900 | "The employee who posted this role sees your referral request first, for 48 hours. After that, other verified referrers at the company can pick it up." | "sees your ask first" | none |
| `ask-post-390.png` | 390×844 | same | same | none |

`manifest.json` records the assertions: expected copy present, forbidden wording absent, no
horizontal overflow, no unmocked API call, no page or console error.

The seeker sub in `GoalSignIn.tsx` ("Sign in to send your referral request - or keep exploring
first, no account needed.") is unreachable on the live routes (`SignIn.tsx` renders `GoalSignIn`
only for `passkeys=manage`, and the seeker branch returns `PasskeyManagement`); it is pinned by
`client/src/pages/GoalSignIn.test.tsx`.

Unverified here: signed-in live identity, actual server/storage/catalog lookup, screen-reader/axe
audit, non-English and real-device journeys, and the live readback after deploy.
