// @vitest-environment jsdom
// REFER-conversation-rules (D-886, D-517 (4)): a rules request shows the poster's rules beside the
// seeker's answers on the deciding conversation page, and the pass flow offers the rule-named
// decline choices (phone GoalSheet and desktop GoalPassReasons), matching the queue.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReferrerConversation, type ReferrerConversationProps } from "./ReferrerConversation";

vi.mock("@/components/goal", async () => ({
  ...await vi.importActual<typeof import("@/components/goal")>("@/components/goal"),
  GoalAppShell: ({ children }: { children: React.ReactNode }) => <main className="g-scope">{children}</main>,
  useOnlineStatus: () => true,
}));
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: 77, getToken: async () => null, openSignIn: vi.fn() }),
  useUser: () => ({ user: null }),
  SignInButton: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("wouter", () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/clarity", () => ({ trackClarityEvent: vi.fn() }));
vi.mock("@/pages/explore/CareersPageLink", () => ({ CareersPageLink: () => null }));

const rules = [
  { kind: "check" as const, text: "Meet every must-have in the job post" },
  { kind: "ask" as const, text: "Tell me in one line why this role" },
];
const answers = [
  { kind: "check" as const, met: true as const },
  { kind: "ask" as const, answer: "I have shipped two payments platforms." },
];
const pending: NonNullable<ReferrerConversationProps["request"]> = {
  id: 601, title: "Platform Engineer", pitch: "I build reliable systems.", candidateName: null,
  targetRoleUrl: null, companyDomain: "example.com", companyName: "Example Works",
  companyInitials: "EW", jobFunction: "Engineering", status: "pending", referrerId: null,
  referrerMessage: null, createdAt: null, attachments: [], attachmentCount: 0,
};
const rulesRequest: NonNullable<ReferrerConversationProps["request"]> = { ...pending, rules, ruleAnswers: answers, rulesStillMatch: true };
const acceptedRequest: NonNullable<ReferrerConversationProps["request"]> = { ...pending, status: "approved", referrerId: 99 };

const onDeclineRule = vi.fn(async () => {});
const props: ReferrerConversationProps = {
  request: pending, role: "referrer-pending", viewerId: 77, failure: "", loading: false,
  onReload: vi.fn(), returnPath: "/inbox", passed: false, ownName: null,
  messages: [], messageError: "", referenceId: null, canMessage: false, draft: "", setDraft: vi.fn(),
  sending: false, onSend: vi.fn(), onAccept: async () => {}, onPass: async () => {}, onDeclineRule,
  onMarkReferred: async () => {}, onExtendReferredDeadline: async () => {}, onStepBack: async () => {},
};

function stubPhone(phone: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query === "(max-width: 640px)", media: query, addEventListener() {}, removeEventListener() {},
  }));
}

