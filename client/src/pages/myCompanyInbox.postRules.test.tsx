// @vitest-environment jsdom
// RULES-referrer-posts (D-517): the poster sees each rule beside the seeker's
// answers and can decline naming the rule the seeker did not follow.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MyCompanyInbox from "./MyCompanyInbox";
import { setDeviceNativeForTests } from "@/lib/deviceNative";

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

const baseItem = {
  id: 41,
  targetRoleUrl: "https://jobs.quillmint.example/product-designer",
  companyDomain: "quillmint.example",
  companyName: "Quillmint",
  status: "pending",
  createdAt: new Date().toISOString(),
  attachmentCount: 1,
  isClaimedByYou: false,
  publicRef: "R-QM41",
  jobTitle: "Product Designer",
};
const rules = [
  { kind: "check", text: "Meet every must-have in the job post" },
  { kind: "ask", text: "Tell me in one line why this role" },
];
const ruleAnswers = [
  { kind: "check", met: true },
  { kind: "ask", answer: "Payments platform team" },
];
const rulesPreview = {
  id: 41,
  candidateMessage: "I led Quillmint-scale product launches and shipped the payments review flow.",
  targetRoleUrl: baseItem.targetRoleUrl,
  attachments: [{ id: 1, fileName: "portfolio.pdf" }],
  publicRef: "R-QM41",
  rules,
  ruleAnswers,
  rulesStillMatch: true,
};

function response(payload: unknown, ok = true) {
  return { ok, status: ok ? 200 : 500, json: async () => payload };
}

function stubFetch(options: { preview?: unknown; review?: unknown } = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    // CLARIFY-release: the pre-accept panel is on; this fixture has no clarification.
    if (url.includes("/pre-accept-question")) return response({ state: "unavailable" });
    // VOUCH-evidence (D-572) shared evidence read: this fixture has no evidence.
    const evidenceId = url.match(/\/api\/company-referrals\/(\d+)\/evidence$/)?.[1];
    if (evidenceId) return response({ requestId: Number(evidenceId), pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } });
    if (url.includes("/one-click-review") && init?.method === "POST") {
      if (options.review && typeof options.review === "object" && "__error" in options.review) {
        return response({ error: (options.review as { __error: string }).__error }, false);
      }
      return response(options.review ?? { status: "declined", declineReason: "role_not_a_fit", declineMessage: "Didn't follow: Meet every must-have in the job post" });
    }
    if (url.includes("/preview")) return response(options.preview ?? { request: rulesPreview });
    if (url.includes("/inbox?scope=new")) return response({ requests: [baseItem] });
    if (url.includes("/inbox?scope=saved")) return response({ requests: [] });
    if (url.includes("/api/referrer/home")) return response({ home: { routing: { state: "active" } } });
    if (url.includes("/api/referrer-preferences")) return response({ preferences: { notifyNewAsk: false } });
    return response({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function Queue() {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MyCompanyInbox /></QueryClientProvider>;
}

async function openFirstAsk() {
  render(<Queue />);
  const asks = await screen.findAllByRole("button", { name: /Product Designer/ });
  fireEvent.click(asks[0]);
  const accept = await screen.findByRole("button", { name: /Accept & connect/ });
  await waitFor(() => expect(accept.getAttribute("aria-disabled")).not.toBe("true"));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  go.mockReset();
  setDeviceNativeForTests(null);
});

describe("rules requests in the referral queue (D-517)", () => {
  it("shows each rule beside the seeker's answer before the poster decides", async () => {
    stubFetch();
    await openFirstAsk();
    const review = await screen.findByTestId("post-rules-review");
    expect(review.textContent).toContain("2 rules before asking");
    expect(review.textContent).toContain("Meet every must-have in the job post");
    expect(review.textContent).toContain("Seeker confirmed they meet this.");
    expect(review.textContent).toContain("Tell me in one line why this role");
    expect(review.textContent).toContain("Payments platform team");
  });

  it("renders no rules block for a plain request without rules", async () => {
    stubFetch({ preview: { request: { ...rulesPreview, rules: undefined, ruleAnswers: undefined, rulesStillMatch: undefined } } });
    await openFirstAsk();
    expect(screen.queryByTestId("post-rules-review")).toBeNull();
  });

  it("declines naming the rule the seeker did not follow, with the chosen rule index", async () => {
    const fetchMock = stubFetch();
    await openFirstAsk();
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Didn't follow: Tell me in one line why this role" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/company-referrals/41/one-click-review",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ decision: "declined", declineReason: "role_not_a_fit", passReason: undefined, declineRuleIndex: 1 }) }),
    ));
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.getByText(/the rule you named/i)).toBeTruthy();
  });

  it("declines with Not a fit for this role as a null rule index", async () => {
    const fetchMock = stubFetch();
    await openFirstAsk();
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Not a fit for this role" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/company-referrals/41/one-click-review",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ decision: "declined", declineReason: "role_not_a_fit", passReason: undefined, declineRuleIndex: null }) }),
    ));
    // D-9998 (REFER-rules-decline-closed-copy): the server closed the rules request; the notice says so.
    expect(await screen.findByText("Declined. The request is closed, and the job seeker was told it was not a fit for this role - never your name.")).toBeTruthy();
    expect(screen.queryByText(/short private note/)).toBeNull();
  });

  it("still offers the general pass reasons beside the rule chips and posts those without a rule index", async () => {
    const fetchMock = stubFetch();
    await openFirstAsk();
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    expect(await screen.findByText(/Didn.t follow a rule\?/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /At capacity right now/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/company-referrals/41/one-click-review",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ decision: "declined", declineReason: "timing", passReason: "at_capacity" }) }),
    ));
    // A general pass on a rules request is still closed by the server; the notice says so.
    expect(await screen.findByText("Declined. The request is closed, and the job seeker was told it was not a fit for this role - never your name.")).toBeTruthy();
    expect(screen.queryByText(/short private note/)).toBeNull();
  });

  it("keeps the plain pass notice when the server answers passed (D-021, D-9998)", async () => {
    stubFetch({ preview: { request: { ...rulesPreview, rules: undefined, ruleAnswers: undefined, rulesStillMatch: undefined } }, review: { status: "passed", reopened: true } });
    await openFirstAsk();
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    fireEvent.click(await screen.findByRole("button", { name: /At capacity right now/ }));
    expect(await screen.findByText("Passed privately. The job seeker gets a short private note - never your name.")).toBeTruthy();
    expect(screen.queryByText(/The request is closed/)).toBeNull();
  });

  it("shows an inline error and keeps the request when the decline is refused", async () => {
    stubFetch({ review: { __error: "This referral request is no longer available" } });
    await openFirstAsk();
    fireEvent.click(screen.getByRole("button", { name: /Pass privately/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Didn't follow: Meet every must-have in the job post" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Pass failed");
    expect(alert.textContent).not.toContain("Accept failed");
    expect(alert.textContent).not.toMatch(/charged/i);
    expect(alert.textContent).toContain("Another employee accepted this request a moment earlier. Nothing changed for you.");
    expect(screen.getByRole("button", { name: /Accept & connect/ })).toBeTruthy();
  });
});
