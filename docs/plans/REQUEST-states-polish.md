# REQUEST-states-polish

**Status:** in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-25 — branch agent/queue/request-states-polish · **Lane:** request-states-polish · **Branch:** agent/queue/request-states-polish

## Problem

Two findings from the `D-048-K-kit-request-states` verification (GPT-6.3 Astra (Xingchi 1) · 70cf,
23 Dec 2026):

- At 320px the slow reassurance ("This is taking longer than expected…") sits under the sticky
  bottom bar at scrollY 0.
- A 503 response duplicates the error title.

## Acceptance

- At 320px the slow reassurance is visible above the bottom bar at scrollY 0 (or the layout keeps it
  clear of the bar).
- A 503 response shows the error title once.
- Red-first tests pin both; no copy, route, price, money or sign-in behaviour changes.
