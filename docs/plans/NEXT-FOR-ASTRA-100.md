# Build queue: 100 verified build rows

Ten groups. The honest total is 67 rows, not 100. Every row is a slice of an outcome the owner already owns, produces working code
on its own, names the files that must exist, and carries a one-line check. Every identifier below was
searched on main `ec6c8f6749` with `git grep -li` and returned nothing, and none of the 67 paths exists in that tree.

Every row names the outcome a person would notice, in the row itself. A row that cannot name one is
not in this file.

Take the highest row that is free. P0 first, then P1, then P2. Inside a tier the row that unblocks
the most others comes first. Run the row's check before you write: `MISSING` means it is still free.

Rules: work on the row's own branch, keep the row's required checks, run the row's own tests before
pushing, report the branch head. Nothing to main while the push freeze stands. Main now requires the
typecheck status check (`7eee151266`), so a landing needs that check green; a lane that cannot run
typecheck locally must say so instead of claiming it. Do not change a price,
a band or a threshold; take the value from existing config or stop and ask.

---

## Group 1 — Employer portal (login and urgent job posting)

### 1.1 `EMPLOYER-posting-draft` — P0, lane `employer-posting-draft`

Outcome: an employer fills in a job posting and is told what is wrong before it is saved, instead of
being refused after they publish.

A draft posting is validated before it can be saved: title length, location required, salary range
with minimum not above maximum, currency taken from the price-book selector rather than typed.
Files: `shared/postingDraft.ts`, `shared/postingDraft.test.ts`.

    [ -e shared/postingDraft.ts ] || echo MISSING

### 1.2 `EMPLOYER-posting-expiry` — P0, lane `employer-posting-expiry`

Outcome: a posting closes on its own date, and the employer and the seeker both see when that is.

Default 30 days, a past date refused, a window over 90 days refused, `isOpenAt(posting, now)` pure so
the list, the page and the sitemap agree.
Files: `shared/postingExpiry.ts`, `shared/postingExpiry.test.ts`.

    [ -e shared/postingExpiry.ts ] || echo MISSING

### 1.3 `EMPLOYER-urgent-posting` — P0, lane `employer-urgent-posting`

Outcome: an employer marks a role urgent and it is treated as urgent everywhere for a set window.

Default 72 hours, a past deadline or a window over 30 days refused, `isUrgentAt(posting, now)` pure.
Boundary: this contract only; another lane builds the posting path itself.
Files: `shared/urgentPosting.ts`, `shared/urgentPosting.test.ts`.

    [ -e shared/urgentPosting.ts ] || echo MISSING

### 1.4 `EMPLOYER-publish-gate` — P0, lane `employer-publish-gate`

Outcome: an employer taps Publish and either the role goes live, or they are told the one thing
missing (a draft error, an unverified company, no seat left).

The gate composes the three refusals in one place with a single plain reason for each.
Files: `shared/postingPublishGate.ts`, `shared/postingPublishGate.test.ts`.

    [ -e shared/postingPublishGate.ts ] || echo MISSING

### 1.5 `EMPLOYER-applicant-stage` — P1, lane `employer-applicant-stage`

Outcome: an employer moves an applicant from reviewing to interviewed to offered, and cannot make a
move the product does not allow.

Files: `shared/applicantStage.ts`, `shared/applicantStage.test.ts`.

    [ -e shared/applicantStage.ts ] || echo MISSING

### 1.6 `EMPLOYER-proration` — P1, lane `employer-proration`

Outcome: an employer upgrading mid-month sees the exact amount they will be charged before paying.

Proration in minor units against the existing banded catalog; a mid-cycle downgrade and a
post-renewal proration are refused.
Files: `shared/employerProration.ts`, `shared/employerProration.test.ts`.

    [ -e shared/employerProration.ts ] || echo MISSING

### 1.7 `EMPLOYER-seats` — P1, lane `employer-seats`

Outcome: an employer adds a teammate and is told, in plain words, when the plan has no seat left.

Active seats plus pending invites count against the allowance; removing a member frees a seat at once.
Files: `shared/employerSeats.ts`, `shared/employerSeats.test.ts`.

    [ -e shared/employerSeats.ts ] || echo MISSING

### 1.8 `EMPLOYER-company-check` — P1, lane `employer-company-check`

Outcome: a company that has not been verified cannot post an urgent role, and the employer sees why.

