// @vitest-environment jsdom
// REFERRAL-proof-link (D-556, D-558, D-569): /referral-proof participant page and /proof/:token
// public page. Fictional data only; every fetch is stubbed.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertGoalPage } from "@/test/goalPageContract";
import GoalReferralProof, { GOAL_PAGE } from "./GoalReferralProof";
import GoalReferralProofPublic from "./GoalReferralProofPublic";

const { auth, routeParams, referrerAccess } = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true },
  routeParams: { token: "A".repeat(43) },
  referrerAccess: { status: "unverified" },
}));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/useReferrerAccess", () => ({ useReferrerAccess: () => ({ status: referrerAccess.status }) }));
vi.mock("wouter", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
  useRoute: () => [true, routeParams],
}));

const TOKEN = "A".repeat(43);
const CREATED_AT = "2026-12-18T10:00:00.000Z";
const EXPIRES_AT = "2027-03-18T10:00:00.000Z";
const REFERRAL_AT = "2026-12-17T12:00:00.000Z";
const URL_VALUE = `https://skipwait.me/proof/${TOKEN}`;
const ITEM = {
  requestId: 41, companyName: "Cedar Labs", roleTitle: "Platform Engineer", referralStage: "referred",
  referralAt: REFERRAL_AT, yourRole: "seeker", link: null as null | Record<string, unknown>,
};
const WAITING = { id: 9, state: "awaiting_consent", createdAt: CREATED_AT, expiresAt: EXPIRES_AT, youConsented: true, otherConsented: false, url: null };
const ASKED = { ...WAITING, youConsented: false, otherConsented: true };
const ACTIVE = { ...WAITING, state: "active", youConsented: true, otherConsented: true, url: URL_VALUE };
const PUBLIC = { state: "verified", companyName: "Cedar Labs", roleTitle: "Platform Engineer", verifiedEmployee: true, referralStage: "referred", referralAt: REFERRAL_AT };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  auth.isLoaded = true; auth.isSignedIn = true;
  referrerAccess.status = "unverified";
  routeParams.token = TOKEN;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true });
});
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function listCalls() {
  return fetchMock.mock.calls.filter(([input]) => String(input) === "/api/referral-proof");
}

describe("/referral-proof (REFERRAL-proof-link owner page)", () => {
  it("signed out keeps its goal line, one next step and one black commit and fetches nothing", () => {
    auth.isSignedIn = false;
    window.history.replaceState(null, "", "/referral-proof");
    const { container } = render(<GoalReferralProof />);
    assertGoalPage(container, GOAL_PAGE);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Share proof of a real referral.");
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in?returnTo=%2Freferral-proof");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("carries the referral-proof path and query through the signed-out Sign in link", () => {
    auth.isSignedIn = false;
    window.history.replaceState(null, "", "/referral-proof?from=share");
    render(<GoalReferralProof />);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in?returnTo=%2Freferral-proof%3Ffrom%3Dshare");
  });

  it("lists an accepted referral and creates a proof link with a client operation id", async () => {
    let created = false;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input) === "/api/referral-proof" && init?.method === "POST") {
        created = true;
        const body = JSON.parse(String(init.body)) as { requestId: number; operationId: string };
        expect(body.requestId).toBe(41);
        expect(body.operationId).toMatch(/^[a-f0-9-]{36}$/);
        return json({ state: "created", link: WAITING }, 201);
      }
      if (String(input) === "/api/referral-proof") return json({ items: [{ ...ITEM, link: created ? WAITING : null }] });
      throw new Error(`unexpected fetch ${String(input)}`);
    });
    const { container } = render(<GoalReferralProof />);
    assertGoalPage(container, GOAL_PAGE);
    await screen.findByRole("heading", { name: "Cedar Labs" });
    expect(screen.getByText("Platform Engineer")).toBeTruthy();
    expect(screen.getByText("Referred on 17 Dec 2026")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create proof link" }));
    await screen.findByText(/Waiting for the other person to agree/);
    expect(created).toBe(true);
    expect(listCalls().length).toBeGreaterThanOrEqual(2);
  });

  it("agrees to the other person's link and then shows the active URL, copy and revoke", async () => {
    let consented = false;
    let revoked = false;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/referral-proof" && init?.method === "POST") return json({ state: "existing", link: ASKED });
      if (url.endsWith("/consent") && init?.method === "POST") { consented = true; return json({ link: ACTIVE }); }
      if (url.endsWith("/revoke") && init?.method === "POST") { revoked = true; return json({ revoked: true }); }
      if (url === "/api/referral-proof") {
        const link = revoked ? { ...ACTIVE, state: "revoked", url: null } : consented ? ACTIVE : ASKED;
        return json({ items: [{ ...ITEM, link }] });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    render(<GoalReferralProof />);
    await screen.findByText(/The other person asked to share proof/);
    fireEvent.click(screen.getByRole("button", { name: "Agree to share" }));
    await screen.findByRole("link", { name: "Open the proof page" });
    const input = screen.getByLabelText("Proof link") as HTMLInputElement;
    expect(input.value).toBe(URL_VALUE);
    expect(input.readOnly).toBe(true);
    expect(screen.getByRole("link", { name: "Open the proof page" }).getAttribute("href")).toBe(URL_VALUE);
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await screen.findByText("Link copied.");
    fireEvent.click(screen.getByRole("button", { name: "Revoke proof link" }));
    await screen.findByText(/revoked and no longer works/);
    expect(consented).toBe(true);
    expect(revoked).toBe(true);
    expect(fetchMock.mock.calls.some(([input]) => String(input) === "/api/referral-proof/9/consent")).toBe(true);
    expect(fetchMock.mock.calls.some(([input]) => String(input) === "/api/referral-proof/9/revoke")).toBe(true);
  });

  it("shows the empty state and a plain error with Try again", async () => {
    fetchMock.mockResolvedValueOnce(json({ items: [] }));
    const { container } = render(<GoalReferralProof />);
    await screen.findByText("No accepted referrals yet.");
    assertGoalPage(container, GOAL_PAGE);
    cleanup();
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(json({ error: "temporarily_unavailable" }, 503));
    render(<GoalReferralProof />);
    await screen.findByText("Your referral proofs did not load.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(listCalls().length).toBe(2));
  });
  it("shows a referrer item with the referrer header and sends My referrals to the queue", async () => {
    fetchMock.mockResolvedValueOnce(json({ items: [{ ...ITEM, yourRole: "referrer" }] }));
    render(<GoalReferralProof />);
    await screen.findByRole("heading", { name: "Cedar Labs" });
    expect(screen.getByText("You referred")).toBeTruthy();
    expect(screen.getByText(/A proof link shows that you, a verified employee at the company, referred someone for a role\./)).toBeTruthy();
    expect(screen.queryByText(/referred you for a role/)).toBeNull();
    expect(screen.getByRole("link", { name: "My referrals" }).getAttribute("href")).toBe("/queue");
  });

  it("keeps the seeker copy and /requests for a seeker item", async () => {
    fetchMock.mockResolvedValueOnce(json({ items: [ITEM] }));
    render(<GoalReferralProof />);
    await screen.findByRole("heading", { name: "Cedar Labs" });
    expect(screen.getByText("You were referred")).toBeTruthy();
    expect(screen.getByText(/A proof link shows a verified employee at the company referred you for a role\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "My referrals" }).getAttribute("href")).toBe("/requests");
  });

  it("uses the referrer next step for an empty verified-referrer list", async () => {
    referrerAccess.status = "verified";
    fetchMock.mockResolvedValueOnce(json({ items: [] }));
    render(<GoalReferralProof />);
    await screen.findByText("No accepted referrals yet.");
    expect(screen.getByText("When you accept a referral request, the referral appears here and you can share proof of it.")).toBeTruthy();
    expect(screen.getByText(/A proof link shows that you, a verified employee at the company, referred someone for a role\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "My referrals" }).getAttribute("href")).toBe("/queue");
  });

  it("keeps the referrer destination and header in the error state", async () => {
    referrerAccess.status = "verified";
    fetchMock.mockResolvedValueOnce(json({ error: "temporarily_unavailable" }, 503));
    render(<GoalReferralProof />);
    await screen.findByText("Your referral proofs did not load.");
    expect(screen.getByText(/A proof link shows that you, a verified employee at the company, referred someone for a role\./)).toBeTruthy();
    expect(screen.getByRole("link", { name: "My referrals" }).getAttribute("href")).toBe("/queue");
  });
});

