# ASK-touch-targets pixel proof

Base: http://127.0.0.1:3100

Phone viewports enforce the 44x44 rule (box or .g-hit pseudo-element); 1280x900 checks the desktop layout is unchanged.

| route | viewport | phone rule | targets | failures | overflow |
|---|---|---|---|---|---|
| ask | 320x568 | 44x44 | 2 | 0 | 0 |
| ask | 390x844 | 44x44 | 2 | 0 | 0 |
| ask | 1280x900 | desktop unchanged | 2 | n/a | 0 |

## Targets

### ask at 320x568

- PASS a "Add a piece of work" box 221.8x36 + g-hit -> 221.8x44
- PASS button "Sign in" box 42.4x44 + g-hit -> 44x44

### ask at 390x844

- PASS a "Add a piece of work" box 121.3x16 + g-hit -> 121.3x44
- PASS button "Sign in" box 42.4x44 + g-hit -> 44x44

### ask at 1280x900

- desktop a "Add a piece of work" box 121.3x16 + g-hit -> 121.3x44
- desktop button "Sign in" box 42.4x44 + g-hit -> 44x44
