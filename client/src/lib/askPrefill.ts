import { z } from "zod";
import { discoveredCompanyRequestSchema } from "@shared/companies";
import { readExtensionJobUrl } from "@shared/extensionHandoff";

/**
 * Hand-off from a company door's request dialog (/explore/:slug) into the real
 * ask composer (/ask). Nothing is sent from the dialog: it only carries the job
 * link and fit note forward so the seeker reviews, attaches a resume and sends
 * from /ask. Device-scoped (localStorage, D-1101) so a new tab opened from the
 * emailed sign-in link restores the draft; short-lived (one hour), validated on
 * read because browser storage is an untrusted boundary, and cleared on send or
 * discard.
 */
export const ASK_PREFILL_KEY = "skipwait-ask-prefill";
export const ASK_NOTE_LIMIT = 600;
export { ASK_PREFILL_TTL_MS } from "./askPrefillTtl";
import { ASK_PREFILL_TTL_MS } from "./askPrefillTtl";

export const askPrefillSchema = z.strictObject({
  companySlug: z.string().min(1).max(64).nullable(),
  targetRoleUrl: z.string().max(2048),
  note: z.string().max(ASK_NOTE_LIMIT),
  savedAt: z.number().int().nonnegative(),
  opportunityId: z.number().int().positive().optional(),
  discoveredCompany: discoveredCompanyRequestSchema.optional(),
  // FIRSTVISIT-drafts-keep (§2.26): a saved draft keeps the selected resume *reference* and the
  // private-link code, never resume bytes. Both shapes are bounded and validated on read.
  resumeId: z.number().int().positive().optional(),
  resumeFileName: z.string().trim().min(1).max(255).optional(),
  fastTrackCode: z.string().trim().min(1).max(128).optional(),
  fastTrackCompanySlug: z.string().trim().min(1).max(64).optional(),
  fastTrackAlias: z.string().trim().min(1).max(128).optional(),
}).superRefine((draft, ctx) => {
  if ((draft.resumeId === undefined) !== (draft.resumeFileName === undefined)) {
    ctx.addIssue({ code: "custom", message: "A resume reference needs both its id and its file name" });
  }
  if ((draft.fastTrackCompanySlug === undefined) !== (draft.fastTrackAlias === undefined)) {
    ctx.addIssue({ code: "custom", message: "A private-link alias needs both company and alias" });
  }
  if (draft.fastTrackCode !== undefined && (draft.fastTrackCompanySlug !== undefined || draft.fastTrackAlias !== undefined)) {
    ctx.addIssue({ code: "custom", message: "Choose one private-link form" });
  }
  const hasDraft = Boolean(draft.discoveredCompany || draft.targetRoleUrl.trim() || draft.note.trim() || draft.resumeId !== undefined || draft.fastTrackCode !== undefined || draft.fastTrackCompanySlug !== undefined);
  if (!hasDraft) ctx.addIssue({ code: "custom", message: "A company pick, link, note, resume or private link is required" });
  if (draft.discoveredCompany && (draft.companySlug !== null || draft.opportunityId !== undefined)) {
    ctx.addIssue({ code: "custom", message: "Choose one company identity" });
  }
});

export type AskPrefill = z.infer<typeof askPrefillSchema>;
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function deviceStore(): StorageLike | null {
  // Privacy modes can block storage entirely and throw on mere access.
  if (typeof window === "undefined") return null;
  try { return window.localStorage; } catch { return null; }
}

/** The pre-D-1101 tab-scoped key: still read (and mirrored) so a cached tab or an in-flight draft is not lost. */
function legacyTabStore(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try { return window.sessionStorage; } catch { return null; }
}

export function saveAskPrefill(input: Omit<AskPrefill, "savedAt">, storage: StorageLike | null = deviceStore(), now: number = Date.now()): boolean {
  const candidate: Record<string, unknown> = {
    companySlug: input.companySlug,
    targetRoleUrl: input.targetRoleUrl.trim(),
    note: input.note.trim().slice(0, ASK_NOTE_LIMIT),
    savedAt: now,
  };
  if (input.opportunityId !== undefined) {
    candidate.opportunityId = input.opportunityId;
  }
  if (input.discoveredCompany !== undefined) {
    candidate.discoveredCompany = input.discoveredCompany;
  }
  if (input.resumeId !== undefined) candidate.resumeId = input.resumeId;
  if (input.resumeFileName !== undefined) candidate.resumeFileName = input.resumeFileName.trim();
  if (input.fastTrackCode !== undefined) candidate.fastTrackCode = input.fastTrackCode.trim();
  if (input.fastTrackCompanySlug !== undefined) candidate.fastTrackCompanySlug = input.fastTrackCompanySlug.trim();
  if (input.fastTrackAlias !== undefined) candidate.fastTrackAlias = input.fastTrackAlias.trim();
  const parsed = askPrefillSchema.safeParse(candidate);
  if (!parsed.success || !storage) return false;
  try {
    const raw = JSON.stringify(parsed.data);
    storage.setItem(ASK_PREFILL_KEY, raw);
    // D-1101: the device store is primary; mirror the same draft to the tab store for a cached older client.
    if (storage === deviceStore()) { try { legacyTabStore()?.setItem(ASK_PREFILL_KEY, raw); } catch { /* best effort */ } }
    return true;
  } catch { return false; }
}

export function readAskPrefill(
  storage: StorageLike | null = deviceStore(),
  now: number = Date.now(),
  search: string = typeof window !== "undefined" && window.location.pathname === "/ask" ? window.location.search : "",
): AskPrefill | null {
  const stores = storage === deviceStore() ? [storage, legacyTabStore()] : [storage];
  for (const store of stores) {
    try {
      const raw = store?.getItem(ASK_PREFILL_KEY);
      if (raw) {
        const parsed = askPrefillSchema.safeParse(JSON.parse(raw));
        if (parsed.success && now - parsed.data.savedAt <= ASK_PREFILL_TTL_MS) {
          // A draft left in the old tab store is carried into the device store on first read.
          if (store !== storage && storage) { try { storage.setItem(ASK_PREFILL_KEY, raw); } catch { /* best effort */ } }
          return parsed.data;
        }
        store?.removeItem(ASK_PREFILL_KEY);
      }
    } catch { /* A blocked store must not prevent a fresh, validated URL handoff. */ }
  }
  const targetRoleUrl = readExtensionJobUrl(search);
  return targetRoleUrl ? { companySlug: null, targetRoleUrl, note: "", savedAt: now } : null;
}

export function clearAskPrefill(storage: StorageLike | null = deviceStore()): void {
  try { storage?.removeItem(ASK_PREFILL_KEY); } catch { /* persistence is best-effort */ }
  if (storage === deviceStore()) { try { legacyTabStore()?.removeItem(ASK_PREFILL_KEY); } catch { /* best effort */ } }
}
