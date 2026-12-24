// JOBS-search-scale (D-501, packet docs/plans/JOBS-global-search.md section 4.4):
// one job shows once. dedupeKey is the SHA-256 hex of the company id, the
// normalized title, the normalized first location and the canonical apply URL
// host and path. Pure and deterministic: the sync writer stores it and the
// duplicate preference keeps the company's own board over another source.
import { createHash } from "node:crypto";
import { canonicalJobApplyUrl } from "./jobLinkHosts";
import { normalizeTitleText } from "./jobTitleTerms";

export type JobDedupeInput = {
  companyId: number;
  title: string;
  locations: readonly string[];
  rawLocation?: string | null;
  applyUrl: string;
};

/** Title part of the dedupe key: case, accents, punctuation and spacing folded. */
export function normalizedDedupeTitle(title: string): string {
  return normalizeTitleText(title);
}

/** First location part of the dedupe key: the first stored place, else the raw text, folded like the title. */
export function normalizedDedupeLocation(locations: readonly string[], rawLocation?: string | null): string {
  const first = locations.find(location => location.trim().length > 0) ?? rawLocation ?? "";
  return normalizeTitleText(first);
}

/** Canonical apply URL host/path: lowercase host without www or trailing dot, path without trailing slash or query. */
export function canonicalApplyHostPath(applyUrl: string): string {
  const canonical = canonicalJobApplyUrl(applyUrl);
  try {
    const url = new URL(canonical ?? applyUrl.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    const path = url.pathname.replace(/\/+$/, "");
    return `${host}${path}`;
  } catch {
    return "";
  }
}

/** The exact text hashed for one job. Four lines: company id, title, first location, apply host/path. */
export function jobDedupeMaterial(input: JobDedupeInput): string {
  return [
    String(input.companyId),
    normalizedDedupeTitle(input.title),
    normalizedDedupeLocation(input.locations, input.rawLocation),
    canonicalApplyHostPath(input.applyUrl),
  ].join("\n");
}

/** 64-character lowercase hex SHA-256 of the job's dedupe material (fits the CHAR(64) ascii_bin column). */
export function computeJobDedupeKey(input: JobDedupeInput): string {
  return createHash("sha256").update(jobDedupeMaterial(input), "utf8").digest("hex");
}

/** A source proven on the company's own domain is the company's own board. */
export function isOwnBoardEvidence(evidenceUrl: string | null | undefined, companyDomains: readonly string[]): boolean {
  if (!evidenceUrl) return false;
  try {
    const host = new URL(evidenceUrl).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    return companyDomains.some(domain => {
      const own = domain.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
      return own.length > 0 && (host === own || host.endsWith(`.${own}`));
    });
  } catch {
    return false;
  }
}

export type DuplicateSourcePreference = { ownBoard: boolean; sourceId: number; rowId?: number };

/** True when `a` wins over `b`: the company's own board first, then the lower source id, then the lower row id. */
export function preferredDuplicateSource(a: DuplicateSourcePreference, b: DuplicateSourcePreference): boolean {
  if (a.ownBoard !== b.ownBoard) return a.ownBoard;
  if (a.sourceId !== b.sourceId) return a.sourceId < b.sourceId;
  return (a.rowId ?? Number.MAX_SAFE_INTEGER) < (b.rowId ?? Number.MAX_SAFE_INTEGER);
}
