import { useEffect, useState } from "react";
import type { FastTrackAskFields } from "@/lib/fastTrackHandoff";

/**
 * PINNED-fast-link (owner, 23 Dec 2026): the company a personal link is pinned to,
 * read from the link itself. A link is only ever answered by the referrer who owns
 * it, so the ask screen has to know that company before it can tell a person that
 * the job they pasted is somewhere else. Unknown stays null; nothing is guessed.
 */
const cache = new Map<string, string | null>();

function pathFor(fields: FastTrackAskFields): string | null {
  if ("fastTrackCode" in fields) return `/api/referrer-fast-track/${encodeURIComponent(fields.fastTrackCode)}`;
  if ("fastTrackCompanySlug" in fields) return `/api/referrer-fast-track/vanity/${encodeURIComponent(fields.fastTrackCompanySlug)}/${encodeURIComponent(fields.fastTrackAlias)}`;
  return null;
}

export function useFastLinkCompany(fields: FastTrackAskFields): string | null {
  const path = pathFor(fields);
  const [domain, setDomain] = useState<string | null>(() => (path ? cache.get(path) ?? null : null));
  useEffect(() => {
    if (!path) { setDomain(null); return; }
    if (cache.has(path)) { setDomain(cache.get(path) ?? null); return; }
    const controller = new AbortController();
    let alive = true;
    void (async () => {
      try {
        const response = await fetch(path, { cache: "no-store", signal: controller.signal });
        if (!response.ok) { cache.set(path, null); if (alive) setDomain(null); return; }
        const payload = await response.json() as { link?: { companyDomain?: unknown } };
        const value = typeof payload?.link?.companyDomain === "string" ? payload.link.companyDomain : null;
        cache.set(path, value);
        if (alive) setDomain(value);
      } catch {
        // A refused or failed read leaves the link's company unknown, and an unknown
        // company never raises a mismatch: the server still decides where the ask goes.
        if (alive) setDomain(null);
      }
    })();
    return () => { alive = false; controller.abort(); };
  }, [path]);
  return domain;
}
