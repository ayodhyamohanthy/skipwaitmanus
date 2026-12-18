// OPEN-referrals-sweep (D-425 rules 6-7, OPEN-release): expiry of the 14-day interest window and at
// most one interest notice email per canonical person per UTC day from the existing outbox.
import { describe, expect, it } from "vitest";
import { SCHEDULED_JOBS } from "./scheduledJobRegistry";
import { SCHEDULED_JOB_NAMES } from "../shared/scheduledJobs";
import {
  OPEN_REFERRALS_SWEEP_JOB,
  buildOpenReferralInterestEmail,
  createOpenReferralsSweep,
  type OpenReferralEmailCandidate,
  type OpenReferralsSweepDeps,
} from "./openToReferralsSweep";

const NOW = Date.parse("2026-12-18T09:00:00.000Z");
const HOUR = 3_600_000;
const ORIGIN = "https://skipwait.me";

const candidate = (outboxId: number, seekerPersonId: number, overrides: Partial<OpenReferralEmailCandidate> = {}): OpenReferralEmailCandidate => ({
  outboxId, interestId: outboxId + 1000, seekerPersonId,
  companyName: "Acme", roleTitle: "Platform Engineer", expiresAt: new Date(NOW + 13 * 24 * HOUR),
  companyListed: true, roleOpen: true, personActive: true, ...overrides,
});

function harness(overrides: Partial<OpenReferralsSweepDeps> = {}) {
  const sent: Array<{ to: string; subject: string; text: string; html: string }> = [];
  const calls = {
    expired: [] as Date[],
    listed: [] as Date[],
    emailedToday: [] as number[][],
    claims: [] as number[][],
    markedSent: [] as Array<{ ids: readonly number[]; at: Date }>,
    markedSkipped: [] as Array<{ ids: readonly number[]; at: Date }>,
    markedFailed: [] as Array<{ ids: readonly number[]; at: Date }>,
    captures: [] as unknown[][],
  };
  const deps: OpenReferralsSweepDeps = {
    enabled: overrides.enabled ?? (() => true),
    expire: async (now, limit) => { calls.expired.push(now); return overrides.expire ? overrides.expire(now, limit) : 0; },
    listEmailCandidates: async (now, limit) => { calls.listed.push(now); return overrides.listEmailCandidates ? overrides.listEmailCandidates(now, limit) : []; },
    hasEmailedPersonToday: async (ids, dayStart, dayEnd) => {
      calls.emailedToday.push([...ids]);
      return overrides.hasEmailedPersonToday ? overrides.hasEmailedPersonToday(ids, dayStart, dayEnd) : new Set<number>();
    },
    getRecipientEmail: async personId => overrides.getRecipientEmail ? overrides.getRecipientEmail(personId) : `person${personId}@example.com`,
    claim: async (ids, now) => { calls.claims.push([...ids]); return overrides.claim ? overrides.claim(ids, now) : ids; },
    markSent: async (ids, sentAt) => { calls.markedSent.push({ ids: [...ids], at: sentAt }); await overrides.markSent?.(ids, sentAt); },
    markSkipped: async (ids, now) => { calls.markedSkipped.push({ ids: [...ids], at: now }); await overrides.markSkipped?.(ids, now); },
    markFailed: async (ids, claimAt) => { calls.markedFailed.push({ ids: [...ids], at: claimAt }); await overrides.markFailed?.(ids, claimAt); },
    sendEmail: async input => { sent.push(input); return overrides.sendEmail ? overrides.sendEmail(input) : { sent: true, reason: "sent" }; },
    origin: overrides.origin ?? (() => ORIGIN),
    capture: overrides.capture ?? ((error, context) => { calls.captures.push([error, context]); }),
  };
  return { deps, sent, calls, run: createOpenReferralsSweep(deps) };
}
const at = (nowMs: number) => ({ nowMs, windowKey: "2026-12-18T09:00Z" });

