// Admission for a job link the browser sends us. The website reads and tidies
// a link before it asks (webapp/src/lib/jobLink/readJobLink.ts); this is the
// server's own check, because a request can come from anywhere.
//
// It mirrors what the live request form accepts for a handed-over link: a
// public https address, no credentials, at most JOB_LINK_MAX characters.
import { JOB_LINK_MAX } from "../types";

const LOCAL_HOST = /(?:^|\.)(?:localhost|local|internal|invalid|test|example|onion|lan|home|arpa)$/;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;
// Whitespace, control characters and backslashes never belong in a pasted web address.
const UNSAFE_CHARACTERS = /[\u0000-\u0020\u007f\\]/;

function isPublicHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "skipwait.me" || host.endsWith(".skipwait.me")) return false;
  if (LOCAL_HOST.test(host)) return false;
  // A name with a letters-only ending; this also turns away every IP literal.
  return host.length <= 253 && DOMAIN.test(host);
}

/** The link in the form we forward, or null when it is not a public https job link. */
export function admitJobUrl(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > JOB_LINK_MAX) return null;
  if (!/^https:\/\//i.test(trimmed) || UNSAFE_CHARACTERS.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || !isPublicHost(url.hostname)) return null;
    url.username = "";
    url.password = "";
    url.hash = "";
    const admitted = url.toString();
    return admitted.length <= JOB_LINK_MAX ? admitted : null;
  } catch {
    return null;
  }
}

/** True when `host` is `domain` or one of its subdomains. */
export function hostBelongsTo(host: string, domain: string): boolean {
  const h = host.trim().toLowerCase().replace(/^www\./, "");
  const d = domain.trim().toLowerCase().replace(/^www\./, "");
  return d.length > 0 && (h === d || h.endsWith(`.${d}`));
}
