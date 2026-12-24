// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferrerConversation, type ReferrerConversationProps } from "./ReferrerConversation";
import type { ThreadRequest } from "@/lib/threadApi";

const VIEWER_ID = 77;
const REQUEST_ID = 601;
const REFERRER_ID = 77;
const REFERENCE_ID = "ACME-9917";
const CANDIDATE_NAME = "Ada Byron";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: "77", getToken: async () => null }),
  useUser: () => ({ user: { fullName: "Asha Rao", primaryEmailAddress: { emailAddress: "asha@example.com" } } }),
}));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: "verified", access: { verified: true } }) }));
vi.mock("@/hooks/useCreditBalance", () => ({ useCreditBalance: () => ({ state: "ready", count: 3 }) }));
vi.mock("@/components/AccountMenu", () => ({ AccountMenu: () => <button type="button">Account menu</button> }));
vi.mock("wouter", () => ({
  useLocation: () => [`/conversation/${REQUEST_ID}`, vi.fn()],
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

function makeRequest(overrides: Partial<ThreadRequest> = {}): ThreadRequest {
  return {
    id: REQUEST_ID,
    title: "Platform Engineer",
    pitch: "I build reliable systems.",
    candidateName: CANDIDATE_NAME,
    targetRoleUrl: null,
    companyDomain: "example.com",
    companyName: "Example Works",
    companyInitials: "EW",
    jobFunction: "Engineering",
    status: "pending",
    referrerId: null,
    referrerMessage: null,
    createdAt: null,
    attachments: [],
    attachmentCount: 0,
    ...overrides,
  };
}

function acceptedRequest(overrides: Partial<ThreadRequest> = {}): ThreadRequest {
  return makeRequest({ status: "approved", referrerId: REFERRER_ID, ...overrides });
}

const baseProps: ReferrerConversationProps = {
  request: makeRequest(),
  role: "referrer-pending",
  viewerId: VIEWER_ID,
  failure: "",
  loading: false,
  onReload: vi.fn(),
  returnPath: "/inbox",
  passed: false,
  ownName: "Asha Rao",
  messages: [],
  messageError: "",
  referenceId: REFERENCE_ID,
  canMessage: false,
  draft: "",
  setDraft: vi.fn(),
  sending: false,
  onSend: vi.fn(),
  onAccept: async () => {},
  onPass: async () => {},
  onMarkReferred: async () => {},
  onExtendReferredDeadline: async () => {},
  onStepBack: async () => {},
};

function renderConversation(overrides: Partial<ReferrerConversationProps> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ReferrerConversation {...baseProps} {...overrides} />
    </QueryClientProvider>
  );
}

function reportHref(): string {
  return screen.getByRole("link", { name: "Report or block" }).getAttribute("href") ?? "";
}

afterEach(cleanup);

describe("REFER-report-block-entry: referrer conversation Report or block link (D-984)", () => {
  it("C1: accepted / approved referrer carries /report?request=601", () => {
    renderConversation({ role: "referrer-claimed", request: acceptedRequest() });
    expect(reportHref()).toBe(`/report?request=${REQUEST_ID}`);
  });

  it("C1b: accepted / intro_made referrer carries /report?request=601", () => {
    renderConversation({ role: "referrer-claimed", request: acceptedRequest({ status: "intro_made" }) });
    expect(reportHref()).toBe(`/report?request=${REQUEST_ID}`);
  });

  it("C1c: accepted / interview referrer carries /report?request=601", () => {
    renderConversation({ role: "referrer-claimed", request: acceptedRequest({ status: "interview" }) });
    expect(reportHref()).toBe(`/report?request=${REQUEST_ID}`);
  });

  it("C1d: accepted / offer referrer carries /report?request=601", () => {
    renderConversation({ role: "referrer-claimed", request: acceptedRequest({ status: "offer" }) });
    expect(reportHref()).toBe(`/report?request=${REQUEST_ID}`);
  });

  it("C1e: accepted / closed referrer carries /report?request=601", () => {
    renderConversation({ role: "referrer-claimed", request: acceptedRequest({ status: "closed" }) });
    expect(reportHref()).toBe(`/report?request=${REQUEST_ID}`);
  });

  it("C2: pending and unassigned stays bare /report", () => {
    renderConversation({ role: "referrer-pending", request: makeRequest({ status: "pending", referrerId: null }) });
    expect(reportHref()).toBe("/report");
  });

  it("C3: pending and claimed-not-accepted stays bare /report", () => {
    renderConversation({ role: "referrer-pending", request: makeRequest({ status: "pending", referrerId: REFERRER_ID }) });
    expect(reportHref()).toBe("/report");
  });

  it("C4: stepped back from an accepted request stays bare /report", () => {
    renderConversation({ role: "referrer-claimed", steppedBack: true, request: acceptedRequest() });
    expect(reportHref()).toBe("/report");
  });

  it("C5: passed accepted request stays bare /report", () => {
    renderConversation({ role: "referrer-claimed", passed: true, request: acceptedRequest() });
    expect(reportHref()).toBe("/report");
  });

  it("C6: withdrawn and declined requests with no referrer stay bare /report", () => {
    for (const status of ["withdrawn", "declined"] as const) {
      cleanup();
      renderConversation({ role: "referrer-pending", request: makeRequest({ status, referrerId: null }) });
      expect(reportHref()).toBe("/report");
    }
  });

  it("C6b: an expired request (closed with no referrer) stays bare /report", () => {
    renderConversation({ role: "referrer-pending", request: makeRequest({ status: "closed", referrerId: null }) });
    expect(reportHref()).toBe("/report");
  });

  it("C7: every href matches ^/report(\\?request=601)?$ and never contains an id, reference or name", () => {
    const cases: Array<{ label: string; request: ThreadRequest; role: ReferrerConversationProps["role"]; passed?: boolean; steppedBack?: boolean }> = [
      { label: "approved", request: acceptedRequest(), role: "referrer-claimed" },
      { label: "intro_made", request: acceptedRequest({ status: "intro_made" }), role: "referrer-claimed" },
      { label: "interview", request: acceptedRequest({ status: "interview" }), role: "referrer-claimed" },
      { label: "offer", request: acceptedRequest({ status: "offer" }), role: "referrer-claimed" },
      { label: "closed accepted", request: acceptedRequest({ status: "closed" }), role: "referrer-claimed" },
      { label: "pending unassigned", request: makeRequest({ status: "pending", referrerId: null }), role: "referrer-pending" },
      { label: "pending claimed", request: makeRequest({ status: "pending", referrerId: REFERRER_ID }), role: "referrer-pending" },
      { label: "stepped back", request: acceptedRequest(), role: "referrer-claimed", steppedBack: true },
      { label: "passed", request: acceptedRequest(), role: "referrer-claimed", passed: true },
      { label: "withdrawn", request: makeRequest({ status: "withdrawn", referrerId: null }), role: "referrer-pending" },
      { label: "declined", request: makeRequest({ status: "declined", referrerId: null }), role: "referrer-pending" },
      { label: "expired", request: makeRequest({ status: "closed", referrerId: null }), role: "referrer-pending" },
    ];

    for (const entry of cases) {
      cleanup();
      renderConversation({
        role: entry.role,
        request: entry.request,
        passed: entry.passed ?? false,
        steppedBack: entry.steppedBack ?? false,
      });
      const href = reportHref();
      expect(href, entry.label).toMatch(/^\/report(\?request=601)?$/);
      expect(href, entry.label).not.toContain(String(VIEWER_ID));
      expect(href, entry.label).not.toContain(REFERENCE_ID);
      expect(href, entry.label).not.toContain(CANDIDATE_NAME);
    }
  });
});
