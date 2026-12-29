// @vitest-environment jsdom
// REASONS-coach-ui-qa (D-094/D-431): the real explore AskDrawer mounts the
// click-only coaching control. Coaching is explicit, keyed, independent of
// Send and of the seeker's reasons; both the drawer's Send and its failure
// states leave the normal composer untouched while the shared switch stays off.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAUNCH_COMPANY_SEED } from "@shared/companyDirectorySeed";
import type { PublicCompany } from "@shared/companies";
import { REASONS_COACH_HELP, REASONS_COACH_LABEL, REASONS_COACH_LIMIT_MESSAGE, type ReasonsCoachResponse } from "@shared/reasonsCoach";
import type { WhyMeReasons } from "@shared/whyMe";
import { AskDrawer, type AskDrawerProps } from "./AskDrawer";

const feature = vi.hoisted(() => ({ enabled: false }));
vi.mock("@shared/reasonsCoach", async importOriginal => ({
  ...await importOriginal<typeof import("@shared/reasonsCoach")>(),
  get REASONS_COACH_ENABLED() { return feature.enabled; },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ getToken: async () => "synthetic-token" }) }));
vi.mock("@/lib/sentry", () => ({ captureClientError: vi.fn() }));
vi.mock("@/lib/flags", () => ({ get BYOR_LINK() { return false; } }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useLocation: () => ["/explore/wipro", vi.fn()],
}));
vi.mock("@/components/requests/askInviteApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/components/requests/askInviteApi")>(),
  createAskInvite: vi.fn(),
  revokeAskInvite: vi.fn(),
}));

const REASONS: WhyMeReasons = ["I improved the workflow.", "I know the product.", "I work with designers."];
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const response = (questions: ReasonsCoachResponse["questions"], status = 200) => new Response(JSON.stringify({ questions }), { status });
// Only the coach's own requests reach fetchMock, so its call counts are coaching requests (#3041). The drawer's
// other sections read their own endpoints: the job link's preview after a 450 ms debounce (a slow runner reaches
// it mid-test) and, while Referral Circles is on, WARM-first-routing's circle coverage. Those are answered "not
// found" and recorded; any request outside COMPOSER_READS fails the test, so the drawer gains no unexpected call.
const COACH_PATH = "/api/ask/reasons-coach";
// FUNNEL-drawer-open: opening the drawer reports one closed-set step to the public counter, which is an expected call
// rather than an unexpected one - the counter is the point of it, and the server answers 204 whether it counted or not.
const COMPOSER_READS = new Set(["/api/job-link/preview", "/api/circles", "/api/funnel/step"]);
const fetchMock = vi.fn<typeof fetch>();
const otherRequests: string[] = [];
const routedFetch: typeof fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === COACH_PATH) return fetchMock(input, init);
  otherRequests.push(url);
  return Promise.resolve(new Response(null, { status: 404 }));
};

function wipro(): PublicCompany {
  const seed = LAUNCH_COMPANY_SEED.find(item => item.slug === "wipro");
  if (!seed) throw new Error("missing wipro seed");
  return { slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: [...seed.functions], blurb: seed.blurb, domains: [...seed.domains], openToReferrals: true };
}

const JOB_URL = "https://careers.wipro.com/jobs/1234567-product-designer";

function Harness({ signedIn = true, sendBlocked, onSend = vi.fn(), url = JOB_URL }: { signedIn?: boolean; sendBlocked?: string; onSend?: (reasons: WhyMeReasons) => void; url?: string }) {
  const [reasons, setReasons] = React.useState<WhyMeReasons>(REASONS);
  const props: AskDrawerProps = {
    open: true,
    onOpenChange: vi.fn(),
    company: wipro(),
    context: "Product Designer",
    signedIn,
    url,
    onUrlChange: vi.fn(),
    onUrlBlur: vi.fn(),
    hint: null,
    resume: { name: "ada-resume.pdf" },
    onPickResume: vi.fn(),
    resumeError: "",
    reasons,
    onReasonChange: (index, value) => setReasons(current => index === 0 ? [value, current[1], current[2]]
      : index === 1 ? [current[0], value, current[2]] : [current[0], current[1], value]),
    reasonsError: "",
    work: { pieces: [], state: "ready", selected: [], limit: 3, notice: "", reload: vi.fn(), toggle: vi.fn() },
    watch: null,
    cost: { line: "Uses 1 referral from your plan.", detail: "Nothing is used until a verified employee can see it.", blockedReason: null },
    topUp: null,
    sendLabel: "Send referral request",
    sendBusyLabel: "Sending your referral request…",
    sending: false,
    sendBlocked,
    onSend: () => onSend(reasons),
    onSaveDraft: null,
    draftState: "idle",
    error: null,
    sent: null,
    onAnother: vi.fn(),
  };
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}><AskDrawer {...props} /></QueryClientProvider>;
}

const renderDrawer = (props: { signedIn?: boolean; sendBlocked?: string; onSend?: (reasons: WhyMeReasons) => void; url?: string } = {}) => render(<Harness {...props} />);

beforeEach(() => { feature.enabled = false; fetchMock.mockReset(); otherRequests.length = 0; vi.stubGlobal("fetch", routedFetch); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  expect(otherRequests.filter(url => !COMPOSER_READS.has(url)), "unexpected composer requests").toEqual([]);
});

