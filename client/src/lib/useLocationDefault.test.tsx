// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PREFERRED_LOCATION_KEY, PREFERRED_LOCATION_SOURCE_KEY, readPreferredLocationSource, savePreferredLocation } from "./preferredLocation";
import { useDefaultedPreferredLocation } from "./useLocationDefault";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function Probe() { return <p data-testid="loc">{useDefaultedPreferredLocation() || "(none)"}</p>; }
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Probe /></QueryClientProvider>);
beforeEach(() => { window.localStorage.clear(); vi.stubGlobal("fetch", vi.fn(async () => json({ place: { label: "India", countryCode: "IN" } }))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("country default for the location box (D-514)", () => {
  it("fills a never-chosen location with the visitor's country and marks where it came from", async () => {
    mount();
    await waitFor(() => expect(screen.getByTestId("loc").textContent).toBe("India"));
    expect(fetch).toHaveBeenCalledWith("/api/locations/default", expect.anything());
    expect(window.localStorage.getItem(PREFERRED_LOCATION_KEY)).toBe("India");
    expect(readPreferredLocationSource()).toBe("network");
  });
  it("never overrides a location the seeker typed", async () => {
    savePreferredLocation("Berlin");
    mount();
    expect(screen.getByTestId("loc").textContent).toBe("Berlin");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("never refills a box the seeker cleared", () => {
    savePreferredLocation("");
    expect(window.localStorage.getItem(PREFERRED_LOCATION_SOURCE_KEY)).toBe("cleared");
    mount();
    expect(screen.getByTestId("loc").textContent).toBe("(none)");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("leaves the box empty, not an error, when the country is unknown or the lookup fails", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ place: null }));
    mount();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.getByTestId("loc").textContent).toBe("(none)");
    expect(readPreferredLocationSource()).toBeNull();
  });
  it("asks once per page load even when the lookup fails and several readers mount", async () => {
    vi.mocked(fetch).mockResolvedValue(json({ error: "x" }, 503));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><Probe /><Probe /></QueryClientProvider>);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    view.rerender(<QueryClientProvider client={client}><Probe /><Probe /><Probe /></QueryClientProvider>);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
