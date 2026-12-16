// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VouchBasis } from "@shared/referralVouch";
import { VouchChoice, vouchHint } from "./VouchChoice";

afterEach(cleanup);

function Harness({ onChange }: { onChange?: (value: VouchBasis) => void }) {
  const [value, setValue] = useState<VouchBasis | null>(null);
  return <VouchChoice name="vouch-test" value={value} onChange={next => { setValue(next); onChange?.(next); }} />;
}

describe("VouchChoice (REFER-honest-vouch)", () => {
  it("asks the form's question as a named group of two native choices, neither preselected", () => {
    render(<Harness />);
    const group = screen.getByRole("group", { name: "How do you know this person?" });
    const radios = screen.getAllByRole("radio");
    expect(group).toBeTruthy();
    expect(radios).toHaveLength(2);
    expect(radios.every(radio => !(radio as HTMLInputElement).checked)).toBe(true);
    expect(screen.getByRole("radio", { name: "I know their work" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Profile match: I haven’t worked with them" })).toBeTruthy();
  });

  it("records either answer as typed, and the group describes who sees it", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: "Profile match: I haven’t worked with them" }));
    expect(onChange).toHaveBeenLastCalledWith("profile_match");
    expect((screen.getByRole("radio", { name: "Profile match: I haven’t worked with them" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "I know their work" }));
    expect(onChange).toHaveBeenLastCalledWith("known_work");
    const group = screen.getByRole("group", { name: "How do you know this person?" });
    const hint = document.getElementById(group.getAttribute("aria-describedby") ?? "");
    expect(hint?.textContent).toBe(vouchHint());
  });

  it("promises only what works today: the answer stays private, and fills the packet only while the packet is on", () => {
    expect(vouchHint(false)).toBe("Either answer is fine. It’s saved privately with your acceptance; the job seeker and your colleagues never see it.");
    expect(vouchHint(true)).toBe("Either answer is fine. It fills this question in your referral details; the job seeker and your colleagues never see it.");
  });
});
