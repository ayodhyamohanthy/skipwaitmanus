// BILLING-checkout-host: Chargebee hosted pages must open on our own billing
// host, never on the raw <site>.chargebee.com origin.
//
// Razorpay declines every payment whose originating website domain is not
// registered with it. It has refused skipwait.chargebee.com since October 2026
// and repeated the refusal on 2026-12-09 (risk-notification@razorpay.com,
// "attempts from unregistered website ... skipwait.chargebee.com"). Chargebee's
// own API returns hosted-page URLs on the site domain, so the browser used to
// land on an origin the gateway rejects no matter what the site registers.
//
// The Chargebee custom domain billing.skipwait.me (CNAME to cdu.chargebee.com,
// accepted 2026-10-21) serves the identical hosted page: the same page id
// answers 200 with the same document on both hosts. Rewriting the host here,
// once, for every hosted-page URL the app hands to a browser, makes the origin
// the customer's browser hits the one Razorpay can approve.
const DEFAULT_PUBLIC_HOST = "billing.skipwait.me";

/** Only Chargebee's own host is ever rewritten; anything else passes through untouched. */
const CHARGEBEE_HOST = /(^|\.)chargebee\.com$/i;

export function chargebeePublicHost(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.CHARGEBEE_PUBLIC_CHECKOUT_HOST?.trim();
  return configured || DEFAULT_PUBLIC_HOST;
}

/**
 * Point a Chargebee hosted-page URL at the public billing host. Path, query and
 * fragment are preserved, because they carry the hosted page id and the
 * pass-through content Chargebee needs to match the page to its intent. A URL
 * that is not an https Chargebee URL is returned unchanged: this function
 * repairs the provider's host, it never invents or redirects anything else.
 */
export function publicCheckoutUrl(raw: string, publicHost: string = chargebeePublicHost()): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  if (url.protocol !== "https:") return raw;
  if (!CHARGEBEE_HOST.test(url.hostname)) return raw;
  if (url.hostname.toLowerCase() === publicHost.toLowerCase()) return raw;
  url.hostname = publicHost;
  url.port = "";
  return url.toString();
}
