# Employer billing retirement comparison — December 2, 2026

Baseline: main `7dda4172cb507a0a88f2511e06c8fadad22c9b77`. Candidate: PR #1670 with that main integrated, the existing unconditional goal wrapper, and the obsolete billing ratchet allowance removed. The goal page and billing data module are byte-identical to the baseline.

A clean Chromium context captures each state at 1280×900 and 390×900 with reduced motion and an English locale. All API responses are intercepted locally, external requests are aborted, and no payment provider is called. The existing signup-language POST is fulfilled locally. Every other mutation fails the check. No real account, payment, or email is used.

`results.json` records eight baseline/candidate pairs: empty ledger, growth pack selected, failed billing read, and signed out. Every decoded image pair is identical (zero changed bytes), with no horizontal overflow or page error. Sixteen PNGs sit beside this record. The 390 and 1280 empty-state captures were visually inspected: the heading, balance, empty ledger, pack options and one commit remain readable and unchanged.

The first harness run stopped because it classified the already-existing signup-language capture as a forbidden write. Its request had been intercepted; nothing reached a server. The harness was corrected to fulfill that single existing endpoint locally, and all eight pairs then passed. No product source changed in response.

This is synthetic local parity evidence. Canonical post-retirement signed-in QA and exact-release checks remain separate acceptance requirements.