Verification states (unverified, pending, verified, refused) and what a poster may do in each.
Files: `shared/employerCompanyCheck.ts`, `shared/employerCompanyCheck.test.ts`.

    [ -e shared/employerCompanyCheck.ts ] || echo MISSING

### 1.9 `EMPLOYER-urgent-badge` — P1, lane `employer-urgent-badge`

Outcome: the employer sees how long their urgency lasts, and when it has run out.

Remaining window in plain words, an expired state, an accessible name that does not rely on colour.
Files: `client/src/components/employer/UrgentPostingBadge.tsx`, `client/src/components/employer/urgentPostingBadge.test.tsx`.

    [ -e client/src/components/employer/UrgentPostingBadge.tsx ] || echo MISSING

### 1.10 `EMPLOYER-posting-preview` — P1, lane `employer-posting-preview`

Outcome: the employer sees their posting the way a seeker will see it before it goes live.

Title, company, urgency and expiry, with honest empty states for a draft with no company or no salary.
Files: `client/src/components/employer/PostingPreviewCard.tsx`, `client/src/components/employer/postingPreviewCard.test.tsx`.

    [ -e client/src/components/employer/PostingPreviewCard.tsx ] || echo MISSING

---

## Group 2 — SkipWait admin console

### 2.1 `ADMIN-action-log` — P0, lane `admin-action-log`

Outcome: the admin activity page shows who did what, and no row in it can leak a token, an email body
or a hosted session id.

Actor, action, target kind and id, timestamp, reason code, plus the redaction rule.
Files: `shared/adminActionLog.ts`, `shared/adminActionLog.test.ts`.

    [ -e shared/adminActionLog.ts ] || echo MISSING

### 2.2 `ADMIN-decision-reasons` — P0, lane `admin-decision-reasons`

Outcome: an admin cannot refuse or approve a request without saying why, and the applicant reads that
reason in plain words.

The enumerated reasons, each with its copy key and the wording a person sees.
Files: `shared/adminDecisionReasons.ts`, `shared/adminDecisionReasons.test.ts`.

    [ -e shared/adminDecisionReasons.ts ] || echo MISSING

### 2.3 `ADMIN-queue-sort` — P0, lane `admin-queue-sort`

Outcome: two admins opening the queue see the same order, with urgent requests first.

Urgent before normal, oldest first inside a band, stable tie-break on id.
Files: `shared/adminQueueSort.ts`, `shared/adminQueueSort.test.ts`.

    [ -e shared/adminQueueSort.ts ] || echo MISSING

### 2.4 `ADMIN-queue-counts` — P1, lane `admin-queue-counts`

Outcome: the top of the console says how much is waiting, how much of it is urgent, and how old the
oldest item is.

Files: `shared/adminQueueCounts.ts`, `shared/adminQueueCounts.test.ts`.

    [ -e shared/adminQueueCounts.ts ] || echo MISSING

### 2.5 `ADMIN-queue-filters` — P1, lane `admin-queue-filters`

Outcome: an admin narrows the queue by kind, urgency and age instead of scrolling it.

Files: `client/src/components/admin/AdminQueueFilters.tsx`, `client/src/components/admin/adminQueueFilters.test.tsx`.

    [ -e client/src/components/admin/AdminQueueFilters.tsx ] || echo MISSING

### 2.6 `ADMIN-decision-dialog` — P1, lane `admin-decision-dialog`

Outcome: an admin confirming a decision sees what it does, must pick a reason, and the button names
the action rather than saying OK.

Files: `client/src/components/admin/AdminDecisionDialog.tsx`, `client/src/components/admin/adminDecisionDialog.test.tsx`.

    [ -e client/src/components/admin/AdminDecisionDialog.tsx ] || echo MISSING

### 2.7 `ADMIN-decision-receipt` — P1, lane `admin-decision-receipt`

Outcome: the applicant sees a receipt of the decision with its reason, and never an unconfirmed one.

Files: `client/src/components/admin/DecisionReceipt.tsx`, `client/src/components/admin/decisionReceipt.test.tsx`.

    [ -e client/src/components/admin/DecisionReceipt.tsx ] || echo MISSING

### 2.8 `ADMIN-audit-diff` — P1, lane `admin-audit-diff`

Outcome: the activity page shows what changed in a decision, without printing a secret value.

