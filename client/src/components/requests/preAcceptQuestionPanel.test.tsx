// @vitest-environment jsdom
// CLARIFY-ui (D-475): pre-accept anonymous 1-question / 1-reply panel tests.
// PRE_ACCEPT_QUESTION_ENABLED = true (shared/preAcceptQuestion.ts:7; CLARIFY-release, row 0903, is done): with it off nothing renders and
// nothing is fetched. With it on, the panel reads the identity-free state,
// sends strict contract bodies with one stable UUID idempotency key per body,
// shows fixed server errors only, and never renders exchange text as HTML.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PRE_ACCEPT_QUESTION_ERRORS,
  PRE_ACCEPT_QUESTION_MAX_LENGTH,
  PRE_ACCEPT_QUESTION_PRIVACY_LINE,
  PRE_ACCEPT_REPLY_MAX_LENGTH,
} from "@shared/preAcceptQuestion";

const flag = vi.hoisted(() => ({ enabled: true }));
const auth = vi.hoisted(() => ({ getToken: vi.fn() }));

vi.mock("@shared/preAcceptQuestion", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/preAcceptQuestion")>();
  return { ...actual, get PRE_ACCEPT_QUESTION_ENABLED() { return flag.enabled; } };
});
vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, userId: 4106, getToken: auth.getToken }),
}));

import { PreAcceptQuestionPanel } from "./PreAcceptQuestionPanel";

const REQUEST_ID = 42;
const QUESTION_ID = "11111111-1111-4111-8111-111111111111";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NOW = Date.now();
const askedAt = new Date(NOW - 60_000).toISOString();
const deadline = new Date(NOW + 60 * 60_000).toISOString();
const repliedAt = new Date(NOW - 10_000).toISOString();

const canAsk = { state: "can_ask" as const, claimEventId: 77, replyDeadlineAt: deadline };
const awaiting = {
  state: "awaiting_reply" as const,
  questionId: QUESTION_ID,
  question: "Are you open to relocating to Hyderabad?",
  askedAt,
  replyDeadlineAt: deadline,
};
const answered = {
  ...awaiting,
  state: "answered" as const,
  reply: "Yes, I can relocate from next month.",
  repliedAt,
};

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    url: `https://skipwait.me/api/company-referrals/${REQUEST_ID}/pre-accept-question`,
    json: async () => body,
  } as Response;
}

function renderPanel(viewer: "referrer" | "seeker") {
  return render(<PreAcceptQuestionPanel requestId={REQUEST_ID} viewer={viewer} />);
}

function fetchMockWith(...results: (Response | Error)[]) {
  const mock = vi.fn();
  for (const result of results) {
    if (result instanceof Error) mock.mockRejectedValueOnce(result);
    else mock.mockResolvedValueOnce(result);
  }
  vi.stubGlobal("fetch", mock);
  return mock;
}

function posts(mock: ReturnType<typeof fetchMockWith>) {
  return mock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    .map(([url, init]) => ({ url: String(url), init: init as RequestInit, body: JSON.parse(String((init as RequestInit).body)) as Record<string, unknown> }));
}

beforeEach(() => {
  flag.enabled = true;
  auth.getToken.mockReset();
  auth.getToken.mockResolvedValue("test-token");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  flag.enabled = true;
});

describe("PreAcceptQuestionPanel switch", () => {
  it("renders nothing and fetches nothing while PRE_ACCEPT_QUESTION_ENABLED is false", () => {
    flag.enabled = false;
    const mock = fetchMockWith(jsonResponse(200, canAsk));
    const { container } = renderPanel("referrer");
    expect(container.firstChild).toBeNull();
    expect(mock).not.toHaveBeenCalled();
    expect(auth.getToken).not.toHaveBeenCalled();
  });
});

