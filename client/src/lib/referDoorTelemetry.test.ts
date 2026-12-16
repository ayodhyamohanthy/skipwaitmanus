// REFER-door (packet §2): the first counts on the referrer's biggest fear. Each
// count is a fixed event name and nothing else - no identity, employer, email,
// policy text or timestamp - so this file pins the exact payload and the exact
// number of arguments.
import { beforeEach, describe, expect, it, vi } from "vitest";

const track = vi.hoisted(() => vi.fn());
vi.mock("./clarity", () => ({ trackClarityEvent: track }));

import { REFER_DOOR_EVENTS, recordReferDoorAnswer, recordReferDoorSignInFinish, recordReferDoorSignInStart } from "./referDoorTelemetry";

beforeEach(() => { track.mockReset(); });

describe("refer door counters", () => {
  it("gives each answer its own fixed event name", () => {
    recordReferDoorAnswer("yes");
    recordReferDoorAnswer("unsure");
    recordReferDoorAnswer("no");
    expect(track.mock.calls).toEqual([
      ["refer_door_answer_yes"],
      ["refer_door_answer_unsure"],
      ["refer_door_answer_no"],
    ]);
  });

  it("names a sign-in start without claiming a sign-in finished", () => {
    recordReferDoorSignInStart();
    expect(track.mock.calls).toEqual([[REFER_DOOR_EVENTS.signInStart]]);
  });

  it("names a finished work-email sign-in as its own event", () => {
    recordReferDoorSignInFinish();
    expect(track.mock.calls).toEqual([[REFER_DOOR_EVENTS.signInFinish]]);
    expect(REFER_DOOR_EVENTS.signInFinish).not.toBe(REFER_DOOR_EVENTS.signInStart);
  });

  it("sends one argument only: no attributes, and no identity-shaped value", () => {
    recordReferDoorAnswer("no");
    recordReferDoorSignInStart();
    for (const call of track.mock.calls) {
      expect(call).toHaveLength(1);
      const name = call[0] as string;
      expect(name).toMatch(/^refer_door_[a-z_]+$/);
      expect(name).not.toMatch(/@|\.|:|https?/);
    }
    expect(Object.values(REFER_DOOR_EVENTS).sort()).toEqual([
      "refer_door_answer_no",
      "refer_door_answer_unsure",
      "refer_door_answer_yes",
      "refer_door_signin_finish",
      "refer_door_signin_start",
    ]);
  });
});