Before/after field diff with secret-bearing keys dropped by name.
Files: `shared/adminAuditDiff.ts`, `shared/adminAuditDiff.test.ts`.

    [ -e shared/adminAuditDiff.ts ] || echo MISSING

### 2.9 `ADMIN-csv-export` — P1, lane `admin-csv-export`

Outcome: an admin downloads the queue to review offline, and a cell that starts with `=` cannot run in
a spreadsheet.

Files: `shared/adminCsvExport.ts`, `shared/adminCsvExport.test.ts`.

    [ -e shared/adminCsvExport.ts ] || echo MISSING

### 2.10 `ADMIN-applicant-notice` — P1, lane `admin-applicant-notice`

Outcome: the person waiting on a decision is told the outcome and the reason, in the same words the
admin picked, with no internal note in it.

Files: `shared/adminDecisionNotice.ts`, `shared/adminDecisionNotice.test.ts`.

    [ -e shared/adminDecisionNotice.ts ] || echo MISSING

---

## Group 3 — Referrer rewards (badges, status, priority)

An earlier lane already built the badge itself (`agent/queue/referrer-rewards` @ `5c5331af3`:
`shared/referrerReward.ts`, `ReferrerRewardBadge.tsx`). Everything below builds on that and on the
reward grants that already exist, so nothing here re-creates the badge.

Honest count: six rows, not ten. The rest of what a referrer can see is already in the reward module
or would be a second shape for the same number, and padding the group would waste a session.

### 3.1 `REFERRER-tier` — P1, lane `referrer-tier`

Outcome: a referrer opens their home and sees which standing they have reached, not just a count.

Status tier from completed referrals, with the thresholds read from the reward config rather than
typed in this file.
Files: `shared/referrerTier.ts`, `shared/referrerTier.test.ts`.

    [ -e shared/referrerTier.ts ] || echo MISSING

### 3.2 `REFERRER-priority` — P1, lane `referrer-priority`

Outcome: a referrer whose standing is high sees that their requests are answered first, and why.

How priority is computed from the same grants, plus the one-sentence reason shown next to the request.
Files: `shared/referrerPriority.ts`, `shared/referrerPriority.test.ts`.

    [ -e shared/referrerPriority.ts ] || echo MISSING

### 3.3 `REFERRER-streak` — P1, lane `referrer-streak`

Outcome: a referrer sees a run of good weeks, and is told when the run is about to break.

Consecutive weeks with a completed referral, and the one-week warning before a break.
Files: `shared/referrerStreak.ts`, `shared/referrerStreak.test.ts`.

    [ -e shared/referrerStreak.ts ] || echo MISSING

### 3.4 `REFERRER-milestone` — P1, lane `referrer-milestone`

Outcome: a referrer sees "two more and you reach the next reward" instead of a bare total.

The next milestone, how far away it is, and the reward it unlocks, taken from config.
Files: `shared/referralMilestone.ts`, `shared/referralMilestone.test.ts`.

    [ -e shared/referralMilestone.ts ] || echo MISSING

### 3.5 `REFERRER-statement` — P1, lane `referrer-statement`

Outcome: a referrer can see what they earned this month, line by line, with dates and amounts.

A period statement built from the existing grants, no new money maths.
Files: `shared/rewardStatement.ts`, `shared/rewardStatement.test.ts`.

    [ -e shared/rewardStatement.ts ] || echo MISSING

### 3.6 `REFERRER-progress` — P1, lane `referrer-progress`

Outcome: the progress bar under the badge means something: how far into the current tier the referrer
is, and what is left.

Files: `shared/referrerProgress.ts`, `shared/referrerProgress.test.ts`, `client/src/components/referrer-home/ReferrerTierProgress.tsx`, `client/src/components/referrer-home/referrerTierProgress.test.tsx`.

    [ -e shared/referrerProgress.ts ] || echo MISSING

---

## Group 4 — PPP regional pricing (USD and INR price books)

Honest count: six rows. The catalog already carries both currencies and the price probe already
exists, so the honest work is selection, wording and display, not ten new modules.

### 4.1 `PRICING-ppp-region-book` — P1, lane `pricing-ppp`

Outcome: a visitor in India sees rupee prices and a visitor anywhere else sees dollars, without asking.

The country-to-book selector: INR for India, USD elsewhere, from an explicit country list, USD for an
unknown country rather than a guess.
Files: `shared/pppPricing.ts`, `shared/pppPricing.test.ts`.

    [ -e shared/pppPricing.ts ] || echo MISSING

