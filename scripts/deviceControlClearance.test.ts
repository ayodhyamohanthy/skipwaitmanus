import { describe, expect, it, vi } from "vitest";
import { clearanceVerdict, controlClearance, type ControlClearance } from "../e2e/devices/measure";

// QA-device-hit-checks, run 51688746759 (24 Dec 2026): on the three real iPhone/iPad sessions the clearance read ran
// (it returned the viewport and the bottom bar) but the bare string argument never reached the page, so the button
// name read as null and the send step failed with `no visible "null" button`. The device bridge carries an object
// argument: every other device read passes one (tap targets returned values on the same iPhone in the same run).

type EvaluateCall = [unknown, unknown];

function fakePage(answer: (arg: unknown) => ControlClearance) {
  const calls: EvaluateCall[] = [];
  const evaluate = vi.fn(async (fn: unknown, arg: unknown) => {
    calls.push([fn, arg]);
    return answer(arg);
  });
  return { page: { evaluate } as never, calls };
}

const reading = (control: string | null, found: boolean): ControlClearance => ({
  control: control as string,
  found,
  box: null,
  bottomBar: null,
  layout: { width: 375, height: 548 },
  visual: null,
  hit: "unread",
  clear: false,
});

describe("the clearance read crosses the device bridge", () => {
  it("passes the button name inside an object, never as a bare string", async () => {
    const { page, calls } = fakePage(() => reading("Send referral request", true));
    await controlClearance(page, "Send referral request");
    expect(calls).toHaveLength(1);
    const [fn, arg] = calls[0];
    expect(typeof fn).toBe("function");
    expect(arg).toEqual({ name: "Send referral request" });
  });

  it("names a missing argument as the bridge's fault, not as a button called null", () => {
    expect(clearanceVerdict(reading(null, false))).toBe("the button name did not reach the page (the device bridge dropped the argument)");
    expect(clearanceVerdict(reading("Send referral request", false))).toBe('no visible "Send referral request" button');
  });
});
