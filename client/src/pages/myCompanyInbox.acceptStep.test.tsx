// @vitest-environment jsdom
// FIRSTVISIT-accept-confirm (DESIGN.md rule 15: "keys open confirm steps and never commit"). Accepting a request
// shares names both ways and hands the referrer the resume, and it cannot be taken back. In the queue one press of
// A, or one click, used to do all of that and to send the official-process confirmation on the referrer's behalf.
// The queue now asks the same two-step question as the conversation page: the button and the A key open the accept
// step; only its own Accept, after the official-process line is ticked, accepts.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MyCompanyInbox from "./MyCompanyInbox";

const { go, getToken } = vi.hoisted(() => ({ go: vi.fn(), getToken: vi.fn().mockResolvedValue("quillmint-test-token") }));

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isSignedIn: true, getToken }),
  useUser: () => ({ user: { emailAddresses: [{ emailAddress: "reviewer@quillmint.example", verification: { status: "verified" } }] } }),
}));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/queue", go],
  useSearch: () => "",
}));
vi.mock("@/hooks/useReferrerAccess", () => ({
  useReferrerAccess: () => ({ status: "verified", access: { verified: true, domain: "quillmint.example", companyName: "Quillmint", companyInitials: "Q" } }),
}));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <div>Account</div> }));
vi.mock("@/components/Brand", () => ({ Brand: () => <div>skipwait.me</div>, LogoMark: () => <div data-skipwait-logo-mark="true" /> }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const first = { id: 41, targetRoleUrl: "https://jobs.quillmint.example/product-designer", companyDomain: "quillmint.example", companyName: "Quillmint", status: "pending", createdAt: new Date().toISOString(), attachmentCount: 1, isClaimedByYou: false, publicRef: "R-QM41", jobTitle: "Product Designer" };
const second = { ...first, id: 42, publicRef: "R-QM42", jobTitle: "Senior Product Designer" };
const previewOf = (id: number) => ({ id, candidateName: "PRIVATE SEEKER NAME", candidateMessage: "I led Quillmint-scale product launches. I build clear systems with measurable outcomes.", targetRoleUrl: first.targetRoleUrl, attachments: [{ id: 1, fileName: "portfolio.pdf" }], publicRef: id === 41 ? "R-QM41" : "R-QM42" });
const answer = (payload: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => payload });

function stubFetch({ holdPreview = false }: { holdPreview?: boolean } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/pre-accept-question")) return answer({ state: "unavailable" });
    if (url.includes("/claim") && init?.method === "POST") return answer({ requestId: url.includes("/42/") ? 42 : 41, claimed: true, replayed: false });
    if (url.includes("/one-click-review") && init?.method === "POST") return answer({ status: "approved", vouchBasis: JSON.parse(String(init.body)).vouchBasis ?? null, replayed: false });
    if (url.includes("/preview")) return holdPreview ? new Promise(() => {}) : answer({ request: previewOf(url.includes("/42/") ? 42 : 41) });
    if (url.includes("/inbox?scope=new")) return answer({ requests: [first, second] });
    if (url.includes("/inbox?scope=saved")) return answer({ requests: [] });
    if (url.includes("/api/referrer/home")) return answer({ home: { routing: { state: "active" } } });
    if (url.includes("/api/referrer-preferences")) return answer({ preferences: { notifyNewAsk: false } });
    return answer({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const reviewPosts = (fetchMock: ReturnType<typeof stubFetch>) => fetchMock.mock.calls.filter(([url, init]) => String(url).includes("/one-click-review") && init?.method === "POST");

async function openFirstRequest({ waitForPreview = true } = {}) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MyCompanyInbox /></QueryClientProvider>);
  fireEvent.click((await screen.findAllByRole("button", { name: /^Product Designer/ }))[0]);
  const opener = await screen.findByRole("button", { name: /Accept & connect/ });
  if (waitForPreview) await waitFor(() => expect(opener.getAttribute("aria-disabled")).not.toBe("true"));
  return opener;
}
const step = () => screen.queryByRole("group", { name: "Accept this request" });
const openStep = () => { const group = step(); if (!group) throw new Error("the accept step is not open"); return group; };

afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks();
  // One test gives jsdom a scrollIntoView to observe; no other test should inherit it.
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

describe("accepting from the referral queue is two steps (FIRSTVISIT-accept-confirm)", () => {
  it("the A key opens the accept step and never accepts, however often it is pressed", async () => {
    const fetchMock = stubFetch();
    await openFirstRequest();
    expect(step()).toBeNull();
    fireEvent.keyDown(window, { key: "a" });
    const group = openStep();
    expect(within(group).getByText("Accept this request?")).toBeTruthy();
    expect(within(group).getByText("You’ll both see names, and you’ll get the resume.")).toBeTruthy();
    // A second and third A, and Enter on the page, still accept nothing: the step's own Accept is the only way.
    fireEvent.keyDown(window, { key: "a" });
    fireEvent.keyDown(window, { key: "A" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(reviewPosts(fetchMock)).toHaveLength(0);
    expect(go).not.toHaveBeenCalled();
    // Nothing private was shown by opening the step.
    expect(document.body.textContent).not.toContain("PRIVATE SEEKER NAME");
    expect(document.body.textContent).not.toContain("portfolio.pdf");
  });

  it("clicking Accept & connect opens the step; its Accept waits for the official-process line, then accepts once with the confirmation", async () => {
    const fetchMock = stubFetch();
    const opener = await openFirstRequest();
    fireEvent.click(opener);
    expect(reviewPosts(fetchMock)).toHaveLength(0);
    const group = openStep();
    const accept = within(group).getByRole("button", { name: "Accept" });
    // Unanswered and unticked: the control explains itself and a press does nothing.
    expect(accept.getAttribute("aria-disabled")).toBe("true");
    // REFER-honest-vouch: the honest answer is explicit and never preselected.
    expect(within(group).getAllByRole("radio").some(radio => (radio as HTMLInputElement).checked)).toBe(false);
    expect(screen.getByText("Choose how you know this person first")).toBeTruthy();
    fireEvent.click(accept);
    expect(reviewPosts(fetchMock)).toHaveLength(0);
    fireEvent.click(within(group).getByRole("radio", { name: "I know their work" }));
    expect(accept.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("Confirm the official process first")).toBeTruthy();
    fireEvent.click(accept);
    expect(reviewPosts(fetchMock)).toHaveLength(0);
    fireEvent.click(within(group).getByRole("checkbox", { name: /I’ll refer only through Quillmint’s official process and won’t accept anything in return\./ }));
    expect(accept.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(accept);
    fireEvent.click(accept);
    await waitFor(() => expect(go).toHaveBeenCalledWith("/conversation/41?from=inbox"));
    expect(reviewPosts(fetchMock)).toHaveLength(1);
    expect(JSON.parse(String(reviewPosts(fetchMock)[0]?.[1]?.body))).toEqual({ decision: "approved", ethicsConfirmed: true, vouchBasis: "known_work" });
  });

  it("names the step for assistive technology, moves focus into it and brings all of it into view", async () => {
    stubFetch();
    // jsdom has no layout and no scrollIntoView; the page asks for the whole step, not only the focused tick.
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, writable: true, value: scrollIntoView });
    const opener = await openFirstRequest();
    expect(opener.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(window, { key: "a" });
    const group = openStep();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(group);
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    expect(opener.getAttribute("aria-controls")).toBe(group.id);
    expect(group.id).toBeTruthy();
    // Focus lands on the step's first control, the unanswered "How do you know this person?"; focus selects nothing.
    expect(document.activeElement).toBe(within(group).getByRole("radio", { name: "I know their work" }));
    expect(within(group).getAllByRole("radio").some(radio => (radio as HTMLInputElement).checked)).toBe(false);
    // The opener stays the page's one black commit; the step's Accept is not a second one.
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(within(group).getByRole("button", { name: "Accept" }).hasAttribute("data-g-primary")).toBe(false);
  });

  it("Cancel and Escape close the step without accepting, and a reopened step starts unticked", async () => {
    const fetchMock = stubFetch();
    const opener = await openFirstRequest();
    fireEvent.click(opener);
    fireEvent.click(within(openStep()).getByRole("checkbox"));
    fireEvent.click(within(openStep()).getByRole("radio", { name: "Profile match: I haven’t worked with them" }));
    fireEvent.click(within(openStep()).getByRole("button", { name: "Cancel" }));
    expect(step()).toBeNull();
    fireEvent.keyDown(window, { key: "a" });
    expect((within(openStep()).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect(within(openStep()).getAllByRole("radio").some(radio => (radio as HTMLInputElement).checked)).toBe(false);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(step()).toBeNull();
    // Focus goes back to the button that opened the step.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Accept & connect/ }));
    expect(reviewPosts(fetchMock)).toHaveLength(0);
  });

  it("pauses the other shortcuts while the step is open", async () => {
    stubFetch();
    await openFirstRequest();
    fireEvent.keyDown(window, { key: "a" });
    fireEvent.keyDown(window, { key: "j" });
    fireEvent.keyDown(window, { key: "p" });
    // Still the first request, still the accept step, and no pass sheet.
    expect(document.querySelector("#ask-role")?.textContent).toContain("Product Designer");
    expect(document.querySelector("#ask-role")?.textContent).not.toContain("Senior");
    expect(step()).not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "Pass privately" })).toBeNull();
  });

  it("another request is another decision: the step and its tick do not carry over", async () => {
    const fetchMock = stubFetch();
    const opener = await openFirstRequest();
    fireEvent.click(opener);
    fireEvent.click(within(openStep()).getByRole("checkbox"));
    fireEvent.click(within(openStep()).getByRole("radio", { name: "I know their work" }));
    fireEvent.click((await screen.findAllByRole("button", { name: /^Senior Product Designer/ }))[0]);
    await waitFor(() => expect(document.querySelector("#ask-role")?.textContent).toContain("Senior Product Designer"));
    expect(step()).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: /Accept & connect/ }).getAttribute("aria-disabled")).not.toBe("true"));
    fireEvent.keyDown(window, { key: "a" });
    expect((within(openStep()).getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect(within(openStep()).getAllByRole("radio").some(radio => (radio as HTMLInputElement).checked)).toBe(false);
    expect(reviewPosts(fetchMock)).toHaveLength(0);
  });

  it("A does nothing until the request has been read", async () => {
    const fetchMock = stubFetch({ holdPreview: true });
    await openFirstRequest({ waitForPreview: false });
    fireEvent.keyDown(window, { key: "a" });
    expect(step()).toBeNull();
    expect(reviewPosts(fetchMock)).toHaveLength(0);
  });

  it("says what A does", async () => {
    stubFetch();
    await openFirstRequest();
    expect(screen.getByText(/A opens the accept step/)).toBeTruthy();
    expect(screen.queryByText(/A accept and connect/)).toBeNull();
  });

  // REFER-conversation-touch-targets (D-1311, DEVICE_PRINCIPLES §1 rule 2): the queue detail's Job posting link is
  // a 16px text box on a phone; it gets a 44px phone box (max-gdesk:min-h-11) with desktop unchanged.
  it("gives the queue Job posting link a 44px phone target", async () => {
    stubFetch();
    await openFirstRequest();
    const job = await screen.findByRole("link", { name: /jobs\.quillmint\.example\/product-designer/ });
    expect(job.className).toContain("max-gdesk:min-h-11");
    expect(job.className).toContain("max-gdesk:inline-flex");
  });

  // REFER-accept-ethics-target (D-437, DEVICE_PRINCIPLES §1 rule 2): the official-process line is the last gate before
  // Accept; at two-line phone widths the label is 40px tall. It takes a 44px phone box while desktop keeps today's height.
  it("gives the official-process line a 44px phone box", async () => {
    stubFetch();
    const opener = await openFirstRequest();
    fireEvent.click(opener);
    const group = openStep();
    const tick = within(group).getByRole("checkbox", { name: /official process/i });
    const line = tick.closest("label");
    expect(line?.className.split(/\s+/)).toEqual(expect.arrayContaining(["mt-3", "flex", "items-start", "max-gdesk:min-h-11"]));
  });

  // REFER-pending-actions-consent-band (27 Dec 2026): the queue decision row sits under the fixed consent card on
  // a first-visit phone, so it pays the band the card publishes; otherwise the card covers Accept & connect and
  // Pass privately and the buttons are not tappable.
  it("pays the consent band under the queue decision row so its controls clear the card", async () => {
    stubFetch();
    const opener = await openFirstRequest();
    const row = opener.parentElement;
    expect(row).toBeTruthy();
    expect(row?.className).toContain("pb-[var(--sw-consent-height,0px)]");
    expect(row?.className).toContain("scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
    expect(row && within(row).getByRole("button", { name: /Pass privately/ })).toBeTruthy();
  });
});

// REFER-clarify-claim-event (D-4600): the released pre-accept question panel only reads can_ask while the viewer
// holds a current claim event, and no live surface wrote one. Opening a pending request on the queue claims it once
// (the idempotent claim:<userId> operation), then remounts the panel so it reads can_ask; a refusal stays honest.
describe("opening a pending request claims it for review (REFER-clarify-claim-event)", () => {
  const deadline = new Date(Date.now() + 60 * 60_000).toISOString();
  const claimPosts = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url, init]) => String(url).includes("/claim") && (init as RequestInit | undefined)?.method === "POST");

  function stubClarifyFetch({ refuseClaim = false } = {}) {
    let claimed = false;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/pre-accept-question") && init?.method !== "POST") return answer(claimed ? { state: "can_ask", claimEventId: 77, replyDeadlineAt: deadline } : { state: "unavailable" });
      if (url.includes("/claim") && init?.method === "POST") {
        if (refuseClaim) return { ok: false, status: 409, json: async () => ({ error: "You can hold 5 asks at once. Accept or pass one of them first." }) };
        claimed = true;
        return answer({ requestId: url.includes("/42/") ? 42 : 41, claimed: true, replayed: false });
      }
      if (url.includes("/preview")) return answer({ request: previewOf(url.includes("/42/") ? 42 : 41) });
      if (url.includes("/inbox?scope=new")) return answer({ requests: [first, second] });
      if (url.includes("/inbox?scope=saved")) return answer({ requests: [] });
      if (url.includes("/api/referrer/home")) return answer({ home: { routing: { state: "active" } } });
      if (url.includes("/api/referrer-preferences")) return answer({ preferences: { notifyNewAsk: false } });
      return answer({});
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MyCompanyInbox /></QueryClientProvider>);

  it("selecting a pending request posts the claim once and the released panel then offers the anonymous question", async () => {
    const fetchMock = stubClarifyFetch();
    mount();
    fireEvent.click((await screen.findAllByRole("button", { name: /^Product Designer/ }))[0]);
    const ask = await screen.findByRole("button", { name: "Ask one anonymous question" });
    expect(claimPosts(fetchMock)).toHaveLength(1);
    expect(String(claimPosts(fetchMock)[0]?.[0])).toBe("/api/company-referrals/41/claim");
    expect(claimPosts(fetchMock)[0]?.[1]).toMatchObject({ method: "POST" });
    // Opening the composer and re-rendering the same review posts no second claim.
    fireEvent.click(ask);
    expect(await screen.findByLabelText("Your question")).toBeTruthy();
    expect(claimPosts(fetchMock)).toHaveLength(1);
  });

  it("a refused claim shows its existing message and the request stays readable and decidable", async () => {
    const fetchMock = stubClarifyFetch({ refuseClaim: true });
    mount();
    fireEvent.click((await screen.findAllByRole("button", { name: /^Product Designer/ }))[0]);
    expect(await screen.findByText("You can hold 5 asks at once. Accept or pass one of them first.")).toBeTruthy();
    await waitFor(() => expect(document.body.textContent).toContain("I led Quillmint-scale product launches"));
    expect(screen.queryByRole("button", { name: "Ask one anonymous question" })).toBeNull();
    const opener = await screen.findByRole("button", { name: /Accept & connect/ });
    await waitFor(() => expect(opener.getAttribute("aria-disabled")).not.toBe("true"));
    expect(claimPosts(fetchMock)).toHaveLength(1);
  });
});
