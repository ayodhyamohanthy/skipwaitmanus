# PRIVACY-self-serve-account-deletion: the store gap and what closes it

Status: gap statement and requirements only. Not built. Registered for the P0 lane, not
for the wrapper work that found it.

## The gap, in one paragraph

Both stores require a person to be able to start deleting their own account from inside the
app, and both check that a web path exists. Today the product offers a **review request**,
not deletion: `/settings` > Delete account says "Ask for your account to be deleted. We
review deletion requests rather than silently removing records that may need payment
reconciliation or security handling", and its own confirmation says "This creates a review
request. It does not immediately delete your account, resume, payments, or security
records." Play accepts a request path plus a web link. Apple's 5.1.1(v) expects the app to
let the person initiate deletion themselves, so the same path is an iOS rejection risk. The
gap is the same for the website; the stores are what make it expensive.

## What a self-serve path needs

1. **A real confirmation step**, not a request form: the person states they want the account
   deleted, sees exactly what will be deleted, and confirms. A typed confirmation (their
   email or the word DELETE) is the cheap guard against a mis-tap.
2. **What is deleted, named in the confirmation:** the account and sign-in identities, the
   profile and resume, referral requests and their messages, saved jobs and searches, push
   subscriptions, and any employer account the same person holds.
3. **What is kept, and for how long, named in the same place:** records that a legal or
   payment obligation requires (invoices and payment records for the statutory period,
   fraud and abuse evidence, an open dispute), with the retention period and the reason.
   Anything kept must be unlinked from the person where the law allows it.
4. **A grace period that is stated, not implied:** either immediate deletion, or a short
   window in which the account can be restored by signing in. Say which, in the copy.
5. **The web link the store checks:** a public page at a stable URL (today
   `https://skipwait.me/settings` is behind sign-in, which a store reviewer cannot reach).
   Play's data-deletion requirement wants a link a reviewer can open; the honest shape is a
   short public page that explains the in-app path and offers the request form for people
   who cannot sign in.
6. **Proof it happened:** the person gets a confirmation, and the deleted state is real
   server-side, not a UI flag. The existing erasure chain (`PRIVACY-erasure-recovery-*`)
   already does the server-side work; this row is the person-facing door onto it.

## Why it is not the wrapper's job

The wrapper only opens skipwait.me. Nothing about a TWA changes the deletion path, and
building a second deletion flow inside the wrapper would create two truths. The fix belongs
where the account lives.

## What the stores actually check, so the acceptance is written down

- **Play:** a way to request account deletion from inside the app, plus a web link, named
  in the Data safety declaration. A request-with-review satisfies this today if the copy
  says so and the link exists.
- **Apple:** 5.1.1(v) requires apps that support account creation to let the user initiate
  deletion in the app. A review queue the user cannot complete is the rejection risk. This
  only matters if an iOS build ever exists, which Guideline 4.2 already makes unlikely for
  a wrapper.
