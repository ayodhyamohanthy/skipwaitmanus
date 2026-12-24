// VOUCH-backend (D-572 §3.6, packet docs/plans/VOUCH-evidence.md): the one evidence read.
// Authorization is the existing loaders only (getClaimedCompanyReferralDetail or
// getUnclaimedCompanyReferralPreview); no new eligibility, block, first-look, sandbox or
// scope logic. The response is the send-time pinned-work snapshot, the snapshotted past
// employers and the brief view. A pending brief read triggers the single fire-and-forget
// generation; the response itself never blocks on the provider and never carries raw text.
import { asc, eq } from "drizzle-orm";
import { askWorkItems } from "../drizzle/schema";
import { askWorkItemSchema, type AskWorkItem } from "../shared/askWorkItems";
import { vouchEvidenceResponseSchema, type VouchEvidenceResponse } from "../shared/vouchEvidence";
import { getClaimedCompanyReferralDetail, getUnclaimedCompanyReferralPreview, getDb } from "./db";
import {
  loadVouchBriefInputs, triggerVouchAiBrief, type VouchBriefInputDeps,
} from "./vouchEvidenceBrief";
import { createVouchEvidenceStore } from "./vouchEvidenceStore";

type VouchStore = ReturnType<typeof createVouchEvidenceStore>;
type VouchPastEmployer = Awaited<ReturnType<VouchStore["readPastEmployers"]>>[number];
type VouchBriefView = Awaited<ReturnType<VouchStore["readBrief"]>>;

export type VouchEvidenceServiceDeps = {
  getClaimedDetail: (userId: number, requestId: number) => Promise<unknown | undefined>;
  getUnclaimedPreview: (userId: number, requestId: number) => Promise<unknown | undefined>;
  readPinnedWork: (requestId: number) => Promise<AskWorkItem[]>;
  readPastEmployers: (requestId: number) => Promise<VouchPastEmployer[]>;
  readBrief: (requestId: number) => Promise<VouchBriefView>;
  triggerBrief: (requestId: number) => void;
};

export type VouchEvidenceServiceOverrides = Partial<VouchEvidenceServiceDeps> & {
  storageGetBytes?: VouchBriefInputDeps["storageGetBytes"];
  briefFetchJobText?: VouchBriefInputDeps["fetchJobText"];
};

async function pinnedWorkFromDb(requestId: number): Promise<AskWorkItem[]> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const rows = await db.select({ title: askWorkItems.title, kind: askWorkItems.kind, source: askWorkItems.source, url: askWorkItems.url })
    .from(askWorkItems).where(eq(askWorkItems.referralRequestId, requestId))
    .orderBy(asc(askWorkItems.position), asc(askWorkItems.id));
  return rows.map(row => askWorkItemSchema.parse(row));
}

/**
 * The evidence view for one request, or null when neither existing loader authorizes the caller.
 * `storageGetBytes` is the server's resolved private-storage reader used only for brief generation.
 */
export async function getVouchEvidence(
  userId: number,
  requestId: number,
  overrides: VouchEvidenceServiceOverrides = {},
): Promise<VouchEvidenceResponse | null> {
  const getClaimedDetail = overrides.getClaimedDetail ?? getClaimedCompanyReferralDetail;
  const getUnclaimedPreview = overrides.getUnclaimedPreview ?? getUnclaimedCompanyReferralPreview;
  const claimed = await getClaimedDetail(userId, requestId);
  if (claimed === undefined || claimed === null) {
    const preview = await getUnclaimedPreview(userId, requestId);
    if (preview === undefined || preview === null) return null;
  }

  let storePromise: Promise<VouchStore> | null = null;
  const getStore = (): Promise<VouchStore> => {
    if (!storePromise) {
      storePromise = (async () => {
        const db = await getDb();
        if (!db) throw new Error("Database unavailable");
        return createVouchEvidenceStore(db);
      })();
    }
    return storePromise;
  };

  const readPinnedWork = overrides.readPinnedWork ?? pinnedWorkFromDb;
  const readPastEmployers = overrides.readPastEmployers ?? (async (id: number) => (await getStore()).readPastEmployers({ referralRequestId: id }));
  const readBrief = overrides.readBrief ?? (async (id: number) => (await getStore()).readBrief({ referralRequestId: id }));
  const triggerBrief = overrides.triggerBrief ?? ((id: number) => {
    void (async () => {
      const store = await getStore();
      triggerVouchAiBrief(id, {
        store,
        loadInputs: requestIdForBrief => loadVouchBriefInputs(requestIdForBrief, {
          ...(overrides.storageGetBytes ? { storageGetBytes: overrides.storageGetBytes } : {}),
          ...(overrides.briefFetchJobText ? { fetchJobText: overrides.briefFetchJobText } : {}),
        }),
      });
    })().catch(() => undefined);
  });

  const [pinnedWork, pastEmployers, aiBrief] = await Promise.all([
    readPinnedWork(requestId),
    readPastEmployers(requestId),
    readBrief(requestId),
  ]);
  if (aiBrief.state === "pending") triggerBrief(requestId);
  return vouchEvidenceResponseSchema.parse({ requestId, pinnedWork, pastEmployers, aiBrief });
}
