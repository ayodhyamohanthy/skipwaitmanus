// @vitest-environment jsdom
// OPEN-seeker-optin UI (D-425, D-471): the switch-off mount makes no request, the preview is
// the ceiling, the consent box stays unticked/disabled until that preview renders and unticks
// on any selection change, errors keep choices, and revocation is immediate.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpenToReferralsPrompt } from "./OpenToReferralsPrompt";

const STATE_PATH = "/api/open-referrals/seeker/state";
const OPTIONS_PATH = "/api/open-referrals/seeker/options";
const PREVIEW_PATH = "/api/open-referrals/seeker/preview";
const CONSENT_PATH = "/api/open-referrals/seeker/consent";
const PROFILE = { jobFunction: "Engineering", levelBand: "mid", preference: { kind: "remote" as const } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Reply = { status: number; body: unknown };
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, url: "", json: async () => body });
const optionsReply = (): Reply => ({
  status: 200,
  body: {
    companies: [{ slug: "acme", name: "Acme" }, { slug: "other", name: "Other" }],
    roles: [{ id: 11, title: "Platform Engineer" }, { id: 12, title: "Data Engineer" }],
    page: 0, hasMore: false,
  },
});
const previewFor = (body: Record<string, unknown>): Reply => {
  const profile = body.profile as typeof PROFILE;
  const targets = body.targets as Array<{ companySlug: string; roleIds: number[] }>;
  const titles: Record<number, string> = { 11: "Platform Engineer", 12: "Data Engineer" };
  return { status: 200, body: { cards: targets.flatMap(target => target.roleIds.map(id => ({
    companySlug: target.companySlug, companyName: "Acme", profile, targetRole: { catalogJobId: id, title: titles[id] ?? "Role" },
  }))) } };
};
const stateFrom = (body: Record<string, unknown>): Reply => ({
  status: 200,
  body: body.consent === false ? { consent: false } : { consent: true, profile: body.profile, targets: body.targets },
});

