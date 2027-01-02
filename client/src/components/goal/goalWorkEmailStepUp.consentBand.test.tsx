// @vitest-environment jsdom
// REFER-stepup-band (D-99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999998):
// on a first-visit phone the pinned cookie notice covers the in-session work-email step-up's one black commit —
// `Send code` sits at y 678-722 under the card at 390x844 on /referrer-setup, and after the browser's own
// `scrollIntoView({ block: "nearest" })` it lands behind the card at 375x667, 360x640 and 320x568 on
// /referrer-setup, /queue and /referrer. The notice publishes the space it covers as `--sw-consent-height`;
// the two sections collapse their vertical spacing by that band, pay the band as their bottom reserve and
// give their primary controls the band's scroll margin. Every expression resolves to today's value at a
// 0px band, so a returning visitor's layout is unchanged.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoalWorkEmailStepUp } from "./GoalWorkEmailStepUp";

vi.mock("@/_core/auth", () => ({ useAuth: () => ({ isSignedIn: true, userId: "12", getToken: vi.fn().mockResolvedValue("t") }) }));

type Reply = { status: number; body: Record<string, unknown> };
let replies: Record<string, Reply[]>;
const fetchMock = vi.fn(async (url: string) => {
  const queue = replies[url] ?? [];
  const reply = queue.length > 1 ? queue.shift()! : queue[0];
  if (!reply) throw new TypeError("Failed to fetch");
  return { ok: reply.status < 400, status: reply.status, url, headers: new Headers({ "content-type": "application/json" }), json: async () => reply.body, text: async () => JSON.stringify(reply.body) };
});
const access = { verified: true, domain: "acme.com", companyName: "Acme", companyInitials: "AC", codeRequired: true };

function renderStepUp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><GoalWorkEmailStepUp access={access} /></QueryClientProvider>);
}

const BAND = "var(--sw-consent-height,0px)";
/** The top padding collapses by the band, so the commit is lifted clear on first load. */
const BAND_TOP = `max-gdesk:pt-[max(0px,calc(2rem-${BAND}))]`;
/** The bottom reserve: today's padding plus the space the notice covers. */
const BAND_PAD = `max-gdesk:pb-[calc(2rem+${BAND})]`;
/** The section's gap and the header's inner gap collapse by the band. */
const BAND_GAP = `max-gdesk:gap-[max(0px,calc(1.25rem-${BAND}))]`;
const BAND_HEAD_GAP = `max-gdesk:gap-[max(0px,calc(0.5rem-${BAND}))]`;
/** The scroll margin every primary control pays so `scrollIntoView({ block: "nearest" })` leaves it above the card. */
const BAND_SCROLL = `max-gdesk:scroll-mb-[calc(0.75rem+${BAND})]`;
/** REFER-stepup-band (live first-paint leg, D-99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999998):
 * the live consent band is 197px at 390x844 on /referrer-setup, so the form gap and the field's inner gap
 * collapse by the band too (0-band keeps today's 16px and 8px). */
const BAND_FORM_GAP = `max-gdesk:gap-[max(0px,calc(1rem-${BAND}))]`;
const BAND_FIELD_GAP = `max-gdesk:[&_[data-testid=goal-field]]:gap-[max(0px,calc(0.5rem-${BAND}))]`;
/** The heading and body line-height collapse toward their readable minimum by the band (0px band keeps today's 28px / 24px). */
const BAND_HEADING_LEADING = `max-gdesk:leading-[max(1.25rem,calc(1.75rem-${BAND}))]`;
const BAND_BODY_LEADING = `max-gdesk:leading-[max(1.25rem,calc(1.5rem-${BAND}))]`;

const SENT: Reply = { status: 200, body: { sent: true, challengeId: "c".repeat(43), expiresAt: "2026-10-30T10:10:00.000Z" } };

beforeEach(() => {
  replies = { "/api/referrer/work-email/renewal": [{ status: 200, body: { renewalRequired: false } }] };
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("consent band on the in-session work-email step-up", () => {
  it("pays the band on the code step-up section, its header spacing and Send code / Confirm", async () => {
    replies["/api/referrer/step-up/send"] = [SENT];
    renderStepUp();
    const send = screen.getByRole("button", { name: "Send code" });
    expect(send.getAttribute("data-g-primary")).toBe("true");
    expect(send.className).toContain(BAND_SCROLL);

    const section = send.closest("section") as HTMLElement | null;
    expect(section?.getAttribute("data-skipwait-screen")).toBe("referrer-step-up");
    expect(section?.className).toContain(BAND_TOP);
    expect(section?.className).toContain(BAND_PAD);
    expect(section?.className).toContain(BAND_GAP);

    const header = screen.getByRole("heading", { name: /Confirm you still work at Acme with a code/ }).parentElement;
    expect(header?.className).toContain(BAND_HEAD_GAP);
    const heading = screen.getByRole("heading", { name: /Confirm you still work at Acme with a code/ });
    expect(heading.className).toContain(BAND_HEADING_LEADING);
    expect(screen.getByText(/Your requests and history stay as they are/).className).toContain(BAND_BODY_LEADING);
    const form = send.closest("form") as HTMLElement | null;
    expect(form?.className).toContain(BAND_FORM_GAP);
    expect(form?.className).toContain(BAND_FIELD_GAP);

    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "ref@acme.com" } });
    fireEvent.click(send);
    const confirm = await screen.findByRole("button", { name: "Confirm" });
    await waitFor(() => expect(confirm.getAttribute("data-g-primary")).toBe("true"));
    expect(confirm.className).toContain(BAND_SCROLL);
  });

  it("pays the band on the renewal section and its primary Email me a confirmation link", async () => {
    replies["/api/referrer/work-email/renewal"] = [{ status: 200, body: { renewalRequired: true } }];
    renderStepUp();
    const primary = await screen.findByRole("button", { name: "Email me a confirmation link" });
    expect(primary.getAttribute("data-g-primary")).toBe("true");
    expect(primary.className).toContain(BAND_SCROLL);

    const section = primary.closest("section") as HTMLElement | null;
    expect(section?.getAttribute("data-skipwait-screen")).toBe("referrer-work-email-renewal");
    expect(section?.className).toContain(BAND_TOP);
    expect(section?.className).toContain(BAND_PAD);
    expect(section?.className).toContain(BAND_GAP);

    const header = screen.getByRole("heading", { name: "Confirm you still work at Acme." }).parentElement;
    expect(header?.className).toContain(BAND_HEAD_GAP);
    const heading = screen.getByRole("heading", { name: "Confirm you still work at Acme." });
    expect(heading.className).toContain(BAND_HEADING_LEADING);
    expect(screen.getByText(/We'll email a one-click link/).className).toContain(BAND_BODY_LEADING);
  });
});