describe("/proof/:token (public proof page)", () => {
  it("shows only the company, role, stage and date, with no referrer policy", async () => {
    fetchMock.mockResolvedValueOnce(json(PUBLIC));
    render(<GoalReferralProofPublic />);
    await screen.findByRole("heading", { name: "Cedar Labs" });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/referral-proofs/${TOKEN}`);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
    expect(screen.getByText("Verified referral")).toBeTruthy();
    expect(screen.getByText("Platform Engineer")).toBeTruthy();
    expect(screen.getByText("17 Dec 2026")).toBeTruthy();
    expect(screen.getByText(/A verified employee at Cedar Labs referred a candidate for this role\./)).toBeTruthy();
    expect(screen.getByText(/Only the company, role and date are shown/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/@/);
    expect(screen.queryByRole("link", { name: /email|profile|linkedin/i })).toBeNull();
  });

  it("gives the What is SkipWait? link a 44px phone hit area", async () => {
    fetchMock.mockResolvedValueOnce(json(PUBLIC));
    render(<GoalReferralProofPublic />);
    await screen.findByRole("heading", { name: "Cedar Labs" });
    const link = screen.getByRole("link", { name: "What is SkipWait?" });
    expect(link.className.split(/\s+/)).toContain("g-hit");
    expect(link.getAttribute("href")).toBe("/");
  });

  it("shows an honest unavailable state for a revoked or unknown token and retries a network error", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "not_available" }, 404));
    render(<GoalReferralProofPublic />);
    await screen.findByRole("heading", { name: "This proof link is not available." });
    expect(screen.getByText(/revoked, expired or never existed/)).toBeTruthy();
    cleanup();
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(json({ error: "temporarily_unavailable" }, 503));
    render(<GoalReferralProofPublic />);
    await screen.findByText("We could not check this proof link.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBe(2));
  });

  it("shows the accepted wording when the proof is at the acceptance stage", async () => {
    fetchMock.mockResolvedValueOnce(json({ ...PUBLIC, referralStage: "accepted", referralAt: "2026-12-16T08:00:00.000Z" }));
    render(<GoalReferralProofPublic />);
    await screen.findByText(/accepted a referral request for this role/);
    expect(screen.getByText("Accepted on")).toBeTruthy();
    expect(screen.getByText("16 Dec 2026")).toBeTruthy();
  });
});
