// TEST-group-plan-leak-assert: the request-id leak check must be able to fail, and must not fail on
// data. Each case below plants a leak (number, string, nested, in an array, or a requestId key) and
// requires the check to name it, then feeds the real 19 Dec 2026 body that broke the substring
// assertion and requires it to pass.
import { describe, expect, it } from "vitest";
import { findRequestIdLeak } from "../e2e/privacyLeak";

const REQUEST_ID = 11;

describe("findRequestIdLeak", () => {
  it("catches the id as a number at the top level", () => {
    expect(findRequestIdLeak({ role: "buyer", request: REQUEST_ID }, REQUEST_ID)).toBe("request is the request id as a number");
  });

  it("names the key before the value when both are the id", () => {
    expect(findRequestIdLeak({ role: "buyer", requestId: REQUEST_ID }, REQUEST_ID)).toBe("requestId is a request id key");
  });

  it("catches the id as a number under a different key", () => {
    expect(findRequestIdLeak({ role: "buyer", request: REQUEST_ID }, REQUEST_ID)).toBe("request is the request id as a number");
  });

  it("catches the id as a string", () => {
    expect(findRequestIdLeak({ role: "buyer", request: "11" }, REQUEST_ID)).toBe("request is the request id as a string");
  });

  it("catches the id nested four levels deep", () => {
    const body = { role: "buyer", proposal: { meta: { audit: { request: { id: REQUEST_ID } } } } };
    expect(findRequestIdLeak(body, REQUEST_ID)).toBe("proposal.meta.audit.request.id is the request id as a number");
  });

  it("catches the id inside an array", () => {
    const body = { role: "buyer", requests: [{ id: 4 }, { id: REQUEST_ID }] };
    expect(findRequestIdLeak(body, REQUEST_ID)).toBe("requests[1].id is the request id as a number");
  });

  it("catches the id inside an array of primitives", () => {
    expect(findRequestIdLeak({ ids: [3, REQUEST_ID] }, REQUEST_ID)).toBe("ids[1] is the request id as a number");
  });

  it("catches a requestId key even when its value looks innocent", () => {
    expect(findRequestIdLeak({ proposal: { requestId: "redacted" } }, REQUEST_ID)).toBe("proposal.requestId is a request id key");
  });

  it("catches a requestIds key at the top level", () => {
    expect(findRequestIdLeak({ requestIds: [] }, REQUEST_ID)).toBe("requestIds is a request id key");
  });

  it("catches the id as a string nested in an array", () => {
    expect(findRequestIdLeak({ proposal: { refs: ["a", "11"] } }, REQUEST_ID)).toBe("proposal.refs[1] is the request id as a string");
  });

  it("accepts the real buyer proposal view that the substring assertion rejected", () => {
    // The exact body from the failing run: the digits "11" sit inside the group UUID 908911f642af.
    const body = {
      role: "buyer",
      proposal: {
        id: "da8cdb87-ece4-4817-8c55-0b221f213977",
        groupId: "29cbd6f3-b6ab-44bd-9703-908911f642af",
        state: "sent",
        createdAt: "2026-12-19T10:00:00.000Z",
        updatedAt: "2026-12-19T10:00:00.000Z",
      },
    };
    // The old check fails on this clean body, which is the defect this row fixes.
    expect(JSON.stringify(body)).toContain(String(REQUEST_ID));
    expect(findRequestIdLeak(body, REQUEST_ID)).toBeNull();
  });

  it("does not treat a longer number or a timestamp that starts with the id as a leak", () => {
    const body = { proposal: { amount: 1100, createdAt: "2026-12-19T11:00:00.000Z", id: "1199" } };
    expect(findRequestIdLeak(body, REQUEST_ID)).toBeNull();
  });

  it("walks a repeated reference once instead of looping", () => {
    const shared: Record<string, unknown> = { state: "sent" };
    const body = { proposal: shared, also: shared };
    expect(findRequestIdLeak(body, REQUEST_ID)).toBeNull();
  });

  it("handles a null body", () => {
    expect(findRequestIdLeak(null, REQUEST_ID)).toBeNull();
  });
});
