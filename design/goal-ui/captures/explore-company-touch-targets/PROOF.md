# EXPLORE-company-touch-targets pixel proof

Base: http://127.0.0.1:63024 (local production build with synthetic API fixtures)

Phone viewports enforce the 44x44 rule; 1280x900 checks the desktop layout is unchanged.

| route | viewport | phone rule | targets | failures | overflow |
|---|---|---|---|---|---|
| explore-wipro | 320x568 | 44x44 | 2 | 0 | 0 |
| explore-wipro | 390x844 | 44x44 | 2 | 0 | 0 |
| explore-wipro | 1280x900 | desktop unchanged | 2 | n/a | 0 |
| explore-demand-list | 320x568 | 44x44 | 1 | 0 | 0 |
| explore-demand-list | 390x844 | 44x44 | 1 | 0 | 0 |
| explore-demand-list | 1280x900 | desktop unchanged | 1 | n/a | 0 |

## Targets

### explore-wipro at 320x568

- PASS a "Company dashboard" box 128.5x44 -> 128.5x44 (/company/claim)
- PASS a "Work at Wipro? Verify your work email" box 234.9x44 -> 234.9x44 (/refer)

### explore-wipro at 390x844

- PASS a "Company dashboard" box 128.5x44 -> 128.5x44 (/company/claim)
- PASS a "Work at Wipro? Verify your work email" box 234.9x44 -> 234.9x44 (/refer)

### explore-wipro at 1280x900

- desktop a "Company dashboard" box 128.5x16 -> 128.5x16 (/company/claim)
- desktop a "Work at Wipro? Verify your work email" box 234.9x20 -> 234.9x20 (/refer)

### explore-demand-list at 320x568

- PASS a "Verify your work email to help people asking there." box 288x44 -> 288x44 (/refer)

### explore-demand-list at 390x844

- PASS a "Verify your work email to help people asking there." box 308.1x44 -> 308.1x44 (/refer)

### explore-demand-list at 1280x900

- desktop a "Verify your work email to help people asking there." box 308.1x16 -> 308.1x16 (/refer)
