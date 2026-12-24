// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoalSeekerAgents from "./GoalSeekerAgents";

const { auth } = vi.hoisted(() => ({ auth: {
  isLoaded: true, isSignedIn: true, getToken: vi.fn().mockResolvedValue("fixture-token"), openSignIn: vi.fn(),
} }));
vi.mock("@/_core/auth", () => ({ useAuth: () => auth }));
const reply = (body: object, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => { auth.isLoaded = true; auth.isSignedIn = true; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("agent availability before protected reads (Refs #1832)", () => {
  it("shows disabled access without requesting the protected agent list, including retries", async () => {
    const fetch = vi.fn(async () => reply({ available: false }));
    vi.stubGlobal("fetch", fetch);
    render(<GoalSeekerAgents />);
    expect(await screen.findByText("Agent access is not turned on yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check access again" }));
    await screen.findByText("Agent access is not turned on yet.");
    expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(1);
    for (const call of fetch.mock.calls) expect(call).toEqual([
      "/api/seeker/agents/access",
      expect.objectContaining({ credentials: "include", headers: expect.objectContaining({ Authorization: "Bearer fixture-token" }) }),
    ]);
    expect(screen.queryByRole("button", { name: "Create agent key" })).toBeNull();
  });

  it("lists agents only after the server confirms this account has access", async () => {
    const paths: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      paths.push(url);
      return reply(url.endsWith("/access") ? { available: true } : { agents: [], paused: false });
    }));
    render(<GoalSeekerAgents />);
    await screen.findByLabelText("Agent name");
    expect(paths).toEqual(["/api/seeker/agents/access", "/api/seeker/agents"]);
  });

  it.each([{ available: "true" }, {}, { available: true, agents: [] }])("fails closed for malformed availability %j", async payload => {
    const fetch = vi.fn(async () => reply(payload));
    vi.stubGlobal("fetch", fetch);
    render(<GoalSeekerAgents />);
    await screen.findByText("Could not load your agents. Try again in a moment.");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/api/seeker/agents/access", expect.any(Object));
    expect(screen.queryByRole("button", { name: "Create agent key" })).toBeNull();
  });

  it("recovers a failed availability check without reading grants before access is known", async () => {
    let available = false;
    const fetch = vi.fn(async (url: string) => url.endsWith("/access")
      ? available ? reply({ available: true }) : reply({ error: "Unavailable" }, 503)
      : reply({ agents: [], paused: false }));
    vi.stubGlobal("fetch", fetch);
    render(<GoalSeekerAgents />);
    await screen.findByText("Could not load your agents. Try again in a moment.");
    expect(fetch).toHaveBeenCalledTimes(1);
    available = true;
    fireEvent.click(screen.getByRole("button", { name: "Check access again" }));
    await screen.findByLabelText("Agent name");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/seeker/agents/access", "/api/seeker/agents/access", "/api/seeker/agents"]);
  });
});
