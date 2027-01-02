// @vitest-environment jsdom
import React, { useState } from "react";
import type { VouchBasis } from "@shared/referralVouch";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REFER_HANDOFF_COPY, REFER_HANDOFF_PATH } from "@shared/referHandoff";
import { ClaimedReview, DecisionRecorded, ReviewFrame, type ClaimedCompanyRequest } from "./ClaimedReview";

const getToken = vi.hoisted(() => vi.fn(async () => null));
vi.mock("@/_core/auth", () => ({ useAuth: () => ({ userId: "fixture-referrer", getToken }) }));

/*
 * D-019(e) on the legacy claimed review (/referrer?request=:id): before
 * acceptance the server sends files locked (no name, id or link) and the page
 * says the resume opens after acceptance; after acceptance a named file is
 * previewed while its link is active, and a named file without a link says
 * plainly that access has ended.
 */

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Review({ request, onDecide, handoffEnabled, error = "" }: { request: ClaimedCompanyRequest; onDecide: (approved: boolean) => void; handoffEnabled?: boolean; error?: string }) {
  const [vouch, setVouch] = useState<VouchBasis | null>(null);
  return <ClaimedReview request={request} activeDocument={0} setActiveDocument={() => undefined} message="" setMessage={() => undefined} deciding={false} error={error} vouch={vouch} setVouch={setVouch} onDecide={onDecide} handoffEnabled={handoffEnabled} />;
}

function renderReview(request: ClaimedCompanyRequest, options: { handoffEnabled?: boolean; error?: string } = {}) {
  const onDecide = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (value: ClaimedCompanyRequest, error = options.error) => <QueryClientProvider client={queryClient}><Review request={value} onDecide={onDecide} handoffEnabled={options.handoffEnabled} error={error} /></QueryClientProvider>;
  const mounted = render(view(request));
  return { onDecide, changeRequest: (value: ClaimedCompanyRequest) => mounted.rerender(view(value)), changeError: (error: string) => mounted.rerender(view(request, error)) };
}

