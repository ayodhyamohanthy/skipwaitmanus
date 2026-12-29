# REFER-appshell-signin-nesting pixel + Tab-order proof

Base: http://127.0.0.1:3100

Signed out on the six AppShell routes at 1280x840, 390x844 and 320x568. Each row checks: no `a[href] button` or `button a[href]` in the DOM, one visible Sign in control (`a[data-testid="goal-button"]`, no nested interactive descendant, unchanged href) and exactly one `Sign in` stop in the Tab order.

| route | viewport | a[href] button | button a[href] | visible Sign in | box | href | nested | Sign in Tab stops | pass |
|---|---|---|---|---|---|---|---|---|---|
| referrer | 1280x840 | 0 | 0 | 1 | 71.6x36 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer | 390x844 | 0 | 0 | 1 | 71.6x44 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer | 320x568 | 0 | 0 | 1 | 71.6x44 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer-home | 1280x840 | 0 | 0 | 1 | 71.6x36 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer-home | 390x844 | 0 | 0 | 1 | 71.6x44 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer-home | 320x568 | 0 | 0 | 1 | 71.6x44 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer-setup | 1280x840 | 0 | 0 | 1 | 71.6x36 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer-setup | 390x844 | 0 | 0 | 1 | 71.6x44 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer-setup | 320x568 | 0 | 0 | 1 | 71.6x44 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer-impact | 1280x840 | 0 | 0 | 1 | 71.6x36 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer-impact | 390x844 | 0 | 0 | 1 | 71.6x44 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| referrer-impact | 320x568 | 0 | 0 | 1 | 71.6x44 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| verify | 1280x840 | 0 | 0 | 1 | 71.6x36 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| verify | 390x844 | 0 | 0 | 1 | 71.6x44 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| verify | 320x568 | 0 | 0 | 1 | 71.6x44 | /refer?returnTo=%2Freferrer-setup | 0 | 1 | PASS |
| settings | 1280x840 | 0 | 0 | 1 | 71.6x36 | /sign-in | 0 | 1 | PASS |
| settings | 390x844 | 0 | 0 | 1 | 71.6x44 | /sign-in | 0 | 1 | PASS |
| settings | 320x568 | 0 | 0 | 1 | 71.6x44 | /sign-in | 0 | 1 | PASS |

## Tab order

### referrer at 1280x840

1. a "Skip to main content" -> #main-content
2. a "skipwait.me" -> /
3. a "Find" -> /explore
4. a "Referrals offered" -> /wall
5. a "Ask" -> /ask
6. a[data-testid=goal-give-referral] "Refer" -> /refer
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"
11. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
12. a[data-testid=goal-button] "Set up as a referrer" -> /refer?returnTo=%2Freferrer
13. a "Overview" -> /referrer
14. a "Request queue" -> /queue
15. a "Setup & capacity" -> /referrer?view=setup
16. a "Your private impact" -> /referrer/impact
17. a[data-testid=goal-button] "Preview incoming referral requests" -> /refer?returnTo=%2Freferrer

### referrer at 390x844

1. a "Skip to main content" -> #main-content
2. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
3. a[data-testid=goal-give-referral] "Give a referralWork email only" -> /refer
4. a[data-testid=goal-button] "Set up as a referrer" -> /refer?returnTo=%2Freferrer
5. a "Overview" -> /referrer
6. a "Request queue" -> /queue
7. a "Setup & capacity" -> /referrer?view=setup
8. a "Your private impact" -> /referrer/impact
9. a[data-testid=goal-button] "Preview incoming referral requests" -> /refer?returnTo=%2Freferrer
10. a "Find" -> /explore
11. a "My referrals" -> /requests
12. a "Alerts" -> /alerts
13. a "Inbox" -> /inbox
14. button "More"

### referrer at 320x568

