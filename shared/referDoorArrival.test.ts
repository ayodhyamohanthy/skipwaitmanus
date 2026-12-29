// REFER-door-arrival-return (D-1269): the arrival request id and the destination it opens.
import { describe, expect, it } from "vitest";
import { referDoorArrival, referDoorArrivalReturnTo, referDoorRequestId } from "./referDoorArrival";

describe("referDoorRequestId (REFER-door-arrival-return)", () => {
  it.each([
    ["123", 123],
    ["00123", 123],
    [" 42 ", 42],
    ["9007199254740991", 9007199254740991],
  ])("accepts the positive safe integer %j as %d", (raw, expected) => {
    expect(referDoorRequestId(raw)).toBe(expected);
  });

  it.each([
    null, undefined, "", "   ", "0", "000", "-5", "1.5", "1e3", "abc", "123abc", "+5", "0x10",
    "9007199254740992", "99999999999999999999",
  ])("refuses %j", raw => {
    expect(referDoorRequestId(raw)).toBeNull();
  });
});

describe("referDoorArrivalReturnTo (REFER-door-arrival-return)", () => {
  it("opens /referrer?request=<n> for a valid arrival request, with base-10 digits", () => {
    const arrival = referDoorArrival("?company=OpenAI&request=00123&role=Designer");
    expect(arrival).not.toBeNull();
    expect(referDoorArrivalReturnTo(arrival)).toBe("/referrer?request=123");
  });

  it("is null when the arrival has no valid request or there is no arrival", () => {
    expect(referDoorArrivalReturnTo(referDoorArrival("?company=OpenAI&role=Designer"))).toBeNull();
    expect(referDoorArrivalReturnTo(referDoorArrival("?company=OpenAI&request=0"))).toBeNull();
    expect(referDoorArrivalReturnTo(referDoorArrival("?request=123"))).toBeNull();
    expect(referDoorArrivalReturnTo(null)).toBeNull();
  });
});
