import { describe, expect, it } from "vitest";
import {
  ERASURE_COMPLETION_ENABLED, ERASURE_COMPLETE_EMAIL, ERASURE_FAILURE_COPY, ERASURE_FAILURE_REASONS, ERASURE_STEPS, ERASURE_STEP_LABELS,
  emptyErasureLog, encodeErasureResolution, erasureCompletionResponseSchema, erasureStepViews, isErasureComplete, parseErasureResolution, stepStateOf, withStepState,
} from "./privacyErasure";

const at = new Date("2026-12-02T10:00:00.000Z");

describe("PRIVACY-erasure-workflow contract (D-436)", () => {
  it("ships with completion switched off", () => {
    expect(ERASURE_COMPLETION_ENABLED).toBe(false);
  });

  it("names every step and every failure in plain words, in run order", () => {
    expect(ERASURE_STEPS).toEqual(["access_ended", "open_work_closed", "profile_removed", "documents_deleted", "messages_replaced", "provider_account_deleted", "completion_email_sent", "identity_removed"]);
    for (const step of ERASURE_STEPS) expect(ERASURE_STEP_LABELS[step].length).toBeGreaterThan(5);
    for (const reason of ERASURE_FAILURE_REASONS) expect(ERASURE_FAILURE_COPY[reason]).toMatch(/\.$/);
  });

  it("records a step's state and clears the failure marker once it later succeeds", () => {
    let log = emptyErasureLog(1, at);
    expect(erasureStepViews(log).every(view => view.state === "pending")).toBe(true);
    log = withStepState(log, "access_ended", "done");
    log = withStepState(log, "open_work_closed", "failed", "waiting_on_referrer");
    expect(log).toMatchObject({ s: "dfpppppp", f: "open_work_closed", r: "waiting_on_referrer" });
    log = withStepState(log, "open_work_closed", "not_needed");
    expect(log.f).toBeUndefined(); expect(log.r).toBeUndefined();
    expect(stepStateOf(log, "open_work_closed")).toBe("not_needed");
    expect(isErasureComplete(log)).toBe(false);
    for (const step of ERASURE_STEPS) log = withStepState(log, step, "done");
    expect(isErasureComplete(log)).toBe(true);
  });

  it("keeps the administrator's note in front of the log and round-trips both", () => {
    const log = withStepState(emptyErasureLog(2, at), "access_ended", "done");
    const resolution = encodeErasureResolution("Identity confirmed by support", log);
    expect(resolution.startsWith("Identity confirmed by support\nerasure-v1:")).toBe(true);
    expect(parseErasureResolution(resolution)).toEqual({ note: "Identity confirmed by support", log });
    expect(parseErasureResolution("Just a note")).toEqual({ note: "Just a note", log: null });
    expect(parseErasureResolution(null)).toEqual({ note: "", log: null });
  });

  it("never writes past the column's 500 characters, cutting the note rather than the log", () => {
    const log = withStepState(emptyErasureLog(9999, at), "documents_deleted", "failed", "storage_unconfirmed");
    const resolution = encodeErasureResolution("x".repeat(600), log);
    expect(resolution.length).toBeLessThanOrEqual(500);
    expect(parseErasureResolution(resolution).log).toEqual(log);
  });

  it("reads a tampered or unknown log as no log, and refuses extra fields such as an email", () => {
    expect(parseErasureResolution("erasure-v1:{not json").log).toBeNull();
    expect(parseErasureResolution('erasure-v1:{"v":1,"s":"dddddddd","n":1,"at":"2026-12-02T10:00:00.000Z","email":"a@b.co"}').log).toBeNull();
    expect(parseErasureResolution('erasure-v1:{"v":1,"s":"ddd","n":1,"at":"2026-12-02T10:00:00.000Z"}').log).toBeNull();
  });

  it("validates the completion response the admin page reads", () => {
    expect(erasureCompletionResponseSchema.safeParse({ request: { id: 7, status: "in_review", resolution: "erasure-v1:{}" }, erasure: { outcome: "incomplete", failedStep: "documents_deleted", reason: "storage_unconfirmed" } }).success).toBe(true);
    expect(erasureCompletionResponseSchema.safeParse({ request: { id: 7, status: "declined", resolution: "" }, erasure: { outcome: "completed", failedStep: null, reason: null } }).success).toBe(false);
  });

  it("tells the person only what the workflow does", () => {
    const text = ERASURE_COMPLETE_EMAIL.lines.join(" ");
    expect(text).toContain("can no longer be signed in to");
    expect(text).toContain("without your name or email address");
    expect(text).not.toMatch(/guarantee|immediately|all of your data/i);
  });
});
