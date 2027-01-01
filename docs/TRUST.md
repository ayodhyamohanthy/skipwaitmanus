# Fears and trust: who is afraid of what, and how the design answers

Read this before designing or writing anything a job seeker or a referrer sees. It builds on `docs/PSYCHOLOGY.md` (D-454) and `docs/POSITIONING.md` (D-323); where they conflict with this page, they win.

Owner, Dec 10 2026: "most are getting scared to sign in because their employer will terminate for referring unknown guys ... referrers should be comfortable and trust us then only they will join and refer. this is our main blocker".

## The one rule

**Never tell a person their fear is a myth when part of it is true.** Trust comes from saying the true thing first, including the part that costs us a sign-up. A page that tells an employee "you're safe" is the page they will not believe.

## Which fears are true

| The fear | True? | What is true |
|---|---|---|
| "My company will fire me for referring a stranger." | **Partly true** | Some employers allow referrals only for people the employee knows or has worked with. Google and Goldman Sachs both said so to Bloomberg (Jan 9 2025, "The New $30,000 Side Hustle: Making Job Referrals for Strangers"). Many others have no such rule. Nobody here knows any one employer's policy. |
| "I may only refer people I know." | **Depends on the employer** | It is a rule at some companies and a habit at the rest. A referral form usually asks how you know the person; an honest "I reviewed their resume and note" is an answer many forms accept. |
| "This is selling referrals." | **False here** | Referrers are never paid, no money moves between seeker and referrer, and a request costs the same whether the employee accepts or passes. |
| "I'll be flooded with strangers." | **False here** | One request is one role with a resume and a note, seen only by verified employees of that company. The employee picks. |
| "My employer will see I'm on this." | **False as far as the product goes** | SkipWait submits nothing to an employer. The work email gets a one-time code. A referrer's work email never appears to job seekers; their name and title appear only after they accept a request. |
| Seeker: "It's a scam; nobody real is there." | **False here** | Only work-email-verified employees see a request. Verification shows control of a company address; it does not prove current employment. |
| Seeker: "My resume will be passed around." | **False here** | Name and resume stay private until the employee accepts. |
| Seeker: "I'll pay and be ignored." | **Partly true** | A request can wait, and an employee can pass. Say so before they pay, never after. |

## What each side fears, in their words

**Referrer** (an employee protecting their name at work): losing the job or a warning over policy; vouching for someone who turns out weak; looking like they sell access; being spammed; their employer finding out; handing a work email to a site they do not know yet.

**Job seeker** (often rejected and ghosted): being ignored again; paying for nothing; a fake "insider"; their resume travelling; looking desperate; a promise that turns out empty.

## How the design answers (and where)

1. **Show before asking.** The work email is the scariest thing we ask for. Nothing asks for it until the person has seen what reaches them and what each choice does. In the prototype: `/refer` (`webapp/src/pages/Refer.tsx`). The live "Give a referral" link went straight to a work-email field.
2. **Ask the policy question out loud.** "Does your company let you refer someone you haven't worked with?" Yes carries on. Not sure is told to check first. **No is told to pass and is not offered the way in.** Turning someone away is the strongest proof we are not farming referrals (`PolicyCheck.tsx`).
3. **Let them press the decision.** A drawn request with Accept and Pass: Accept opens the name and resume and points to the company's own form; Pass says passing is fine (`RequestArt.tsx`). Control is felt, not described.
4. **Merit beside spray, as two pictures.** A pile of identical messages, struck out, next to one request with its reasons (`MeritArt.tsx`).
5. **The product's five points, word for word,** behind five marks: nobody pays you; you decide; you use your company's process; you tell the truth about how you know them; if your policy says no, pass (`shared/employerRulesCopy.ts` in the product).
6. **Seekers get their own five marks** on the landing, each with one true line behind it. The employer-rules answer is never led with on a seeker page: most seekers never had that worry, and raising it costs trust (POSITIONING 4).
7. **Next to no text.** The owner rejected a text-heavy page. A picture or a pressable state says it first; a sentence appears only when asked for.

## Never

- Say or imply any employer approves, allows or is fine with this. Never name an employer in this context.
- Say an employee is safe from their employer's rules.
- Call a real policy a "myth".
- Promise an interview, a job, a speed or odds. Never invent counts, people or quotes.
- Pressure a referrer: no guilt, streaks, rankings or "requests are waiting for you".

## Why this should work (sources)

- Lead with the fact, name the false belief once, explain why it is wrong: Lewandowsky et al., *The Debunking Handbook 2020*.
- People underestimate how willing others are to help when asked directly, so a clear, low-effort request does better than expected: Flynn & Lake, 2008, *Journal of Personality and Social Psychology*.
- Job holders hold back referrals mainly to protect their own standing at work, not from unwillingness to help: Sandra Smith, 2005, *American Journal of Sociology*, "Don't put my name on it".
- Autonomy sustains helping; pay crowds it out: Ryan & Deci 2000; Deci, Koestner & Ryan 1999 (both already in `docs/PSYCHOLOGY.md`).

## Still open in the product (not fixable by a page)

1. **The live referrer sign-in asks for the work email first.** Put this door in front of it.
2. **The honest-vouch step is not built** (`docs/GROWTH_STRATEGY.md`, move 7): at acceptance, "I know their work" or "profile match: I do not know them". It is the real answer to the policy fear, because it makes honesty the default.
3. **Nobody has measured which fear stops sign-ups.** The objection tracker in `docs/SUPPLY_SPRINT.md` is empty. The three answers to the policy question on `/refer` would be the first real numbers, if they are recorded.
