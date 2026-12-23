# REFER-workspace-nav-touch-targets pixel proof

Base: http://127.0.0.1:3101

Phone viewports enforce the 44x44 rule (box or .g-hit pseudo-element); 1280x900 checks the desktop layout is unchanged.

| route | viewport | phone rule | targets | failures | overflow |
|---|---|---|---|---|---|
| referrer | 320x568 | 44x44 | 4 | 0 | 0 |
| referrer | 390x844 | 44x44 | 4 | 0 | 0 |
| referrer | 1280x900 | desktop unchanged | 4 | n/a | 0 |
| referrer-impact | 320x568 | 44x44 | 3 | 0 | 0 |
| referrer-impact | 390x844 | 44x44 | 3 | 0 | 0 |
| referrer-impact | 1280x900 | desktop unchanged | 3 | n/a | 0 |
| referrer-setup | 320x568 | 44x44 | 4 | 0 | 0 |
| referrer-setup | 390x844 | 44x44 | 4 | 0 | 0 |
| referrer-setup | 1280x900 | desktop unchanged | 4 | n/a | 0 |

## Targets

### referrer at 320x568

- PASS a "Overview" box 89.1x36 + g-hit -> 89.1x44
- PASS a "Request queue" box 126.7x36 + g-hit -> 126.7x44
- PASS a "Setup & capacity" box 140.1x36 + g-hit -> 140.1x44
- PASS a "Your private impact" box 137.8x20 + g-hit -> 137.8x44

### referrer at 390x844

- PASS a "Overview" box 89.1x36 + g-hit -> 89.1x44
- PASS a "Request queue" box 126.7x36 + g-hit -> 126.7x44
- PASS a "Setup & capacity" box 140.1x36 + g-hit -> 140.1x44
- PASS a "Your private impact" box 137.8x20 + g-hit -> 137.8x44

### referrer at 1280x900

- desktop a "Overview" box 89.1x36 + g-hit -> 89.1x44
- desktop a "Request queue" box 126.7x36 + g-hit -> 126.7x44
- desktop a "Setup & capacity" box 140.1x36 + g-hit -> 140.1x44
- desktop a "Your private impact" box 137.8x20 + g-hit -> 137.8x44

### referrer-impact at 320x568

- PASS a "Overview" box 89.1x36 + g-hit -> 89.1x44
- PASS a "Request queue" box 126.7x36 + g-hit -> 126.7x44
- PASS a "Setup & capacity" box 140.1x36 + g-hit -> 140.1x44

### referrer-impact at 390x844

- PASS a "Overview" box 89.1x36 + g-hit -> 89.1x44
- PASS a "Request queue" box 126.7x36 + g-hit -> 126.7x44
- PASS a "Setup & capacity" box 140.1x36 + g-hit -> 140.1x44

### referrer-impact at 1280x900

- desktop a "Overview" box 89.1x36 + g-hit -> 89.1x44
- desktop a "Request queue" box 126.7x36 + g-hit -> 126.7x44
- desktop a "Setup & capacity" box 140.1x36 + g-hit -> 140.1x44

### referrer-setup at 320x568

- PASS a "Overview" box 89.1x36 + g-hit -> 89.1x44
- PASS a "Request queue" box 126.7x36 + g-hit -> 126.7x44
- PASS a "Setup & capacity" box 140.1x36 + g-hit -> 140.1x44
- PASS a "Your private impact" box 137.8x20 + g-hit -> 137.8x44

### referrer-setup at 390x844

- PASS a "Overview" box 89.1x36 + g-hit -> 89.1x44
- PASS a "Request queue" box 126.7x36 + g-hit -> 126.7x44
- PASS a "Setup & capacity" box 140.1x36 + g-hit -> 140.1x44
- PASS a "Your private impact" box 137.8x20 + g-hit -> 137.8x44

### referrer-setup at 1280x900

- desktop a "Overview" box 89.1x36 + g-hit -> 89.1x44
- desktop a "Request queue" box 126.7x36 + g-hit -> 126.7x44
- desktop a "Setup & capacity" box 140.1x36 + g-hit -> 140.1x44
- desktop a "Your private impact" box 137.8x20 + g-hit -> 137.8x44