const base = { id: 901, targetRoleUrl: "https://careers.acme.com/jobs/design", companyDomain: "acme.com", candidateName: null };
const ACCESS_ENDED = "Resume access has ended. Message the Job Seeker in your private conversation if you still need it.";
const FIT_PACKET = { requestId: 901, roleTitle: "Product Designer", companyDomain: "acme.com", verified: [], claimed: [], match: { state: "unknown", roleFunction: null, profileFunctions: [], label: "Not enough information to compare the field", detail: "The role or the seeker's stated profile does not name a field. SkipWait does not guess." }, noScoreNote: "No score, no ranking. SkipWait shows only what it checked and what the seeker stated." };
const isFitPacket = (url: unknown) => String(url).endsWith("/fit-packet");
const fitPacketResponse = () => new Response(JSON.stringify(FIT_PACKET), { status: 200, headers: { "Content-Type": "application/json" } });
const isEvidence = (url: unknown) => String(url).endsWith("/evidence");
const evidenceResponse = () => new Response(JSON.stringify({ requestId: 901, pinnedWork: [], pastEmployers: [], aiBrief: { state: "not_requested" } }), { status: 200, headers: { "Content-Type": "application/json" } });
const isQuestionRead = (url: unknown) => String(url).includes("/pre-accept-question");
const questionReadResponse = (body: unknown = { state: "unavailable" }) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
/** Pending-review cases that do not exercise the panel still answer its read as unavailable. */
function stubUnavailableQuestionRead() {
  const fetchMock = vi.fn(async (url: string) => (isQuestionRead(url) ? questionReadResponse() : new Response("no", { status: 404 })));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("legacy claimed review (/referrer?request=:id)", () => {
  it("before acceptance shows locked files as a count with no file name, link, preview or fetch, and still lets the referrer approve", () => {
    const fetchDocument = vi.fn(async (url: string) => (isEvidence(url) ? evidenceResponse() : isFitPacket(url) ? fitPacketResponse() : new Response("no", { status: 404 })));
    vi.stubGlobal("fetch", fetchDocument);
    const { onDecide } = renderReview({ ...base, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] });
    expect(fetchDocument.mock.calls.some(call => String(call[0]).includes("/api/documents"))).toBe(false);
    expect(screen.getByText("Candidate is requesting your referral")).toBeTruthy();
    expect(screen.getByText("1 attached")).toBeTruthy();
    expect(screen.getByText("Resume ready after acceptance")).toBeTruthy();
    expect(document.querySelector("iframe")).toBeNull();
    expect(screen.queryByRole("link", { name: /Download/ })).toBeNull();
    expect(screen.queryByText(ACCESS_ENDED)).toBeNull();
    // REFER-honest-vouch: approving waits for the referrer's own answer; neither is preselected, and passing needs none.
    expect(screen.getAllByRole("radio").some(radio => (radio as HTMLInputElement).checked)).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: /official process/ }));
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    expect(onDecide).toHaveBeenCalledWith(true);
  });

  it("declining needs no answer", () => {
    const { onDecide } = renderReview({ ...base, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] });
    fireEvent.click(screen.getByRole("button", { name: "Decline respectfully" }));
    expect(onDecide).toHaveBeenCalledWith(false);
  });

  it("after acceptance, a named file without a link says access ended, never 'ready after acceptance'", () => {
    renderReview({ ...base, candidateName: "Asha R.", attachments: [{ id: 31, fileName: "Asha_R_Resume.pdf", mimeType: "application/pdf", fileSize: 10, url: null }] });
    expect(screen.getByText("Asha_R_Resume.pdf")).toBeTruthy();
    expect(screen.getByText(ACCESS_ENDED)).toBeTruthy();
    expect(screen.queryByText("Resume ready after acceptance")).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
    expect(screen.queryByRole("link", { name: /Download/ })).toBeNull();
  });

  it("offers a PDF in a new tab and preserves the download without fetching or framing it", () => {
    const fetchDocument = vi.fn(async (url: string) => (isEvidence(url) ? evidenceResponse() : isFitPacket(url) ? fitPacketResponse() : new Response("no", { status: 404 })));
    vi.stubGlobal("fetch", fetchDocument);
    renderReview({ ...base, candidateName: "Asha R.", attachments: [{ id: 31, fileName: "Resume.pdf", mimeType: "application/pdf", fileSize: 10, url: "/api/documents/31" }] });
    expect(fetchDocument.mock.calls.some(call => String(call[0]).includes("/api/documents"))).toBe(false);
    expect(screen.getByText("Asha R. is requesting your referral")).toBeTruthy();
    expect(screen.getByText("Resume.pdf", { exact: true, selector: "p" })).toBeTruthy();
    expect(document.querySelector("iframe")).toBeNull();
    const open = screen.getByRole("link", { name: "Open in new tab" });
    expect(open.getAttribute("href")).toBe("/api/documents/31?view=inline");
    expect(open.getAttribute("target")).toBe("_blank");
    expect((open as HTMLAnchorElement).rel).toContain("noopener");
    expect(screen.getByRole("link", { name: /Download/ }).getAttribute("href")).toBe("/api/documents/31");
    expect(screen.queryByText(ACCESS_ENDED)).toBeNull();
  });

  const imageRequest = { ...base, attachments: [{ id: 32, fileName: "Resume.png", mimeType: "image/png", url: "/api/documents/32" }] };

  function stubObjectUrls() {
    const create = vi.fn(() => "blob:local-preview");
    const revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
    return { create, revoke };
  }

  it("fetches only the selected image and revokes the preview when access ends", async () => {
    const { create, revoke } = stubObjectUrls();
    const fetchImage = vi.fn(async (url: string) => (isEvidence(url) ? evidenceResponse() : isFitPacket(url) ? fitPacketResponse() : new Response(new Uint8Array([1]), { headers: { "Content-Type": "image/png" } })));
    vi.stubGlobal("fetch", fetchImage);
    const { changeRequest } = renderReview(imageRequest);
    expect((await screen.findByRole("img", { name: "Preview of Resume.png" })).getAttribute("src")).toBe("blob:local-preview");
    expect(fetchImage).toHaveBeenCalledWith("/api/documents/32", expect.objectContaining({ credentials: "same-origin", cache: "no-store", redirect: "error" }));
    expect(create).toHaveBeenCalledOnce();
    expect(document.querySelector("iframe")).toBeNull();
    changeRequest({ ...imageRequest, attachments: [{ ...imageRequest.attachments[0], url: null }] });
    expect(screen.queryByRole("img")).toBeNull();
    expect(revoke).toHaveBeenCalledWith("blob:local-preview");
  });

  it("cancels a pending preview and never creates an object URL after the review changes", async () => {
    const { create } = stubObjectUrls();
    let complete: (response: Response) => void = () => { throw new Error("Fetch did not start"); };
    const fetchImage = vi.fn((url: string, _options: RequestInit) => (isFitPacket(url) ? Promise.resolve(fitPacketResponse()) : new Promise<Response>(resolve => { complete = resolve; })));
    vi.stubGlobal("fetch", fetchImage);
    const { changeRequest } = renderReview(imageRequest);
    await screen.findByText("Loading preview…");
    await act(async () => { await Promise.resolve(); });
    const documentCall = fetchImage.mock.calls.find(call => String(call[0]).includes("/api/documents/32"));
    const signal = documentCall?.[1].signal;
    expect(signal?.aborted).toBe(false);
    changeRequest({ ...base, id: 902, attachments: [] });
    expect(signal?.aborted).toBe(true);
    await act(async () => { complete(new Response(new Uint8Array([1]), { headers: { "Content-Type": "image/png" } })); });
    expect(create).not.toHaveBeenCalled();
  });

  it("does not display unexpected file content and keeps a retry and download", async () => {
    const { create } = stubObjectUrls();
    const fetchImage = vi.fn(async (url: string) => (isEvidence(url) ? evidenceResponse() : isFitPacket(url) ? fitPacketResponse() : new Response("Not an image", { headers: { "Content-Type": "text/plain" } })));
    vi.stubGlobal("fetch", fetchImage);
    renderReview(imageRequest);
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load the preview");
    expect(screen.queryByText("PDF and image files can be viewed directly here.")).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Download" }).getAttribute("href")).toBe("/api/documents/32");
    fetchImage.mockResolvedValueOnce(new Response(new Uint8Array([1]), { headers: { "Content-Type": "image/png" } }));
    fireEvent.click(screen.getByRole("button", { name: "Retry preview" }));
    expect(await screen.findByRole("img", { name: "Preview of Resume.png" })).toBeTruthy();
  });

  it("a pending request whose resumes were removed shows a truthful zero-file line and still lets the referrer approve", () => {
    const { onDecide } = renderReview({ ...base, attachments: [] });
    expect(screen.getByText("0 attached")).toBeTruthy();
    expect(screen.getByText("No resume attached.")).toBeTruthy();
    expect(screen.queryByText("A document is required before this request can be submitted.")).toBeNull();
    expect(screen.queryByText("A document is needed before approving this request.")).toBeNull();
    expect(screen.getByRole("button", { name: /Approve referral/ }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    expect(screen.getByRole("button", { name: /Approve referral/ }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("checkbox", { name: /official process/ }));
    expect(screen.getByRole("button", { name: /Approve referral/ }).getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    expect(onDecide).toHaveBeenCalledWith(true);
  });

  // D-332 / D-048-K-kit-claimed-review: the privacy-pinned claimed review is goal UI now, so its
  // controls are Goal primitives (one black commit, aria-disabled instead of native disabled).
  it("draws the review with goal controls and one primary approve action", () => {
    renderReview({ ...base, candidateName: "Asha R.", attachments: [{ id: 31, fileName: "Resume.pdf", mimeType: "application/pdf", fileSize: 10, url: "/api/documents/31" }] });
    expect(screen.getAllByTestId("goal-button").length).toBeGreaterThan(0);
    expect(document.querySelector(".brand-button")).toBeNull();
    const approve = screen.getByRole("button", { name: /Approve referral/ });
    expect(approve.getAttribute("data-g-primary")).toBe("true");
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
    // The goal contract forbids the native disabled attribute; the reason stays announced instead.
    expect((approve as HTMLButtonElement).disabled).toBe(false);
    expect(approve.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    expect(screen.getByRole("button", { name: /Approve referral/ }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("checkbox", { name: /official process/ }));
    expect(screen.getByRole("button", { name: /Approve referral/ }).getAttribute("aria-disabled")).toBeNull();
  });

  it("gives the review frame a goal back link and a single page title", () => {
    render(<ReviewFrame screen="referrer-review" eyebrow="PRIVATE REVIEW" title="Private request" backHref="/inbox"><p>Body</p></ReviewFrame>);
    expect(screen.getByRole("link", { name: /Back/ }).getAttribute("href")).toBe("/inbox");
    expect(screen.getAllByRole("heading", { level: 1 }).map(node => node.textContent)).toEqual(["Private request"]);
    // SCORECARD-nav-shell (owner, 21 Dec 2026, UX verdict 2): the frame no longer draws its own <main>.
    // /referrer is wrapped in the app shell, which already renders <main id="main-content">, and the frame's
    // own main gave the page two landmarks. Rendered bare, the frame contributes none.
    expect(document.querySelectorAll("main")).toHaveLength(0);
  });

  it("adds no second main when it renders inside the app shell", () => {
    render(<main id="main-content"><ReviewFrame screen="referrer-review" eyebrow="PRIVATE REVIEW" title="Private request" backHref="/inbox"><p>Body</p></ReviewFrame></main>);
    const mains = document.querySelectorAll("main");
    expect(mains).toHaveLength(1);
    expect(mains[0].id).toBe("main-content");
  });

  it("records the approval on goal controls with one primary handoff", () => {
    const onMessage = vi.fn();
    render(<DecisionRecorded decision="approved" request={{ ...base, candidateName: "Asha R.", attachments: [] }} onMessage={onMessage} />);
    expect(screen.getByText("Referral approved.")).toBeTruthy();
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
    const message = screen.getByRole("button", { name: "Message Job Seeker" });
    expect(message.getAttribute("data-g-primary")).toBe("true");
    fireEvent.click(message);
    expect(onMessage).toHaveBeenCalledWith(901);
    expect(screen.getByRole("link", { name: "Return to My Company Inbox" }).getAttribute("href")).toBe("/inbox");
    expect(document.querySelector(".brand-button")).toBeNull();
  });

  it("records a private pass on goal controls without a second black action", () => {
    render(<DecisionRecorded decision="passed" request={{ ...base, attachments: [] }} onMessage={() => undefined} />);
    expect(screen.getByText("You passed privately.")).toBeTruthy();
    expect(screen.getByText("Your name was never shown. Their request stays open and costs nothing; if another verified employee there joins, they can see it.")).toBeTruthy();
    expect(screen.queryByText(/Their ask is open again/)).toBeNull();
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(0);
    expect(screen.getByRole("link", { name: "Return to My Company Inbox" }).getAttribute("href")).toBe("/inbox");
  });

  // D-9998 (REFER-rules-decline-closed-copy): a declined rules request is closed, not reopened.
  it("records a closed rules decline as a closed request, not an open one (D-9998)", () => {
    render(<DecisionRecorded decision="declined" request={{ ...base, attachments: [] }} onMessage={() => undefined} />);
    expect(screen.getByText("You passed privately.")).toBeTruthy();
    expect(screen.getByText("Your name was never shown. Their referral request is closed, and the job seeker was told the rule you named - or that it was not a fit for this role.")).toBeTruthy();
    expect(screen.queryByText(/open again to other verified employees/)).toBeNull();
  });

  // D-1820 (REFER-claimed-review-note): the claimed review shows the seeker's own note before acceptance, as the
  // queue (Why me), the conversation (Referral request) and the email review (Note) do; the API already sends it.
  it("shows the seeker's multi-line note before acceptance, above the fit packet, with the files still locked", () => {
    const fetchDocument = vi.fn(async (url: string) => (isEvidence(url) ? evidenceResponse() : isFitPacket(url) ? fitPacketResponse() : new Response("no", { status: 404 })));
    vi.stubGlobal("fetch", fetchDocument);
    const note = "I led the billing migration at Northwind.\nCut checkout time by 40 percent in two quarters.";
    renderReview({ ...base, candidateMessage: note, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] });
    const section = screen.getByRole("region", { name: "Note from the seeker" });
    const text = section.querySelector("p");
    expect(text?.textContent).toBe(note);
    expect(text?.className).toContain("whitespace-pre-line");
    expect(text?.className).toContain("break-words");
    // Above the fit packet, and the decision still waits for the referrer's own answer.
    const fit = screen.getByLabelText("Fit packet");
    expect(section.compareDocumentPosition(fit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("button", { name: /Approve referral/ }).getAttribute("aria-disabled")).toBe("true");
    // The note is the seeker's own words; their name and the resume stay locked before acceptance.
    expect(screen.getByText("1 attached")).toBeTruthy();
    expect(screen.getByText("Resume ready after acceptance")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Download/ })).toBeNull();
    expect(document.body.textContent).not.toContain("Asha");
  });

  it.each([
    ["absent", undefined],
    ["null", null],
    ["empty", ""],
    ["whitespace", "  \n\t  "],
  ])("renders no note section when the seeker sent no note (%s)", (_label, candidateMessage) => {
    renderReview({ ...base, ...(candidateMessage === undefined ? {} : { candidateMessage }), attachments: [{ mimeType: "application/pdf", fileSize: 10 }] });
    expect(screen.queryByRole("region", { name: "Note from the seeker" })).toBeNull();
    expect(screen.queryByText("Note from the seeker")).toBeNull();
  });
});


// D-4700 (D-038-A): the claimed review page shows the same 48-hour decision deadline the queue shows for the
// viewer's own claim or allocation, and renders nothing when the server sends no valid deadline.
describe("decision deadline on the claimed review (D-4700)", () => {
  const hoursFromNow = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

  it("a pending request with a deadline 30 hours ahead shows the queue's line", () => {
    stubUnavailableQuestionRead();
    renderReview({ ...base, status: "pending", decisionDueAt: hoursFromNow(30), attachments: [] });
    expect(screen.getByText("Decide within 30 hours")).toBeTruthy();
  });

  it("uses the queue's singular and due-now wording", () => {
    stubUnavailableQuestionRead();
    const { changeRequest } = renderReview({ ...base, status: "pending", decisionDueAt: hoursFromNow(1), attachments: [] });
    expect(screen.getByText("Decide within 1 hour")).toBeTruthy();
    changeRequest({ ...base, status: "pending", decisionDueAt: hoursFromNow(-1), attachments: [] });
    expect(screen.getByText("Decision due now")).toBeTruthy();
  });

  it.each([
    ["absent", undefined],
    ["null", null],
    ["empty", ""],
    ["invalid", "not-a-date"],
  ])("renders no deadline when decisionDueAt is %s", (_label, decisionDueAt) => {
    stubUnavailableQuestionRead();
    renderReview({ ...base, status: "pending", ...(decisionDueAt === undefined ? {} : { decisionDueAt }), attachments: [] });
    expect(screen.queryByText(/Decide within/)).toBeNull();
    expect(screen.queryByText(/Decision due/)).toBeNull();
  });

  it("renders no deadline once the request is accepted", () => {
    renderReview({ ...base, status: "approved", candidateName: "Asha R.", decisionDueAt: hoursFromNow(30), attachments: [] });
    expect(screen.queryByText(/Decide within/)).toBeNull();
    expect(screen.queryByText(/Decision due/)).toBeNull();
  });
});

// REFER-handoff (D-556, D-577): the claimed review surface mounts the one-line hand-off panel
// only while the switch is on; handing off needs the colleague's exact work email and one line
// under a single operation id, then stops the old claim holder from deciding again.
describe("REFER-handoff mount on the claimed review", () => {
  const HANDOFF_NOTE = "Priya owns this team; she can judge the fit in a minute.";

  function stubHandoffFetch() {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/fit-packet")) return fitPacketResponse();
      if (target === REFER_HANDOFF_PATH) {
        return new Response(JSON.stringify({ requestId: base.id, note: HANDOFF_NOTE, handedAt: "2026-12-18T12:00:00.000Z", replayed: false }), {
          status: 201, headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("no", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("shows the hand-off entry point only when the switch is on and opens the panel without sending", () => {
    renderReview({ ...base, attachments: [] }, { handoffEnabled: false });
    expect(screen.queryByRole("button", { name: "Hand off to a colleague" })).toBeNull();

    cleanup();
    renderReview({ ...base, attachments: [] }, { handoffEnabled: true });
    fireEvent.click(screen.getByRole("button", { name: "Hand off to a colleague" }));
    expect(screen.getByText(REFER_HANDOFF_COPY.title)).toBeTruthy();
    expect(screen.getByLabelText(REFER_HANDOFF_COPY.colleagueLabel)).toBeTruthy();
    expect(screen.getByLabelText(REFER_HANDOFF_COPY.noteLabel)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: REFER_HANDOFF_COPY.cancel }));
    expect(screen.queryByText(REFER_HANDOFF_COPY.title)).toBeNull();
  });

  it("hands the request off under one operation id, confirms honestly and stops the old holder deciding again", async () => {
    const fetchMock = stubHandoffFetch();
    const { onDecide } = renderReview({ ...base, attachments: [] }, { handoffEnabled: true });
    fireEvent.click(screen.getByRole("button", { name: "Hand off to a colleague" }));
    fireEvent.change(screen.getByLabelText(REFER_HANDOFF_COPY.colleagueLabel), { target: { value: "Priya@Acme.example" } });
    fireEvent.change(screen.getByLabelText(REFER_HANDOFF_COPY.noteLabel), { target: { value: HANDOFF_NOTE } });
    fireEvent.click(screen.getByRole("button", { name: REFER_HANDOFF_COPY.submit }));
    expect(await screen.findByText(REFER_HANDOFF_COPY.successTitle)).toBeTruthy();
    expect(screen.getByText("Handed off to your colleague. They decide freely.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Decline respectfully" }));
    expect(onDecide).not.toHaveBeenCalled();

    const handoffCall = fetchMock.mock.calls.find(call => String(call[0]) === REFER_HANDOFF_PATH);
    expect(handoffCall).toBeTruthy();
    const init = handoffCall?.[1] as RequestInit;
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ requestId: base.id, colleagueWorkEmail: "Priya@Acme.example", note: HANDOFF_NOTE });
    expect(String(body.operationId)).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(body)).not.toContain("candidateId");
  });
});

// D-414 / D-585 (REFER-review-phone-decision): on a phone the claimed review puts the referrer's
// decision first, in one goal "Your next step" block, so the vouch choice and approve/decline
// controls are reachable before the evidence card; desktop keeps the two-column placement.
describe("goal next step for the claimed decision", () => {
  it("puts the decision, vouch choice and approve in one Your next step block before the evidence", () => {
    const { onDecide } = renderReview({ ...base, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] });
    const heading = screen.getByRole("heading", { name: "Your next step" });
    const block = heading.closest("section");
    expect(block).toBeTruthy();
    const approve = screen.getByRole("button", { name: /Approve referral/ });
    expect(block?.contains(approve)).toBe(true);
    expect(block?.contains(screen.getByRole("radio", { name: "I know their work" }))).toBe(true);
    expect(block?.contains(screen.getByRole("button", { name: "Decline respectfully" }))).toBe(true);
    expect(block?.contains(screen.getByLabelText(/Note for the Job Seeker/))).toBe(true);
    expect(document.querySelectorAll("[data-g-primary]").length).toBe(1);
    const evidence = screen.getByRole("heading", { name: "Role and documents" });
    expect(block!.compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Approving still waits for the referrer's own answer; the evidence stays below the decision.
    fireEvent.click(approve);
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /official process/ }));
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    expect(onDecide).toHaveBeenCalledWith(true);
  });
});

