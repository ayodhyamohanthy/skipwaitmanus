# ASK-usable-while-signin

**Row:** `ASK-usable-while-signin` · **Tier:** 2 · **Lane:** `ask-usable-while-signin` · **Branch:**
`agent/bug/ask-usable-while-signin-resolves` · **Registered by:** D-1024

## The defect, measured

`/ask` gated its whole screen on `useAuth().isLoaded`, which waits for one `/api/trpc/auth.me` round trip. On a cold
load that request pays a Cloudflare Container start, so the screen held a back link and one sentence for the length
of it.

Live site, 21 Dec 2026 (web `433200ca9`, API `f53f70e31`), 360x780, iPhone Safari user agent, cold, three runs,
time from navigation start to `data-skipwait-screen="ask"`:

| run | screen | `auth.me` | share |
|---|---|---|---|
| 1 | 9176 ms | 8672 ms | 95% |
| 2 | 3728 ms | 3002 ms | 81% |
| 3 | 2710 ms | 1948 ms | 72% |

Warm, the same call is 947-1035 ms from inside the page and 120-213 ms from outside the browser (six `curl` runs).
No WorkOS call appears in any run's resource timings, so the AuthKit SDK is not the cost. The screen flipped about
500 ms after `auth.me` returned in every run.

## What is wrong with the screen, exactly

Two things, and they are separate:

1. **Nothing usable was on it.** The job link, the resume block and the reasons do not depend on who is signed in,
   so a nine-second blank frame was hiding work the visitor could already do.
2. **There was no way back.** Fixed first in #4376, which renders the back link in the frame; superseded by this
   change, which renders the whole form.

The earlier note that "the screen has no back control" was wrong in a way worth keeping: the control was there in the
loaded branch since `d3da24970` (#431). The state without it was the loading branch, and only that.

## The rule that must not break

Packet item 5: **a send under an unresolved identity is never offered.** This change keeps it whole. What renders
early is what does not depend on the session; what waits is the commit, the cost line, and any sentence that claims
who the visitor is.

## What changed

- The form renders from the first paint: job link, resume block, reasons, the numbered sections.
- The send button says "Checking sign-in…" and does not send; the label it used to carry while unresolved was
  "Sign in and send", which is a claim about the visitor, not about the check.
- The cost line says "The cost and your balance show once sign-in is checked."
- "You'll sign in before it's sent" is **withheld** until the answer is known. It is not reordered, not reworded and
  not replaced with a placeholder that later becomes the signed-out copy: while the session is unknown the sentence
  does not exist, and the test asserts its absence (`queryByText(/You'll sign in before it's sent/)` is null in the
  loading case). Someone reading "Checking sign-in" later must not read it as a stand-in for signed-out copy.
- The resume block shows the upload control instead of "You'll add your resume after you sign in".
- One status line says what is being checked: "Checking sign-in — fill this in now; sending waits for it."

## Done means

PR #4377 merged, and a live readback at 360 on a cold load showing the form present before `auth.me` returns, no
send offered, the cost line neutral, and the way back in place.

## Not this row

The cold start itself. That is `PERF-first-api-cold-start`: the wait is the container, not the page, and hiding it
better is not the same as making it shorter.

## Status

- ASK-usable-while-signin: done — 22 Dec 2026 — PR #4377 merged; D-921 applied with live web `55dfa843e` at 360 and `auth.me` delayed 5 s: the job-link input is visible and enabled while sign-in is pending, the status line reads "Checking sign-in — fill this in now; sending waits for it.", the cost line reads "The cost and your balance show once sign-in is checked.", the send button is disabled as "Checking sign-in…", and the All companies back link is present.
