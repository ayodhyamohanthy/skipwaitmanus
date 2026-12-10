# REFER-concerns: answer referrers' fears where they decide (D-511)

**The owner, Dec 10 2026:** "most are getting scared to sign in because their employer will terminate for referring unknown guys ... this is our main blocker", and "i want to answer the concerns of referrers". Read `docs/TRUST.md` first: which fears are true, and the one rule, "never tell a person their fear is a myth when part of it is true".

Three rows, each at the moment the fear stops a referrer:

1. **`REFER-door`** (packet `docs/plans/LANDING-link-first.md` §2): before any work email, the policy question (No is told to pass), Accept and Pass to press, and the five employer-rules points.
2. **`REFER-fears-signin`** (Tier 1, sign-in surface; copy and layout only): the work-email step (`GoalReferrerCodeForm.tsx`, `GoalOtpSignIn.tsx`, `GoalVerify.tsx`) shows, beside the field and before the code is sent:
   - "What your employer sees: nothing from us. We send one code to this address and never contact your employer."
   - "Seekers never see your name or work email."
   - The five points of `shared/employerRulesCopy.ts` as marks, each with one line when pressed.

   Everything else on the page stays as it is: the work-email code only, never personal email, social or password (D-030), and no new step before the code.
3. **`REFER-honest-vouch`** (Tier 1, acceptance): when a referrer accepts, they choose one of two:
   - "I know their work";
   - "Profile match: I haven't worked with them".

   The choice is stored with the acceptance and goes to the referral packet as the honest answer to the employer form's "How do you know this person?". It is never shown to other referrers and never ranks or scores anyone. It is the real answer to the policy fear, because honesty becomes the default (`docs/TRUST.md` open item 2; `docs/GROWTH_STRATEGY.md` move 7). It extends `VOUCH-evidence` and does not replace it.

**Measure (D-457).** Record field-free, consent-gated counts for:
- `/refer` policy answers (yes, unsure, no);
- work-email sign-ins started and finished from the door;
- vouch choices.

Review at 200 answers. Referring stays free, so no revenue moves.

**Never.** Name an employer. Say an employee is safe from their employer's rules. Call a policy a myth. Pressure a referrer with guilt, streaks, rankings or "requests are waiting".

## Status

- `REFER-fears-signin`: todo
- `REFER-honest-vouch`: in progress — GPT-6.1 Sol · dea9 — 2026-12-11 — branch `agent/queue/refer-honest-vouch`; acceptance, migration, tests and release unverified.