// REFER-claimed-review-consent-band (D-10000000000000000000000000): a first-visit phone's fixed consent card
// sits over the claimed-review decision on /referrer?request=<id>; the decision block pays the band the card
// publishes (--sw-consent-height) and the vouch choice, ethics tick and both decision buttons scroll clear of it.
describe("consent band on the claimed review", () => {
  const BAND_BOTTOM = "pb-[var(--sw-consent-height,0px)]";
  const BAND_SCROLL = "scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";

  it("pays the consent band under the decision block and its controls", () => {
    stubUnavailableQuestionRead();
    renderReview({ ...base, status: "pending", attachments: [{ mimeType: "application/pdf", fileSize: 10 }] });
    const block = screen.getByText("YOUR DECISION").parentElement;
    expect(block?.className).toContain(BAND_BOTTOM);
    const vouch = screen.getByRole("radio", { name: "I know their work" }).closest("fieldset");
    expect(vouch?.className).toContain(BAND_SCROLL);
    // The focusable inputs carry the scroll margin themselves: scroll-margin does not inherit from the
    // fieldset or the label, so a focused radio or tick would stay under the card without it.
    expect(vouch?.className).toContain(`[&_input]:${BAND_SCROLL}`);
    const ethicsInput = screen.getByRole("checkbox", { name: /official process/ });
    expect(ethicsInput.className).toContain(BAND_SCROLL);
    const ethics = ethicsInput.closest("label");
    expect(ethics?.className).toContain(BAND_SCROLL);
    expect(screen.getByRole("button", { name: /Approve referral/ }).className).toContain(BAND_SCROLL);
    expect(screen.getByRole("button", { name: "Decline respectfully" }).className).toContain(BAND_SCROLL);
  });
});

