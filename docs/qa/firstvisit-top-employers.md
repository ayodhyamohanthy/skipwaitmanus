# FIRSTVISIT-directory-top-employers: top-employer search check

What a signed-out seeker gets today when they search one of 50 most-searched employers (India and global), from
`NODE_USE_ENV_PROXY=1 node scripts/firstvisit-directory-check.mjs` against live `https://skipwait.me`. The script
only reads the public search; the official domains are its check list, never stored data.

Before (Dec 9 2026, packet §0 and D-500): the directory held 39 companies; Amazon answered `amazon.it`, Meta
`meta.org`, Deloitte "Deloitte Deutschland"; Google, Microsoft, Amazon, Flipkart, Swiggy, Zomato, Razorpay and
Deloitte had no directory entry and no jobs.

After (Dec 11 2026, directory 81 companies):

Top-employer search check, https://skipwait.me, 2026-12-11T03:02:16Z: 43 of 50 answer with the right company.
Verdicts: discovered-official 31, discovered-other-name 1, discovered-wrong 3, listed 12, missing 2, unknown 1.

| Employer | Region | Official domain | Verdict | Found | Open jobs |
|---|---|---|---|---|---|
| Google | global | google.com | discovered-official | google.com |  |
| Amazon | global | amazon.com | discovered-wrong | amazon.it |  |
| Microsoft | global | microsoft.com | discovered-official | microsoft.com |  |
| Apple | global | apple.com | discovered-official | apple.com (Apple Inc.) |  |
| Meta | global | meta.com | discovered-wrong | meta.org |  |
| Nvidia | global | nvidia.com | discovered-official | nvidia.com |  |
| Netflix | global | netflix.com | discovered-wrong | netflix.net (Netflix, Inc.) |  |
| Tesla | global | tesla.com | discovered-official | tesla.com |  |
| IBM | global | ibm.com | listed | ibm.com (ibm) | 0 |
| Oracle | global | oracle.com | discovered-official | oracle.com (Oracle Corporation) |  |
| Salesforce | global | salesforce.com | discovered-official | salesforce.com |  |
| Adobe | global | adobe.com | discovered-official | adobe.com |  |
| Intel | global | intel.com | discovered-official | intel.com |  |
| Cisco | global | cisco.com | discovered-official | cisco.com |  |
| Deloitte | global | deloitte.com | discovered-other-name | www2.deloitte.com (Deloitte Deutschland) |  |
| Accenture | global | accenture.com | listed | accenture.com (accenture) | 0 |
| JPMorgan Chase | global | jpmorganchase.com | discovered-official | jpmorganchase.com |  |
| Goldman Sachs | global | goldmansachs.com | discovered-official | goldmansachs.com |  |
| Uber | global | uber.com | discovered-official | uber.com |  |
| Airbnb | global | airbnb.com | listed | airbnb.com (airbnb-com-53193994ec9a9c6b) | 179 |
| Stripe | global | stripe.com | listed | stripe.com (stripe) | 726 |
| OpenAI | global | openai.com | listed | openai.com (openai) | 901 |
| Spotify | global | spotify.com | listed | spotify.com (spotify-com-0fa3d40aff36fa2b) | 0 |
| PayPal | global | paypal.com | missing |  |  |
| Samsung | global | samsung.com | discovered-official | samsung.com (Samsung Electronics) |  |
| EY | global | ey.com | discovered-official | ey.com (Ernst & Young) |  |
| PwC | global | pwc.com | discovered-official | pwc.com (PricewaterhouseCoopers) |  |
| KPMG | global | kpmg.com | listed | kpmg.com (kpmg) | 0 |
| McKinsey | global | mckinsey.com | discovered-official | mckinsey.com (McKinsey & Company) |  |
| Capgemini | global | capgemini.com | unknown |  |  |
| TCS | india | tcs.com | listed | tcs.com (tcs) | 0 |
| Infosys | india | infosys.com | listed | infosys.com (infosys) | 0 |
| Wipro | india | wipro.com | listed | wipro.com (wipro) | 0 |
| HCLTech | india | hcltech.com | discovered-official | hcltech.com (HCL Technologies) |  |
| Tech Mahindra | india | techmahindra.com | discovered-official | techmahindra.com (Tech Mahindra India) |  |
| Cognizant | india | cognizant.com | listed | cognizant.com (cognizant) | 0 |
| Flipkart | india | flipkart.com | discovered-official | flipkart.com |  |
| Swiggy | india | swiggy.com | discovered-official | swiggy.com |  |
| Zomato | india | zomato.com | discovered-official | zomato.com |  |
| Razorpay | india | razorpay.com | discovered-official | razorpay.com |  |
| Paytm | india | paytm.com | listed | paytm.com (paytm-com-f1dd711127484e34) | 0 |
| PhonePe | india | phonepe.com | discovered-official | phonepe.com |  |
| Zoho | india | zoho.com | discovered-official | zoho.com (Zoho Corporation) |  |
| Freshworks | india | freshworks.com | discovered-official | freshworks.com |  |
| Meesho | india | meesho.com | discovered-official | meesho.com |  |
| CRED | india | cred.club | discovered-official | cred.club |  |
| HDFC Bank | india | hdfcbank.com | discovered-official | hdfc.bank.in (HDFC Bank‬) |  |
| ICICI Bank | india | icicibank.com | discovered-official | icicibank.com |  |
| Reliance Industries | india | ril.com | discovered-official | ril.com (Reliance Industries Limited) |  |
| Ola | india | olacabs.com | missing |  |  |

Reading it:
- **Right (43):** 12 listed with a company page and the request; 31 found worldwide at their official domain, with
  the waiting request (D-363) and, once `SEARCH-careers-site-release` lands, the careers link (D-496).
- **Wrong company (4), handed to `FIRSTVISIT-discovery-ranking`:** Amazon → `amazon.it`, Meta → `meta.org`, Netflix →
  `netflix.net`, Deloitte → "Deloitte Deutschland" (`www2.deloitte.com`).
- **Not found (2), same row:** PayPal and Ola; the worldwide lookup returns nothing for either.
- **Unknown (1):** Capgemini, one failed request in this run; it is listed (an earlier run read `capgemini.com`).
- **Listed with no open jobs:** IBM, Accenture, KPMG, Capgemini, TCS, Infosys, Wipro, Cognizant. Their careers sites run
  on systems SkipWait does not read (Workday stays the owner's question, D-503 (4)); they keep the request.
- The curated seed itself is `JOBS-index-seed-global` (#2490): the jobs-index sweep admits each seed employer whose own
  Greenhouse, Ashby or Lever board passes the D-424 (3) proof, at its daily cap. Rerun the script to measure the after
  state as the sweep works through the seed.
