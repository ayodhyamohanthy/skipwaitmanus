// VOUCH-backend (D-572 §3.6): the one evidence read gates on the existing loaders only,
// assembles the strict response from the send-time snapshots and the brief row, and
// triggers the single pending brief generation without blocking the response.
import { describe, expect, it, vi } from "vitest";
import type { AskWorkItem } from "../shared/askWorkItems";
import { companyReferralFingerprint } from "./db";
import { getVouchEvidence, type VouchEvidenceServiceDeps } from "./vouchEvidenceService";
import type { VouchAiBriefView, VouchPastEmployer } from "./vouchEvidenceStore";

const PINNED: AskWorkItem[] = [
  { title: "Billing reconciliation service", kind: "project", source: "GitHub", url: "https://example.test/work/1" },
];
const PAST: VouchPastEmployer[] = [
  { companyName: "Acme Corp", emailDomain: "acme.example", verifiedAt: "2026-12-01T10:00:00.000Z" },
];
const READY: VouchAiBriefView = {
  state: "ready",
  brief: { matched: [{ requirement: "Payments APIs", evidence: "Built a reconciliation service." }], gaps: ["No Kubernetes evidence."] },
};

function setup(over: Partial<VouchEvidenceServiceDeps> = {}) {
  const deps: VouchEvidenceServiceDeps = {
    getClaimedDetail: vi.fn(async () => ({ id: 41 })),
    getUnclaimedPreview: vi.fn(async () => undefined),
    readPinnedWork: vi.fn(async () => PINNED),
    readPastEmployers: vi.fn(async () => PAST),
    readBrief: vi.fn(async () => READY),
    triggerBrief: vi.fn(),
    ...over,
  };
  return deps;
}

describe("getVouchEvidence (D-572 §3.6)", () => {
  it("returns null with no snapshot or brief read when neither existing loader authorizes the caller", async () => {
    const deps = setup({
      getClaimedDetail: vi.fn(async () => undefined),
      getUnclaimedPreview: vi.fn(async () => undefined),
    });
    await expect(getVouchEvidence(7, 41, deps)).resolves.toBeNull();
    expect(deps.readPinnedWork).not.toHaveBeenCalled();
    expect(deps.readPastEmployers).not.toHaveBeenCalled();
    expect(deps.readBrief).not.toHaveBeenCalled();
    expect(deps.triggerBrief).not.toHaveBeenCalled();
  });

  it("authorizes through getClaimedCompanyReferralDetail without asking the unclaimed preview loader", async () => {
    const deps = setup();
    await expect(getVouchEvidence(7, 41, deps)).resolves.toEqual({ requestId: 41, pinnedWork: PINNED, pastEmployers: PAST, aiBrief: READY });
    expect(deps.getClaimedDetail).toHaveBeenCalledWith(7, 41);
    expect(deps.getUnclaimedPreview).not.toHaveBeenCalled();
    expect(deps.triggerBrief).not.toHaveBeenCalled();
  });

  it("authorizes an unclaimed previewer through getUnclaimedCompanyReferralPreview", async () => {
    const deps = setup({
      getClaimedDetail: vi.fn(async () => undefined),
      getUnclaimedPreview: vi.fn(async () => ({ id: 41, workItems: PINNED })),
      readBrief: vi.fn(async (): Promise<VouchAiBriefView> => ({ state: "not_requested" })),
    });
    await expect(getVouchEvidence(8, 41, deps)).resolves.toEqual({ requestId: 41, pinnedWork: PINNED, pastEmployers: PAST, aiBrief: { state: "not_requested" } });
    expect(deps.getUnclaimedPreview).toHaveBeenCalledWith(8, 41);
  });

  it("returns pending and triggers the single fire-and-forget generation without awaiting it", async () => {
    let resolveTrigger: (() => void) | undefined;
    const triggerBrief = vi.fn(() => { new Promise<void>(resolve => { resolveTrigger = resolve; }); });
    const deps = setup({ readBrief: vi.fn(async (): Promise<VouchAiBriefView> => ({ state: "pending" })), triggerBrief });
    const result = await getVouchEvidence(7, 41, deps);
    expect(result?.aiBrief).toEqual({ state: "pending" });
    expect(triggerBrief).toHaveBeenCalledTimes(1);
    expect(triggerBrief).toHaveBeenCalledWith(41);
    expect(resolveTrigger).toBeDefined();
  });

  it("does not trigger generation for unavailable briefs and never returns raw text", async () => {
    const deps = setup({ readBrief: vi.fn(async (): Promise<VouchAiBriefView> => ({ state: "unavailable" })) });
    const result = await getVouchEvidence(7, 41, deps);
    expect(result?.aiBrief).toEqual({ state: "unavailable" });
    expect(deps.triggerBrief).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("resume");
  });

  it("refuses a malformed snapshot instead of returning loose data", async () => {
    const deps = setup({ readPastEmployers: vi.fn(async () => [{ companyName: "Acme", emailDomain: "acme.example", verifiedAt: "not-a-date" }]) });
    await expect(getVouchEvidence(7, 41, deps)).rejects.toThrow();
  });

  it("includes ticked evidence in the idempotency fingerprint only when provided, so retries replay and changed evidence conflicts", () => {
    const base = {
      targetRoleUrl: "https://careers.acme.com/jobs/design", personalPitch: "A specific note.",
      attachmentIds: [77], idempotencyKey: "00000000-0000-4000-8000-000000000001",
    };
    const without = companyReferralFingerprint(base, "acme.com");
    const withEvidence = companyReferralFingerprint({ ...base, evidence: { pastEmployerIds: [12, 14], aiBriefConsent: true } }, "acme.com");
    expect(withEvidence).not.toBe(without);
    expect(companyReferralFingerprint({ ...base, evidence: { pastEmployerIds: [12, 14], aiBriefConsent: true } }, "acme.com")).toBe(withEvidence);
    expect(companyReferralFingerprint({ ...base, evidence: { pastEmployerIds: [12, 14], aiBriefConsent: false } }, "acme.com")).not.toBe(withEvidence);
    expect(companyReferralFingerprint({ ...base, evidence: { pastEmployerIds: [14, 12], aiBriefConsent: true } }, "acme.com")).not.toBe(withEvidence);
    expect(companyReferralFingerprint({ ...base, evidence: { pastEmployerIds: [], aiBriefConsent: false } }, "acme.com")).not.toBe(without);
  });
});