describe("open-referrals-sweep registration and switch", () => {
  it("is registered before the two search sweeps and keeps jobs-index-sweep last", () => {
    expect(OPEN_REFERRALS_SWEEP_JOB).toBe("open-referrals-sweep");
    expect(SCHEDULED_JOB_NAMES).toContain(OPEN_REFERRALS_SWEEP_JOB);
    expect(SCHEDULED_JOB_NAMES.filter(name => name === OPEN_REFERRALS_SWEEP_JOB)).toHaveLength(1);
    expect(SCHEDULED_JOB_NAMES.at(-1)).toBe("jobs-index-sweep");
    expect(SCHEDULED_JOB_NAMES.at(-2)).toBe("board-discovery-sweep");
    expect(SCHEDULED_JOB_NAMES.indexOf(OPEN_REFERRALS_SWEEP_JOB)).toBe(SCHEDULED_JOB_NAMES.indexOf("board-discovery-sweep") - 1);
    expect(SCHEDULED_JOBS.find(job => job.name === OPEN_REFERRALS_SWEEP_JOB)).toMatchObject({
      name: OPEN_REFERRALS_SWEEP_JOB, windowMs: HOUR, leaseMs: 10 * 60_000,
    });
  });

  it("does nothing while the OPEN switch is off", async () => {
    const h = harness({
      enabled: () => false,
      expire: async () => { throw new Error("must not expire"); },
      listEmailCandidates: async () => { throw new Error("must not list"); },
    });
    expect(await h.run(at(NOW))).toEqual({ processed: 0, failed: 0 });
    expect(h.sent).toEqual([]);
    expect(h.calls.listed).toEqual([]);
  });
});

describe("open-referrals-sweep expiry", () => {
  it("counts closed interests as processed before delivering emails", async () => {
    const h = harness({
      expire: async () => 2,
      listEmailCandidates: async () => [candidate(1, 7)],
    });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 3, failed: 0 });
    expect(h.sent).toHaveLength(1);
  });

  it("reports an expiry failure, keeps failed count and still tries the email step", async () => {
    const h = harness({
      expire: async () => { throw new Error("mysql down"); },
      listEmailCandidates: async () => [candidate(1, 7)],
    });
    const result = await h.run(at(NOW));
    expect(result).toMatchObject({ processed: 1, failed: 1 });
    expect(result.firstError).toBeInstanceOf(Error);
    expect(h.calls.captures).toHaveLength(1);
    expect(h.calls.captures[0]![1]).toEqual({ job: OPEN_REFERRALS_SWEEP_JOB, step: "expire" });
    expect(h.sent).toHaveLength(1);
  });
});

