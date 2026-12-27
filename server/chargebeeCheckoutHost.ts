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
// The Chargebee custom domain billing.skipwait.me (CNAME to cdu.chargebee.com)
// is provisioned on the LIVE site only: Chargebee support #814474 activated it
// for skipwait.chargebee.com, and Chargebee custom domains are per site. It
// therefore serves LIVE hosted pages and answers "The order URL is invalid" for
// a TEST-site page id (observed 2026-12-27 on a demo checkout). So the rewrite
// applies to LIVE billing only; a TEST page keeps its own
// skipwait-test.chargebee.com host, where it renders.
//
// BILLING-checkout-host-env (owner, 27 Dec 2026): which billing the runtime is
// on decides the rewrite, not the host string Chargebee happened to return. A
// host comparison is true only for as long as Chargebee answers on exactly that
// host, and if a LIVE page ever came back on another one the rewrite would stop
// and Razorpay would decline real payments silently. The caller has already
// resolved its environment (server/chargebeeEnvironment.ts), so it passes that
// in; the host is only checked structurally, for being Chargebee's at all.
import { resolveBillingEnvironment } from "./chargebeeEnvironment";

const DEFAULT_PUBLIC_HOST = "billing.skipwait.me";

/** Only Chargebee's own host is ever rewritten; anything else passes through untouched. */
const CHARGEBEE_HOST = /(^|\.)chargebee\.com$/i;

export function chargebeePublicHost(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.CHARGEBEE_PUBLIC_CHECKOUT_HOST?.trim();
  return configured || DEFAULT_PUBLIC_HOST;
}

export type CheckoutHostOptions = {
  publicHost?: string;
  /** The billing environment that opened the page. Omitted, the process's own (BILLING_ENV) is read. */
  environment?: "test" | "live";
};

/** The process's billing environment; an unreadable one is treated as LIVE, which keeps the Razorpay-safe rewrite. */
function runtimeEnvironment(): "test" | "live" {
  try {
    return resolveBillingEnvironment();
  } catch {
    return "live";
  }
}

/**
 * Point a Chargebee hosted-page URL at the public billing host. Path, query and
 * fragment are preserved, because they carry the hosted page id and the
 * pass-through content Chargebee needs to match the page to its intent. A URL
 * that is not an https Chargebee URL, or one from a TEST billing, is returned
 * unchanged: this function repairs the provider's host, it never invents or
 * redirects anything else.
 */
export function publicCheckoutUrl(raw: string, options: CheckoutHostOptions = {}): string {
  const publicHost = options.publicHost ?? chargebeePublicHost();
  const environment = options.environment ?? runtimeEnvironment();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  if (url.protocol !== "https:") return raw;
  if (!CHARGEBEE_HOST.test(url.hostname)) return raw;
  // The custom domain is provisioned on the LIVE site alone. A TEST-site page id is unknown there and answers
  // "The order URL is invalid", so only LIVE pages move onto it; every other Chargebee host keeps the host
  // Chargebee gave it. Which billing this is comes from the runtime, never from the hostname above.
  if (environment !== "live") return raw;
  if (url.hostname.toLowerCase() === publicHost.toLowerCase()) return raw;
  url.hostname = publicHost;
  url.port = "";
  return url.toString();
}
