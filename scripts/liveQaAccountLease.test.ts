// QA-live-account-exclusivity (D-150000000): the two rules in the lease that are easy to get wrong, and that cost the
// device lane an hour on 31 Dec 2026 - a concluded holder is not a holder, and an answer that could not be read is not
// a licence to steal a live holder's lease.
import { describe, expect, it } from "vitest";
import { DEMO_ACCOUNT_LEASE_RELEASE_JOB, holderRunConcluded, holderUsageConcluded, leaseHolderFromMessage, parseLeaseRefSha } from "./liveQaAccountLease.mjs";

const NOW = Date.UTC(2026, 11, 31, 6, 30);

describe("holderRunConcluded", () => {
  it("treats a completed run as gone, whatever its conclusion", () => {
    expect(holderRunConcluded({ status: "completed", conclusion: "cancelled" })).toBe(true);
    expect(holderRunConcluded({ status: "completed", conclusion: "failure" })).toBe(true);
    expect(holderRunConcluded({ status: "completed", conclusion: "success" })).toBe(true);
  });

  it("treats a deleted run as gone", () => {
    expect(holderRunConcluded({ missing: true })).toBe(true);
  });

  it("leaves a live holder alone", () => {
    expect(holderRunConcluded({ status: "in_progress", conclusion: "" })).toBe(false);
    expect(holderRunConcluded({ status: "queued", conclusion: "" })).toBe(false);
    expect(holderRunConcluded({ status: "waiting", conclusion: "" })).toBe(false);
    expect(holderRunConcluded({ status: "requested", conclusion: "" })).toBe(false);
  });

  it("never turns an unreadable answer into a takeover", () => {
    expect(holderRunConcluded(null)).toBe(false);
    expect(holderRunConcluded(undefined)).toBe(false);
    expect(holderRunConcluded("completed")).toBe(false);
    expect(holderRunConcluded([])).toBe(false);
    expect(holderRunConcluded({})).toBe(false);
  });
});

describe("holderUsageConcluded", () => {
  const usageJob = { name: "live-qa", status: "completed" };
  const releaseJob = { name: DEMO_ACCOUNT_LEASE_RELEASE_JOB, status: "queued" };

  it("treats a completed or missing run as gone whatever its jobs say", () => {
    expect(holderUsageConcluded({ status: "completed", conclusion: "success" }, [{ name: "live-qa", status: "in_progress" }])).toBe(true);
    expect(holderUsageConcluded({ missing: true }, null)).toBe(true);
  });

  it("takes over a queued run whose demo-account jobs finished while its release job waits", () => {
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, [usageJob, { name: "unit", status: "completed", conclusion: "skipped" }, releaseJob])).toBe(true);
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, [usageJob, { name: "lint", status: "skipped" }, releaseJob])).toBe(true);
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, [usageJob, { name: DEMO_ACCOUNT_LEASE_RELEASE_JOB, status: "waiting" }])).toBe(true);
  });

  it("keeps waiting while a demo-account job is queued or running", () => {
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, [{ name: "live-qa", status: "queued" }, releaseJob])).toBe(false);
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, [{ name: "live-qa", status: "in_progress" }, releaseJob])).toBe(false);
  });

  it("never races a release job that is already running", () => {
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, [usageJob, { name: DEMO_ACCOUNT_LEASE_RELEASE_JOB, status: "in_progress" }])).toBe(false);
  });

  it("leaves a live holder alone", () => {
    expect(holderUsageConcluded({ status: "in_progress", conclusion: "" }, [usageJob, releaseJob])).toBe(false);
    expect(holderUsageConcluded({ status: "waiting", conclusion: "" }, [usageJob, releaseJob])).toBe(false);
  });

  it("never turns an unreadable jobs answer into a takeover", () => {
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, null)).toBe(false);
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, undefined)).toBe(false);
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, [])).toBe(false);
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, "jobs")).toBe(false);
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, [null, releaseJob])).toBe(false);
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, [usageJob])).toBe(false);
    expect(holderUsageConcluded({ status: "queued", conclusion: "" }, [usageJob, { status: "completed" }, releaseJob])).toBe(false);
    expect(holderUsageConcluded(null, [usageJob, releaseJob])).toBe(false);
    expect(holderUsageConcluded(undefined, [usageJob, releaseJob])).toBe(false);
  });
});

describe("leaseHolderFromMessage", () => {
  it("reads the holder and its expiry", () => {
    const holder = leaseHolderFromMessage(
      JSON.stringify({ runId: "52904811176", workflow: "Live QA (signed in)", expiresAt: NOW + 60_000 }),
      NOW,
    );
    expect(holder).toMatchObject({ runId: "52904811176", expired: false });
  });

  it("marks a lease past its expiry", () => {
    const holder = leaseHolderFromMessage(JSON.stringify({ runId: "1", expiresAt: NOW - 1 }), NOW);
    expect(holder?.expired).toBe(true);
  });

  it("returns null for a message it cannot read", () => {
    expect(leaseHolderFromMessage("not json", NOW)).toBeNull();
    expect(leaseHolderFromMessage(JSON.stringify({ runId: "" }), NOW)).toBeNull();
    expect(leaseHolderFromMessage(JSON.stringify({ runId: "1", expiresAt: "soon" }), NOW)).toBeNull();
  });
});

describe("parseLeaseRefSha", () => {
  const tagSha = "a".repeat(40);
  const commitSha = "b".repeat(40);

  it("reads the tag object's sha from an annotated tag's two lines", () => {
    const out = `${tagSha}\trefs/tags/qa-demo-account-lease\n${commitSha}\trefs/tags/qa-demo-account-lease^{}\n`;
    expect(parseLeaseRefSha(out)).toBe(tagSha);
  });

  it("reports an absent ref as empty, not as unreadable", () => {
    expect(parseLeaseRefSha("")).toBe("");
    expect(parseLeaseRefSha("\n")).toBe("");
  });

  it("does not mistake a peeled line or another tag for the lease", () => {
    expect(parseLeaseRefSha(`${commitSha}\trefs/tags/qa-demo-account-lease^{}\n`)).toBe("");
    expect(parseLeaseRefSha(`${tagSha}\trefs/tags/qa-demo-account-lease-other\n`)).toBe("");
    expect(parseLeaseRefSha("short\trefs/tags/qa-demo-account-lease\n")).toBe("");
  });

  it("treats output it cannot read as unreadable, never as absent", () => {
    expect(parseLeaseRefSha(null)).toBeNull();
    expect(parseLeaseRefSha(undefined)).toBeNull();
    expect(parseLeaseRefSha(42)).toBeNull();
  });
});
