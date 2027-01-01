// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ReviewerSignIn from "./ReviewerSignIn";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.head.querySelectorAll('meta[name="robots"]').forEach(n => n.remove()); });

describe("ReviewerSignIn", () => {
  it("is noindex and shows the server error without revealing which field was wrong", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Email or password is not right." }), { status: 401 })));
    render(<ReviewerSignIn />);
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex,nofollow");
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "seeker@reviewer.skipwait.me" } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Email or password is not right."));
    expect(fetch).toHaveBeenCalledWith("/api/auth/reviewer/sign-in", expect.objectContaining({ method: "POST" }));
  });

  it("renders one accessible 'Sign in to review' control and one tab stop (#5212)", () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Email or password is not right." }), { status: 401 })));
    const { container } = render(<ReviewerSignIn />);
    const named = screen.getAllByRole("button", { name: "Sign in to review" });
    expect(named).toHaveLength(1);
    expect(named[0].tagName).toBe("BUTTON");
    expect(named[0].getAttribute("type")).toBe("submit");
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(container.querySelectorAll("[data-g-primary]")).toHaveLength(1);
    expect(container.querySelectorAll("a button, button a, button button")).toHaveLength(0);
  });

  it("carries the Group Plan link it was opened with into the sign-in request", async () => {
    window.history.replaceState({}, "", "/reviewer-sign-in?returnTo=/groups/quote/10000000-0000-4000-8000-000000000034");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ signedIn: true, role: "seeker", redirectTo: "/groups/quote/10000000-0000-4000-8000-000000000034" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReviewerSignIn />);
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "seeker@reviewer.skipwait.me" } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "seeker-pass-1" } });
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.returnTo).toBe("/groups/quote/10000000-0000-4000-8000-000000000034");
    window.history.replaceState({}, "", "/");
  });
});
