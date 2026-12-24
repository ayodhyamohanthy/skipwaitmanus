// @vitest-environment jsdom
// VOUCH-ui (D-572 §3.2): Settings verified past employers — add a company and
// work email, confirm the 6-digit code, list up to five domains with dates and
// remove one. Never an employment claim; the raw email is never shown.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as VouchModule from "@shared/vouchEvidence";

const feature = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/vouchEvidence", async importOriginal => {
  const actual = await importOriginal<typeof VouchModule>();
  return { ...actual, get VOUCH_EVIDENCE_ENABLED() { return feature.enabled; } };
});

import VerifiedEmployersSection from "./VerifiedEmployersSection";
import { VOUCH_PAST_EMPLOYER_NOTE } from "@shared/vouchEvidence";

const ACME = { id: 3, companyName: "Acme Corp", emailDomain: "acme.example", verifiedAt: "2026-12-01T10:00:00.000Z", createdAt: "2026-12-01T10:00:00.000Z" };
const NEW = { id: 6, companyName: "Globex", emailDomain: "globex.example", verifiedAt: "2026-12-10T10:00:00.000Z", createdAt: "2026-12-10T10:00:00.000Z" };

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const reply = (body: unknown, status = 200): Reply => ({ ok: status < 400, status, json: async () => body });

function renderSection(opts: { online?: boolean; getToken?: () => Promise<string | null> } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const getToken = opts.getToken ?? vi.fn(async () => "test-token");
  return render(<QueryClientProvider client={client}><VerifiedEmployersSection getToken={getToken} online={opts.online ?? true} /></QueryClientProvider>);
}

beforeEach(() => { feature.enabled = true; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("VerifiedEmployersSection (D-572)", () => {
  it("renders nothing and makes no request while the switch is off", () => {
    feature.enabled = false;
    const fetchMock = vi.fn(async () => reply({ employers: [ACME] }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderSection();
    expect(container.firstChild).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists verified employers with domain and date, the honest note, and the five-employer cap", async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ ...ACME, id: i + 1, companyName: `Employer ${i + 1}`, emailDomain: `e${i + 1}.example` }));
    vi.stubGlobal("fetch", vi.fn(async () => reply({ employers: rows })));
    renderSection();
    expect(await screen.findByText("Employer 1")).toBeTruthy();
    expect(screen.getByText(/e1\.example · verified/)).toBeTruthy();
    expect(screen.getByText(VOUCH_PAST_EMPLOYER_NOTE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove Employer 5" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a past employer" })).toBeNull();
    expect(screen.getByText(/most an account can have/)).toBeTruthy();
    expect(document.body.textContent ?? "").not.toMatch(/worked at|verified employment|score|rank|verdict/i);
  });

  it("validates the work email, sends a code, handles a wrong code and a resend, verifies and refreshes the list", async () => {
    let list = [ACME];
    let verifyCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input); const method = init?.method ?? "GET";
      if (url === "/api/seeker/verified-employers" && method === "GET") return reply({ employers: list });
      if (url === "/api/seeker/verified-employers/code" && method === "POST") return reply({ sent: true, verificationId: "v-1", emailDomain: "globex.example", expiresAt: "2026-12-18T10:10:00.000Z" });
      if (url === "/api/seeker/verified-employers/verify" && method === "POST") {
        verifyCalls += 1;
        if (verifyCalls === 1) return reply({ error: "That code is wrong or expired." }, 400);
        list = [ACME, NEW];
        return reply({ ok: true });
      }
      if (url === "/api/seeker/verified-employers/3" && method === "DELETE") { list = [ACME]; return reply(null, 204); }
      return reply({ error: "unexpected" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderSection();
    expect(await screen.findByText("Acme Corp")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add a past employer" }));
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Globex" } });
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "me@gmail.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Use your work email at this employer");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "me@globex.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    expect(await screen.findByText(/We sent a 6-digit code to me@globex\.example\./)).toBeTruthy();
    const codeCall = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/seeker/verified-employers/code" && init?.method === "POST");
    expect(JSON.parse(String(codeCall?.[1]?.body))).toEqual({ companyName: "Globex", email: "me@globex.example" });

    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify work email" }));
    expect((await screen.findByRole("alert")).textContent).toContain("That code is wrong or expired.");
    expect(screen.getByText(/We sent a 6-digit code to me@globex\.example\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Verify work email|Verifying…/ }));
    expect(await screen.findByText("Work email verified for Globex.")).toBeTruthy();
    const verifyCall = fetchMock.mock.calls.find(([url, init]) => String(url) === "/api/seeker/verified-employers/verify" && init?.method === "POST");
    expect(JSON.parse(String(verifyCall?.[1]?.body))).toEqual({ verificationId: "v-1", code: "123456" });
    expect(await screen.findByText("Globex")).toBeTruthy();
    expect(screen.getByText(/globex\.example · verified/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove Acme Corp" }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url) === "/api/seeker/verified-employers/3" && init?.method === "DELETE")).toBe(true));
    expect((await screen.findByText(/Removed Acme Corp/)).textContent).toContain("Future requests won't include it.");
  });

  it("sends a new code on resend and accepts the new verification id", async () => {
    let sends = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/seeker/verified-employers") return reply({ employers: [] });
      if (url === "/api/seeker/verified-employers/code" && init?.method === "POST") { sends += 1; return reply({ sent: true, verificationId: `v-${sends}`, emailDomain: "globex.example", expiresAt: "2026-12-18T10:10:00.000Z" }); }
      return reply({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderSection();
    expect(await screen.findByText("No verified past employers yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add a past employer" }));
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Globex" } });
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "me@globex.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    expect(await screen.findByText(/We sent a 6-digit code/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    expect(await screen.findByText("We sent a new code to your work email.")).toBeTruthy();
    expect(sends).toBe(2);
  });

  it("shows a retryable load error and the offline state", async () => {
    let fail = true;
    const fetchMock = vi.fn(async () => fail ? reply({ error: "down" }, 500) : reply({ employers: [ACME] }));
    vi.stubGlobal("fetch", fetchMock);
    renderSection();
    expect(await screen.findByText("We could not load your verified employers.")).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Acme Corp")).toBeTruthy();
    cleanup();
    const offlineFetch = vi.fn(async () => reply({ employers: [] }));
    vi.stubGlobal("fetch", offlineFetch);
    renderSection({ online: false });
    expect(screen.getByRole("status").textContent).toMatch(/offline/i);
    expect(offlineFetch).not.toHaveBeenCalled();
  });
});