1. a "Skip to main content" -> #main-content
2. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
3. a[data-testid=goal-give-referral] "Give a referralWork email only" -> /refer
4. a[data-testid=goal-button] "Set up as a referrer" -> /refer?returnTo=%2Freferrer
5. a "Overview" -> /referrer
6. a "Request queue" -> /queue
7. a "Setup & capacity" -> /referrer?view=setup
8. a "Your private impact" -> /referrer/impact
9. a[data-testid=goal-button] "Preview incoming referral requests" -> /refer?returnTo=%2Freferrer
10. a "Find" -> /explore
11. a "My referrals" -> /requests
12. a "Alerts" -> /alerts
13. a "Inbox" -> /inbox
14. button "More"

### referrer-home at 1280x840

1. a "Skip to main content" -> #main-content
2. a "skipwait.me" -> /
3. a "Find" -> /explore
4. a "Referrals offered" -> /wall
5. a "Ask" -> /ask
6. a[data-testid=goal-give-referral] "Refer" -> /refer
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"
11. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
12. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Freferrer-home
13. button[data-testid=goal-button] "Use a passkey"

### referrer-home at 390x844

1. a "Skip to main content" -> #main-content
2. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
3. a[data-testid=goal-give-referral] "Give a referralWork email only" -> /refer
4. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Freferrer-home
5. button[data-testid=goal-button] "Use a passkey"
6. a "Find" -> /explore
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"

### referrer-home at 320x568

1. a "Skip to main content" -> #main-content
2. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
3. a[data-testid=goal-give-referral] "Give a referralWork email only" -> /refer
4. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Freferrer-home
5. button[data-testid=goal-button] "Use a passkey"
6. a "Find" -> /explore
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"

### referrer-setup at 1280x840

1. a "Skip to main content" -> #main-content
2. a "skipwait.me" -> /
3. a "Find" -> /explore
4. a "Referrals offered" -> /wall
5. a "Ask" -> /ask
6. a[data-testid=goal-give-referral] "Refer" -> /refer
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"
11. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
12. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Freferrer-setup
13. button[data-testid=goal-button] "Use a passkey"

### referrer-setup at 390x844

1. a "Skip to main content" -> #main-content
2. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
3. a[data-testid=goal-give-referral] "Give a referralWork email only" -> /refer
4. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Freferrer-setup
5. button[data-testid=goal-button] "Use a passkey"
6. a "Find" -> /explore
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"

### referrer-setup at 320x568

1. a "Skip to main content" -> #main-content
2. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
3. a[data-testid=goal-give-referral] "Give a referralWork email only" -> /refer
4. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Freferrer-setup
5. button[data-testid=goal-button] "Use a passkey"
6. a "Find" -> /explore
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"

### referrer-impact at 1280x840

1. a "Skip to main content" -> #main-content
2. a "skipwait.me" -> /
3. a "Find" -> /explore
4. a "Referrals offered" -> /wall
5. a "Ask" -> /ask
6. a[data-testid=goal-give-referral] "Refer" -> /refer
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"
11. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
12. a "Overview" -> /referrer
13. a "Request queue" -> /queue
14. a "Setup & capacity" -> /referrer?view=setup
15. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Freferrer%2Fimpact
16. button[data-testid=goal-button] "Use a passkey"

### referrer-impact at 390x844

1. a "Skip to main content" -> #main-content
2. a "Back" -> /queue
3. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
4. a "Overview" -> /referrer
5. a "Request queue" -> /queue
6. a "Setup & capacity" -> /referrer?view=setup
7. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Freferrer%2Fimpact
8. button[data-testid=goal-button] "Use a passkey"
9. a "Find" -> /explore
10. a "My referrals" -> /requests
11. a "Alerts" -> /alerts
12. a "Inbox" -> /inbox
13. button "More"

### referrer-impact at 320x568

1. a "Skip to main content" -> #main-content
2. a "Back" -> /queue
3. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
4. a "Overview" -> /referrer
5. a "Request queue" -> /queue
6. a "Setup & capacity" -> /referrer?view=setup
7. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Freferrer%2Fimpact
8. button[data-testid=goal-button] "Use a passkey"
9. a "Find" -> /explore
10. a "My referrals" -> /requests
11. a "Alerts" -> /alerts
12. a "Inbox" -> /inbox
13. button "More"

