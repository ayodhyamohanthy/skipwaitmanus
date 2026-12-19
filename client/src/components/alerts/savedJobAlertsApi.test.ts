import { afterEach, describe, expect, it, vi } from "vitest";
import {
  JOB_ALERT_SAVE_ERROR, JOB_ALERTS_LOAD_ERROR, JOB_ALERTS_NETWORK_ERROR,
  createSavedJobAlert, deleteSavedJobAlert, fetchSavedJobAlerts, savedJobAlertsKey, setSavedJobAlertPaused,
} from "./savedJobAlertsApi";

const alert = {
  id: 7, query: "Backend Engineer", location: "Bengaluru", workMode: "hybrid", companySlug: null,
  paused: false, lastMatchedJobId: 0, lastSentAt: null, createdAt: "2026-12-05T00:00:00.000Z",
};
const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: new Headers({ "content-type": "application/json" }), json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;
const token = async () => "tok";

afterEach(() => { vi.unstubAllGlobals(); });

describe("saved job alerts API", () => {
  it("keys the cache per account", () => {
    expect(savedJobAlertsKey("u1")).toEqual(["alerts", "job-searches", "u1"]);
    expect(savedJobAlertsKey(null)).toEqual(["alerts", "job-searches", "session"]);
  });

  it("lists with credentials and the bearer token, and parses strictly", async () => {
    const fetchMock = vi.fn(async () => reply(200, { alerts: [alert] }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchSavedJobAlerts(token)).toEqual([alert]);
    expect(fetchMock).toHaveBeenCalledWith("/api/seeker-job-alerts", expect.objectContaining({ credentials: "include", headers: { Authorization: "Bearer tok" } }));
  });

  it("reads a malformed or extra-field reply as an error, never as data", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, { alerts: [{ ...alert, email: "x@y.z" }] })));
    await expect(fetchSavedJobAlerts(token)).rejects.toThrow(JOB_ALERTS_LOAD_ERROR);
  });

  it("names a network failure as the connection, and a server failure as ours", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(fetchSavedJobAlerts(token)).rejects.toThrow(JOB_ALERTS_NETWORK_ERROR);
    vi.stubGlobal("fetch", vi.fn(async () => reply(500, {})));
    await expect(fetchSavedJobAlerts(token)).rejects.toThrow(JOB_ALERTS_LOAD_ERROR);
  });

  it("creates with the exact validated input and idempotency key, and shows the server's refusal as-is", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply(201, { alert }));
    vi.stubGlobal("fetch", fetchMock);
    const input = { query: " Backend Engineer ", location: "Bengaluru", workMode: "hybrid" as const, companySlug: null, idempotencyKey: "550e8400-e29b-41d4-a716-446655440000" };
    expect(await createSavedJobAlert(input, token)).toEqual(alert);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("/api/seeker-job-alerts");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ ...input, query: "Backend Engineer" });
    vi.stubGlobal("fetch", vi.fn(async () => reply(400, { error: "You already get alerts for this search." })));
    await expect(createSavedJobAlert(input, token)).rejects.toThrow("You already get alerts for this search.");
    vi.stubGlobal("fetch", vi.fn(async () => reply(500, {})));
    await expect(createSavedJobAlert(input, token)).rejects.toThrow(JOB_ALERT_SAVE_ERROR);
  });

  it("refuses to send an input the contract would reject", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(createSavedJobAlert({ query: "x", location: null, workMode: null, companySlug: null, idempotencyKey: "550e8400-e29b-41d4-a716-446655440000" }, token)).rejects.toThrow(JOB_ALERT_SAVE_ERROR);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("pauses and deletes only on the server's confirmation", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "PATCH" ? reply(200, { alert: { ...alert, paused: true } }) : reply(200, { deleted: true, id: 7 }));
    vi.stubGlobal("fetch", fetchMock);
    expect((await setSavedJobAlertPaused(7, true, token)).paused).toBe(true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/seeker-job-alerts/7");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ paused: true });
    expect(await deleteSavedJobAlert(7, token)).toBe(7);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("DELETE");
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, { deleted: true, id: 8 })));
    await expect(deleteSavedJobAlert(7, token)).rejects.toThrow();
  });
});
