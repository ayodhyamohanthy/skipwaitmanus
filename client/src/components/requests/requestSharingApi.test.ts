import { afterEach, describe, expect, it, vi } from "vitest";
import { RequestShareApiError, createRequestShareLink, fetchRequestShareLanding } from "./requestSharingApi";

const DIGEST = "a".repeat(64);
const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

afterEach(() => vi.unstubAllGlobals());

describe("request sharing API client", () => {
  it("parses a closed refusal with its weekly cap slot", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "weekly_link_cap", nextSlotAt: "2026-12-24T09:00:00.000Z" }, 429)));
    const failure = await createRequestShareLink(42, { operationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", publicationDigest: DIGEST }, async () => "token").catch(error => error);
    expect(failure).toBeInstanceOf(RequestShareApiError);
    expect(failure).toMatchObject({ status: 429, code: "weekly_link_cap", nextSlotAt: "2026-12-24T09:00:00.000Z" });
  });

  it("creates with the strict request body and parses the created response", async () => {
    const fetchMock = vi.fn(async () => reply({ state: "created", companyName: "Acme", roleTitle: "Designer", text: "Anyone at Acme who can refer me for Designer? I'm on SkipWait.", url: `https://skipwait.me/request-share/${"A".repeat(43)}`, expiresAt: "2026-12-24T09:00:00.000Z" }, 201));
    vi.stubGlobal("fetch", fetchMock);
    const response = await createRequestShareLink(42, { operationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", publicationDigest: DIGEST }, async () => "token");
    expect(response.state).toBe("created");
    expect(fetchMock).toHaveBeenCalledWith("/api/company-referrals/42/share-link", expect.objectContaining({ method: "POST", credentials: "include" }));
  });

  it("rejects a malformed token before any network request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchRequestShareLanding("bad")).rejects.toMatchObject({ status: 404, code: "not_available" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not expose a raw token in a fetch error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "not_available" }, 404)));
    const failure = await fetchRequestShareLanding(`${"B".repeat(42)}A`).catch(error => error);
    expect(failure).toMatchObject({ status: 404, code: "not_available" });
    expect(JSON.stringify(failure)).not.toContain("B".repeat(42));
  });
});