// D-970 (D-480, D-511, D-019(e)): the claimed review accepts only after the same official-process confirmation
// every other accept path asks for; approving waits for both the vouch answer and the tick, and the tick never
// carries over to another request or a failed decision. Declining stays one step and needs no tick.
describe("official process confirmation on the claimed review", () => {
  const copy = /I’ll refer only through acme\.com’s official process and won’t accept anything in return\./;

  it("requires the tick as well as the vouch choice, and starts unchecked", () => {
    const { onDecide } = renderReview({ ...base, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] });
    const tick = screen.getByRole("checkbox", { name: copy }) as HTMLInputElement;
    expect(tick.checked).toBe(false);
    fireEvent.click(tick);
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.click(tick);
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.click(tick);
    expect(tick.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    expect(onDecide).toHaveBeenCalledWith(true);
  });

  it("resets the tick when the request changes", () => {
    const { onDecide, changeRequest } = renderReview({ ...base, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] });
    const tick = () => screen.getByRole("checkbox", { name: copy }) as HTMLInputElement;
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    fireEvent.click(tick());
    expect(tick().checked).toBe(true);
    changeRequest({ ...base, id: 902, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] });
    expect(tick().checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Approve referral/ }));
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("resets the tick when the decision fails", () => {
    const { changeError } = renderReview({ ...base, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] });
    const tick = () => screen.getByRole("checkbox", { name: copy }) as HTMLInputElement;
    fireEvent.click(tick());
    expect(tick().checked).toBe(true);
    changeError("We could not record this referral decision");
    expect(tick().checked).toBe(false);
  });
});

