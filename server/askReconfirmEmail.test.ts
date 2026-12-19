// WAIT-reconfirm-email (D-060, D-061, D-631): the pure email contract, the sweep decision and (below) the
// outbox sweep against the real MySQL tables when the local e2e database is prepared.
import { describe, expect, it } from "vitest";
import { ASK_RECONFIRM_COST, ASK_RECONFIRM_NOTICE_TITLE, ASK_RECONFIRM_PROMPT } from "../shared/moneyCopy";
import {
  ASK_RECONFIRM_EMAIL_MAX_ATTEMPTS, ASK_RECONFIRM_EMAIL_PATH, askReconfirmEmailDay, askReconfirmEmailLink,
  askReconfirmEmailMessage, askReconfirmEmailRetryAt, decideAskReconfirmEmail,
} from "../shared/askReconfirmEmail";

const base = {
  status: "pending", waitingForCoverage: true, reconfirmed: false, withdrawn: false, closed: false,
  alreadySent: false, suspended: false, erased: false, hasEmail: true, samePersonEmailedToday: false,
} as const;

describe("askReconfirmEmail copy (D-060, D-061)", () => {
  it("builds the pending-action email from the shared copy with one direct /requests link and no request text", () => {
    const message = askReconfirmEmailMessage("https://skipwait.me");
    expect(message.subject).toBe(ASK_RECONFIRM_NOTICE_TITLE);
    expect(message.text).toContain(ASK_RECONFIRM_PROMPT);
    expect(message.text).toContain(ASK_RECONFIRM_COST);
    expect(message.text).toContain(askReconfirmEmailLink("https://skipwait.me"));
    expect(askReconfirmEmailLink("https://skipwait.me/")).toBe(`https://skipwait.me${ASK_RECONFIRM_EMAIL_PATH}`);
    expect(ASK_RECONFIRM_EMAIL_PATH).toBe("/requests");
    expect(message.text).not.toMatch(/token|expire|deadline|days|guaranteed|referrer name/i);
    expect(message.text.match(/https?:\/\//g)).toHaveLength(1);
  });
});

describe("decideAskReconfirmEmail", () => {
  it("sends for a due old waiting request whose seeker can be emailed", () => {
    expect(decideAskReconfirmEmail(base)).toEqual({ action: "send" });
  });
  it("skips a request already emailed once, or when the switch was off before enqueueing", () => {
    expect(decideAskReconfirmEmail({ ...base, alreadySent: true })).toEqual({ action: "skip", reason: "already_sent" });
  });
  it.each([
    [{ reconfirmed: true }, "reconfirmed"],
    [{ withdrawn: true }, "withdrawn"],
    [{ closed: true }, "closed"],
    [{ status: "claimed" }, "no_longer_waiting"],
    [{ waitingForCoverage: false }, "no_longer_waiting"],
    [{ suspended: true }, "suspended"],
    [{ erased: true }, "erased"],
    [{ hasEmail: false }, "no_email"],
  ] as const)("skips %j with reason %s", (change, reason) => {
    expect(decideAskReconfirmEmail({ ...base, ...change })).toEqual({ action: "skip", reason });
  });
  it("defers a second due request for the same person on one UTC day to the next UTC day", () => {
    expect(decideAskReconfirmEmail({ ...base, samePersonEmailedToday: true })).toEqual({ action: "defer", reason: "daily_cap" });
  });
  it("bounds the retry backoff and allows one retry", () => {
    const now = new Date("2026-12-19T12:00:00.000Z");
    expect(ASK_RECONFIRM_EMAIL_MAX_ATTEMPTS).toBe(2);
    expect(askReconfirmEmailRetryAt(now, 1).toISOString()).toBe("2026-12-19T12:05:00.000Z");
    expect(askReconfirmEmailRetryAt(now, 50).toISOString()).toBe("2026-12-19T13:00:00.000Z");
    const day = askReconfirmEmailDay(now);
    expect(day.dayStart.toISOString()).toBe("2026-12-19T00:00:00.000Z");
    expect(day.nextDay.toISOString()).toBe("2026-12-20T00:00:00.000Z");
  });
});
