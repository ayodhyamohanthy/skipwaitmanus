// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { REFERRAL_DESK_PITCH } from "@shared/referralDesk";
import { ReferrerDmKit } from "./ReferrerDmKit";

vi.mock("@/_core/auth", () => ({
  useAuth: () => ({ userId: "u1", getToken: async () => "tok" }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderKit(props: React.ComponentProps<typeof ReferrerDmKit>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReferrerDmKit {...props} />
    </QueryClientProvider>,
  );
}

describe("ReferrerDmKit (DM-KIT-contracts-ui)", () => {
  it("renders by default now the switch ships on (DM-KIT-release, D-538)", () => {
    renderKit({ companyName: "Wipro", personalUrl: "https://skipwait.me/refer/wipro/quietfalcon" });
    expect(screen.getByTestId("referrer-dm-kit")).toBeTruthy();
  });

  it("leads with the referral desk pitch (D-553, REFERRER-desk-pitch)", () => {
    renderKit({ companyName: "Wipro", personalUrl: "https://skipwait.me/refer/wipro/quietfalcon" });
    expect(screen.getByRole("heading", { name: REFERRAL_DESK_PITCH })).toBeTruthy();
  });

  it("renders nothing when switched off (rollback path)", () => {
    renderKit({ enabled: false, companyName: "Wipro", personalUrl: "https://skipwait.me/refer/wipro/quietfalcon" });
    expect(screen.queryByTestId("referrer-dm-kit")).toBeNull();
  });

  it("renders 3 copyable snippets and a real QR code with its quiet zone when enabled", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    renderKit({
      enabled: true,
      companyName: "Wipro",
      personalUrl: "https://skipwait.me/refer/wipro/quietfalcon",
    });

    const card = screen.getByTestId("referrer-dm-kit");
    expect(card.textContent).toContain("Polite LinkedIn / WhatsApp DM Auto-Reply");
    expect(card.textContent).toContain("LinkedIn Bio / Featured One-Liner");
    expect(card.textContent).toContain("Email Signature & Community Status");

    const qr = screen.getByRole("img", { name: "QR code for https://skipwait.me/refer/wipro/quietfalcon" });
    // Version 4 is 33 modules; the viewBox adds the 4-module quiet zone on every side.
    expect(qr.getAttribute("viewBox")).toBe("-4 -4 41 41");
    expect(qr.querySelector("path")?.getAttribute("d")).toMatch(/^M0 0h7v1h-7z/);

    fireEvent.click(screen.getAllByRole("button", { name: /Copy snippet/i })[0]);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("https://skipwait.me/refer/wipro/quietfalcon"));
  });

  it("saves the QR code as a PNG named for SkipWait", async () => {
    const fillRect = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect, fillStyle: "" } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => callback(new Blob(["png"], { type: "image/png" })));
    const createObjectURL = vi.fn(() => "blob:qr");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    renderKit({ enabled: true, companyName: "Wipro", personalUrl: "https://skipwait.me/refer/wipro/quietfalcon" });
    fireEvent.click(screen.getByRole("button", { name: "Save QR image" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Saved" })).toBeTruthy());
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect((click.mock.instances[0] as unknown as HTMLAnchorElement).download).toBe("skipwait-referral-qr.png");
    expect(fillRect).toHaveBeenCalled();
  });

  it("says so in plain words when the browser cannot save the image", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

    renderKit({ enabled: true, companyName: "Wipro", personalUrl: "https://skipwait.me/refer/wipro/quietfalcon" });
    fireEvent.click(screen.getByRole("button", { name: "Save QR image" }));

    expect((await screen.findByRole("status")).textContent).toContain("Take a screenshot of the code instead.");
  });

  it("keeps the snippets and shows no code for a link too long to scan", () => {
    const personalUrl = `https://skipwait.me/refer/${"a".repeat(200)}`;
    renderKit({ enabled: true, companyName: "Wipro", personalUrl });

    expect(screen.getAllByRole("button", { name: /Copy snippet/i })).toHaveLength(3);
    expect(screen.queryByTestId("referrer-dm-kit-qr")).toBeNull();
  });
});
