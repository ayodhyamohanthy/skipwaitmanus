// Read-only enrichment for referrer inbox rows (task 17). Computed from fields the referrer already sees in the
// review preview. Never includes seeker identity. No state, credit or send logic.
import { askChecks, countWords } from "../shared/askQuality";

export type AskStrength = "strong" | "good" | "basic";

export type InboxEnrichment = {
  jobTitle: string | null;
  officialLinkIncluded: boolean;
  fitNoteIncluded: boolean;
  resumeAttached: boolean;
  askStrength: AskStrength;
};

export function enrichInboxRow(input: { title: string | null | undefined; pitch: string | null | undefined; targetRoleUrl: string | null | undefined; attachmentCount: number | null | undefined }): InboxEnrichment {
  const note = input.pitch ?? "";
  const checks = askChecks({ officialUrl: Boolean(input.targetRoleUrl?.trim()), note, hasResume: Number(input.attachmentCount ?? 0) > 0 });
  const passed = checks.filter(check => check.ok).length;
  return {
    jobTitle: input.title?.trim() || null,
    officialLinkIncluded: checks[0].ok,
    fitNoteIncluded: countWords(note) >= 30,
    resumeAttached: checks[3].ok,
    askStrength: passed === 4 ? "strong" : passed >= 3 ? "good" : "basic",
  };
}

/**
 * FIRSTVISIT-inbox-alerts: latest anonymous pass time per request. The seeker's request page
 * says an employee passed without ever naming or identifying them; an unreadable time is skipped.
 */
export function latestPassTimes(rows: ReadonlyArray<{ referralRequestId: number; createdAt: Date | string }>): Map<number, Date> {
  const latest = new Map<number, Date>();
  for (const row of rows) {
    const at = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
    if (Number.isNaN(at.getTime())) continue;
    const current = latest.get(row.referralRequestId);
    if (!current || at.getTime() > current.getTime()) latest.set(row.referralRequestId, at);
  }
  return latest;
}
