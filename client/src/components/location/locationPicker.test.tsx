// @vitest-environment jsdom
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocationPicker } from "./LocationPicker";

let client: QueryClient;
const places = { suggestions: [{ id: "city:1277333", kind: "city", label: "Bengaluru, Karnataka, India" }, { id: "remote:IN", kind: "remote", label: "Remote in India" }] };
function mount(initial = "") {
  function Harness() { const [value, setValue] = useState(initial); return <LocationPicker value={value} onChange={setValue} />; }
  return render(<QueryClientProvider client={client}><Harness /></QueryClientProvider>);
}
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  onlineManager.setOnline(true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(places), { headers: { "Content-Type": "application/json" } })));
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); onlineManager.setOnline(true); });

describe("editable location picker", () => {
  it("debounces lookups, keeps focus and chooses an explicit keyboard option", async () => {
    mount(); const input = screen.getByRole("combobox", { name: "Location" });
    input.focus(); fireEvent.change(input, { target: { value: "Ban" } });
    expect(fetch).not.toHaveBeenCalled();
    await screen.findByRole("option", { name: "Bengaluru, Karnataka, India" });
    expect(fetch).toHaveBeenCalledWith("/api/locations?q=Ban", expect.objectContaining({ signal: expect.any(AbortSignal) }));
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "Bengaluru, Karnataka, India" }).id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect((input as HTMLInputElement).value).toBe("Bengaluru, Karnataka, India");
    expect(document.activeElement).toBe(input); expect(input.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Clear location" }));
    expect((input as HTMLInputElement).value).toBe(""); expect(document.activeElement).toBe(input);
  });
  it("keeps free text on Escape/Tab and does not select during composition", async () => {
    mount("Ban"); const input = screen.getByRole("combobox"); input.focus();
    await screen.findByRole("option", { name: "Bengaluru, Karnataka, India" });
    fireEvent.keyDown(input, { key: "ArrowDown" }); fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect((input as HTMLInputElement).value).toBe("Ban");
    fireEvent.compositionEnd(input); fireEvent.keyDown(input, { key: "Escape" });
    expect(input.getAttribute("aria-expanded")).toBe("false");
    fireEvent.focus(input); fireEvent.keyDown(input, { key: "Tab" });
    expect(input.getAttribute("aria-expanded")).toBe("false"); expect((input as HTMLInputElement).value).toBe("Ban");
  });
  it("distinguishes errors from empty results and offers a working retry", async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(new Response(JSON.stringify({ suggestions: [] })));
    vi.stubGlobal("fetch", fetcher); mount("Unknown"); const input = screen.getByRole("combobox"); input.focus();
    await screen.findByText(/suggestions are unavailable/);
    expect((input as HTMLInputElement).value).toBe("Unknown");
    fireEvent.click(screen.getByRole("button", { name: "Try location suggestions again" }));
    await screen.findByText(/No suggestions/); expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("ignores stale suggestions while new text is settling and cancels the old request", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => { signal = init.signal ?? undefined; return new Promise<Response>(() => undefined); }));
    const view = mount("Ban"); const input = screen.getByRole("combobox"); input.focus();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const cancelled = signal;
    fireEvent.change(input, { target: { value: "Tokyo" } });
    expect(screen.queryByRole("option")).toBeNull();
    await waitFor(() => expect(cancelled?.aborted).toBe(true));
    view.unmount();
  });
  it("preserves an arbitrary or offline location and never invents a country count", () => {
    onlineManager.setOnline(false); mount("Remote in India"); const input = screen.getByRole("combobox"); input.focus();
    expect((input as HTMLInputElement).value).toBe("Remote in India");
    expect(input.getAttribute("maxlength")).toBe("200"); expect(fetch).not.toHaveBeenCalled();
    expect(screen.queryByText(/India \(0\)/)).toBeNull();
  });
  // SEEKER-explore-company-controls-targets (D-9997): the Clear button beside the field is 39 px wide on a
  // phone (GoalButton sets phone heights but no minimum width); the phone box gets a 44 px minimum width.
  it("gives the Clear button a 44px phone target (D-9997)", () => {
    mount("India");
    const clear = screen.getByRole("button", { name: "Clear location" });
    expect(clear.className).toContain("max-gdesk:min-w-11");
    expect(clear.className).toContain("max-gdesk:h-12");
  });
});