### 4.2 `PRICING-ppp-notice` — P1, lane `pricing-ppp-notice`

Outcome: a visitor who gets the fallback book is told so in one plain sentence instead of wondering why
the prices look foreign.

Files: `shared/pppNotice.ts`, `shared/pppNotice.test.ts`.

    [ -e shared/pppNotice.ts ] || echo MISSING

### 4.3 `PRICING-ppp-format` — P1, lane `pricing-ppp-format`

Outcome: a rupee price reads as ₹1,299 and a dollar price as $19, never as a bare number or the wrong
symbol placement.

Symbol and grouping per currency, refusing a currency it does not know instead of printing digits.
Files: `shared/pppCurrencySymbol.ts`, `shared/pppCurrencySymbol.test.ts`.

    [ -e shared/pppCurrencySymbol.ts ] || echo MISSING

### 4.4 `PRICING-ppp-rounding` — P1, lane `pricing-ppp-rounding`

Outcome: a local price is a tidy number a person recognises, and the catalog value it came from is not
changed by the rounding.

Rounding rules in minor units with the original kept alongside.
Files: `shared/pppRounding.ts`, `shared/pppRounding.test.ts`.

    [ -e shared/pppRounding.ts ] || echo MISSING

### 4.5 `PRICING-ppp-switch` — P1, lane `pricing-ppp-switch`

Outcome: a visitor can switch to the other price book and see it, instead of being stuck with the guess.

Which book is shown, and the switch between them, as one typed state.
Files: `shared/pppSwitch.ts`, `shared/pppSwitch.test.ts`.

    [ -e shared/pppSwitch.ts ] || echo MISSING

### 4.6 `PRICING-ppp-countries` — P1, lane `pricing-ppp-countries`

Outcome: the pricing page can say honestly which countries are priced, instead of implying everywhere
is.

The supported country list and the currency each gets, as data the page reads.
Files: `shared/pppCountryList.ts`, `shared/pppCountryList.test.ts`.

    [ -e shared/pppCountryList.ts ] || echo MISSING

---

## Group 5 — Skippie (admin, seeker, seeker agents)

Built already on main: `server/skippieAdmin.ts` with `skippieAdminDeps` and `skippieAllowList`,
`server/skippieCards.ts`, `client/src/pages/AdminSkippie.tsx`, `Skippy.tsx`, `GoalAssistants.tsx`,
`GoalConnectAssistant.tsx`, `GoalSeekerAgents.tsx`. The slices below are the behaviour inside those
surfaces that is missing, not new shells.

### 5.1 `SKIPPIE-agent-roster` — P1, lane `skippie-agent-roster`

Outcome: a seeker opens their agents and sees which ones they have and what each is allowed to do,
instead of a list of names with no capability.

Files: `shared/skippieAgentRoster.ts`, `shared/skippieAgentRoster.test.ts`, `client/src/components/assistants/AgentRosterList.tsx`, `client/src/components/assistants/agentRosterList.test.tsx`.

    [ -e shared/skippieAgentRoster.ts ] || echo MISSING

### 5.2 `SKIPPIE-guardrails` — P1, lane `skippie-guardrails`

Outcome: before an agent sends, spends or books, the person sees in one line what it is about to do
and whether it needs their yes.

What an agent may do without asking, what needs a yes, and what it may never do, as one typed table.
Files: `shared/skippieGuardrails.ts`, `shared/skippieGuardrails.test.ts`.

    [ -e shared/skippieGuardrails.ts ] || echo MISSING

### 5.3 `SKIPPIE-handoff` — P1, lane `skippie-handoff`

Outcome: when an agent hands a task to a person, the seeker sees that it was handed off and to whom,
rather than a conversation that stops answering.

Files: `shared/skippieHandoff.ts`, `shared/skippieHandoff.test.ts`.

    [ -e shared/skippieHandoff.ts ] || echo MISSING

### 5.4 `SKIPPIE-usage` — P1, lane `skippie-usage`

Outcome: a seeker sees how much agent usage they have left before they run out mid-task.

Files: `shared/skippieUsage.ts`, `shared/skippieUsage.test.ts`.

    [ -e shared/skippieUsage.ts ] || echo MISSING

### 5.5 `SKIPPIE-feedback` — P1, lane `skippie-feedback`

