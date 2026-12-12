// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NEAR_ME_MESSAGES, NearMeButton } from "./NearMeButton";

let client: QueryClient;
const getCurrentPosition = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function mount(onPlace = vi.fn(), enabled = true) {
  render(<QueryClientProvider client={client}><NearMeButton onPlace={onPlace} enabled={enabled} /></QueryClientProvider>);
  return onPlace;
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(navigator, "geolocation", { value: { getCurrentPosition }, configurable: true });
  getCurrentPosition.mockReset();
  vi.stubGlobal("fetch", vi.fn(async () => json({ place: { label: "Bengaluru, Karnataka, India", countryCode: "IN" } })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Use my location (D-468, D-514)", () => {
  it("renders nothing while the switch is off", () => {
    mount(vi.fn(), false);
    expect(screen.queryByRole("button", { name: /Use my location/ })).toBeNull();
  });
  it("asks the browser only after the tap and sends a rounded position in a POST body", async () => {
    const onPlace = mount();
    expect(getCurrentPosition).not.toHaveBeenCalled();
    getCurrentPosition.mockImplementation(success => success({ coords: { latitude: 12.97159, longitude: 77.59456 } }));
    fireEvent.click(screen.getByRole("button", { name: /Use my location/ }));
    await waitFor(() => expect(onPlace).toHaveBeenCalledWith("Bengaluru, Karnataka, India"));
    expect(fetch).toHaveBeenCalledWith("/api/locations/near", expect.objectContaining({ method: "POST", body: JSON.stringify({ lat: 13, lng: 77.6 }) }));
    expect(String(vi.mocked(fetch).mock.calls[0][0])).not.toMatch(/12|77/);
  });
  it("says plainly when permission is denied, without asking again", async () => {
    getCurrentPosition.mockImplementation((_ok, fail) => fail({ code: 1, PERMISSION_DENIED: 1 }));
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Use my location/ }));
    expect(await screen.findByText(NEAR_ME_MESSAGES.denied)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled(); expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  });
  it("says when no city is near, and retries a failed lookup without a second prompt", async () => {
    getCurrentPosition.mockImplementation(success => success({ coords: { latitude: 0, longitude: -140 } }));
    vi.mocked(fetch).mockResolvedValueOnce(json({ error: "x" }, 503)).mockResolvedValueOnce(json({ place: null }));
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Use my location/ }));
    expect(await screen.findByText(NEAR_ME_MESSAGES.network)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(NEAR_ME_MESSAGES.none)).toBeTruthy();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  });
});