### verify at 1280x840

1. a "Skip to main content" -> #main-content
2. a "skipwait.me" -> /
3. a "Find" -> /explore
4. a "Referrals offered" -> /wall
5. a "Ask" -> /ask
6. a[data-testid=goal-give-referral] "Refer" -> /refer
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"
11. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
12. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Fverify
13. button[data-testid=goal-button] "Use a passkey"

### verify at 390x844

1. a "Skip to main content" -> #main-content
2. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
3. a[data-testid=goal-give-referral] "Give a referralWork email only" -> /refer
4. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Fverify
5. button[data-testid=goal-button] "Use a passkey"
6. a "Find" -> /explore
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"

### verify at 320x568

1. a "Skip to main content" -> #main-content
2. a[data-testid=goal-button] "Sign in" -> /refer?returnTo=%2Freferrer-setup
3. a[data-testid=goal-give-referral] "Give a referralWork email only" -> /refer
4. a[data-testid=goal-button] "Sign in with work email" -> /refer?returnTo=%2Fverify
5. button[data-testid=goal-button] "Use a passkey"
6. a "Find" -> /explore
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. button "More"

### settings at 1280x840

1. a "Skip to main content" -> #main-content
2. a "skipwait.me" -> /
3. a "Find" -> /explore
4. a "Referrals offered" -> /wall
5. a "Ask" -> /ask
6. a[data-testid=goal-give-referral] "Refer" -> /refer
7. a "My referrals" -> /requests
8. a "Alerts" -> /alerts
9. a "Inbox" -> /inbox
10. a[data-testid=goal-claim-offer-button] "Claim offerBETA" -> /plans?offer=early-bird
11. button "More"
12. a[data-testid=goal-button] "Sign in" -> /sign-in
13. button "Region"
14. button "Notifications"
15. button "App"
16. button "Privacy"
17. button "Account"
18. a[data-testid=goal-button] "See plans in INR" -> /plans
19. select "Asia/Kolkata · this deviceAfrica/AbidjanAfrica/AccraAfrica/A"
20. select "Dec 24, 2026 · this device8 Oct 2026Oct 8, 20262026-10-08"
21. a "Plans" -> /plans

### settings at 390x844

1. a "Skip to main content" -> #main-content
2. a[data-testid=goal-button] "Sign in" -> /sign-in
3. a[data-testid=goal-give-referral] "Give a referralWork email only" -> /refer
4. button "Region"
5. button "Notifications"
6. button "App"
7. button "Privacy"
8. button "Account"
9. a[data-testid=goal-button] "See plans in INR" -> /plans
10. select "Asia/Kolkata · this deviceAfrica/AbidjanAfrica/AccraAfrica/A"
11. select "Dec 24, 2026 · this device8 Oct 2026Oct 8, 20262026-10-08"
12. a "Plans" -> /plans
13. a "Find" -> /explore
14. a "My referrals" -> /requests
15. a "Alerts" -> /alerts
16. a "Inbox" -> /inbox
17. button "More"

### settings at 320x568

1. a "Skip to main content" -> #main-content
2. a[data-testid=goal-button] "Sign in" -> /sign-in
3. a[data-testid=goal-give-referral] "Give a referralWork email only" -> /refer
4. button "Region"
5. button "Notifications"
6. button "App"
7. button "Privacy"
8. button "Account"
9. a[data-testid=goal-button] "See plans in INR" -> /plans
10. select "Asia/Kolkata · this deviceAfrica/AbidjanAfrica/AccraAfrica/A"
11. select "Dec 24, 2026 · this device8 Oct 2026Oct 8, 20262026-10-08"
12. a "Plans" -> /plans
13. a "Find" -> /explore
14. a "My referrals" -> /requests
15. a "Alerts" -> /alerts
16. a "Inbox" -> /inbox
17. button "More"
