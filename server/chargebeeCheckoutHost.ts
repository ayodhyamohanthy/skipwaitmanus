// BILLING-checkout-host: a LIVE hosted page must open on our own billing host,
// never on the raw <site>.chargebee.com origin.
//
// Razorpay declines every payment whose originating website domain is not
// registered with it. It has refused skipwait.chargebee.com since October 2026
// and repeated the refusal on 2026-12-09 (risk-notification@razorpay.com,
// "attempts from unregistered website ... skipwait.chargebee.com"). Chargebee's
// own API returns hosted-page URLs on the site domain, so the browser used to
// land on an origin the gateway rejects no matter what the site registers.
//
// The Chargebee custom domain billing.skipwait.me (CNAME to cdu.chargebee.com,
// accepted 2026-10-21) serves the LIVE site's hosted pages, so rewriting the
// host here, once, for every hosted-page URL the app hands to a browser, makes
// the origin the customer's browser hits the one Razorpay can approve.
//
// The decision is the runtime's, not the URL's. billing.skipwait.me fronts the
// LIVE site only, so a TEST hosted page rewritten onto it is a page id that does
// not exist there: the demo checkout opened a billing.skipwait.me URL that could
// never render. A test runtime therefore keeps the URL Chargebee gave it, and a
// live runtime rewrites every Chargebee host it is handed, whichever site name
// Chargebee chose to return - that guard is what keeps a live checkout working
// if the provider ever answers on a host we did not predict.
const DEFAULT_PUBLIC_HOST = "billing.skipwait.me";

/** Only Chargebee's own host is ever rewritten; anything else passes through untouched. */
const CHARGEBEE_HOST = /(^|\.)chargebee\.com$/i;

export function chargebeePublicHost(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.CHARGEBEE_PUBLIC_CHECKOUT_HOST?.trim();
  return configured || DEFAULT_PUBLIC_HOST;
}

/**
 * True when this process runs the LIVE billing site. Read from BILLING_ENV, the
 * one selector the rest of billing uses (server/chargebeeEnvironment.ts), and
 * resolved without throwing: an unset or unreadable value means "not live", so
 * a money path degrades to the provider's own host instead of failing closed on
 * a page the buyer could still complete. Production refuses to boot without
 * BILLING_ENV, so this only ever decides test against live.
 */
export function isLiveBillingRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BILLING_ENV?.trim().toLowerCase() === "live";
}

/**
 * The TEST site's name (CHARGEBEE_SITE), so its own pages can be recognised and left alone.
 *
 * A live process and a live page are not the same thing: the demo checkout creates its hosted page
 * with the TEST credentials while the process runs live, and rewriting that page onto the LIVE
 * billing host is a page id the LIVE site does not have - Chargebee answers 400 "The order URL is
 * invalid". Proved on live f1afc4025: page TYwNqsKSZn50m39JnMtBGS36whMcu2YNe answered 200 on
 * skipwait-test.chargebee.com and 400 on billing.skipwait.me, which is where the browser was sent.
 */
export function testChargebeeSite(env: NodeJS.ProcessEnv = process.env): string {
  return (env.CHARGEBEE_SITE ?? "").trim().toLowerCase();
}

/** True when this URL is a page on the TEST site, which the LIVE billing host cannot serve. */
function isTestSitePage(hostname: string, testSite: string): boolean {
  return testSite !== "" && hostname.toLowerCase() === `${testSite}.chargebee.com`;
}

/**
 * Point a LIVE Chargebee hosted-page URL at the public billing host. Path, query
 * and fragment are preserved, because they carry the hosted page id and the
 * pass-through content Chargebee needs to match the page to its intent. A URL
 * that is not an https Chargebee URL is returned unchanged, and a test runtime's
 * URL is returned unchanged: this function repairs the live origin, it never
 * invents or redirects anything else.
 */
export function publicCheckoutUrl(
  raw: string,
  publicHost: string = chargebeePublicHost(),
  live: boolean = isLiveBillingRuntime(),
  testSite: string = testChargebeeSite(),
): string {
  if (!live) return raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  if (url.protocol !== "https:") return raw;
  if (!CHARGEBEE_HOST.test(url.hostname)) return raw;
  // A live runtime can be holding a TEST page - the demo checkout does exactly that - and the LIVE
  // billing host has no such page id. Leave the TEST site's own pages where Chargebee put them.
  if (isTestSitePage(url.hostname, testSite)) return raw;
  if (url.hostname.toLowerCase() === publicHost.toLowerCase()) return raw;
  url.hostname = publicHost;
  url.port = "";
  return url.toString();
}
