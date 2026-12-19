// P0-catalog-field-clamp (JOBS-engine §3.5, D-503). MySQL refuses a value longer than its VARCHAR column
// (ER_DATA_TOO_LONG), and one refused row fails the whole board's publication: the Databricks board carried three
// locations of 349, 415 and 381 characters against catalogJobs.rawLocation VARCHAR(300), so it failed every hour
// and search hid its jobs. Provider text is fitted to its column here, at the one place provider rows become
// catalog rows (toUpsert in sync.ts), for every adapter alike.

import { CATALOG_JOB_TEXT_LIMITS } from "../../drizzle/schema";

const ELLIPSIS = "…";

/** Characters as MySQL counts them in a VARCHAR: code points, not UTF-16 units. */
export function codePointLength(text: string): number {
  return Array.from(text).length;
}

/**
 * Provider text fitted to a column of `limit` characters. Text that fits comes back exactly as sent. Longer text is
 * cut by code point, so never inside a surrogate pair, at the last word boundary that leaves room for "…"; one
 * unbroken run is cut at the limit. Only the catalog's short copy is cut: the posting's own page still shows the
 * provider's full text (D-465).
 */
export function fitCatalogText(text: string, limit: number): string {
  const points = Array.from(text);
  if (points.length <= limit) return text;
  const room = Math.max(0, limit - ELLIPSIS.length);
  let cut = room;
  // When the first character left out is white space, the kept text already ends on a whole word.
  if (!/\s/.test(points[room] ?? "")) {
    let at = room - 1;
    while (at > 0 && !/\s/.test(points[at])) at -= 1;
    if (at > 0) cut = at;
  }
  // No dangling separator before the ellipsis ("Pune; …" reads as "Pune…").
  return `${points.slice(0, cut).join("").replace(/[\s,;:/|·–-]+$/, "")}${ELLIPSIS}`;
}

type CatalogText = { title: string; rawLocation: string | null; department: string | null };

/** A posting's title, location and department, each fitted to its catalogJobs column. */
export function fitCatalogFields<T extends CatalogText>(job: T): CatalogText {
  return {
    title: fitCatalogText(job.title, CATALOG_JOB_TEXT_LIMITS.title),
    rawLocation: job.rawLocation === null ? null : fitCatalogText(job.rawLocation, CATALOG_JOB_TEXT_LIMITS.rawLocation),
    department: job.department === null ? null : fitCatalogText(job.department, CATALOG_JOB_TEXT_LIMITS.department),
  };
}

/**
 * A posting's id and its link are its identity and its way in: they are never cut. One whose id or link is longer
 * than its column cannot be stored as it is, so it is left out and counted, and the rest of the board publishes.
 */
export function fitsCatalogIdentity(job: { externalId: string; applyUrl: string }): boolean {
  return codePointLength(job.externalId) <= CATALOG_JOB_TEXT_LIMITS.externalId
    && codePointLength(job.applyUrl) <= CATALOG_JOB_TEXT_LIMITS.applyUrl;
}
