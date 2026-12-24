// @vitest-environment jsdom
// SHARE-ui (packet §4): the owner share sheet previews the exact public facts, creates only on an
// explicit click, retains its operation ID across retries, never recovers a hidden token, and
// revokes explicitly with honest failure copy.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const share = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/requestSharing", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/requestSharing")>();
  return { ...actual, get REQUEST_SHARING_ENABLED() { return share.enabled; } };
});
const auth = vi.hoisted(() => ({ userId: 4106, getToken: vi.fn().mockResolvedValue("test-token") }));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ userId: auth.userId, getToken: auth.getToken, isLoaded: true, isSignedIn: true }) }));

import { RequestShareSheet } from "./RequestShareSheet";

const TOKEN = `${"A".repeat(42)}A`;
const DIGEST = "b".repeat(64);
const TEXT = "Anyone at Acme who can refer me for Designer? I'm on SkipWait.";
const URL = `https://skipwait.me/request-share/${TOKEN}`;
const FUTURE = "2026-12-24T09:00:00.000Z";
const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

function stub(overrides: { metadata?: () => Response; preview?: () => Response; create?: () => Response; revoke?: () => Response } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/share-link/preview")) return overrides.preview ? overrides.preview() : reply({ companyName: "Acme", roleTitle: "Designer", text: TEXT, publicationDigest: DIGEST });
    if (path.endsWith("/share-link/revoke")) return overrides.revoke ? overrides.revoke() : reply({ revoked: true });
    if (path.endsWith("/share-link") && init?.method === "POST") return overrides.create ? overrides.create() : reply({ state: "created", companyName: "Acme", roleTitle: "Designer", text: TEXT, url: URL, expiresAt: FUTURE }, 201);
    if (path.endsWith("/share-link")) return overrides.metadata ? overrides.metadata() : reply({ state: "none", expiresAt: null, canCreate: true });
    return reply({ error: "not_available" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderSheet = () => render(<RequestShareSheet requestId={42} companyName="Acme" getToken={auth.getToken} />);
const openSheet = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Share this request" }));
  await screen.findByText(TEXT);
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); share.enabled = true; auth.userId = 4106; });

describe("RequestShareSheet", () => {
  it("previews the exact public facts and creates only on an explicit click", async () => {
    const fetchMock = stub();
    renderSheet();
    await openSheet();
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toBe(false);
    expect(screen.getByText(/Only the company and role are public/i)).toBeTruthy();
    expect(screen.getByText(/cannot erase posts/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create share link" }));
    const linkInput = await screen.findByLabelText("Share link") as HTMLInputElement;
    expect(linkInput.value).toBe(URL);
    expect((screen.getByLabelText("Share text") as HTMLTextAreaElement).value).toBe(TEXT);
    expect(screen.getByRole("button", { name: "Copy text" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
    const posts = fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST");
    expect(posts).toHaveLength(1);
    const body = JSON.parse(String((posts[0][1] as RequestInit).body));
    expect(body).toEqual({ operationId: expect.stringMatching(/^[a-f0-9-]{36}$/), publicationDigest: DIGEST });
  });

  it("retains the operation ID when a failed create is retried", async () => {
    let attempts = 0;
    const fetchMock = stub({
      create: () => {
        attempts += 1;
        return attempts === 1
          ? reply({ error: "temporarily_unavailable" }, 503)
          : reply({ state: "created", companyName: "Acme", roleTitle: "Designer", text: TEXT, url: URL, expiresAt: FUTURE }, 201);
      },
    });
    renderSheet();
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Create share link" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Create share link" }));
    await screen.findByLabelText("Share link");
    const bodies = fetchMock.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
      .map(([, init]) => JSON.parse(String((init as RequestInit).body)).operationId);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe(bodies[1]);
  });

  it("shows an active link without its secret and revokes explicitly", async () => {
    let state: "active" | "revoked" = "active";
    stub({
      metadata: () => state === "active"
        ? reply({ state: "active", expiresAt: FUTURE, canCreate: false, publicationCurrent: true })
        : reply({ state: "revoked", expiresAt: FUTURE, canCreate: true }),
    });
    renderSheet();
    fireEvent.click(screen.getByRole("button", { name: "Share this request" }));
    await screen.findByText(/link is active/i);
    expect(screen.getByText(/shown only once/i)).toBeTruthy();
    expect(screen.queryByLabelText("Share link")).toBeNull();
    state = "revoked";
    fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));
    await screen.findByRole("button", { name: "Create share link" });
  });

  it("explains the weekly cap without pretending a link was created", async () => {
    stub({ create: () => reply({ error: "weekly_link_cap", nextSlotAt: FUTURE }, 429) });
    renderSheet();
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Create share link" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/limit/i);
    expect(screen.queryByLabelText("Share link")).toBeNull();
    expect(screen.getByRole("button", { name: "Create share link" })).toBeTruthy();
  });

  it("leaves the text selectable when the clipboard is unavailable", async () => {
    stub();
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderSheet();
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Create share link" }));
    await screen.findByLabelText("Share link");
    fireEvent.click(screen.getByRole("button", { name: "Copy text" }));
    expect(await screen.findByText(/select the text/i)).toBeTruthy();
    expect((screen.getByLabelText("Share text") as HTMLTextAreaElement).readOnly).toBe(true);
  });

  it("renders no action and makes no request while sharing is off", () => {
    share.enabled = false;
    const fetchMock = stub();
    renderSheet();
    expect(screen.queryByRole("button", { name: "Share this request" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("announces the share sheet dialog state on its trigger (D-153, D-437)", async () => {
    stub();
    renderSheet();
    const trigger = screen.getByRole("button", { name: "Share this request" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await openSheet();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Close share sheet" }));
    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
  });
});