Outcome: under an agent answer there is a "was this right?" control, and the answer is recorded
without the person's message text.

Files: `shared/skippieFeedback.ts`, `shared/skippieFeedback.test.ts`, `client/src/components/assistants/SkippieFeedback.tsx`, `client/src/components/assistants/skippieFeedback.test.tsx`.

    [ -e shared/skippieFeedback.ts ] || echo MISSING

### 5.6 `SKIPPIE-admin-queue` — P1, lane `skippie-admin-queue`

Outcome: the admin console shows the Skippie items waiting on a human, with age and kind, so nothing
sits unanswered.

Files: `shared/skippieAdminQueue.ts`, `shared/skippieAdminQueue.test.ts`.

    [ -e shared/skippieAdminQueue.ts ] || echo MISSING

---

## Group 6 — Pricing go-live, credits, gifts and the group plan

### 6.1 `PRICING-purchase-gate` — P0, lane `pricing-gate`

Outcome: a buyer sees "Buy" only when the price is actually purchasable, "coming soon" when it is not
yet, and never a dead button.

Takes the catalog entry and the availability the server already probes (`server/billingAvailability.ts`)
and answers purchasable, coming soon or unavailable, with a copy key. `unknown` never reads as
purchasable.
Files: `shared/purchaseGate.ts`, `shared/purchaseGate.test.ts`.

    [ -e shared/purchaseGate.ts ] || echo MISSING

### 6.2 `PRICING-plan-picker` — P1, lane `pricing-plan-picker`

Outcome: a buyer compares the plans with prices in their own book and picks one.

Files: `client/src/components/pricing/PlanPicker.tsx`, `client/src/components/pricing/planPicker.test.tsx`.

    [ -e client/src/components/pricing/PlanPicker.tsx ] || echo MISSING

### 6.3 `PRICING-pack-picker` — P1, lane `pricing-pack-picker`

Outcome: a buyer picks a credit pack and sees what it costs in their book before checkout.

Files: `client/src/components/pricing/PackPicker.tsx`, `client/src/components/pricing/packPicker.test.tsx`.

    [ -e client/src/components/pricing/PackPicker.tsx ] || echo MISSING

### 6.4 `CREDITS-card-conversion` — P1, lane `credits-card-conversion`

Outcome: a card payment that has been recorded turns into credits, and a payment that does not match a
pack is refused rather than guessed.

The conversion contract only: it computes and refuses, and charges nothing.
Files: `shared/cardToCredits.ts`, `shared/cardToCredits.test.ts`.

    [ -e shared/cardToCredits.ts ] || echo MISSING

### 6.5 `CREDITS-top-up` — P1, lane `credits-top-up`

Outcome: a seeker who runs low tops up mid-task instead of hitting a wall.

Pack bounds, the refusal when a top-up is already pending, and the plain reason when the balance would
still not cover the current task.
Files: `shared/creditTopUp.ts`, `shared/creditTopUp.test.ts`.

    [ -e shared/creditTopUp.ts ] || echo MISSING

### 6.6 `GIFTS-redeem` — P1, lane `gifts-redeem`

Outcome: the person who was given a subscription can redeem it, and is told plainly when the code has
expired or was already used.

Code shape, expiry and the already-redeemed refusal. `server/chargebeeGift.test.ts` and
`chargebeeGiftSafety.test.ts` already cover the purchase side, so this is the receiving side only.
Files: `shared/giftRedeem.ts`, `shared/giftRedeem.test.ts`.

    [ -e shared/giftRedeem.ts ] || echo MISSING

### 6.7 `GROUPPLAN-reviewer-signin` — P1, lane `groupplan-reviewer-signin`

Outcome: the reviewer named on a group plan signs in and sees the quote they are being asked to accept.

The reviewer's identity check against the quote, and the state before and after they accept.
`shared/groupPlanQuote.ts` already carries the quote schemas.
Files: `shared/groupPlanReviewer.ts`, `shared/groupPlanReviewer.test.ts`.

    [ -e shared/groupPlanReviewer.ts ] || echo MISSING

### 6.8 `GROUPPLAN-invite` — P1, lane `groupplan-invite`

Outcome: the buyer adds people to a group plan and sees who has accepted and who has not.

Files: `shared/groupPlanInvite.ts`, `shared/groupPlanInvite.test.ts`.

    [ -e shared/groupPlanInvite.ts ] || echo MISSING