describe("open-referrals-sweep interest emails", () => {
  it("sends one email per person for several interests, links to /requests, and stays anonymous", async () => {
    const h = harness({
      listEmailCandidates: async () => [
        candidate(1, 7), candidate(2, 7, { roleTitle: "Data Engineer" }),
        candidate(3, 8, { companyName: "Globex", roleTitle: "Staff Engineer" }),
      ],
    });
    const result = await h.run(at(NOW));
    expect(result).toEqual({ processed: 2, failed: 0 });
    expect(h.calls.claims).toEqual([[1, 2], [3]]);
    expect(h.sent.map(mail => mail.to)).toEqual(["person7@example.com", "person8@example.com"]);
    expect(h.sent[0]!.text).toContain("Acme: Platform Engineer");
    expect(h.sent[0]!.text).toContain("Acme: Data Engineer");
    expect(h.sent[0]!.text).toContain(`${ORIGIN}/requests`);
    expect(h.sent[0]!.text).toContain("Nothing is shared with them unless you accept.");
    expect(h.sent[0]!.text).toContain("at most one email a day");
    expect(h.sent[1]!.subject).toBe("A verified employee at Globex is interested in referring you");
    expect(h.calls.markedSent).toEqual([
      { ids: [1, 2], at: new Date(NOW) },
      { ids: [3], at: new Date(NOW) },
    ]);
    expect(JSON.stringify(h.sent)).not.toMatch(/seeker@|referrer@|personId|email of/i);
  });

  it("sends at most one email per canonical person per UTC day and leaves later rows due", async () => {
    const h = harness({
      listEmailCandidates: async () => [candidate(1, 7), candidate(2, 8)],
      hasEmailedPersonToday: async ids => new Set(ids.includes(7) ? [7] : []),
    });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 1, failed: 0 });
    expect(h.sent.map(mail => mail.to)).toEqual(["person8@example.com"]);
    expect(h.calls.claims).toEqual([[2]]);
  });

  it("skips a closed role, unlisted company or inactive person without marking their rows sent", async () => {
    const h = harness({
      listEmailCandidates: async () => [
        candidate(1, 7, { roleOpen: false }),
        candidate(2, 8, { companyListed: false }),
        candidate(3, 9, { personActive: false }),
        candidate(4, 10),
      ],
    });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 1, failed: 0 });
    expect(h.calls.markedSkipped).toEqual([{ ids: [1, 2, 3], at: new Date(NOW) }]);
    expect(h.sent.map(mail => mail.to)).toEqual(["person10@example.com"]);
  });

  it("closes a person with no usable address without sending or retrying", async () => {
    const h = harness({
      listEmailCandidates: async () => [candidate(1, 7)],
      getRecipientEmail: async () => null,
    });
    expect(await h.run(at(NOW))).toEqual({ processed: 0, failed: 0 });
    expect(h.calls.markedSkipped).toEqual([{ ids: [1], at: new Date(NOW) }]);
    expect(h.sent).toEqual([]);
  });

  it("treats a suppressed address as terminal: marked sent, never retried or counted failed", async () => {
    const h = harness({
      listEmailCandidates: async () => [candidate(1, 7)],
      sendEmail: async () => ({ sent: false, reason: "suppressed" }),
    });
    expect(await h.run(at(NOW))).toEqual({ processed: 0, failed: 0 });
    expect(h.calls.markedSent).toEqual([{ ids: [1], at: new Date(NOW) }]);
    expect(h.calls.markedFailed).toEqual([]);
  });

  it("keeps a refused delivery due, counts the failure and captures scrubbed metadata without the address", async () => {
    const h = harness({
      listEmailCandidates: async () => [candidate(1, 7)],
      sendEmail: async () => ({ sent: false, reason: "delivery_failed" }),
    });
    const result = await h.run(at(NOW));
    expect(result).toMatchObject({ processed: 0, failed: 1 });
    expect(h.calls.markedFailed).toEqual([{ ids: [1], at: new Date(NOW) }]);
    expect(h.calls.captures).toHaveLength(1);
    expect(h.calls.captures[0]![1]).toEqual({ job: OPEN_REFERRALS_SWEEP_JOB, reason: "delivery_failed" });
    expect(JSON.stringify(h.calls.captures)).not.toContain("@example.com");
  });

  it("resets a claimed row when the provider call throws, then reports the failure", async () => {
    const h = harness({
      listEmailCandidates: async () => [candidate(1, 7)],
      sendEmail: async () => { throw new TypeError("network down"); },
    });
    const result = await h.run(at(NOW));
    expect(result).toMatchObject({ processed: 0, failed: 1 });
    expect(h.calls.markedFailed).toEqual([{ ids: [1], at: new Date(NOW) }]);
  });

  it("sends only the rows it actually claimed when another runner wins a race", async () => {
    const h = harness({
      listEmailCandidates: async () => [candidate(1, 7), candidate(2, 7)],
      claim: async () => [2],
    });
    expect(await h.run(at(NOW))).toMatchObject({ processed: 1, failed: 0 });
    expect(h.sent[0]!.text).toContain("A verified employee at Acme is interested in referring you for Platform Engineer.");
    expect(h.calls.markedSent).toEqual([{ ids: [2], at: new Date(NOW) }]);
  });

  it("fails loudly before claiming when the public origin is missing", async () => {
    const h = harness({ listEmailCandidates: async () => [candidate(1, 7)], origin: () => undefined });
    await expect(h.run(at(NOW))).rejects.toThrow(/Public origin is not configured/);
    expect(h.calls.claims).toEqual([]);
    expect(h.calls.captures).toHaveLength(1);
  });

  it("builds a plain one-interest email that names the company and role and keeps the direct link", () => {
    const mail = buildOpenReferralInterestEmail({ items: [{ companyName: "Acme <script>", roleTitle: "Platform Engineer" }], inboxUrl: `${ORIGIN}/requests` });
    expect(mail.subject).toBe("A verified employee at Acme <script> is interested in referring you");
    expect(mail.text).toContain("A verified employee at Acme <script> is interested in referring you for Platform Engineer.");
    expect(mail.text).toContain(`${ORIGIN}/requests`);
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;script&gt;");
  });
});
