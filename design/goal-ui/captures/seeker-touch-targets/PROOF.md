# SEEKER-touch-targets pixel proof

Base: http://127.0.0.1:61544 (local production build with synthetic API fixtures)

Phone viewports enforce the 44x44 rule (box or .g-hit pseudo-element); 1280x900 checks the desktop layout is unchanged.

| route | viewport | phone rule | targets | failures | overflow |
|---|---|---|---|---|---|
| explore | 320x568 | 44x44 | 2 | 0 | 0 |
| explore | 390x844 | 44x44 | 2 | 0 | 0 |
| explore | 1280x900 | desktop unchanged | 2 | n/a | 0 |
| jobs | 320x568 | 44x44 | 1 | 0 | 0 |
| jobs | 390x844 | 44x44 | 1 | 0 | 0 |
| jobs | 1280x900 | desktop unchanged | 1 | n/a | 0 |
| home | 320x568 | 44x44 | 1 | 0 | 0 |
| home | 390x844 | 44x44 | 1 | 0 | 0 |
| home | 1280x900 | desktop unchanged | 1 | n/a | 0 |
| pricing | 320x568 | 44x44 | 2 | 0 | 0 |
| pricing | 390x844 | 44x44 | 2 | 0 | 0 |
| pricing | 1280x900 | desktop unchanged | 2 | n/a | 0 |
| sign-in | 320x568 | 44x44 | 2 | 0 | 0 |
| sign-in | 390x844 | 44x44 | 2 | 0 | 0 |
| sign-in | 1280x900 | desktop unchanged | 2 | n/a | 0 |

## Targets

### explore at 320x568

- PASS a "A few people are asking for a referral at Sigmoid." box 282x44 + g-hit -> 282x44 (/explore/sigmoid)
- PASS a "Request a referral with a job link from its careers site." box 271.6x36 + g-hit -> 271.6x44 (/ask)

### explore at 390x844

- PASS a "A few people are asking for a referral at Sigmoid." box 350.2x20 + g-hit -> 350.2x44 (/explore/sigmoid)
- PASS a "Request a referral with a job link from its careers site." box 357.6x36 + g-hit -> 357.6x44 (/ask)

### explore at 1280x900

- desktop a "A few people are asking for a referral at Sigmoid." box 350.2x20 + g-hit -> 350.2x44 (/explore/sigmoid)
- desktop a "Request a referral with a job link from its careers site." box 321.4x16 + g-hit -> 321.4x44 (/ask)

### jobs at 320x568

- PASS a "Roles" box 33.5x44 + g-hit -> 44x44 (/jobs)

### jobs at 390x844

- PASS a "Roles" box 33.5x44 + g-hit -> 44x44 (/jobs)

### jobs at 1280x900

- desktop a "Roles" box 33.9x20 -> 33.9x20 (/jobs)

### home at 320x568

- PASS a "Privacy" box 40x15 + g-hit -> 44x44 (/privacy)

### home at 390x844

- PASS a "Privacy" box 40x15 + g-hit -> 44x44 (/privacy)

### home at 1280x900

- desktop a "Privacy" box 53.4x20 + g-hit -> 53.4x44 (/privacy)

### pricing at 320x568

- PASS a "Shipping & delivery" box 117x16 + g-hit -> 117x44 (/shipping)
- PASS a "Hire on skipwait.me" box 118x16 + g-hit -> 118x44 (/employer)

### pricing at 390x844

- PASS a "Shipping & delivery" box 349.6x36 + g-hit -> 349.6x44 (/shipping)
- PASS a "Hire on skipwait.me" box 118x16 + g-hit -> 118x44 (/employer)

### pricing at 1280x900

- desktop a "Shipping & delivery" box 117x16 + g-hit -> 117x44 (/shipping)
- desktop a "Hire on skipwait.me" box 118x16 + g-hit -> 118x44 (/employer)

### sign-in at 320x568

- PASS a "Terms" box 36.1x15 + g-hit -> 44x44 (/terms)
- PASS a "Privacy Policy" box 79.8x15 + g-hit -> 79.8x44 (/privacy)

### sign-in at 390x844

- PASS a "Terms" box 36.1x15 + g-hit -> 44x44 (/terms)
- PASS a "Privacy Policy" box 79.8x15 + g-hit -> 79.8x44 (/privacy)

### sign-in at 1280x900

- desktop a "Terms" box 38.5x16 + g-hit -> 44x44 (/terms)
- desktop a "Privacy Policy" box 413.5x36 + g-hit -> 413.5x44 (/privacy)