---

## Group 7 — Notifications and digests

What exists already: `server/dmNotificationDigest.test.ts` covers the DM digest, and
`client/src/components/push/WebPushControls.tsx` already carries quiet hours for push. Neither is
re-created here.

### 7.1 `NOTIFY-preferences` — P1, lane `notify-preferences`

Outcome: a person chooses what they hear about and how, and the choice sticks, instead of turning
everything off because one thing was noisy.

Files: `shared/notificationPrefs.ts`, `shared/notificationPrefs.test.ts`.

    [ -e shared/notificationPrefs.ts ] || echo MISSING

### 7.2 `NOTIFY-center` — P1, lane `notify-center`

Outcome: someone back after a day sees what happened while they were away, in one place, instead of
piecing it together from email.

Files: `client/src/components/notifications/NotificationCenter.tsx`, `client/src/components/notifications/notificationCenter.test.tsx`.

    [ -e client/src/components/notifications/NotificationCenter.tsx ] || echo MISSING

### 7.3 `NOTIFY-digest-window` — P1, lane `notify-digest-window`

Outcome: the daily digest arrives at a sensible hour for the person's own timezone, not at 3am.

Files: `shared/digestWindow.ts`, `shared/digestWindow.test.ts`.

    [ -e shared/digestWindow.ts ] || echo MISSING

### 7.4 `NOTIFY-digest-selection` — P1, lane `notify-digest-selection`

Outcome: the digest carries what is worth reading and leaves out what is not, so it stays short enough
to read.

Files: `shared/digestSelection.ts`, `shared/digestSelection.test.ts`.

    [ -e shared/digestSelection.ts ] || echo MISSING

### 7.5 `NOTIFY-alert-threshold` — P1, lane `notify-alert-threshold`

Outcome: "tell me when a new role matches this search" means a role they would actually want, not
every near miss.

Files: `shared/alertThreshold.ts`, `shared/alertThreshold.test.ts`.

    [ -e shared/alertThreshold.ts ] || echo MISSING

### 7.6 `NOTIFY-digest-schedule` — P1, lane `notify-digest-schedule`

Outcome: a person picks daily or weekly and the schedule holds, including after a timezone change.

Files: `shared/digestSchedule.ts`, `shared/digestSchedule.test.ts`.

    [ -e shared/digestSchedule.ts ] || echo MISSING

---

## Group 8 — Seeker agents, employer billing edges, gift and group plan receiving ends

### 8.1 `AGENT-request-status` — P1, lane `agent-request-status`

Outcome: a seeker sees the state of a request an agent made for them: sent, waiting, answered, and
what it is waiting on.

Files: `shared/agentRequestStatus.ts`, `shared/agentRequestStatus.test.ts`.

    [ -e shared/agentRequestStatus.ts ] || echo MISSING

### 8.2 `AGENT-pause` — P1, lane `agent-pause`

Outcome: a seeker pauses an agent and can see that it really stopped, instead of wondering whether it
is still acting.

Files: `shared/agentPause.ts`, `shared/agentPause.test.ts`.

    [ -e shared/agentPause.ts ] || echo MISSING

### 8.3 `AGENT-consent` — P1, lane `agent-consent`

Outcome: the person can see, in one screen, what they agreed to when they connected an agent, and can
take it back.

Files: `shared/agentConsent.ts`, `shared/agentConsent.test.ts`.

    [ -e shared/agentConsent.ts ] || echo MISSING

### 8.4 `EMPLOYER-billing-history` — P1, lane `employer-billing-history`

Outcome: an employer sees what they have been charged and when, without asking support.

Files: `shared/employerBillingHistory.ts`, `shared/employerBillingHistory.test.ts`.

    [ -e shared/employerBillingHistory.ts ] || echo MISSING

### 8.5 `EMPLOYER-plan-change` — P1, lane `employer-plan-change`

Outcome: an employer changes plan and sees the effect on their next bill before confirming.

Files: `shared/employerPlanChange.ts`, `shared/employerPlanChange.test.ts`.

    [ -e shared/employerPlanChange.ts ] || echo MISSING

### 8.6 `GIFT-recipient-notice` — P1, lane `gift-recipient-notice`

Outcome: the person who was given a subscription is told it arrived, before they have to redeem
anything.

Files: `shared/giftRecipientNotice.ts`, `shared/giftRecipientNotice.test.ts`.

    [ -e shared/giftRecipientNotice.ts ] || echo MISSING

