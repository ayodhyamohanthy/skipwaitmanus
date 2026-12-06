// @vitest-environment jsdom
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  it("renders nothing while default switch is off", () => {
    renderKit({ companyName: "Wipro", personalUrl: "https://skipwait.me/refer/wipro/quietfalcon" });
    expect(screen.queryByTestId("referrer-dm-kit")).toBeNull();
  });

  it("renders 3 copyable snippets and local SVG matrix when enabled", () => {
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
    expect(card.querySelector("svg")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: /Copy snippet/i })[0]);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("https://skipwait.me/refer/wipro/quietfalcon"));
  });
});
