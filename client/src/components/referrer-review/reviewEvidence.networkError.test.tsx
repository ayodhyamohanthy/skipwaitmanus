// @vitest-environment jsdom
// REFER-review-evidence-net: a dropped connection (fetch rejects with the browser's TypeError — "Failed to fetch"
// in Chrome, "Load failed" in Safari) on the fit packet, the evidence panel or the colleague hand-off shows the same
// plain sentence the referrer journey already uses, never the browser's raw string; a real server message keeps its
// own text and the hand-off retry keeps its one operation id.
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { REFER_HANDOFF_COPY } from "@shared/referHandoff";
import { FitPacket } from "./FitPacket";
import { VouchEvidence } from "./VouchEvidence";
import { Handoff } from "./Handoff";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue("test-token") }),
}));

const NETWORK = "Unable to reach the server. Please check your connection and try again.";

function stubRejectingFetch(message: string) {
  const mock = vi.fn(async () => { throw new TypeError(message); });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function fillHandoff() {
  fireEvent.change(screen.getByLabelText(REFER_HANDOFF_COPY.colleagueLabel), { target: { value: "priya@lumen.example" } });
  fireEvent.change(screen.getByLabelText(REFER_HANDOFF_COPY.noteLabel), { target: { value: "Priya owns this team; she can judge the fit in a minute." } });
}

beforeEach(() => { Object.defineProperty(window.navigator, "onLine", { configurable: true, value: true }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("referrer review reads translate a dropped connection", () => {
  it.each(["Failed to fetch", "Load failed"])("FitPacket shows the plain network sentence for %s, not the raw browser string", async raw => {
    stubRejectingFetch(raw);
    render(<FitPacket requestId={9} />);
    expect(await screen.findByText(NETWORK)).toBeTruthy();
    expect(screen.queryByText(new RegExp(raw, "i"))).toBeNull();
  });

  it.each(["Failed to fetch", "Load failed"])("VouchEvidence shows the plain network sentence for %s, not the raw browser string", async raw => {
    stubRejectingFetch(raw);
    render(<VouchEvidence requestId={9} />);
    expect(await screen.findByText(NETWORK)).toBeTruthy();
    expect(screen.queryByText(new RegExp(raw, "i"))).toBeNull();
  });

  it.each(["Failed to fetch", "Load failed"])("Handoff shows the plain network sentence for %s, never claims success and keeps its operation id", async raw => {
    const operationIds: string[] = [];
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      operationIds.push((JSON.parse(init.body) as { operationId: string }).operationId);
      throw new TypeError(raw);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<Handoff requestId={601} />);
    fillHandoff();
    fireEvent.click(screen.getByRole("button", { name: REFER_HANDOFF_COPY.submit }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", NETWORK);
    expect(screen.queryByText(REFER_HANDOFF_COPY.successTitle)).toBeNull();
    expect(screen.queryByText(new RegExp(raw, "i"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: REFER_HANDOFF_COPY.submit }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(operationIds[1]).toBe(operationIds[0]);
  });
});
