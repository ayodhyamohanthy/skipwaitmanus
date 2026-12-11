# The SkipWait landing: the approved globe design, with the fears section added

A working design prototype, built with the owner in a Vibecode session and pushed here as it changes, so every session can read it. It is reference code, not production code: nothing in this folder is compiled, tested or deployed by this repository. Land what is wanted through the queue.

It lives in `design/vibecode-workspace-2/` on the branch `vibecode/live-workspace-2`. Nothing here is on `main` or on skipwait.me.

## What the owner asked for

Owner, Dec 10 2026:

> "theres biggest myth in the corporate world that we shouldnt refer people who we dont know leaving meritous candidates to the pile though they deserve a chance. design our landing page for trust . people should have their fears answered. desing for cynical or skeptical people who hesitate to refer ( they are leaving huge referral bonus too). design keepign everyones fears in mind. platforms visual ui ux design should answer solve their fears,issues"

Owner, Dec 11 2026, on a first version that replaced the hero with a wordier one:

> "not good . keep the globe design and job link search along with job search in beta"

## What is here

- **The approved landing, unchanged.** `/`, `/search` and `/refer` are the owner's export `design/vibecode-front-door/` (branch `vibecode/link-first-front-door`): the globe hero whose heading ends in a company, one bar that takes a job link first and searches in Beta, the black band told in pictures, and the referrer's door with its policy question. That export's own `README.md` and `TRUST.md` describe them.
- **One addition: the fears section**, under the black band on both pages: "We tell you which fears are true." Each fear is a small drawn frame, the fear in the person's own words, and how true it is as a dot and two or three words ("Not here", "Partly true", "True at some companies"). The drawing is the answer; a sentence opens only when a card is pressed. A switch shows the job seeker's fears or the employee's. It closes with "What we can't promise", struck through.

The landing with the job seeker's fears, and the referrer's door with the employee's:

<p>
  <img src="captures/landing-1280.jpg" width="49%" alt="The landing: the globe hero and the bar, the black band, then the fears section on the job seeker's side">
  <img src="captures/refer-1280.jpg" width="49%" alt="The referrer's door: the policy question and the request to press, the black band, then the fears section on the employee's side">
</p>

A pasted job link finishes the heading with its company, and the Beta search lists real jobs:

<p>
  <img src="captures/landing-job-link-1280.jpg" width="49%" alt="The hero after a Stripe job link is pasted: the heading ends in Stripe and the role sits at the middle of the globe">
  <img src="captures/search-beta-1280.jpg" width="49%" alt="The Beta search for product designer, with one row per job and a Request link on each">
</p>

On a phone:

<p>
  <img src="captures/landing-390.jpg" width="24%" alt="The landing at phone width">
  <img src="captures/refer-390.jpg" width="24%" alt="The referrer's door at phone width">
</p>

## How two parts of the request were handled

- **"Myth".** The page never calls "only refer people you know" a myth, because some employers do have that rule (`docs/TRUST.md`: never call a real policy a myth). The employee's first fear is "My company will fire me for referring a stranger." with the verdict "True at some companies", and the card "Only refer people you know." has the verdict "A rule at some, a habit at the rest" over a drawing of the pile with one request taken out of it. Where it is a rule, the employee is told to pass.
- **The referral bonus.** D-374 says no page leads with an employer's bonus or offers it as a reason to refer. It appears once: as the small line that opens under the employee's card "What's in it for me?" (verdict "Nothing from us"), in the product's own words (`REFERRAL_BONUS_HONESTY` in `shared/moneyCopy.ts`).

## Where things are

| In this folder | What it is |
|---|---|
| `webapp/src/components/fears/` | The fears section: `FearSection.tsx`, the lead fear, the cards, the row that opens under a pressed card, "What we can't promise" |
| `webapp/src/components/fears/art/` | The fourteen small drawings, made at one size and scaled to their frames by `.sw-art` in `webapp/src/index.css` |
| `webapp/src/lib/copy.ts` | Every visible word. The fears and their answers are `fearSets` at the end; lines marked `// product` are the product's own words |
| `webapp/src/pages/Index.tsx`, `Refer.tsx` | The export's pages, with the fears section added under the black band |
| everything else in `webapp/` and `backend/` | The export, unchanged: the globe, the bar, the search page, the door, and the server's two read-only relays of the live site's public search and job-link lookups |
| `captures/` | The pictures above, at 1280 and 390 wide |
| `CLAUDE.md`, `scripts/`, `.claude/` | The Vibecode session's own notes and the scripts that push this folder here. They are not part of the design |

## What was checked

In the Vibecode preview on Dec 11 2026, at desktop and phone width:

- A pasted Stripe job link finished the heading with Stripe and showed the role at the middle of the globe.
- The Beta search returned real jobs for "product designer" (20) and for "Stripe". A logo card on the globe opened that company's jobs.
- Every fear card on both sides opened its line at desktop width; four were opened at phone width.
- The policy question's three answers, and Accept and Pass on the drawing, each showed their line.

Not checked: the live request form and the live work-email sign-in that the two commits open (the preview refuses new tabs, so the bar offered "Open request form" and "Copy link" instead); Safari, Firefox and a physical phone; whether any of this raises sign-ups.

## Open, for the owner or the queue

1. **The bonus line.** D-374 allows an employer's bonus only as one fact line on that company's own page, so even the quiet line here needs the owner's yes before it lands.
2. **"At most one email a day"** is rule D-060. Confirm it is what referrers get before the line lands.
3. **The employer line** on "My employer will see I'm on this." is D-511's (`REFER-fears-signin`), with "this address" said in full because no field is beside it here.
4. **New copy.** The fears, their verdicts and their answers have not had the terminology review. Money sentences are the product's own, whole.
5. **Everything the export's README lists as open still applies:** the logo cards as links, the Spanish and Portuguese copy, the prerendered snapshot, the cookie notice, the stack.

## Running it

```bash
cd design/vibecode-workspace-2/backend && bun install && bun run dev      # port 3000
cd design/vibecode-workspace-2/webapp && bun install
VITE_BACKEND_URL=http://localhost:3000 bun run dev                         # port 8000
```

No keys are needed and none are in this folder. These commands have not been run outside the Vibecode sandbox.
