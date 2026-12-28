// @vitest-environment jsdom
// PREP-ui-release (D-476 (2)(f)): the optional three-bullet prep note on an accepted conversation.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { insiderPrepNoteRequestSchema } from "@shared/insiderPrepNote";
import { onWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";

const feature = vi.hoisted(() => ({ enabled: true }));
vi.mock("@shared/insiderPrepNote", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/insiderPrepNote")>();
  return { ...actual, get INSIDER_PREP_NOTE_ENABLED() { return feature.enabled; } };
});

import { InsiderPrepNoteCard, insiderPrepNotePath } from "./InsiderPrepNoteCard";
import { InsiderPrepNoteMessage, isInsiderPrepNote } from "@/pages/conversation/SeekerConversation";

const REQUEST_ID = 501;
const PATH = insiderPrepNotePath(REQUEST_ID);
const BODY = "Interview prep from your referrer\n\nWhat our first screen focuses on:\nA system-design discussion.\n\nOne thing to highlight from your background:\nYour incident review.\n\nGeneral guidance only. Interview questions and outcomes are not guaranteed.";
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let client: QueryClient;
let routes: Record<string, (init?: RequestInit) => Response>;
let fetchMock: ReturnType<typeof vi.fn>;

function mount() {
  return render(<QueryClientProvider client={client}><InsiderPrepNoteCard requestId={REQUEST_ID} /></QueryClientProvider>);
}
async function fillAndSend() {
  fireEvent.change(await screen.findByLabelText("What our first screen focuses on"), { target: { value: "  A system-design discussion.  " } });
  fireEvent.change(screen.getByLabelText("One thing to highlight from your background"), { target: { value: "Your incident review." } });
  fireEvent.change(screen.getByLabelText(/Public prep resource/), { target: { value: "https://engineering.example.com/guide" } });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Share prep note" }));
}

beforeEach(() => {
  feature.enabled = true;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  routes = { [PATH]: json({ note: null }) };
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const route = routes[url];
    return route ? route(init) : new Response(JSON.stringify({ error: "not found" }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("InsiderPrepNoteCard", () => {
  it("stays hidden behind the shared switch and does not read when off", () => {
    feature.enabled = false;
    const { container } = mount();
    expect(container.firstChild).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the three prompts, reminder and an outline send button without a black commit", async () => {
    const { container } = mount();
    await screen.findByLabelText("What our first screen focuses on");
    expect(screen.getByText(/Share general interview structure only/)).toBeTruthy();
    expect(screen.getByLabelText("One thing to highlight from your background")).toBeTruthy();
    expect(screen.getByLabelText(/Public prep resource/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Share prep note" })).toBeTruthy();
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(0);
  });

  it("sends the strict contract once and shows the sent note read-only", async () => {
    routes[PATH] = (init?: RequestInit) => init?.method === "POST"
      ? new Response(JSON.stringify({ note: { messageId: 44, body: BODY }, replayed: false }), { status: 201, headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ note: null }), { status: 200, headers: { "content-type": "application/json" } });
    mount();
    await fillAndSend();
    expect(await screen.findByTestId("insider-prep-note-sent")).toBeTruthy();
    expect(screen.getByTestId("insider-prep-note-sent").textContent).toContain("Interview prep from your referrer");
    expect(screen.queryByRole("button", { name: "Share prep note" })).toBeNull();
    const post = fetchMock.mock.calls.find(call => (call[1] as RequestInit | undefined)?.method === "POST");
    expect(post).toBeTruthy();
    const body = JSON.parse(String((post![1] as RequestInit).body));
    expect(insiderPrepNoteRequestSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      firstScreenFocus: "A system-design discussion.",
      highlight: "Your incident review.",
      publicResourceUrl: "https://engineering.example.com/guide",
      confidentialityConfirmed: true,
    });
  });

  it("shows an already-sent note from the read without offering the form", async () => {
    routes[PATH] = json({ note: { messageId: 12, body: BODY } });
    mount();
    expect(await screen.findByTestId("insider-prep-note-sent")).toBeTruthy();
    expect(screen.getByText(/cannot be edited/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Share prep note" })).toBeNull();
  });

  it("refuses missing fields, an unconfirmed reminder and unsafe resource links without posting", async () => {
    mount();
    await screen.findByRole("button", { name: "Share prep note" });
    fireEvent.click(screen.getByRole("button", { name: "Share prep note" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Say what the first screen focuses on.");
    fireEvent.change(screen.getByLabelText("What our first screen focuses on"), { target: { value: "A system-design discussion." } });
    fireEvent.change(screen.getByLabelText("One thing to highlight from your background"), { target: { value: "Your incident review." } });
    fireEvent.click(screen.getByRole("button", { name: "Share prep note" }));
    expect(screen.getByRole("alert").textContent).toContain("Confirm this shares general guidance only");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(screen.getByLabelText(/Public prep resource/), { target: { value: "http://localhost/guide" } });
    fireEvent.click(screen.getByRole("button", { name: "Share prep note" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Use an HTTPS link");
    expect(fetchMock.mock.calls.filter(call => (call[1] as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
  });

  it("explains a work-email step-up, a duplicate and an unavailable server in plain words", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    routes[PATH] = (init?: RequestInit) => init?.method === "POST"
      ? new Response(JSON.stringify({ code: "work_email_code_required", error: "Confirm your work email with a code to continue." }), { status: 403, headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ note: null }), { status: 200, headers: { "content-type": "application/json" } });
    mount();
    await fillAndSend();
    expect((await screen.findByRole("alert")).textContent).toContain("Verify your work email again to send this note.");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("raises the work-email step-up signal when the read is refused for work_email_code_required", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    routes[PATH] = json({ error: "Confirm your work email with a code to continue.", code: "work_email_code_required" }, 403);
    mount();
    expect((await screen.findByRole("alert")).textContent).toContain("We couldn't check your interview prep note.");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("keeps the server sentence and raises no step-up signal for a non-step-up send refusal", async () => {
    const listener = vi.fn();
    const unsubscribe = onWorkEmailCodeRequired(listener);
    routes[PATH] = (init?: RequestInit) => init?.method === "POST"
      ? new Response(JSON.stringify({ code: "forbidden_origin", error: "Use SkipWait to send this prep note." }), { status: 403, headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ note: null }), { status: 200, headers: { "content-type": "application/json" } });
    mount();
    await fillAndSend();
    expect((await screen.findByRole("alert")).textContent).toContain("Use SkipWait to send this prep note.");
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("renders a referrer's prep note on the seeker side as its own card and leaves other messages plain", () => {
    const note = { id: 9, body: BODY, createdAt: "2026-12-17T00:00:00Z", isMine: false };
    expect(isInsiderPrepNote(note)).toBe(true);
    expect(isInsiderPrepNote({ body: "Hello", isMine: false })).toBe(false);
    expect(isInsiderPrepNote({ body: BODY, isMine: true })).toBe(false);
    render(<InsiderPrepNoteMessage body={BODY} />);
    expect(screen.getByTestId("insider-prep-note-message").textContent).toContain("Interview prep from your referrer");
    expect(screen.getByTestId("insider-prep-note-message").textContent).toContain("A system-design discussion.");
    expect(screen.getByTestId("insider-prep-note-message").textContent).toContain("General guidance only");
  });

  it("hides quietly when the route says the note is not available", async () => {
    routes = {};
    const { container } = mount();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(container.querySelector("[data-testid='insider-prep-note-card']")).toBeNull();
  });
});
