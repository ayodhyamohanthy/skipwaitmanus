// QA-live-account-exclusivity (D-150000000): the two rules in the lease that are easy to get wrong, and that cost the
// device lane an hour on 31 Dec 2026 - a concluded holder is not a holder, and an answer that could not be read is not
// a licence to steal a live holder's lease.
import { describe, expect, it } from "vitest";
import { holderRunConcluded, leaseHolderFromMessage, parseLeaseRefSha } from "./liveQaAccountLease.mjs";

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