describe("AskDrawer reasons coaching (D-094)", () => {
  it("mounts no coach control with the switch off or signed out and keeps the drawer's Send unchanged", () => {
    const sends = vi.fn();
    const { rerender } = renderDrawer({ onSend: sends });
    expect(screen.queryByRole("button", { name: "Sharpen this" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
    expect(sends).toHaveBeenCalledWith(REASONS);
    feature.enabled = true;
    rerender(<Harness signedIn={false} onSend={sends} />);
    expect(screen.queryByRole("button", { name: "Sharpen this" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requests only on a deliberate press with one UUID key and leaves the drawer, reasons and Send working while it is slow", async () => {
    feature.enabled = true;
    const sends = vi.fn();
    let finish: ((value: Response) => void) | undefined;
    fetchMock.mockImplementation(() => new Promise<Response>(resolve => { finish = resolve; }));
    renderDrawer({ onSend: sends });
    expect(fetchMock).not.toHaveBeenCalled();
    const firstReason = screen.getByPlaceholderText(/One result/);
    fireEvent.change(firstReason, { target: { value: REASONS[0] } });
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sharpen this" }));
    const pending = await screen.findByRole("button", { name: "Finding questions…" });
    expect(pending.getAttribute("aria-busy")).toBe("true");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    const headers = init?.headers as Record<string, string>;
    expect(url).toBe("/api/ask/reasons-coach");
    expect(headers["Idempotency-Key"]).toMatch(UUID_V4);
    expect(JSON.parse(String(init?.body))).toEqual({ reasons: REASONS, companyName: "Wipro" });

    // Send is independent while coaching is pending: same reasons, same button.
    const send = screen.getByRole("button", { name: "Send referral request" });
    expect(send).toBeTruthy();
    fireEvent.click(send);
    expect(sends).toHaveBeenCalledTimes(1);
    expect(sends).toHaveBeenCalledWith(REASONS);

    finish?.(response(["Which result did you get there?"]));
    expect(await screen.findByText("Which result did you get there?")).toBeTruthy();
    expect(screen.getByText(REASONS_COACH_LABEL)).toBeTruthy();
    expect(screen.getByDisplayValue(REASONS[0])).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss coaching" }));
    await waitFor(() => expect(screen.queryByText("Which result did you get there?")).toBeNull());
    expect(screen.getByDisplayValue(REASONS[0])).toBeTruthy();

    // A fresh press is a fresh attempt with a new key.
    fetchMock.mockResolvedValueOnce(response(["What changed as a result?"]));
    fireEvent.click(screen.getByRole("button", { name: "Sharpen this" }));
    expect(await screen.findByText("What changed as a result?")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondHeaders = fetchMock.mock.calls[1]?.[1]?.headers as Record<string, string>;
    expect(secondHeaders["Idempotency-Key"]).toMatch(UUID_V4);
    expect(secondHeaders["Idempotency-Key"]).not.toBe(headers["Idempotency-Key"]);
  });

  it("stays on the drawer's help line for empty, 429, 503 and offline answers without blocking Send", async () => {
    feature.enabled = true;
    for (const kind of ["empty", "limit", "http", "network"] as const) {
      fetchMock.mockReset();
      if (kind === "empty") fetchMock.mockResolvedValue(response([]));
      else if (kind === "limit") fetchMock.mockResolvedValue(response([], 429));
      else if (kind === "http") fetchMock.mockResolvedValue(response([], 503));
      else fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
      const sends = vi.fn();
      renderDrawer({ onSend: sends });
      fireEvent.click(screen.getByRole("button", { name: "Sharpen this" }));
      const expected = kind === "limit" ? REASONS_COACH_LIMIT_MESSAGE : REASONS_COACH_HELP;
      expect(await screen.findByText(expected), kind).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("button", { name: "Send referral request" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Send referral request" }));
      expect(sends, kind).toHaveBeenCalledWith(REASONS);
      cleanup();
    }
  });

  it("counts only coaching requests when the job link's debounced preview read lands between two presses (#3041)", async () => {
    feature.enabled = true;
    fetchMock.mockResolvedValueOnce(response(["Which result did you get there?"])).mockResolvedValueOnce(response(["What changed as a result?"]));
    // Its own link, so no earlier test's cached or coalesced preview stands in for this read.
    renderDrawer({ url: "https://careers.wipro.com/jobs/7654321-product-designer" });
    fireEvent.click(screen.getByRole("button", { name: "Sharpen this" }));
    expect(await screen.findByText("Which result did you get there?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss coaching" }));
    await waitFor(() => expect(screen.queryByText("Which result did you get there?")).toBeNull());
    // What a slow runner does: the preview's debounce elapses between the two presses.
    await waitFor(() => expect(otherRequests).toContain("/api/job-link/preview"), { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: "Sharpen this" }));
    expect(await screen.findByText("What changed as a result?")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([COACH_PATH, COACH_PATH]);
  });

  it("discards a late answer after the seeker edits a reason and never changes the seeker's words", async () => {
    feature.enabled = true;
    let finish: ((value: Response) => void) | undefined;
    fetchMock.mockImplementation(() => new Promise<Response>(resolve => { finish = resolve; }));
    renderDrawer();
    fireEvent.click(screen.getByRole("button", { name: "Sharpen this" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByPlaceholderText(/Another result/), { target: { value: "I shipped a new checkout flow." } });
    finish?.(response(["Which result did you get there?"]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sharpen this" }).getAttribute("aria-busy")).not.toBe("true"));
    expect(screen.queryByText("Which result did you get there?")).toBeNull();
    expect(screen.getByDisplayValue("I shipped a new checkout flow.")).toBeTruthy();
    expect(screen.queryByText(REASONS_COACH_LABEL)).toBeNull();
  });
});