// REFER-claimed-review-rules (D-7100, D-517 (4)): a rules request shows the poster's rules beside the seeker's
// answers in the evidence article and offers the rule-named decline beside the decline action; a plain request
// renders no rules block.
describe("rules review on the claimed review (REFER-claimed-review-rules, D-7100)", () => {
  const RULES = [
    { kind: "check" as const, text: "Meet every must-have in the job post" },
    { kind: "ask" as const, text: "Tell me in one line why this role" },
  ];
  const ANSWERS = [
    { kind: "check" as const, met: true as const },
    { kind: "ask" as const, answer: "I have shipped two payments platforms." },
  ];
  const RULES_REQUEST: ClaimedCompanyRequest = { ...base, status: "pending", rules: RULES, ruleAnswers: ANSWERS, rulesStillMatch: true, attachments: [{ mimeType: "application/pdf", fileSize: 10 }] };

  function stubReviewFetches() {
    const fetchMock = vi.fn(async (url: string) => (isQuestionRead(url) ? questionReadResponse() : isEvidence(url) ? evidenceResponse() : isFitPacket(url) ? fitPacketResponse() : new Response("no", { status: 404 })));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("shows each poster rule beside the seeker's answer in the evidence article and offers the rule-named decline", () => {
    stubReviewFetches();
    renderReview(RULES_REQUEST);
    const block = screen.getByTestId("post-rules-review");
    expect(block.textContent).toContain("2 rules before asking");
    expect(block.textContent).toContain("Meet every must-have in the job post");
    expect(block.textContent).toContain("Seeker confirmed they meet this.");
    expect(block.textContent).toContain("Tell me in one line why this role");
    expect(block.textContent).toContain("Answer: “I have shipped two payments platforms.”");
    const article = screen.getByRole("heading", { name: "Role and documents" }).closest("article");
    expect(article?.contains(block)).toBe(true);
    const choices = screen.getByTestId("post-rules-decline");
    expect(choices.textContent).toContain("Didn't follow: Meet every must-have in the job post");
    expect(choices.textContent).toContain("Didn't follow: Tell me in one line why this role");
    expect(choices.textContent).toContain("Not a fit for this role");
    // Before acceptance the seeker's name and files stay locked.
    expect(screen.getByText("Resume ready after acceptance")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Download/ })).toBeNull();
    expect(document.body.textContent).not.toContain("Asha");
  });

  it("sends the chosen rule index on a rule-named decline and null for Not a fit", () => {
    stubReviewFetches();
    const { onDecide } = renderReview(RULES_REQUEST);
    fireEvent.click(screen.getByRole("button", { name: "Didn't follow: Tell me in one line why this role" }));
    expect(onDecide).toHaveBeenLastCalledWith(false, 1);
    fireEvent.click(screen.getByRole("button", { name: "Not a fit for this role" }));
    expect(onDecide).toHaveBeenLastCalledWith(false, null);
    fireEvent.click(screen.getByRole("button", { name: "Decline respectfully" }));
    expect(onDecide).toHaveBeenLastCalledWith(false);
  });

  it("keeps the stored answers readable when the poster edited the rules and offers no rule-named decline", () => {
    stubReviewFetches();
    renderReview({ ...RULES_REQUEST, rules: null, rulesStillMatch: false });
    const block = screen.getByTestId("post-rules-review");
    expect(block.textContent).toContain("edited the rules after this request was sent");
    expect(block.textContent).toContain("Answer: “I have shipped two payments platforms.”");
    expect(block.textContent).not.toContain("Meet every must-have in the job post");
    expect(screen.queryByTestId("post-rules-decline")).toBeNull();
  });

  it("renders no rules block and no rule-named decline for a plain request", () => {
    stubReviewFetches();
    renderReview({ ...base, status: "pending", attachments: [] });
    expect(screen.queryByTestId("post-rules-review")).toBeNull();
    expect(screen.queryByTestId("post-rules-decline")).toBeNull();
    expect(screen.getByRole("button", { name: "Decline respectfully" })).toBeTruthy();
  });
});

