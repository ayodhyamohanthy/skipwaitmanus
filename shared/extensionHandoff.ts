import ipaddr from "ipaddr.js";
import { z } from "zod";
import { normalizeTargetRoleUrl } from "./referralUrl";

export const EXTENSION_JOB_URL_ERROR = "We couldn't use that job link. Paste the public HTTPS job posting instead.";
const LOCAL_HOST = /(?:^|\.)(?:localhost|local|internal|invalid|test|example|onion|lan|home|arpa)$/;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;

function publicHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "skipwait.me" || host.endsWith(".skipwait.me") || LOCAL_HOST.test(host)) return false;
  const address = host.replace(/^\[|\]$/g, "");
  // Reuse the preview service's address classification, including IPv4-mapped IPv6.
  if (ipaddr.isValid(address)) return ipaddr.process(address).range() === "unicast";
  return host.length <= 253 && DOMAIN.test(host);
}

function normalizedJobUrl(value: string): string | null {
  if (!/^https:\/\//i.test(value) || /[\u0000-\u0020\u007f\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !publicHost(url.hostname)) return null;
    url.username = "";
    url.password = "";
    const normalized = normalizeTargetRoleUrl(url.toString());
    const emitted = new URL(normalized);
    return normalized.length <= 2048 && emitted.protocol === "https:" && publicHost(emitted.hostname)
      ? normalized : null;
  } catch {
    return null;
  }
}

/** Syntax admission only. The existing preview still owns DNS, redirects and employer proof. */
export const extensionJobUrlSchema = z.string().max(2048).trim().transform((value, ctx) => {
  const normalized = normalizedJobUrl(value);
  if (normalized !== null) return normalized;
  ctx.addIssue({ code: "custom", message: EXTENSION_JOB_URL_ERROR });
  return z.NEVER;
});

/** Never persist or preview credentials; duplicate parameters are ambiguous, not first-wins. */
export function readExtensionJobUrl(search: string): string | null {
  const values = new URLSearchParams(search).getAll("jobUrl");
  if (values.length !== 1) return null;
  const parsed = extensionJobUrlSchema.safeParse(values[0]);
  return parsed.success ? parsed.data : null;
}
