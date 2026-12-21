import { describe, expect, it } from "vitest";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL, isSandboxAccount, isSandboxSeeker } from "../shared/sandboxRequests";
import {
  SANDBOX_EMAIL_TAGS, SANDBOX_EMAIL_TRANSPORT_ENABLED, TESTMAIL_INBOX_DOMAIN, TESTMAIL_NAMESPACE_PATTERN,
  sandboxEmailEnvelope, sandboxEmailNamespace, sandboxEmailRecipientDomain, sandboxEmailRole, sandboxSeekerAdmitted,
} from "./sandboxEmailTransport";

const ON = { enabled: true, env: { TESTMAIL_NAMESPACE: "skipwaitqa" } };
const OFF = { enabled: false, env: { TESTMAIL_NAMESPACE: "skipwaitqa" } };

describe("sandbox email transport boundary (D-516)", () => {
  it("ships on since QA-test-inbox-signin (D-516), reads no other environment name, and false stays the rollback", () => {
    expect(SANDBOX_EMAIL_TRANSPORT_ENABLED).toBe(true);
    expect(Object.keys(ON.env)).toEqual(["TESTMAIL_NAMESPACE"]);
    expect(TESTMAIL_NAMESPACE_PATTERN.test("skipwaitqa")).toBe(true);
    expect(TESTMAIL_NAMESPACE_PATTERN.test("abc123")).toBe(true);
    // An explicit false disables admission regardless of the protected namespace: the rollback.
    expect(sandboxEmailEnvelope(SANDBOX_SEEKER_EMAIL, OFF)).toBeNull();
    expect(sandboxEmailEnvelope(SANDBOX_REFERRER_EMAIL, OFF)).toBeNull();
  });

  it("maps only the exact fixed sandbox accounts to distinct deterministic role mailboxes", () => {
    const seeker = sandboxEmailEnvelope(SANDBOX_SEEKER_EMAIL, ON);
    const referrer = sandboxEmailEnvelope(SANDBOX_REFERRER_EMAIL, ON);
    expect(seeker).toEqual({
      to: `skipwaitqa.${SANDBOX_EMAIL_TAGS.seeker}@${TESTMAIL_INBOX_DOMAIN}`,
      role: "seeker", tag: SANDBOX_EMAIL_TAGS.seeker, namespace: "skipwaitqa",
    });
    expect(referrer).toEqual({
      to: `skipwaitqa.${SANDBOX_EMAIL_TAGS.referrer}@${TESTMAIL_INBOX_DOMAIN}`,
      role: "referrer", tag: SANDBOX_EMAIL_TAGS.referrer, namespace: "skipwaitqa",
    });
    expect(seeker?.to).not.toBe(referrer?.to);
    expect(SANDBOX_EMAIL_TAGS.seeker).not.toBe(SANDBOX_EMAIL_TAGS.referrer);
    expect(sandboxEmailEnvelope(` ${SANDBOX_SEEKER_EMAIL.toUpperCase()} `, ON)).toEqual(seeker);
    expect(sandboxEmailEnvelope(SANDBOX_SEEKER_EMAIL, ON)).toEqual(sandboxEmailEnvelope(SANDBOX_SEEKER_EMAIL, ON));
  });

  it.each([
    ["empty", ""], ["blank", "   "], ["too short", "ab"], ["too long", "a".repeat(49)],
    ["uppercase", "SkipWaitQA"], ["dot", "skipwait.qa"], ["hyphen", "skipwait-qa"], ["url", "https://skipwait.app"],
    ["full email", "skipwaitqa@inbox.testmail.app"], ["domain suffix", "skipwaitqa.evil.example"],
    ["crlf injection", "skipwaitqa\r\nBcc: x@evil.example"], ["space", "skipwait qa"], ["leading space", " skipwaitqa"],
    ["slash", "ns/../evil"], ["plus tag", "skipwaitqa.qa-seeker"], ["at sign", "skipwaitqa@evil.example"],
  ])("refuses a %s namespace and builds no address", (_label, namespace) => {
    const config = { enabled: true, env: { TESTMAIL_NAMESPACE: namespace } };
    expect(sandboxEmailNamespace(config.env)).toBeNull();
    expect(sandboxEmailEnvelope(SANDBOX_SEEKER_EMAIL, config)).toBeNull();
    expect(sandboxEmailEnvelope(SANDBOX_REFERRER_EMAIL, config)).toBeNull();
    expect(sandboxEmailRecipientDomain(SANDBOX_SEEKER_EMAIL, config)).toBeNull();
    expect(sandboxSeekerAdmitted(SANDBOX_SEEKER_EMAIL, config)).toBe(false);
  });

  it("fails closed when the namespace is missing or the switch is off, and admits the fixed accounts only with both", () => {
    for (const config of [OFF, { enabled: true, env: {} }, { enabled: true }, { env: {} }]) {
      expect(sandboxEmailEnvelope(SANDBOX_SEEKER_EMAIL, config)).toBeNull();
      expect(sandboxEmailEnvelope(SANDBOX_REFERRER_EMAIL, config)).toBeNull();
      expect(sandboxEmailRecipientDomain(SANDBOX_SEEKER_EMAIL, config)).toBeNull();
      expect(sandboxSeekerAdmitted(SANDBOX_SEEKER_EMAIL, config)).toBe(false);
    }
    // No injected switch falls back to the shipped constant (true since QA-test-inbox-signin); the protected
    // namespace alone admits, and an empty process environment still fails closed.
    expect(sandboxEmailEnvelope(SANDBOX_SEEKER_EMAIL, { env: { TESTMAIL_NAMESPACE: "skipwaitqa" } })).toMatchObject({ role: "seeker", tag: SANDBOX_EMAIL_TAGS.seeker });
    expect(sandboxEmailEnvelope(SANDBOX_SEEKER_EMAIL, { env: {} })).toBeNull();
  });

  it.each([
    "seeker+qa@reviewer.skipwait.me", "Seeker <seeker@reviewer.skipwait.me>", "seeker@reviewer.skipwait.me.evil",
    "x@sub.reviewer.skipwait.me", "other@reviewer.skipwait.me", "employer@reviewer.skipwait.me", "admin@reviewer.skipwait.me",
    "skipwaitqa.qa-seeker@inbox.testmail.app", "seeker@reviewer.skipwait.me.",
  ])("never routes %s, even with the switch on", recipient => {
    expect(sandboxEmailRole(recipient)).toBeNull();
    expect(sandboxEmailEnvelope(recipient, ON)).toBeNull();
    expect(sandboxEmailRecipientDomain(recipient, ON)).toBeNull();
    expect(sandboxSeekerAdmitted(recipient, ON)).toBe(false);
  });

  it("grants the seeker standing exception only to the exact admitted sandbox seeker", () => {
    expect(sandboxSeekerAdmitted(SANDBOX_SEEKER_EMAIL, ON)).toBe(true);
    expect(sandboxSeekerAdmitted(SANDBOX_REFERRER_EMAIL, ON)).toBe(false);
    expect(sandboxSeekerAdmitted(SANDBOX_SEEKER_EMAIL, OFF)).toBe(false);
    expect(sandboxEmailRecipientDomain(SANDBOX_SEEKER_EMAIL, ON)).toBe(TESTMAIL_INBOX_DOMAIN);
    expect(sandboxEmailRecipientDomain(SANDBOX_REFERRER_EMAIL, ON)).toBe(TESTMAIL_INBOX_DOMAIN);
  });

  it("gives a Testmail address no sandbox identity, alias or employer standing", () => {
    const sink = sandboxEmailEnvelope(SANDBOX_SEEKER_EMAIL, ON)?.to ?? "";
    expect(isSandboxAccount(sink)).toBe(false);
    expect(isSandboxSeeker(sink)).toBe(false);
    expect(sandboxEmailRole(sink)).toBeNull();
    expect(sandboxEmailEnvelope(sink, ON)).toBeNull();
  });
});