// REFER-claimed-review-clarify (D-23000): the released pre-accept anonymous question mounts in the decision
// column of the claimed review while the request is pending, after the rule-named declines and before the note.
describe("pre-accept question on the claimed review (REFER-claimed-review-clarify, D-23000)", () => {
  const deadline = new Date(Date.now() + 30 * 3_600_000).toISOString();

  it("a pending request with a can_ask read shows Ask one anonymous question in the decision column before the note", async () => {
    const fetchMock = vi.fn(async (url: string) => (isQuestionRead(url) ? questionReadResponse({ state: "can_ask", claimEventId: 7, replyDeadlineAt: deadline }) : isEvidence(url) ? evidenceResponse() : isFitPacket(url) ? fitPacketResponse() : new Response("no", { status: 404 })));
    vi.stubGlobal("fetch", fetchMock);
    renderReview({ ...base, status: "pending", attachments: [] });
    const ask = await screen.findByRole("button", { name: "Ask one anonymous question" });
    const panel = screen.getByTestId("pre-accept-question");
    const note = screen.getByPlaceholderText("A brief update, if helpful.");
    const decline = screen.getByRole("button", { name: "Decline respectfully" });
    expect(panel.contains(ask)).toBe(true);
    expect(decline.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("an unavailable read renders nothing and no error", async () => {
    const fetchMock = vi.fn(async (url: string) => (isQuestionRead(url) ? questionReadResponse() : isEvidence(url) ? evidenceResponse() : isFitPacket(url) ? fitPacketResponse() : new Response("no", { status: 404 })));
    vi.stubGlobal("fetch", fetchMock);
    renderReview({ ...base, status: "pending", attachments: [] });
    expect(await screen.findByRole("button", { name: "Decline respectfully" })).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.some(call => isQuestionRead(call[0]))).toBe(true));
    expect(document.querySelector('[data-testid="pre-accept-question"]')).toBeNull();
    expect(screen.queryByText(/Clarification could not be confirmed/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an accepted request makes no pre-accept-question read", async () => {
    const fetchMock = vi.fn(async (url: string) => (isEvidence(url) ? evidenceResponse() : isFitPacket(url) ? fitPacketResponse() : new Response("no", { status: 404 })));
    vi.stubGlobal("fetch", fetchMock);
    renderReview({ ...base, status: "approved", candidateName: "Asha R.", attachments: [] });
    expect(await screen.findByRole("button", { name: "Decline respectfully" })).toBeTruthy();
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(0));
    expect(fetchMock.mock.calls.some(call => isQuestionRead(call[0]))).toBe(false);
    expect(document.querySelector('[data-testid="pre-accept-question"]')).toBeNull();
  });
});
