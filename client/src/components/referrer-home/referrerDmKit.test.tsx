// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { REFERRAL_DESK_PITCH } from "@shared/referralDesk";
import { buildReferrerDmSnippets } from "@shared/referrerDmKit";
import { ReferrerDmKit } from "./ReferrerDmKit";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ userId: "u1", getToken: async () => "tok" }),
}));

const PERSONAL_URL = "https://skipwait.me/refer/wipro/quietfalcon";
const SNIPPETS = buildReferrerDmSnippets({ companyName: "Wipro", personalUrl: PERSONAL_URL });
const [DM, BIO, SIGNATURE, POST] = SNIPPETS;
const copyName = (item: (typeof SNIPPETS)[number]) => `Copy snippet: ${item.title}`;
const copiedName = (item: (typeof SNIPPETS)[number]) => `Copied: ${item.title}`;
const copyFailure = (noun: string) => `Couldn’t copy the ${noun}. Select the text above and copy it.`;
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function setClipboard(value: unknown) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
});

function renderKit(props: React.ComponentProps<typeof ReferrerDmKit>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (next: React.ComponentProps<typeof ReferrerDmKit>) => (
    <QueryClientProvider client={qc}>
      <ReferrerDmKit {...next} />
    </QueryClientProvider>
  );
  const view = render(wrap(props));
  return { ...view, change: (next: React.ComponentProps<typeof ReferrerDmKit>) => view.rerender(wrap(next)) };
}