describe("PreAcceptQuestionPanel referrer ask", () => {
  it("asks one question with the server's claim event, a UUID key and the trimmed 280-char question", async () => {
    const mock = fetchMockWith(
      jsonResponse(200, canAsk),
      jsonResponse(200, { replayed: false, clarification: awaiting }),
    );
    renderPanel("referrer");

    const openButton = await screen.findByRole("button", { name: "Ask one anonymous question" });
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(0);
    fireEvent.click(openButton);
    expect(screen.getByText(PRE_ACCEPT_QUESTION_PRIVACY_LINE)).toBeTruthy();

    const textarea = screen.getByLabelText("Your question") as HTMLTextAreaElement;
    expect(textarea.maxLength).toBe(PRE_ACCEPT_QUESTION_MAX_LENGTH);
    const send = screen.getByRole("button", { name: "Send question" });
    expect(send.getAttribute("aria-disabled")).toBe("true");

    fireEvent.change(textarea, { target: { value: "  Are you open to relocating?  " } });
    expect(send.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(send);

    await waitFor(() => expect(posts(mock)).toHaveLength(1));
    const [post] = posts(mock);
    expect(post.url).toBe(`/api/company-referrals/${REQUEST_ID}/pre-accept-question`);
    expect(post.init.credentials).toBe("include");
    expect((post.init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    expect(post.body).toEqual({ claimEventId: 77, idempotencyKey: expect.stringMatching(UUID_PATTERN), question: "Are you open to relocating?" });

    await screen.findByText("Are you open to relocating to Hyderabad?");
    expect(screen.getByRole("status").textContent).toContain("Waiting for the seeker’s reply.");
    expect(screen.queryByRole("button", { name: "Send question" })).toBeNull();
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(0);
  });

  it("shows advisory contact warnings without echoing the matched contact text", async () => {
    fetchMockWith(jsonResponse(200, canAsk));
    renderPanel("referrer");
    fireEvent.click(await screen.findByRole("button", { name: "Ask one anonymous question" }));
    const textarea = screen.getByLabelText("Your question");
    fireEvent.change(textarea, { target: { value: "Email me at avery.seeker@example.com or see https://example.com/cv" } });
    const warning = screen.getByTestId("pre-accept-contact-warning");
    expect(warning.textContent).toMatch(/email address/);
    expect(warning.textContent).toMatch(/a link/);
    expect(warning.textContent).not.toContain("avery.seeker@example.com");
    expect(warning.textContent).not.toContain("https://example.com/cv");

    fireEvent.change(textarea, { target: { value: "Are you open to relocating?" } });
    expect(screen.queryByTestId("pre-accept-contact-warning")).toBeNull();
  });

  it("reuses the same idempotency key for a retry of the same text and starts a new key when the text changes", async () => {
    const mock = fetchMockWith(
      jsonResponse(200, canAsk),
      new Error("network down"),
      new Error("network down"),
      new Error("network down"),
    );
    renderPanel("referrer");
    fireEvent.click(await screen.findByRole("button", { name: "Ask one anonymous question" }));
    const textarea = screen.getByLabelText("Your question");
    const send = screen.getByRole("button", { name: "Send question" });

    fireEvent.change(textarea, { target: { value: "Do you have Rust experience?" } });
    fireEvent.click(send);
    expect((await screen.findByRole("alert")).textContent).toBe(PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable);

    fireEvent.click(send);
    await waitFor(() => expect(posts(mock)).toHaveLength(2));
    const [first, second] = posts(mock);
    expect(first.body.idempotencyKey).toBe(second.body.idempotencyKey);
    expect(first.body.question).toBe("Do you have Rust experience?");

    fireEvent.change(textarea, { target: { value: "Do you have production Rust experience?" } });
    fireEvent.click(send);
    await waitFor(() => expect(posts(mock)).toHaveLength(3));
    const third = posts(mock)[2];
    expect(third.body.idempotencyKey).not.toBe(first.body.idempotencyKey);
    expect(third.body.question).toBe("Do you have production Rust experience?");
  });

  it("shows the fixed message for a server error code and refreshes the state, and refuses a mismatched server error body", async () => {
    const mock = fetchMockWith(
      jsonResponse(200, canAsk),
      jsonResponse(409, { error: "question_already_sent", message: PRE_ACCEPT_QUESTION_ERRORS.question_already_sent }),
      jsonResponse(200, awaiting),
    );
    const { unmount } = renderPanel("referrer");
    fireEvent.click(await screen.findByRole("button", { name: "Ask one anonymous question" }));
    fireEvent.change(screen.getByLabelText("Your question"), { target: { value: "Are you open to relocating?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));

    expect((await screen.findByRole("alert")).textContent).toBe(PRE_ACCEPT_QUESTION_ERRORS.question_already_sent);
    await screen.findByText("Are you open to relocating to Hyderabad?");
    expect(mock.mock.calls.filter(([, init]) => ((init as RequestInit | undefined)?.method ?? "GET") === "GET")).toHaveLength(2);
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(0);
    unmount();

    fetchMockWith(
      jsonResponse(200, canAsk),
      jsonResponse(409, { error: "question_already_sent", message: "server detail <script>alert(1)</script>" }),
    );
    renderPanel("referrer");
    fireEvent.click(await screen.findByRole("button", { name: "Ask one anonymous question" }));
    fireEvent.change(screen.getByLabelText("Your question"), { target: { value: "Are you open to relocating?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));
    expect((await screen.findByRole("alert")).textContent).toBe(PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable);
    expect(document.body.textContent).not.toContain("server detail");
  });

  it("keeps the composer closed when the read fails, offers retry, and fails closed on an invalid read body", async () => {
    const mock = fetchMockWith(
      new Error("offline"),
      jsonResponse(200, { ...awaiting, candidateName: "Avery Lee" }),
    );
    renderPanel("referrer");

    expect((await screen.findByRole("alert")).textContent).toBe(PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(mock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(PRE_ACCEPT_QUESTION_ERRORS.temporarily_unavailable));
    expect(document.body.textContent).not.toContain("Avery Lee");
    expect(screen.queryByLabelText("Your reply")).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask one anonymous question" })).toBeNull();
  });

  it("shows the referrer's waiting state without any reply box, and closes when the deadline has passed", async () => {
    const pastWindow = { ...awaiting, askedAt: new Date(NOW - 3 * 3_600_000).toISOString(), replyDeadlineAt: new Date(NOW - 3_600_000).toISOString() };
    fetchMockWith(jsonResponse(200, awaiting));
    const { unmount } = renderPanel("referrer");
    await screen.findByText("Are you open to relocating to Hyderabad?");
    expect(screen.queryByLabelText("Your reply")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Waiting for the seeker’s reply.");
    unmount();

    fetchMockWith(jsonResponse(200, pastWindow));
    renderPanel("referrer");
    await screen.findByText("Are you open to relocating to Hyderabad?");
    expect(screen.getByRole("status").textContent).toContain("review window ended");
    expect(screen.queryByLabelText("Your reply")).toBeNull();
  });

  it("shows the answered exchange to the referrer with no composer", async () => {
    fetchMockWith(jsonResponse(200, answered));
    renderPanel("referrer");
    await screen.findByText("Yes, I can relocate from next month.");
    expect(screen.getByText("Are you open to relocating to Hyderabad?")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("PreAcceptQuestionPanel seeker reply", () => {
  it("shows the anonymous question as text and sends one 500-char reply, then shows the answered state", async () => {
    const question = "Do you have <b>Rust</b> in production?";
    const mock = fetchMockWith(
      jsonResponse(200, { ...awaiting, question }),
      jsonResponse(200, { replayed: false, clarification: { ...answered, question, reply: "Yes, two years of production Rust." } }),
    );
    const { container } = renderPanel("seeker");
    await screen.findByText(question);
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText(PRE_ACCEPT_QUESTION_PRIVACY_LINE)).toBeTruthy();

    const textarea = screen.getByLabelText("Your reply") as HTMLTextAreaElement;
    expect(textarea.maxLength).toBe(PRE_ACCEPT_REPLY_MAX_LENGTH);
    const send = screen.getByRole("button", { name: "Send reply" });
    expect(send.getAttribute("aria-disabled")).toBe("true");

    fireEvent.change(textarea, { target: { value: "  Yes, two years of production Rust.  " } });
    fireEvent.click(send);

    await waitFor(() => expect(posts(mock)).toHaveLength(1));
    const [post] = posts(mock);
    expect(post.url).toBe(`/api/company-referrals/${REQUEST_ID}/pre-accept-question/reply`);
    expect(post.body).toEqual({
      questionId: QUESTION_ID,
      idempotencyKey: expect.stringMatching(UUID_PATTERN),
      reply: "Yes, two years of production Rust.",
    });

    await screen.findByText("Yes, two years of production Rust.");
    expect(screen.queryByLabelText("Your reply")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send reply" })).toBeNull();
  });

  it("never offers the ask composer or a reply box to the wrong viewer or state", async () => {
    fetchMockWith(jsonResponse(200, canAsk));
    const { unmount } = renderPanel("seeker");
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(document.querySelector('[data-testid="pre-accept-question"]')).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask one anonymous question" })).toBeNull();
    unmount();

    fetchMockWith(jsonResponse(200, awaiting));
    renderPanel("referrer");
    await screen.findByText("Are you open to relocating to Hyderabad?");
    expect(screen.queryByLabelText("Your reply")).toBeNull();
    expect(document.querySelectorAll("[data-g-primary]")).toHaveLength(0);
  });

  it("renders nothing when the server says unavailable", async () => {
    fetchMockWith(jsonResponse(200, { state: "unavailable" }));
    const { container } = renderPanel("seeker");
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(container.firstChild).toBeNull();
  });

  it("blocks the reply once the deadline has passed or while offline", async () => {
    const pastWindow = { ...awaiting, askedAt: new Date(NOW - 3 * 3_600_000).toISOString(), replyDeadlineAt: new Date(NOW - 3_600_000).toISOString() };
    fetchMockWith(jsonResponse(200, pastWindow));
    const { unmount } = renderPanel("seeker");
    await screen.findByText("Are you open to relocating to Hyderabad?");
    expect(screen.queryByLabelText("Your reply")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("review window has ended");
    unmount();

    const original = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    try {
      fetchMockWith(jsonResponse(200, awaiting));
      renderPanel("seeker");
      const textarea = await screen.findByLabelText("Your reply");
      fireEvent.change(textarea, { target: { value: "Yes." } });
      const send = screen.getByRole("button", { name: "Send reply" });
      expect(send.getAttribute("aria-disabled")).toBe("true");
      fireEvent.click(send);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      if (original) Object.defineProperty(Navigator.prototype, "onLine", original);
      else delete (navigator as { onLine?: boolean }).onLine;
    }
  });
});
