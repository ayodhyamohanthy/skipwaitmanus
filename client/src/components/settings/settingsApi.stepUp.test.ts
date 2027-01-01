// @vitest-environment jsdom
// D-057: the /settings Slack webhook calls raise the in-session work-email step-up signal when the
// server refuses them with work_email_code_required, so the page can show the code step-up in place.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { connectSlack, disconnectSlack, fetchSlackStatus } from "./settingsApi";

const token = async () => "test-token";
const refusal = () => ({ ok: false, status: 403, json: async () => ({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }) });

afterEach(() => { vi.unstubAllGlobals(); });

describe("settings Slack calls raise the work-email step-up signal", () => {
  it("fetchSlackStatus", async () => {
    const listener = vi.fn();
    const off = onWorkEmailCodeRequired(listener);
    vi.stubGlobal("fetch", vi.fn(async () => refusal()));
    await expect(fetchSlackStatus(token)).rejects.toThrow("Confirm your work email with a code to continue.");
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it("connectSlack", async () => {
    const listener = vi.fn();
    const off = onWorkEmailCodeRequired(listener);
    vi.stubGlobal("fetch", vi.fn(async () => refusal()));
    await expect(connectSlack("https://hooks.slack.com/services/T000/B000/XXXX", token)).rejects.toThrow("Confirm your work email with a code to continue.");
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it("disconnectSlack", async () => {
    const listener = vi.fn();
    const off = onWorkEmailCodeRequired(listener);
    vi.stubGlobal("fetch", vi.fn(async () => refusal()));
    await expect(disconnectSlack(token)).rejects.toThrow("Confirm your work email with a code to continue.");
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });
});
