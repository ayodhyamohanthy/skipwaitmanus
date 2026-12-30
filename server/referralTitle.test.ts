import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { previewJobLink, type JobLinkPreview } from "./jobLinkPreview";
import { degradationLogLine, resolveReferralRoleTitle, takeDegradationCounts } from "./referralTitle";
import { captureServerError } from "./sentry";

vi.mock("./jobLinkPreview", () => ({ previewJobLink: vi.fn() }));
vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const input = { targetRoleUrl: "https://careers.example.test/jobs/42", companyDomain: "example.test" };
const snapshot = (overrides: Partial<JobLinkPreview> = {}): JobLinkPreview => ({
  canonicalUrl: input.targetRoleUrl,
  status: "fresh",
  fetched: true,
  employerConfidence: "direct-domain",
  companyDomain: input.companyDomain,
  roleTitle: "Staff Engineer",
  reason: "fixture",
  recoveryAction: "fixture",
  ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});


describe("resolveReferralRoleTitle", () => {
  it("normalizes matching fetched metadata and calls the existing preview once", async () => {
    const resolve = vi.fn(async () => input.companyDomain);
    const preview = vi.fn(async () => snapshot({
      canonicalUrl: "https://www.careers.example.test/jobs/42#posting",
      companyDomain: " WWW.EXAMPLE.TEST. ",
      roleTitle: " \u202E<b>Staff</b>\tEngineer\u2069 ",
    }));
    const reportFailure = vi.fn();
    expect(await resolveReferralRoleTitle(input, resolve, { preview, reportFailure })).toBe("Staff Engineer");
    expect(preview).toHaveBeenCalledExactlyOnceWith(input.targetRoleUrl, resolve);
    expect(resolve).not.toHaveBeenCalled();
    expect(reportFailure).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["url_mismatch", { canonicalUrl: "https://careers.example.test/jobs/99" }],
    ["url_mismatch", { canonicalUrl: "https://careers.attacker.test/jobs/42" }],
    ["url_mismatch", { canonicalUrl: "https://careers.example.test/jobs/42?different=1" }],
    ["not_fresh", { status: "unreachable" }],
    ["not_fetched", { fetched: false }],
    ["not_fetched", { fetched: undefined }],
    ["company_missing", { companyDomain: undefined }],
    ["company_missing", { companyDomain: "  " }],
    ["company_mismatch", { companyDomain: "attacker.test" }],
    ["company_mismatch", { companyDomain: "sub.example.test" }],
    ["title_missing", { roleTitle: undefined }],
    ["title_missing", { roleTitle: " <b></b>\u202E " }],
  ] satisfies [string, Partial<JobLinkPreview>][])("falls back with one closed reason: %s (%j)", async (reason, overrides) => {
    const preview = vi.fn(async () => snapshot(overrides));
    const reportFailure = vi.fn();
    expect(await resolveReferralRoleTitle(input, async () => input.companyDomain, { preview, reportFailure })).toBeNull();
    expect(preview).toHaveBeenCalledTimes(1);
    expect(reportFailure).toHaveBeenCalledExactlyOnceWith(reason);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the shared-link fallback when the preview has no role title from a careers page (D-1005)", async () => {
    const preview = vi.fn(async () => snapshot({ roleTitle: undefined, fetched: true }));
    const reportFailure = vi.fn();
    expect(await resolveReferralRoleTitle(input, async () => input.companyDomain, { preview, reportFailure })).toBeNull();
    expect(reportFailure).toHaveBeenCalledExactlyOnceWith("title_missing");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("treats preview rejection as optional failure without exposing error contents", async () => {
    const reportFailure = vi.fn();
    const preview = vi.fn(async () => { throw new Error("https://secret.test/?email=person@example.test private title"); });
    expect(await resolveReferralRoleTitle(input, async () => undefined, { preview, reportFailure })).toBeNull();
    expect(reportFailure).toHaveBeenCalledExactlyOnceWith("preview_failed");
    expect(preview).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("also handles a synchronous preview failure and clears its timer", async () => {
    const reportFailure = vi.fn();
    const preview = vi.fn(() => { throw new Error("private details"); });
    expect(await resolveReferralRoleTitle(input, async () => undefined, { preview, reportFailure })).toBeNull();
    expect(reportFailure).toHaveBeenCalledExactlyOnceWith("preview_failed");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("times out the entire optional preview at five seconds without retrying", async () => {
    const preview = vi.fn(() => Promise.withResolvers<JobLinkPreview>().promise);
    const reportFailure = vi.fn();
    const result = resolveReferralRoleTitle(input, async () => input.companyDomain, { preview, reportFailure });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(reportFailure).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBeNull();
    expect(reportFailure).toHaveBeenCalledExactlyOnceWith("timeout");
    expect(preview).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("handles late rejection after timeout without a second failure or unhandled rejection", async () => {
    const { promise, reject: rejectPreview } = Promise.withResolvers<JobLinkPreview>();
    const preview = vi.fn(() => promise);
    const reportFailure = vi.fn();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const result = resolveReferralRoleTitle(input, async () => undefined, { preview, reportFailure });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await result).toBeNull();
      rejectPreview(new Error("late private error"));
      await vi.advanceTimersByTimeAsync(0);
      expect(unhandled).not.toHaveBeenCalled();
      expect(reportFailure).toHaveBeenCalledExactlyOnceWith("timeout");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("does not publish a late successful title after the timeout fallback", async () => {
    const { promise, resolve: finishPreview } = Promise.withResolvers<JobLinkPreview>();
    const preview = vi.fn(() => promise);
    const reportFailure = vi.fn();
    const result = resolveReferralRoleTitle(input, async () => undefined, { preview, reportFailure });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toBeNull();
    finishPreview(snapshot());
    await vi.advanceTimersByTimeAsync(0);
    expect(reportFailure).toHaveBeenCalledExactlyOnceWith("timeout");
    expect(preview).toHaveBeenCalledTimes(1);
  });

  it("does not send a slow or stale preview to the error tracker", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const preview = vi.fn(async () => snapshot({ status: "unreachable" }));
    expect(await resolveReferralRoleTitle(input, async () => undefined, { preview })).toBeNull();
    expect(warn).toHaveBeenCalledExactlyOnceWith("[referral-title] optional metadata unavailable", { reason: "not_fresh" });
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it("defaults to the existing preview and emits only a scrubbed countable failure", async () => {
    vi.mocked(previewJobLink).mockRejectedValue(new Error("https://secret.test/token person@example.test Private role title"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const resolve = vi.fn(async () => undefined);
    expect(await resolveReferralRoleTitle(input, resolve)).toBeNull();
    expect(previewJobLink).toHaveBeenCalledExactlyOnceWith(input.targetRoleUrl, resolve);
    expect(warn).toHaveBeenCalledExactlyOnceWith("[referral-title] optional metadata unavailable", { reason: "preview_failed" });
    expect(captureServerError).toHaveBeenCalledTimes(1);
    const [error, context] = vi.mocked(captureServerError).mock.calls[0];
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Optional referral title unavailable");
    expect(context).toEqual({ area: "referral_title", reason: "preview_failed" });
    expect(JSON.stringify([warn.mock.calls, context])).not.toMatch(/secret|person@|Private role/);
    expect(vi.getTimerCount()).toBe(0);
  });

  // A warn per request is not a signal anyone can watch: the three expected reasons are counted in process and the
  // hourly tick prints one line with the count per reason, zeros included.
  it("counts the expected reasons for the hourly line, and prints the third as zero when it did not happen", async () => {
    takeDegradationCounts();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const stale = vi.fn(async () => snapshot({ status: "unreachable" }));
    await resolveReferralRoleTitle(input, async () => undefined, { preview: stale });
    const unfetched = vi.fn(async () => snapshot({ status: "fresh", fetched: false }));
    await resolveReferralRoleTitle(input, async () => undefined, { preview: unfetched });
    const counted = takeDegradationCounts();
    expect(counted).toMatchObject({ not_fresh: 1, not_fetched: 1, timeout: 0 });
    expect(degradationLogLine(counted)).toBe("[referral-title] warns last hour timeout=0 not_fresh=1 not_fetched=1");
    // Read and reset: the next line describes the next hour, not a running total.
    expect(takeDegradationCounts()).toEqual({ timeout: 0, not_fresh: 0, not_fetched: 0 });
    expect(degradationLogLine(takeDegradationCounts())).toBe("[referral-title] warns last hour timeout=0 not_fresh=0 not_fetched=0");
    warn.mockRestore();
  });

  // REFERRAL-title-split (30 Dec 2026): the line counted only the silenced reasons, so it could say the expected
  // three were quiet while the issue kept firing and give no clue why. Every reason is counted now, and the ones that
  // still reach the tracker are printed after the expected three, sorted, so one line carries the whole split.
  it("prints the reasons that still reach the tracker after the expected three", async () => {
    takeDegradationCounts();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const throwing = vi.fn(async () => { throw new Error("preview exploded"); });
    await resolveReferralRoleTitle(input, async () => undefined, { preview: throwing });
    const counted = takeDegradationCounts();
    expect(Object.keys(counted)).toContain("preview_failed");
    const line = degradationLogLine(counted);
    expect(line.startsWith("[referral-title] warns last hour timeout=0 not_fresh=0 not_fetched=0")).toBe(true);
    expect(line).toContain("preview_failed=1");
    // The unexpected reason is still captured, so the split is visible in both places.
    expect(captureServerError).toHaveBeenCalled();
    warn.mockRestore();
  });
});