beforeEach(() => {
  onDeclineRule.mockClear();
  stubPhone(false);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).includes("/pre-accept-question")) return { ok: true, json: async () => ({ state: "unavailable" }) };
    return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("REFER-conversation-rules (D-886): rules and rule-named decline on the conversation page", () => {
  it("shows the poster's rules and the seeker's answers on the deciding conversation page", () => {
    render(<ReferrerConversation {...props} request={rulesRequest} />);
    const block = screen.getByTestId("post-rules-review");
    expect(within(block).getByText("2 rules before asking")).toBeTruthy();
    expect(within(block).getByText("Meet every must-have in the job post")).toBeTruthy();
    expect(within(block).getByText("Seeker confirmed they meet this.")).toBeTruthy();
    expect(within(block).getByText("Tell me in one line why this role")).toBeTruthy();
    expect(within(block).getByText("Answer: “I have shipped two payments platforms.”")).toBeTruthy();
  });

  // REFER-conversation-accept-step-scroll (owner, 26 Dec 2026): html { scroll-behavior: smooth } turned the step's
  // scrollIntoView into a ~3.5s glide on an S23 Ultra, because "auto" resolves to the element's computed behaviour.
  it("brings the accept step into view instantly rather than gliding to it", () => {
    const calls: (ScrollIntoViewOptions | boolean | undefined)[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, options?: ScrollIntoViewOptions | boolean) {
      calls.push(options);
    } as typeof Element.prototype.scrollIntoView;
    try {
      render(<ReferrerConversation {...props} />);
      fireEvent.click(screen.getByRole("button", { name: /Accept & connect/ }));
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[calls.length - 1]).toMatchObject({ block: "nearest", behavior: "instant" });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  // REFER-consent-clearance (owner, 26 Dec 2026): a first-time visitor's consent card is fixed over the bottom of the
  // screen and the accept group sat under it - visible and enabled and not tappable. The step pays the band the card
  // publishes, the same way the job page's dock does.
  it("pays the consent band under the accept step so its controls clear the card", () => {
    render(<ReferrerConversation {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /Accept & connect/ }));
    const step = document.getElementById("conversation-accept-step");
    expect(step).toBeTruthy();
    expect(step?.className).toContain("pb-[var(--sw-consent-height,0px)]");
    expect(step?.className).toContain("scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
  });

  // REFER-accept-ethics-target (D-437, DEVICE_PRINCIPLES §1 rule 2): the official-process line is the last gate before
  // Accept; at two-line phone widths the label is 40px tall. It takes a 44px phone box while desktop keeps today's height.
  it("gives the official-process line a 44px phone box", () => {
    render(<ReferrerConversation {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /Accept & connect/ }));
    const step = document.getElementById("conversation-accept-step");
    if (!step) throw new Error("the accept step is not open");
    const tick = within(step).getByRole("checkbox", { name: /official process/i });
    const line = tick.closest("label");
    expect(line?.className.split(/\s+/)).toEqual(expect.arrayContaining(["mt-3", "flex", "items-start", "max-gdesk:min-h-11"]));
  });

  // REFER-accepted-actions-consent-band (27 Dec 2026): the accepted action row sits under the same fixed consent
  // card on a first-visit phone as the inline steps, so it pays the band the card publishes; otherwise the card
  // covers Mark as referred and I can’t refer this after all and the buttons are not tappable.
  it("pays the consent band under the accepted action row so its controls clear the card", () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferrerConversation {...props} request={acceptedRequest} role="referrer-claimed" /></QueryClientProvider>);
    const markReferred = screen.getByRole("button", { name: /Mark as referred/ });
    const row = markReferred.parentElement;
    expect(row).toBeTruthy();
    expect(row?.className).toContain("pb-[var(--sw-consent-height,0px)]");
    expect(row?.className).toContain("scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
    expect(row && within(row).getByRole("button", { name: /I can.t refer this after all/ })).toBeTruthy();
  });

  // REFER-pending-actions-consent-band (27 Dec 2026): the pending opener row sits under the same fixed consent card
  // on a first-visit phone as the inline steps, so it pays the band the card publishes; otherwise the card covers
  // Accept & connect and Pass privately and the buttons are not tappable.
  it("pays the consent band under the pending action row so its controls clear the card", () => {
    render(<ReferrerConversation {...props} />);
    const accept = screen.getByRole("button", { name: /Accept & connect/ });
    const row = accept.parentElement;
    expect(row).toBeTruthy();
    expect(row?.className).toContain("pb-[var(--sw-consent-height,0px)]");
    expect(row?.className).toContain("scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]");
    expect(row && within(row).getByRole("button", { name: /Pass privately/ })).toBeTruthy();
  });

  it("renders no rules block for a plain request", () => {
    render(<ReferrerConversation {...props} />);
    expect(screen.queryByTestId("post-rules-review")).toBeNull();
  });

  it("offers the rule-named decline choices in the phone pass sheet and calls onDeclineRule with the rule index", async () => {
    stubPhone(true);
    render(<ReferrerConversation {...props} request={rulesRequest} />);
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    const choices = await screen.findByTestId("post-rules-decline");
    expect(within(choices).getByRole("button", { name: "Didn't follow: Meet every must-have in the job post" })).toBeTruthy();
    expect(within(choices).getByRole("button", { name: "Didn't follow: Tell me in one line why this role" })).toBeTruthy();
    expect(within(choices).getByRole("button", { name: "Not a fit for this role" })).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(7);
    fireEvent.click(within(choices).getByRole("button", { name: "Didn't follow: Tell me in one line why this role" }));
    await waitFor(() => expect(onDeclineRule).toHaveBeenCalledWith(1));
  });

  it("offers the rule-named decline choices in the desktop pass popover", async () => {
    render(<ReferrerConversation {...props} request={rulesRequest} />);
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    const choices = await screen.findByTestId("post-rules-decline");
    expect(within(choices).getByRole("button", { name: "Didn't follow: Meet every must-have in the job post" })).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(7);
    fireEvent.click(within(choices).getByRole("button", { name: "Didn't follow: Meet every must-have in the job post" }));
    await waitFor(() => expect(onDeclineRule).toHaveBeenCalledWith(0));
  });

  it("keeps the general pass reasons and no rule choices for a plain request", async () => {
    stubPhone(true);
    render(<ReferrerConversation {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    expect(screen.queryByTestId("post-rules-decline")).toBeNull();
    expect(screen.getAllByRole("radio")).toHaveLength(7);
  });

  it("starts clean after Cancel and reopening the desktop pass popover", async () => {
    render(<ReferrerConversation {...props} request={rulesRequest} />);
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    const first = await screen.findAllByRole("radio");
    fireEvent.click(first[2]);
    expect(first[2].getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryAllByRole("radio")).toHaveLength(0));
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    const reopened = await screen.findAllByRole("radio");
    expect(reopened.every(radio => radio.getAttribute("aria-checked") === "false")).toBe(true);
    expect(screen.getByRole("button", { name: /^Pass$/ }).getAttribute("aria-disabled")).toBe("true");
  });

  it("a digit typed in the pre-accept question textarea is not swallowed and preselects no pass reason", async () => {
    // #7639: the panel opens the ask only while Date.now() is before replyDeadlineAt
    // (PreAcceptQuestionPanel.tsx), so the deadline follows the test's clock instead of a fixed date that expires.
    const replyDeadlineAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/pre-accept-question")) return { ok: true, json: async () => ({ state: "can_ask", claimEventId: 500, replyDeadlineAt }) };
      return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
    }));
    render(<ReferrerConversation {...props} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask one anonymous question" }));
    const textarea = screen.getByLabelText("Your question");
    const event = new KeyboardEvent("keydown", { key: "3", bubbles: true, cancelable: true });
    textarea.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    const radios = await screen.findAllByRole("radio");
    expect(radios).toHaveLength(7);
    expect(radios.every(radio => radio.getAttribute("aria-checked") === "false")).toBe(true);
  });

  // REFER-conversation-touch-targets (D-1311, DEVICE_PRINCIPLES §1 rule 2): on a phone the job-posting link, the
  // resume attachment link and the two footer links are 16-20px text boxes and the message input is 40px tall.
  // Each gets a 44px phone box (max-gdesk:min-h-11 / max-gdesk:h-12), with desktop boxes unchanged.
  it("gives the conversation links and the message field a 44px phone target", () => {
    const withUrl = { ...pending, targetRoleUrl: "https://careers.example.com/jobs/1" };
    render(<ReferrerConversation {...props} request={withUrl} />);
    const job = screen.getByRole("link", { name: /Official job posting/ });
    expect(job.className).toContain("max-gdesk:min-h-11");
    const report = screen.getByRole("link", { name: "Report or block" });
    expect(report.className).toContain("max-gdesk:min-h-11");
    expect(report.className).toContain("max-gdesk:inline-flex");
    cleanup();

    const acceptedWithFile = { ...acceptedRequest, attachments: [{ id: 1, fileName: "resume.pdf", url: "https://example.test/resume.pdf" }] };
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferrerConversation {...props} request={acceptedWithFile} role="referrer-claimed" canMessage /></QueryClientProvider>);
    const file = screen.getByRole("link", { name: "resume.pdf" });
    expect(file.className).toContain("max-gdesk:min-h-11");
    expect(file.className).toContain("max-gdesk:inline-flex");
    const share = screen.getByRole("link", { name: "Share proof" });
    expect(share.className).toContain("max-gdesk:min-h-11");
    expect(share.className).toContain("max-gdesk:inline-flex");
    expect(screen.getByLabelText("Message").className).toContain("max-gdesk:h-12");
  });
});