describe("ReferrerDmKit (DM-KIT-contracts-ui)", () => {
  it("renders by default now the switch ships on (DM-KIT-release, D-538)", () => {
    renderKit({ companyName: "Wipro", personalUrl: PERSONAL_URL });
    expect(screen.getByTestId("referrer-dm-kit")).toBeTruthy();
  });

  it("leads with the referral desk pitch (D-553, REFERRER-desk-pitch)", () => {
    renderKit({ companyName: "Wipro", personalUrl: PERSONAL_URL });
    expect(screen.getByRole("heading", { name: REFERRAL_DESK_PITCH })).toBeTruthy();
  });

  it("renders nothing when switched off (rollback path)", () => {
    renderKit({ enabled: false, companyName: "Wipro", personalUrl: PERSONAL_URL });
    expect(screen.queryByTestId("referrer-dm-kit")).toBeNull();
  });

  it("renders 3 copyable snippets and a real QR code with its quiet zone when enabled", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    renderKit({
      enabled: true,
      companyName: "Wipro",
      personalUrl: PERSONAL_URL,
    });

    const card = screen.getByTestId("referrer-dm-kit");
    expect(card.textContent).toContain("Polite LinkedIn / WhatsApp DM Auto-Reply");
    expect(card.textContent).toContain("LinkedIn Bio / Featured One-Liner");
    expect(card.textContent).toContain("Email Signature & Community Status");

    const qr = screen.getByRole("img", { name: `QR code for ${PERSONAL_URL}` });
    // Version 4 is 33 modules; the viewBox adds the 4-module quiet zone on every side.
    expect(qr.getAttribute("viewBox")).toBe("-4 -4 41 41");
    expect(qr.querySelector("path")?.getAttribute("d")).toMatch(/^M0 0h7v1h-7z/);

    expect(screen.getAllByRole("button", { name: /^Copy snippet: / })).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: copyName(DM) }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(PERSONAL_URL));
  });

  it("names each template's copy button for it and writes that template's exact text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });

    expect(screen.getAllByRole("button", { name: /^Copy snippet: / })).toHaveLength(4);
    for (const item of SNIPPETS) expect(screen.getByRole("button", { name: copyName(item) })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: copyName(BIO) }));
    await waitFor(() => expect(screen.getByRole("button", { name: copiedName(BIO) })).toBeTruthy());
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(BIO.text);
    expect(screen.getByRole("status").textContent).toBe("Copied the bio.");
    expect(screen.getByRole("button", { name: copyName(DM) })).toBeTruthy();
    expect(screen.getByRole("button", { name: copyName(SIGNATURE) })).toBeTruthy();
    expect(screen.getByText(BIO.text)).toBeTruthy();
  });

  it("shows visible guidance beside the chosen button when the clipboard is missing", async () => {
    setClipboard(undefined);
    renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });

    const button = screen.getByRole("button", { name: copyName(BIO) });
    button.focus();
    fireEvent.click(button);

    const status = await screen.findByRole("status");
    expect(status.textContent).toBe(copyFailure("bio"));
    expect(status.parentElement?.contains(button)).toBe(true);
    expect(screen.queryByRole("button", { name: /^Copied: / })).toBeNull();
    expect(screen.getByRole("button", { name: copyName(BIO) })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: copyName(BIO) }));
    expect(screen.getByText(BIO.text)).toBeTruthy();
  });

  it("shows the same guidance when the browser rejects the write, and a retry succeeds on the same button", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    setClipboard({ writeText });
    renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });

    fireEvent.click(screen.getByRole("button", { name: copyName(SIGNATURE) }));
    expect((await screen.findByRole("status")).textContent).toBe(copyFailure("signature"));
    expect(screen.queryByRole("button", { name: /^Copied: / })).toBeNull();

    writeText.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: copyName(SIGNATURE) }));
    await waitFor(() => expect(screen.getByRole("button", { name: copiedName(SIGNATURE) })).toBeTruthy());
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Couldn’t copy/)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Copied the signature.");
  });

  it("treats a missing writeText method and a synchronous throw as copy failures", async () => {
    setClipboard({});
    const first = renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });
    fireEvent.click(screen.getByRole("button", { name: copyName(DM) }));
    expect((await screen.findByRole("status")).textContent).toBe(copyFailure("DM auto-reply"));
    expect(screen.queryByRole("button", { name: /^Copied: / })).toBeNull();
    first.unmount();

    const writeText = vi.fn(() => {
      throw new Error("blocked");
    });
    setClipboard({ writeText });
    renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });
    fireEvent.click(screen.getByRole("button", { name: copyName(DM) }));
    expect((await screen.findByRole("status")).textContent).toBe(copyFailure("DM auto-reply"));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /^Copied: / })).toBeNull();
  });

  it("repeats on the same button and clears the previous template's confirmation when another is copied", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });

    fireEvent.click(screen.getByRole("button", { name: copyName(DM) }));
    await waitFor(() => expect(screen.getByRole("button", { name: copiedName(DM) })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: copiedName(DM) }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText).toHaveBeenNthCalledWith(1, DM.text);
    expect(writeText).toHaveBeenNthCalledWith(2, DM.text);

    fireEvent.click(screen.getByRole("button", { name: copyName(BIO) }));
    await waitFor(() => expect(screen.getByRole("button", { name: copiedName(BIO) })).toBeTruthy());
    expect(screen.queryByRole("button", { name: copiedName(DM) })).toBeNull();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toBe("Copied the bio.");
  });

  it("keeps the two-second confirmation, then returns the button to its ready label", async () => {
    vi.useFakeTimers();
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });

    fireEvent.click(screen.getByRole("button", { name: copyName(BIO) }));
    await act(async () => {});
    expect(screen.getByRole("button", { name: copiedName(BIO) })).toBeTruthy();

    await act(async () => { vi.advanceTimersByTime(1999); });
    expect(screen.getByRole("button", { name: copiedName(BIO) })).toBeTruthy();

    await act(async () => { vi.advanceTimersByTime(1); });
    expect(screen.queryByRole("button", { name: copiedName(BIO) })).toBeNull();
    expect(screen.getByRole("button", { name: copyName(BIO) })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("ignores an older write that settles after a newer attempt started", async () => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const writeText = vi.fn().mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    setClipboard({ writeText });
    renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });

    fireEvent.click(screen.getByRole("button", { name: copyName(DM) }));
    fireEvent.click(screen.getByRole("button", { name: copyName(BIO) }));

    await act(async () => { second.resolve(); });
    expect(screen.getByRole("button", { name: copiedName(BIO) })).toBeTruthy();

    await act(async () => { first.resolve(); });
    expect(screen.getByRole("button", { name: copiedName(BIO) })).toBeTruthy();
    expect(screen.queryByRole("button", { name: copiedName(DM) })).toBeNull();

    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(screen.queryByRole("button", { name: /^Copied: / })).toBeNull();
    expect(screen.getByRole("button", { name: copyName(BIO) })).toBeTruthy();
  });

  it("does not let an older confirmation timer clear newer feedback", async () => {
    vi.useFakeTimers();
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });

    fireEvent.click(screen.getByRole("button", { name: copyName(DM) }));
    await act(async () => {});
    expect(screen.getByRole("button", { name: copiedName(DM) })).toBeTruthy();

    await act(async () => { vi.advanceTimersByTime(1500); });
    fireEvent.click(screen.getByRole("button", { name: copyName(BIO) }));
    await act(async () => {});
    expect(screen.getByRole("button", { name: copiedName(BIO) })).toBeTruthy();

    // The DM auto-reply's 2 s timer would have fired 500 ms after the bio copy started.
    await act(async () => { vi.advanceTimersByTime(600); });
    expect(screen.getByRole("button", { name: copiedName(BIO) })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Copied the bio.");
  });

  it("clears its confirmation timer on unmount and drops an in-flight copy on a link change", async () => {
    vi.useFakeTimers();
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    const realSetTimeout = window.setTimeout.bind(window) as (handler: TimerHandler, timeout?: number, ...args: unknown[]) => number;
    const confirmations: number[] = [];
    vi.spyOn(window, "setTimeout").mockImplementation(((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      const id = realSetTimeout(handler, timeout, ...args);
      if (timeout === 2000) confirmations.push(id);
      return id;
    }) as typeof window.setTimeout);
    const clearSpy = vi.spyOn(window, "clearTimeout");
    const first = renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });
    fireEvent.click(screen.getByRole("button", { name: copyName(BIO) }));
    await act(async () => {});
    expect(first.getByRole("button", { name: copiedName(BIO) })).toBeTruthy();
    expect(confirmations).toHaveLength(1);
    first.unmount();
    expect(clearSpy).toHaveBeenCalledWith(confirmations[0]);

    const pending = Promise.withResolvers<void>();
    setClipboard({ writeText: vi.fn().mockImplementationOnce(() => pending.promise) });
    const second = renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });
    fireEvent.click(screen.getByRole("button", { name: copyName(BIO) }));
    second.change({ enabled: true, companyName: "Wipro", personalUrl: "https://skipwait.me/refer/wipro/braveotter" });
    await act(async () => { pending.resolve(); });
    expect(screen.queryByRole("button", { name: /^Copied: / })).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: copyName(BIO) })).toBeTruthy();
  });

  it("renders nothing while the link loads or is paused, and the kit when it is active", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const fetchMock = vi.fn(() => new Promise(resolve => { answer = resolve; }));
    vi.stubGlobal("fetch", fetchMock);

    const first = renderKit({ enabled: true, companyName: "Wipro" });
    expect(screen.queryByTestId("referrer-dm-kit")).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await act(async () => {
      answer({ ok: true, status: 200, json: async () => ({ link: { vanityAlias: "quietfalcon", companyDomain: "wipro.com", isActive: false, vanityUrl: PERSONAL_URL, screenName: "Quiet Falcon" } }) });
    });
    expect(screen.queryByTestId("referrer-dm-kit")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    first.unmount();

    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ link: { vanityAlias: "quietfalcon", companyDomain: "wipro.com", isActive: true, vanityUrl: PERSONAL_URL } }) })));
    renderKit({ enabled: true, companyName: "Wipro" });
    const kit = await screen.findByTestId("referrer-dm-kit");
    expect(within(kit).getAllByRole("button", { name: /^Copy snippet: / })).toHaveLength(4);
  });

  it("saves the QR code as a PNG named for SkipWait", async () => {
    const fillRect = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect, fillStyle: "" } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => callback(new Blob(["png"], { type: "image/png" })));
    const createObjectURL = vi.fn(() => "blob:qr");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });
    fireEvent.click(screen.getByRole("button", { name: "Save QR image" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Saved" })).toBeTruthy());
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect((click.mock.instances[0] as unknown as HTMLAnchorElement).download).toBe("skipwait-referral-qr.png");
    expect(fillRect).toHaveBeenCalled();
  });

  it("says so in plain words when the browser cannot save the image", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

    renderKit({ enabled: true, companyName: "Wipro", personalUrl: PERSONAL_URL });
    fireEvent.click(screen.getByRole("button", { name: "Save QR image" }));

    expect((await screen.findByRole("status")).textContent).toContain("Take a screenshot of the code instead.");
  });

  it("keeps the snippets and shows no code for a link too long to scan", () => {
    const personalUrl = `https://skipwait.me/refer/${"a".repeat(200)}`;
    const long = buildReferrerDmSnippets({ companyName: "Wipro", personalUrl });
    renderKit({ enabled: true, companyName: "Wipro", personalUrl });

    expect(screen.getAllByRole("button", { name: /^Copy snippet: / })).toHaveLength(4);
    for (const item of long) expect(screen.getByRole("button", { name: copyName(item) })).toBeTruthy();
    expect(screen.queryByTestId("referrer-dm-kit-qr")).toBeNull();
  });
});
