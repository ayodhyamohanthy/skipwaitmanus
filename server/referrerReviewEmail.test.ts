import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeReferralRoleTitle } from "../shared/referralTitle";
import { dispatchReferralReviewDeliveries, type ReferralReviewDispatchDeps, type ReferralReviewDispatchRecord } from "./referralReviewDispatch";
import { createReferrerReviewEmailSender } from "./referrerReviewEmail";

const REVIEW_URL = "https://skipwait.me/email-review/private-token";
const input = { to: "employee@acme.com", companyDomain: "acme.com", reviewUrl: REVIEW_URL };
type Envelope = { from: string; to: string[]; subject: string; text: string; html: string };
const escaped = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function transport() {
  const envelopes: Envelope[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
    envelopes.push(JSON.parse(String(init?.body)) as Envelope);
    return new Response("{}", { status: 200 });
  });
  return { envelopes, fetchImpl, send: createReferrerReviewEmailSender({ fetchImpl }) };
}

beforeEach(() => {
  vi.stubEnv("ZEPTOMAIL_API_KEY", "");
  vi.stubEnv("RESEND_API_KEY", "fixture-key");
  vi.stubEnv("ERROR_ALERT_FROM_EMAIL", "mail@skipwait.me");
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("referrer review role text", () => {
  it("adds exactly one normalized role line and escaped paragraph without changing headers or links", async () => {
    const { send, envelopes, fetchImpl } = transport();
    const roleTitle = "  Staff\r\n Platform & \"Design\" 'Lead'\t ";
    const title = "Staff Platform & \"Design\" 'Lead'";
    await expect(send({ ...input, roleTitle })).resolves.toEqual({ sent: true, reason: "sent" });
    expect(envelopes).toHaveLength(1);
    const mail = envelopes[0];
    expect(mail.subject).toBe("Private referral review at acme.com");
    expect(mail.to).toEqual([input.to]);
    expect(mail.text.split("\n").filter(line => line.startsWith("Role: "))).toEqual([`Role: ${title}`]);
    expect(mail.html).toContain(`>Role: ${escaped(title)}</p>`);
    expect(mail.html.match(/Role: /g)).toHaveLength(1);
    expect(JSON.stringify({ ...mail, text: undefined, html: undefined })).not.toContain("Staff Platform");
    expect(mail.html.match(/href="[^"]*"/g)).toEqual([`href="${REVIEW_URL}"`]);
    expect(JSON.stringify(fetchImpl.mock.calls[0][1]?.headers)).not.toContain("Staff");
  });

  it.each(["<img src=x onerror=alert(1)>Engineer", "Engineer <3 & \"Platform\"", "Engineer > Team", "Engineer\r\nBcc: attacker@example.com\u0000"])("treats hostile metadata as bounded body text: %s", async roleTitle => {
    const { send, envelopes } = transport();
    await send({ ...input, roleTitle });
    const title = normalizeReferralRoleTitle(roleTitle);
    if (title === null) throw new Error("The hostile-input fixture must contain a real title");
    expect(title).toBeTruthy();
    expect(envelopes[0].text).toContain(`Role: ${title}\n`);
    expect(envelopes[0].html).toContain(`>Role: ${escaped(title)}</p>`);
    expect(envelopes[0].html).not.toMatch(/<img|onerror=/);
    expect(envelopes[0].subject).toBe("Private referral review at acme.com");
    expect(envelopes[0].to).toEqual([input.to]);
  });

  it("preserves the exact legacy body when the title is missing or normalizes to blank", async () => {
    const { send, envelopes } = transport();
    await send(input);
    await send({ ...input, roleTitle: " \r\n\t " });
    await send({ ...input, roleTitle: "" });
    expect(envelopes[1]).toEqual(envelopes[0]);
    expect(envelopes[2]).toEqual(envelopes[0]);
    expect(envelopes[0].text).toBe(`A private review is ready at acme.com\nReviewing is optional and never costs you anything. Sign in with your verified company email before any decision is recorded.\nOpen the private review page to inspect and confirm a decision. Opening this link never records a decision.\n\nReview privately: ${REVIEW_URL}`);
    expect(envelopes[0].html).toBe(`<main style="max-width:560px;margin:0 auto;padding:24px;font-family:Arial,'Helvetica Neue',sans-serif;color:#131311"><section style="border:1px solid #f0b4a8;border-radius:3px;padding:24px"><p style="margin:0;color:#c2351f;font-size:12px;font-weight:700;letter-spacing:.12em">SKIPWAIT.ME · PRIVATE REFERRAL</p><h1 style="margin:14px 0 0;font-size:24px">A private review is ready at acme.com</h1><p style="margin:14px 0 0;color:#5f5f58;line-height:1.5">Reviewing is optional and never costs you anything. Sign in with your verified company email before any decision is recorded.</p><p style="margin:14px 0 0;color:#5f5f58;line-height:1.5">Opening this link never records a decision. Review and confirm on Skipwait.</p><a href="${REVIEW_URL}" style="display:block;margin-top:22px;border-radius:2px;background:#131311;padding:14px;color:#f4f4f1;text-align:center;font-weight:700;text-decoration:none">Open private review</a></section></main>`);
  });
});

describe("initial dispatch role isolation", () => {
  it("carries the eligible role only into email bodies, not Slack, leases, URLs or audit records", async () => {
    const { send, envelopes } = transport();
    const roleTitle = "Staff Platform & \"Design\" 'Lead'";
    const slack = vi.fn(async () => ({ sent: true, reason: "sent" }));
    const claim = vi.fn(async () => ({ id: 71 }));
    const complete = vi.fn(async () => ({ recorded: true }));
    const records: Parameters<ReferralReviewDispatchRecord>[0][] = [];
    const dispatched = Promise.withResolvers<void>();
    dispatchReferralReviewDeliveries({
      deps: {
        prepareReferrerReviewEmailNotifications: async () => [{ referrerId: 2, email: input.to, companyDomain: input.companyDomain, linkToken: "private-token", roleTitle }],
        sendReferrerReviewEmail: send,
        getActiveReferrerSlackWebhooks: async () => [{ referrerId: 2, webhookUrl: "https://hooks.slack.com/fixture" }],
        sendReferrerSlackDelivery: slack,
        claimReferralReviewDelivery: claim,
        completeReferralReviewDelivery: complete,
      },
      record: record => { records.push(record); if (record.action.endsWith("review_slack_dispatched")) dispatched.resolve(); },
      origin: "https://skipwait.me", result: { requestId: 501, companyDomain: "acme.com" }, actorUserId: 7,
    });
    await dispatched.promise;
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0].text).toContain(`Role: ${roleTitle}`);
    expect(envelopes[0].html).toContain(`Role: ${escaped(roleTitle)}`);
    expect(slack).toHaveBeenCalledTimes(1);
    expect(slack).toHaveBeenCalledWith({ to: "https://hooks.slack.com/fixture", companyDomain: "acme.com", reviewUrl: REVIEW_URL });
    expect(claim.mock.calls).toHaveLength(2);
    expect(JSON.stringify([slack.mock.calls, claim.mock.calls, complete.mock.calls, records])).not.toMatch(/roleTitle|Staff Platform/);
    expect(records.map(record => record.outcome)).toEqual(["success", "success"]);
  });

  it.each(["replayed", "ineligible", "already_claimed"] as const)("sends nothing when %s", async mode => {
    const { send, envelopes } = transport();
    const prepare = vi.fn(async () => mode === "ineligible" ? [] : [{ referrerId: 2, email: input.to, companyDomain: input.companyDomain, linkToken: "private-token", roleTitle: "Staff Engineer" }]);
    const deps: ReferralReviewDispatchDeps = { prepareReferrerReviewEmailNotifications: prepare, sendReferrerReviewEmail: send, claimReferralReviewDelivery: async () => undefined };
    const dispatched = Promise.withResolvers<void>();
    dispatchReferralReviewDeliveries({ deps, record: () => dispatched.resolve(), origin: "https://skipwait.me", result: { requestId: 501, companyDomain: "acme.com", replayed: mode === "replayed" }, actorUserId: 7 });
    if (mode !== "replayed") await dispatched.promise;
    expect(envelopes).toEqual([]);
    if (mode === "replayed") expect(prepare).not.toHaveBeenCalled();
  });
});