// RULES-post-release-truth (D-517 (4), D-71000): an accepted rules request stays with its poster alone;
// stepping back closes it and never promises a colleague release.
describe("a rules request's step-back copy (D-517 (4))", () => {
  const renderWithClient = (next: ReferrerConversationProps) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ReferrerConversation {...next} /></QueryClientProvider>);

  it("the confirm says the request closes with its poster alone, not that it opens to colleagues", () => {
    renderWithClient({ ...props, request: { ...acceptedRequest, rulesPost: true }, role: "referrer-claimed", viewerId: 99 });
    fireEvent.click(screen.getByRole("button", { name: /I can.t refer this after all/ }));
    const step = document.getElementById("conversation-stepback-step");
    expect(step).toBeTruthy();
    expect(within(step as HTMLElement).getByText(/stays with its poster alone, so it closes and does not open to your colleagues/)).toBeTruthy();
    expect(within(step as HTMLElement).queryByText(/opens to your colleagues/)).toBeNull();
  });

  it("the stepped-back state says the request is closed, not open to colleagues", () => {
    renderWithClient({ ...props, request: { ...acceptedRequest, rulesPost: true }, role: "referrer-claimed", viewerId: 99, steppedBack: true });
    expect(screen.getByText(/This request stays with its poster alone, so it is closed and does not open to your colleagues/)).toBeTruthy();
    expect(screen.queryByText("They’ve been told kindly, and the request is open to your colleagues. No fault.")).toBeNull();
  });

  it("a plain accepted request keeps today's step-back copy", () => {
    renderWithClient({ ...props, request: acceptedRequest, role: "referrer-claimed", viewerId: 99 });
    fireEvent.click(screen.getByRole("button", { name: /I can.t refer this after all/ }));
    expect(screen.getByText("They’ll be told kindly, and the request opens to your colleagues. No fault.")).toBeTruthy();
    cleanup();
    renderWithClient({ ...props, request: acceptedRequest, role: "referrer-claimed", viewerId: 99, steppedBack: true });
    expect(screen.getByText("They’ve been told kindly, and the request is open to your colleagues. No fault.")).toBeTruthy();
  });
});
