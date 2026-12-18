// @vitest-environment jsdom
// VOUCH-ui (D-572 §3.5): the intro-call button only fills an editable draft for
// the next two business days in the sender's time zone; it never sends.
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INTRO_CALL_BUTTON_LABEL, INTRO_CALL_BUTTON_NOTE } from "@shared/vouchEvidence";
import { browserIntroCallDraft, IntroCallDraftButton } from "./introCallDraft";

afterEach(cleanup);

describe("VOUCH-ui intro call draft", () => {
  it("builds two 15-minute windows on the next two business days in the sender's time zone", () => {
    // Friday 18 Dec 2026, 13:30 UTC is 19:00 in Asia/Kolkata; the next two business days are Mon 21 and Tue 22.
    const draft = browserIntroCallDraft(new Date("2026-12-18T13:30:00.000Z"), "Asia/Kolkata", "en-US");
    expect(draft.slots.map(slot => [slot.date, slot.time, slot.timeZone])).toEqual([
      ["2026-12-21", "10:00", "Asia/Kolkata"],
      ["2026-12-22", "15:00", "Asia/Kolkata"],
    ]);
    expect(draft.message).toBe("Would a 15-minute intro call help? I can do Mon 21 Dec, 10:00 or Tue 22 Dec, 15:00 (Asia/Kolkata). I'll send a meeting link when you pick one.");
    expect(draft.message).not.toMatch(/sent|scheduled|calendar/i);
  });

  it("skips the weekend and uses the local calendar date, not UTC", () => {
    // 23:30 UTC on Friday is already Saturday morning in Asia/Kolkata; next two business days are Mon 21 and Tue 22.
    const draft = browserIntroCallDraft(new Date("2026-12-18T23:30:00.000Z"), "Asia/Kolkata", "en-US");
    expect(draft.slots.map(slot => slot.date)).toEqual(["2026-12-21", "2026-12-22"]);
    // 18:00 UTC Friday is still Friday in UTC; Thursday 17 and Friday 18 would be "next two business days" only from Thursday.
    const fromThursday = browserIntroCallDraft(new Date("2026-12-17T08:00:00.000Z"), "UTC", "en-US");
    expect(fromThursday.slots.map(slot => slot.date)).toEqual(["2026-12-18", "2026-12-21"]);
  });

  it("never sends: the button is type=button, fills the draft once and says nothing is sent until Send", () => {
    const onFill = vi.fn();
    render(React.createElement(IntroCallDraftButton, { onFill }));
    const button = screen.getByRole("button", { name: INTRO_CALL_BUTTON_LABEL });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText(INTRO_CALL_BUTTON_NOTE)).toBeTruthy();
    expect(INTRO_CALL_BUTTON_NOTE).toMatch(/Nothing is sent until you press Send/);
    fireEvent.click(button);
    expect(onFill).toHaveBeenCalledTimes(1);
    expect(onFill.mock.calls[0][0].message).toMatch(/^Would a 15-minute intro call help\? I can do /);
  });
});