### 8.7 `GROUPPLAN-seat-change` — P1, lane `groupplan-seat-change`

Outcome: when someone joins or leaves a group plan, the buyer sees what it does to the price before
the next charge.

Files: `shared/groupPlanSeatChange.ts`, `shared/groupPlanSeatChange.test.ts`.

    [ -e shared/groupPlanSeatChange.ts ] || echo MISSING

---

## Group 9 — The universal search box and the explore surfaces

What exists already: `/api/search` answers titles, title plus city, companies and job links, and the
empty-city notice ships from an explicit API field. The slices below are the parts a person touches
around that answer.

### 9.1 `SEARCH-recent` — P1, lane `search-recent`

Outcome: the box remembers what the person searched for on this device, so a second search is one tap.

Files: `shared/searchRecent.ts`, `shared/searchRecent.test.ts`.

    [ -e shared/searchRecent.ts ] || echo MISSING

### 9.2 `SEARCH-suggestion` — P1, lane `search-suggestion`

Outcome: typing three letters offers the role or company the person means, and Enter takes the first
one, with the keyboard path working.

Files: `shared/searchSuggestion.ts`, `shared/searchSuggestion.test.ts`.

    [ -e shared/searchSuggestion.ts ] || echo MISSING

### 9.3 `SEARCH-refinement` — P1, lane `search-refinement`

Outcome: after a search, the person can narrow by city or remote without retyping the role.

Files: `shared/searchRefinement.ts`, `shared/searchRefinement.test.ts`.

    [ -e shared/searchRefinement.ts ] || echo MISSING

---

## Group 10 — Request and referral lifecycle, and the public pages

What exists already: `client/src/components/RequestStatusTimeline.tsx` shows the status timeline, so it
is not re-created here.

### 10.1 `REQUEST-follow-up` — P1, lane `request-follow-up`

Outcome: a person waiting on a request knows whether a follow-up has gone out and when the next one
will, instead of refreshing.

Files: `shared/requestFollowUp.ts`, `shared/requestFollowUp.test.ts`.

    [ -e shared/requestFollowUp.ts ] || echo MISSING

### 10.2 `REQUEST-reminder` — P1, lane `request-reminder`

Outcome: a request that has gone quiet nudges the referrer once, politely, and stops after that.

Files: `shared/requestReminder.ts`, `shared/requestReminder.test.ts`.

    [ -e shared/requestReminder.ts ] || echo MISSING

### 10.3 `PUBLIC-page-meta` — P1, lane `public-page-meta`

Outcome: every public page has a title, a description and a canonical address a search engine and a
share preview both read correctly.

Files: `shared/publicPageMeta.ts`, `shared/publicPageMeta.test.ts`.

    [ -e shared/publicPageMeta.ts ] || echo MISSING

### 10.4 `PUBLIC-language-switch` — P1, lane `public-language-switch`

Outcome: a visitor can change language on a public page and the page stays on the same content in the
new language, with the switch labelled for a screen reader.

Files: `client/src/components/public/LanguageSwitch.tsx`, `client/src/components/public/languageSwitch.test.tsx`.

    [ -e client/src/components/public/LanguageSwitch.tsx ] || echo MISSING

### 10.5 `PUBLIC-page-faq` — P1, lane `public-page-faq`

Outcome: a public page answers the three questions a person actually asks before signing up, in the
page rather than in a support link.

Files: `shared/publicPageFaq.ts`, `shared/publicPageFaq.test.ts`.

    [ -e shared/publicPageFaq.ts ] || echo MISSING

---

## Cut in the second pass, with the reason

- `ADMIN-money-format` — a formatter with no feature behind it. Money on the admin screens can format
  with what already exists; nothing a person notices is waiting on this file.
- `ADMIN-search-parse` — a query grammar for a search box that is not the first thing the console
  needs. It can come back when a named feature is the admin search.
- `ADMIN-empty-state` — a helper that only matters once the console has real traffic; the queue counts
  row covers what the top of the screen must say.
- `ADMIN-bulk-limits` — bulk decisions are not a feature anyone has asked to use yet, and a limit file
  with no bulk action is scaffolding.
- `EMPLOYER-login-audit` — the employer activity surface already exists (`client/src/components/employer/employerData.ts`
  carries employer activity), so this would be a second shape for something already shown.
