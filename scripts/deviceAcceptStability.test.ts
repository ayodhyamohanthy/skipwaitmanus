// QA-device-accept-stability-ios (D-1319): the accept step's "panel stops moving" wait must read the vouch radio's
// box from Node, not from an async locator.evaluate — over the BrowserStack iOS bridge that promise came back as {}
// (runs 52076315226, 52081756675: `ios-large accept: the accept panel stops moving`, Received: {}) and the poll
// could never equal "still". These cases pin the pure wait and the journey's use of it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { boxReading, sameBoxHeld, waitForStillBox } from "../e2e/devices/acceptStability";

const journeys = readFileSync(path.resolve(__dirname, "../e2e/devices/journeys.ts"), "utf8");

describe("accept-step stability wait (QA-device-accept-stability-ios)", () => {
  it("reads the rounded box as x,y and an absent box as null", () => {
    expect(boxReading({ x: 33.4, y: 258.2 })).toBe("33,258");
    expect(boxReading({ x: 33.6, y: 257.5 })).toBe("34,258");
    expect(boxReading(null)).toBeNull();
    expect(boxReading(undefined)).toBeNull();
  });

  it("calls two identical samples held still only when they are at least 150 ms apart", () => {
    const first = { reading: "33,258", at: 1_000 };
    expect(sameBoxHeld(first, "33,258", 1_200)).toBe(true);
    expect(sameBoxHeld(first, "33,258", 1_100)).toBe(false); // 100 ms apart: too close to call still
    expect(sameBoxHeld(first, "33,252", 1_200)).toBe(false); // the panel moved
    expect(sameBoxHeld(first, null, 1_200)).toBe(false); // no box is not still
    expect(sameBoxHeld(null, "33,258", 1_200)).toBe(false); // the first sample is never still
  });

  it("waits across a moving panel until two consecutive samples match, sampling from Node", async () => {
    const samples = ["33,173", "33,43", "33,-48", "33,258", "33,258"];
    let index = 0;
    let clock = 0;
    const result = await waitForStillBox(() => samples[Math.min(index++, samples.length - 1)], {
      timeoutMs: 5_000,
      now: () => clock,
      sleep: async ms => { clock += ms; },
    });
    expect(result).toBe("33,258");
    expect(index).toBe(5);
  });

  it("fails with the last reading when the box never settles", async () => {
    let clock = 0;
    await expect(waitForStillBox(() => (clock % 400 === 0 ? "33,258" : "33,252"), {
      timeoutMs: 1_000,
      now: () => clock,
      sleep: async ms => { clock += ms; },
    })).rejects.toThrow(/never held still.*33,25[28]|never held still \(last reading 33,25[28]\)/);
  });

  it("names an absent radio in the failure", async () => {
    let clock = 0;
    await expect(waitForStillBox(() => null, {
      timeoutMs: 500,
      now: () => clock,
      sleep: async ms => { clock += ms; },
    })).rejects.toThrow("last reading none");
  });

  it("samples the radio with a synchronous Node-side evaluate, never an async locator.evaluate", () => {
    expect(journeys).not.toContain("vouchRadio.evaluate(async");
    expect(journeys).toContain("waitForStillBox(");
    expect(journeys).toMatch(/page\.evaluate\([\s\S]{0,200}?document\.querySelector/);
  });
});