function stubApi() {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    if (url.pathname === STATE_PATH) return json(200, { consent: false });
    if (url.pathname === OPTIONS_PATH) return json(optionsReply().status, optionsReply().body);
    if (url.pathname === PREVIEW_PATH && method === "POST") return json(...(Object.values(previewFor(JSON.parse(String(init?.body))) as { status: number; body: unknown }) as [number, unknown]));
    if (url.pathname === CONSENT_PATH && method === "POST") {
      const parsed = stateFrom(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return json(parsed.status, parsed.body);
    }
    throw new Error(`Unexpected request ${method} ${url.pathname}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderPrompt(props: Partial<React.ComponentProps<typeof OpenToReferralsPrompt>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <OpenToReferralsPrompt
        companySlug="acme" companyName="Acme" source="after_request" fetchToken={async () => "test-token"} enabled
        {...props}
      />
    </QueryClientProvider>,
  );
}

const callsTo = (fetchMock: ReturnType<typeof vi.fn>, path: string, method = "GET") =>
  fetchMock.mock.calls.filter(([input, init]) => new URL(String(input), "http://localhost").pathname === path && ((init as RequestInit | undefined)?.method ?? "GET") === method);
const bodyOf = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body)) as Record<string, unknown>;

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

describe("OpenToReferralsPrompt", () => {
  it("renders nothing and makes no request while the shared switch is off", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <OpenToReferralsPrompt companySlug="acme" companyName="Acme" source="after_request" fetchToken={async () => null} />
      </QueryClientProvider>,
    );
    expect(container.firstChild).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks after a sent request, previews the ceiling card, unticks on change and grants the exact previewed body", async () => {
    const fetchMock = stubApi();
    renderPrompt();
    expect(await screen.findByText("Let other verified employees at Acme find you too?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose companies and roles" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Open to referrals")).toBeTruthy();

    const consent = screen.getByRole("checkbox", { name: /Show my anonymous card/ }) as HTMLInputElement;
    expect(consent.disabled).toBe(true);
    expect(consent.checked).toBe(false);

    fireEvent.click(screen.getByRole("checkbox", { name: "Platform Engineer" }));
    fireEvent.change(screen.getByLabelText("Job function"), { target: { value: "Engineering" } });
    fireEvent.change(screen.getByLabelText("Level"), { target: { value: "mid" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview what a referrer can see" }));
    expect(await screen.findByText("The most a verified employee at Acme can see")).toBeTruthy();
    expect(screen.getByText("Referrers see only function and level until at least 3 people match, or no card at all.")).toBeTruthy();
    expect(screen.getByText(/Job function:/).parentElement?.textContent).toContain("Engineering");
    expect(screen.getByText(/Role:/).parentElement?.textContent).toContain("Platform Engineer");
    expect(document.body.textContent ?? "").not.toMatch(/cohort|variant|people opted in/i);

    const firstPreview = bodyOf(callsTo(fetchMock, PREVIEW_PATH, "POST")[0]!);
    expect(firstPreview).toMatchObject({
      consent: true, source: "after_request", policyVersion: "open-referrals-v1", profile: PROFILE,
      targets: [{ companySlug: "acme", roleIds: [11] }],
    });
    expect(String(firstPreview.idempotencyKey)).toMatch(UUID);

    const enabledConsent = screen.getByRole("checkbox", { name: /Show my anonymous card/ }) as HTMLInputElement;
    expect(enabledConsent.disabled).toBe(false);
    expect(enabledConsent.checked).toBe(false);

    // A selection change clears the preview and unticks/disables the consent box.
    fireEvent.change(screen.getByLabelText("Job function"), { target: { value: "Design" } });
    await waitFor(() => {
      const cleared = screen.getByRole("checkbox", { name: /Show my anonymous card/ }) as HTMLInputElement;
      expect(cleared.checked).toBe(false);
      expect(cleared.disabled).toBe(true);
    });
    expect(screen.queryByText("The most a verified employee at Acme can see")).toBeNull();
    fireEvent.change(screen.getByLabelText("Job function"), { target: { value: "Engineering" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview what a referrer can see" }));
    expect(await screen.findByText("The most a verified employee at Acme can see")).toBeTruthy();
    const previews = callsTo(fetchMock, PREVIEW_PATH, "POST");
    expect(previews).toHaveLength(2);
    expect(bodyOf(previews[1]!).idempotencyKey).not.toBe(firstPreview.idempotencyKey);

    fireEvent.click(screen.getByRole("checkbox", { name: /Show my anonymous card/ }));
    expect((screen.getByRole("checkbox", { name: /Show my anonymous card/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Turn on Open to referrals" }));
    expect(await screen.findByText("You're on for Open to referrals.")).toBeTruthy();
    const consentCalls = callsTo(fetchMock, CONSENT_PATH, "POST");
    expect(consentCalls).toHaveLength(1);
    expect(bodyOf(consentCalls[0]!)).toEqual(bodyOf(previews[1]!));

    fireEvent.click(screen.getByRole("button", { name: "Turn off Open to referrals" }));
    expect(await screen.findByText(/Open to referrals is off\./)).toBeTruthy();
    const revokeBody = bodyOf(callsTo(fetchMock, CONSENT_PATH, "POST")[1]!);
    expect(revokeBody).toMatchObject({ consent: false, source: "after_request", policyVersion: "open-referrals-v1" });
    expect(String(revokeBody.idempotencyKey)).toMatch(UUID);
  });

  it("keeps choices and the consent box disabled when the preview fails", async () => {
    const fetchMock = stubApi();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const method = init?.method ?? "GET";
      if (url.pathname === STATE_PATH) return json(200, { consent: false });
      if (url.pathname === OPTIONS_PATH) return json(200, optionsReply().body);
      if (url.pathname === PREVIEW_PATH) return json(409, { code: "selection_unavailable", error: "One of the companies or roles you chose is no longer available. Update your choices and try again." });
      throw new Error(`Unexpected ${method} ${url.pathname}`);
    });
    renderPrompt();
    fireEvent.click(await screen.findByRole("button", { name: "Choose companies and roles" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Platform Engineer" }));
    fireEvent.change(screen.getByLabelText("Job function"), { target: { value: "Engineering" } });
    fireEvent.change(screen.getByLabelText("Level"), { target: { value: "mid" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview what a referrer can see" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/no longer available/)).toBeTruthy();
    expect((screen.getByLabelText("Job function") as HTMLSelectElement).value).toBe("Engineering");
    expect((screen.getByRole("checkbox", { name: "Platform Engineer" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: /Show my anonymous card/ }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("checkbox", { name: /Show my anonymous card/ }) as HTMLInputElement).checked).toBe(false);
  });

  it("shows the offline state and disables preview without losing choices", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    stubApi();
    renderPrompt();
    fireEvent.click(await screen.findByRole("button", { name: "Choose companies and roles" }));
    expect(await screen.findByText("You're offline. Your choices stay here; reconnect to preview or turn this on.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Preview what a referrer can see" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("stays quiet after a sent request when the seeker is already on", async () => {
    const fetchMock = stubApi();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (new URL(String(input), "http://localhost").pathname === STATE_PATH) {
        return json(200, { consent: true, profile: PROFILE, targets: [{ companySlug: "acme", roleIds: [11] }] });
      }
      throw new Error("Only the state read is needed");
    });
    renderPrompt();
    await waitFor(() => expect(callsTo(fetchMock, STATE_PATH)).toHaveLength(1));
    expect(screen.queryByText("Let other verified employees at Acme find you too?")).toBeNull();
    expect(callsTo(fetchMock, OPTIONS_PATH)).toHaveLength(0);
  });

  it("settings surface shows the active state and revokes at once", async () => {
    const fetchMock = stubApi();
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === STATE_PATH) return json(200, { consent: true, profile: PROFILE, targets: [{ companySlug: "acme", roleIds: [11] }] });
      if (url.pathname === CONSENT_PATH) return json(...(Object.values(stateFrom(JSON.parse(String(init?.body)) as Record<string, unknown>)) as [number, unknown]));
      throw new Error(`Unexpected ${url.pathname}`);
    });
    renderPrompt({ source: "settings", companySlug: null, companyName: null });
    expect(await screen.findByText("You're on for Open to referrals.")).toBeTruthy();
    expect(screen.getByText("Engineering · Mid-level · Remote")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn off Open to referrals" }));
    expect(await screen.findByText("Open to referrals is off. Your card is no longer shown.")).toBeTruthy();
    const revoke = bodyOf(callsTo(fetchMock, CONSENT_PATH, "POST")[0]!);
    expect(revoke).toMatchObject({ consent: false, source: "settings" });
  });

  it("hides the after-request prompt for a company that is not eligible", async () => {
    const fetchMock = stubApi();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === STATE_PATH) return json(200, { consent: false });
      if (url.pathname === OPTIONS_PATH) return json(404, { code: "company_unavailable", error: "This company is not available for Open to referrals." });
      throw new Error(`Unexpected ${url.pathname}`);
    });
    renderPrompt();
    await waitFor(() => expect(callsTo(fetchMock, OPTIONS_PATH)).toHaveLength(1));
    expect(screen.queryByText("Let other verified employees at Acme find you too?")).toBeNull();
  });

  it("announces the Open to referrals dialog state on its trigger (D-153, D-437)", async () => {
    stubApi();
    renderPrompt();
    const trigger = await screen.findByRole("button", { name: "Choose companies and roles" });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });
});
