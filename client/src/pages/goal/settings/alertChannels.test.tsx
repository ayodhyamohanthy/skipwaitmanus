// @vitest-environment jsdom
// ALERTS-channels-ui (D-571, packet docs/plans/ALERTS-channels.md §7): the
// "Alerts beyond email" settings section stays hidden while the switches are
// off; with them on it connects Slack/Microsoft Teams webhooks, runs the
// WhatsApp phone + six-digit code flow, shows only masked destinations and
// handles loading, error, signed-out and offline states.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import AlertChannelsSettings, { AlertsBeyondEmail } from "./alertChannels";
import NotificationsSection from "./NotificationsSection";

vi.mock("@/hooks/useReferrerAccess", () => ({
  referrerAccessKey: (userId: string | null) => ["referrer-access", userId],
  useReferrerAccess: () => ({ status: "unverified", access: { verified: false, verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null } }),
}));

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
const destination = (over: Record<string, unknown> = {}) => ({ channel: "slack", status: "active", hint: "https://hooks.slack.com/…", ...over });
type FetchHandler = (init?: RequestInit) => { ok: boolean; status: number; json(): Promise<unknown> };

function mockFetch(overrides: Record<string, FetchHandler> = {}) {
  const fetch = vi.fn(async (input: unknown, init?: RequestInit) => {
    const key = `${(init?.method ?? "GET").toUpperCase()} ${String(input)}`;
    const handler = overrides[key];
    if (handler) return handler(init);
    if (key === "GET /api/alert-channels") return json({ destination: null });
    if (key === "DELETE /api/alert-channels") return json({ destination: null });
    if (key === "PUT /api/alert-channels/slack") return json({ destination: destination() });
    if (key === "PUT /api/alert-channels/teams") return json({ destination: destination({ channel: "teams", hint: "https://acme.webhook.office.com/…" }) });
    return json({ error: "Not found" }, 404);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function renderSection(props: { online?: boolean; flags?: { channels: boolean; whatsapp: boolean } } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AlertsBeyondEmail getToken={async () => "tok"} online={props.online ?? true} flags={props.flags ?? { channels: true, whatsapp: false }} />
    </QueryClientProvider>,
  );
}

const inputValues = (container: HTMLElement) => Array.from(container.querySelectorAll("input")).map(input => (input as HTMLInputElement).value).join("|");

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Settings: Alerts beyond email", () => {
  it("renders nothing when the channels flag is off (the one-line rollback) and never calls the API", async () => {
    const fetch = mockFetch();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <AlertsBeyondEmail getToken={async () => "tok"} online flags={{ channels: false, whatsapp: false }} />
      </QueryClientProvider>,
    );
    expect(container.textContent).toBe("");
    expect(screen.queryByText("Alerts beyond email")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("renders the released Slack/Teams section from the shipped switch and reads the masked status", async () => {
    const fetch = mockFetch();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AlertChannelsSettings getToken={async () => "tok"} online />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "Alerts beyond email" })).toBeTruthy();
    await waitFor(() => expect(fetch.mock.calls.some(([url]) => String(url) === "/api/alert-channels")).toBe(true));
    expect(screen.getByLabelText("Slack webhook URL for daily alerts")).toBeTruthy();
    expect(screen.queryByText(/WhatsApp/i)).toBeNull();
  });

  it("connects a Slack webhook, shows only the masked status and clears the raw URL", { timeout: 15000 }, async () => {
    const fetch = mockFetch();
    const user = userEvent.setup();
    const { container } = renderSection();
    expect(await screen.findByRole("heading", { name: "Alerts beyond email" })).toBeTruthy();
    const input = await screen.findByLabelText("Slack webhook URL for daily alerts");
    expect(screen.getByText(/At most one channel message a day/i)).toBeTruthy();
    expect(screen.getByText(/Email stays on/i)).toBeTruthy();
    expect(screen.getByText(/never include your resume/i)).toBeTruthy();
    expect(screen.getByRole("group", { name: "Channel" }).tagName).toBe("FIELDSET");
    expect(input.className).toContain("min-h-11");
    await user.type(input, "https://example.com/webhook");
    expect(screen.getByRole("alert").textContent).toContain("Slack incoming webhooks start with https://hooks.slack.com/");
    expect(screen.getByRole("button", { name: "Connect Slack for daily alerts" }).getAttribute("aria-disabled")).toBe("true");
    await user.clear(input);
    await user.type(input, "https://hooks.slack.com/services/T000/B000/XXXX");
    await user.click(screen.getByRole("button", { name: "Connect Slack for daily alerts" }));
    await waitFor(() => expect(screen.getByText("Slack connected")).toBeTruthy());
    const put = fetch.mock.calls.find(([, init]) => (init as RequestInit)?.method === "PUT");
    expect(String(put?.[0])).toBe("/api/alert-channels/slack");
    expect(JSON.parse((put?.[1] as RequestInit).body as string)).toEqual({ webhookUrl: "https://hooks.slack.com/services/T000/B000/XXXX" });
    expect(screen.getByText("https://hooks.slack.com/…")).toBeTruthy();
    expect(container.textContent).not.toContain("services/T000");
    expect(screen.queryByLabelText("Slack webhook URL for daily alerts")).toBeNull();
  });

  it("validates and connects a Microsoft Teams webhook", { timeout: 15000 }, async () => {
    mockFetch();
    const user = userEvent.setup();
    renderSection();
    await screen.findByRole("radio", { name: /Microsoft Teams/i });
    await user.click(screen.getByRole("radio", { name: /Microsoft Teams/i }));
    const input = screen.getByLabelText("Microsoft Teams webhook URL");
    await user.type(input, "https://evil.example/webhook");
    expect(screen.getByRole("alert").textContent).toContain("Use a Microsoft Teams webhook URL from webhook.office.com or logic.azure.com.");
    await user.clear(input);
    await user.type(input, "https://acme.webhook.office.com/webhookb2/abc");
    await user.click(screen.getByRole("button", { name: "Connect Microsoft Teams" }));
    await waitFor(() => expect(screen.getByText("Microsoft Teams connected")).toBeTruthy());
    expect(screen.getByText("https://acme.webhook.office.com/…")).toBeTruthy();
  });

  it("replaces an active channel and disconnects it", { timeout: 15000 }, async () => {
    const fetch = mockFetch({ "GET /api/alert-channels": () => json({ destination: destination() }) });
    const user = userEvent.setup();
    renderSection();
    expect(await screen.findByText("Slack connected")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Replace channel" }));
    await user.click(screen.getByRole("radio", { name: /Microsoft Teams/i }));
    await user.type(screen.getByLabelText("Microsoft Teams webhook URL"), "https://acme.webhook.office.com/webhookb2/abc");
    await user.click(screen.getByRole("button", { name: "Connect Microsoft Teams" }));
    await waitFor(() => expect(screen.getByText("Microsoft Teams connected")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Disconnect alert channel" }));
    await waitFor(() => expect(screen.getByText("Your alert channel is disconnected.")).toBeTruthy());
    expect(screen.queryByText("Microsoft Teams connected")).toBeNull();
    expect(fetch.mock.calls.some(([, init]) => (init as RequestInit)?.method === "DELETE")).toBe(true);
  });

  it("shows WhatsApp only when its own switch is on", async () => {
    mockFetch();
    renderSection({ flags: { channels: true, whatsapp: false } });
    await screen.findByRole("heading", { name: "Alerts beyond email" });
    expect(screen.queryByRole("radio", { name: /WhatsApp/i })).toBeNull();
    cleanup();
    renderSection({ flags: { channels: true, whatsapp: true } });
    expect(await screen.findByRole("radio", { name: /WhatsApp/i })).toBeTruthy();
  });

  it("runs the WhatsApp phone, pending and six-digit verification flow without keeping the raw phone or code", { timeout: 15000 }, async () => {
    const fetch = mockFetch({
      "POST /api/alert-channels/whatsapp/start": () => json({ destination: destination({ channel: "whatsapp", status: "pending_verification", hint: "phone ending in 23" }) }, 202),
      "POST /api/alert-channels/whatsapp/verify": () => json({ destination: destination({ channel: "whatsapp", status: "active", hint: "phone ending in 23" }) }),
    });
    const user = userEvent.setup();
    const { container } = renderSection({ flags: { channels: true, whatsapp: true } });
    await screen.findByRole("radio", { name: /WhatsApp/i });
    await user.click(screen.getByRole("radio", { name: /WhatsApp/i }));
    const phone = screen.getByLabelText("WhatsApp phone number");
    await user.type(phone, "12ab");
    expect(screen.getByRole("alert").textContent).toContain("Enter a phone number in international format, like +14155550123.");
    await user.clear(phone);
    await user.type(phone, "+1 (415) 555-0123");
    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    await waitFor(() => expect(screen.getByText("WhatsApp verification pending")).toBeTruthy());
    const start = fetch.mock.calls.find(([url]) => String(url).endsWith("/whatsapp/start"));
    expect(JSON.parse((start?.[1] as RequestInit).body as string)).toEqual({ phone: "+14155550123" });
    expect(screen.getByText(/phone ending in 23/)).toBeTruthy();
    expect(screen.queryByLabelText("WhatsApp phone number")).toBeNull();
    expect(container.textContent).not.toContain("5550123");
    const codeInput = screen.getByLabelText("6-digit verification code");
    await user.type(codeInput, "12345");
    const verifyButton = screen.getByRole("button", { name: "Verify code" });
    expect(verifyButton.getAttribute("aria-disabled")).toBe("true");
    await user.type(codeInput, "6");
    await user.click(verifyButton);
    await waitFor(() => expect(screen.getByText("WhatsApp connected")).toBeTruthy());
    const verify = fetch.mock.calls.find(([url]) => String(url).endsWith("/whatsapp/verify"));
    expect(JSON.parse((verify?.[1] as RequestInit).body as string)).toEqual({ code: "123456" });
    expect(container.textContent).not.toContain("123456");
    expect(inputValues(container)).not.toContain("14155550123");
    expect(inputValues(container)).not.toContain("123456");
  });

  it("opens on the pending WhatsApp code form after a reload", { timeout: 15000 }, async () => {
    mockFetch({ "GET /api/alert-channels": () => json({ destination: destination({ channel: "whatsapp", status: "pending_verification", hint: "phone ending in 23" }) }) });
    renderSection({ flags: { channels: true, whatsapp: true } });
    expect(await screen.findByLabelText("6-digit verification code")).toBeTruthy();
    expect(screen.getByText("WhatsApp verification pending")).toBeTruthy();
  });

  it("shows loading, error with retry, signed-out, hidden-on-404 and offline states", { timeout: 15000 }, async () => {
    mockFetch();
    const first = renderSection();
    expect(screen.getByText("Checking your alert channel…")).toBeTruthy();
    expect(await screen.findByLabelText("Slack webhook URL for daily alerts")).toBeTruthy();
    first.unmount();

    let calls = 0;
    mockFetch({ "GET /api/alert-channels": () => { calls += 1; return calls === 1 ? json({ error: "Server error" }, 500) : json({ destination: null }); } });
    renderSection();
    expect(await screen.findByText("We could not load your alert channel.")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Slack webhook URL for daily alerts")).toBeTruthy();
    cleanup();

    mockFetch({ "GET /api/alert-channels": () => json({ error: "Sign in required" }, 401) });
    renderSection();
    expect(await screen.findByText("Sign in to connect an alert channel.")).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    cleanup();

    mockFetch({ "GET /api/alert-channels": () => json({ error: "Not found" }, 404) });
    renderSection();
    await screen.findByRole("heading", { name: "Alerts beyond email" });
    await waitFor(() => expect(screen.queryByText("Alerts beyond email")).toBeNull());
    cleanup();

    const offlineFetch = mockFetch();
    renderSection({ online: false });
    expect(screen.getByText("You're offline. Reconnect to see or change your alert channel.")).toBeTruthy();
    expect(offlineFetch).not.toHaveBeenCalled();
  });

  it("shows a plain error sentence from the server without echoing the destination", { timeout: 15000 }, async () => {
    mockFetch({
      "PUT /api/alert-channels/slack": () => json({ error: "This Slack channel is already connected to another SkipWait account." }, 409),
    });
    const user = userEvent.setup();
    renderSection();
    const input = await screen.findByLabelText("Slack webhook URL for daily alerts");
    await user.type(input, "https://hooks.slack.com/services/T000/B000/XXXX");
    await user.click(screen.getByRole("button", { name: "Connect Slack for daily alerts" }));
    expect(await screen.findByText("This Slack channel is already connected to another SkipWait account.")).toBeTruthy();
    expect(screen.getByLabelText("Slack webhook URL for daily alerts")).toBeTruthy();
  });

  it("shows the released Alerts beyond email section inside Notifications while keeping email and push rows", async () => {
    const fetch = mockFetch({
      "GET /api/push/state": () => json({ version: 1, state: "unavailable", reason: "disabled" }),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <NotificationsSection getToken={async () => "tok"} online />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("heading", { name: "How we reach you" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Alerts beyond email" })).toBeTruthy();
    await waitFor(() => expect(fetch.mock.calls.some(([url]) => String(url) === "/api/alert-channels")).toBe(true));
    expect(fetch.mock.calls.some(([url]) => /\/api\/referrer-(preferences|slack-webhook)/.test(String(url)))).toBe(false);
    expect(screen.queryByText(/WhatsApp/i)).toBeNull();
  });

  // BUG-4968 (Refs #4968): a retained WhatsApp destination after a rollback must not offer verification
  // against a disabled route or promise delivery while the WhatsApp switch is off.
  it("with WhatsApp off, a retained pending WhatsApp destination shows no phone hint, code input or Verify action, and keeps Disconnect and Replace", async () => {
    const fetch = mockFetch({ "GET /api/alert-channels": () => json({ destination: destination({ channel: "whatsapp", status: "pending_verification", hint: "phone ending in 23" }) }) });
    renderSection({ flags: { channels: true, whatsapp: false } });
    expect(await screen.findByText("WhatsApp alerts are off")).toBeTruthy();
    expect(screen.queryByText(/phone ending in 23/)).toBeNull();
    expect(screen.queryByLabelText("6-digit verification code")).toBeNull();
    expect(screen.queryByRole("button", { name: "Verify code" })).toBeNull();
    expect(screen.queryByText("WhatsApp verification pending")).toBeNull();
    expect(screen.getByRole("button", { name: "Disconnect alert channel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replace channel" })).toBeTruthy();
    expect(fetch.mock.calls.some(([, init]) => { const method = (init as RequestInit | undefined)?.method; return Boolean(method) && method !== "GET"; })).toBe(false);
  });

  it("with WhatsApp off, a retained active WhatsApp destination shows no phone hint or delivery promise, and keeps Disconnect and Replace", async () => {
    const fetch = mockFetch({ "GET /api/alert-channels": () => json({ destination: destination({ channel: "whatsapp", status: "active", hint: "phone ending in 23" }) }) });
    renderSection({ flags: { channels: true, whatsapp: false } });
    expect(await screen.findByText("WhatsApp alerts are off")).toBeTruthy();
    expect(screen.queryByText(/phone ending in 23/)).toBeNull();
    expect(screen.queryByText("WhatsApp connected")).toBeNull();
    expect(screen.queryByText(/Your daily alert goes here/)).toBeNull();
    expect(screen.getByRole("button", { name: "Disconnect alert channel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replace channel" })).toBeTruthy();
    expect(fetch.mock.calls.some(([, init]) => { const method = (init as RequestInit | undefined)?.method; return Boolean(method) && method !== "GET"; })).toBe(false);
  });

  it("with WhatsApp off, Replace on a retained WhatsApp destination offers Slack and Teams, not WhatsApp", async () => {
    mockFetch({ "GET /api/alert-channels": () => json({ destination: destination({ channel: "whatsapp", status: "active", hint: "phone ending in 23" }) }) });
    const user = userEvent.setup();
    renderSection({ flags: { channels: true, whatsapp: false } });
    await screen.findByText("WhatsApp alerts are off");
    await user.click(screen.getByRole("button", { name: "Replace channel" }));
    expect(screen.getByRole("radio", { name: /Slack/i })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Microsoft Teams/i })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /WhatsApp/i })).toBeNull();
  });

  it("with WhatsApp off, Disconnect on a retained WhatsApp destination calls DELETE and clears the panel", async () => {
    const fetch = mockFetch({ "GET /api/alert-channels": () => json({ destination: destination({ channel: "whatsapp", status: "active", hint: "phone ending in 23" }) }) });
    const user = userEvent.setup();
    renderSection({ flags: { channels: true, whatsapp: false } });
    await screen.findByText("WhatsApp alerts are off");
    await user.click(screen.getByRole("button", { name: "Disconnect alert channel" }));
    await waitFor(() => expect(screen.getByText("Your alert channel is disconnected.")).toBeTruthy());
    expect(fetch.mock.calls.some(([, init]) => (init as RequestInit)?.method === "DELETE")).toBe(true);
  });
});
