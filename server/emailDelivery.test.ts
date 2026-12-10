import { afterEach, describe, expect, it, vi } from "vitest";
import { createTransactionalEmailSender } from "./emailDelivery";

describe("transactional email sender", () => {
  const saved = { key: process.env.ZEPTOMAIL_API_KEY, from: process.env.ZEPTOMAIL_FROM_EMAIL, resend: process.env.RESEND_API_KEY };
  afterEach(() => { for (const [name, value] of [["ZEPTOMAIL_API_KEY", saved.key], ["ZEPTOMAIL_FROM_EMAIL", saved.from], ["RESEND_API_KEY", saved.resend]] as const) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } });

  it("sends through ZeptoMail from the skipwait.me address with a skipwait.me display name", async () => {
    process.env.ZEPTOMAIL_API_KEY = "test-key"; process.env.ZEPTOMAIL_FROM_EMAIL = "noreply@skipwait.me"; delete process.env.RESEND_API_KEY;
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const result = await createTransactionalEmailSender({ fetchImpl: fetchImpl as unknown as typeof fetch })({ to: "a@acme.com", subject: "Your skipwait.me verification code", text: "123456" });
    expect(result.sent).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toBe("https://api.zeptomail.com/v1.1/email");
    expect(JSON.parse(init.body).from).toEqual({ address: "noreply@skipwait.me", name: "skipwait.me" });
  });
});

describe("provider status on a refused send (REL-review-email-retry)", () => {
  const saved = { key: process.env.ZEPTOMAIL_API_KEY, from: process.env.ZEPTOMAIL_FROM_EMAIL, resend: process.env.RESEND_API_KEY, alertFrom: process.env.ERROR_ALERT_FROM_EMAIL };
  afterEach(() => { for (const [name, value] of [["ZEPTOMAIL_API_KEY", saved.key], ["ZEPTOMAIL_FROM_EMAIL", saved.from], ["RESEND_API_KEY", saved.resend], ["ERROR_ALERT_FROM_EMAIL", saved.alertFrom]] as const) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } });

  it("returns ZeptoMail's non-2xx status with the failure, without throwing", async () => {
    process.env.ZEPTOMAIL_API_KEY = "test-key"; process.env.ZEPTOMAIL_FROM_EMAIL = "noreply@skipwait.me"; delete process.env.RESEND_API_KEY;
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 422 }));
    const result = await createTransactionalEmailSender({ fetchImpl: fetchImpl as unknown as typeof fetch })({ to: "a@acme.com", subject: "s", text: "t" });
    expect(result).toEqual({ sent: false, reason: "delivery_failed", providerStatus: 422 });
  });

  it("returns Resend's non-2xx status when Resend is the configured path", async () => {
    delete process.env.ZEPTOMAIL_API_KEY; delete process.env.ZEPTOMAIL_FROM_EMAIL; process.env.RESEND_API_KEY = "test-key"; process.env.ERROR_ALERT_FROM_EMAIL = "alerts@skipwait.me";
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 503 }));
    const result = await createTransactionalEmailSender({ fetchImpl: fetchImpl as unknown as typeof fetch })({ to: "a@acme.com", subject: "s", text: "t" });
    expect(result).toEqual({ sent: false, reason: "delivery_failed", providerStatus: 503 });
  });

  it("carries no provider status on a network failure or on success", async () => {
    process.env.ZEPTOMAIL_API_KEY = "test-key"; process.env.ZEPTOMAIL_FROM_EMAIL = "noreply@skipwait.me"; delete process.env.RESEND_API_KEY;
    const thrown = vi.fn(async () => { throw new TypeError("network down"); });
    expect(await createTransactionalEmailSender({ fetchImpl: thrown as unknown as typeof fetch })({ to: "a@acme.com", subject: "s", text: "t" })).toEqual({ sent: false, reason: "delivery_failed" });
    const ok = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await createTransactionalEmailSender({ fetchImpl: ok as unknown as typeof fetch })({ to: "a@acme.com", subject: "s", text: "t" })).toEqual({ sent: true, reason: "sent" });
  });
});

describe("undeliverable recipients are never sent to", () => {
  it("suppresses the reviewer demo accounts and reserved domains without calling the provider", async () => {
    process.env.ZEPTOMAIL_API_KEY = "test-key"; process.env.ZEPTOMAIL_FROM_EMAIL = "noreply@skipwait.me";
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const send = createTransactionalEmailSender({ fetchImpl: fetchImpl as unknown as typeof fetch });
    for (const to of ["seeker@reviewer.skipwait.me", "REFERRER@Reviewer.SkipWait.me", " seeker@reviewer.skipwait.me ", "seeker@reviewer.skipwait.me.", "Seeker <seeker@reviewer.skipwait.me>", "a@sub.reviewer.skipwait.me", "a@b.sub.reviewer.skipwait.me", "x@host.invalid", "x@localhost", "x@LOCALHOST.", "x@db.localhost", "no-at-sign", "x@"]) {
      expect(await send({ to, subject: "s", text: "t" })).toEqual({ sent: false, reason: "suppressed" });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    for (const to of ["udit@neutrinos.com", "x@notreviewer.skipwait.me", "x@reviewer.skipwait.me.evil.com", "x@skipwait.me", "x@localhost.com", "x@invalid.com"]) {
      expect((await send({ to, subject: "s", text: "t" })).sent).toBe(true);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(6);
  });
});

// P0-email-code-server (D-491 (6)): the provider's request id rides back on a sent email so the send line can name it.
describe("provider request id on a sent email", () => {
  const saved = { key: process.env.ZEPTOMAIL_API_KEY, from: process.env.ZEPTOMAIL_FROM_EMAIL, resend: process.env.RESEND_API_KEY, alertFrom: process.env.ERROR_ALERT_FROM_EMAIL };
  afterEach(() => { for (const [name, value] of [["ZEPTOMAIL_API_KEY", saved.key], ["ZEPTOMAIL_FROM_EMAIL", saved.from], ["RESEND_API_KEY", saved.resend], ["ERROR_ALERT_FROM_EMAIL", saved.alertFrom]] as const) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } });

  it("returns ZeptoMail's request_id", async () => {
    process.env.ZEPTOMAIL_API_KEY = "test-key"; process.env.ZEPTOMAIL_FROM_EMAIL = "noreply@skipwait.me"; delete process.env.RESEND_API_KEY;
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [{ code: "EM_104", message: "Email request received" }], message: "OK", request_id: "2d6f.1a2b3c-4d5e", object: "email" }), { status: 201 }));
    expect(await createTransactionalEmailSender({ fetchImpl: fetchImpl as unknown as typeof fetch })({ to: "a@acme.com", subject: "s", text: "t" })).toEqual({ sent: true, reason: "sent", requestId: "2d6f.1a2b3c-4d5e" });
  });

  it("returns Resend's id when Resend sent it", async () => {
    delete process.env.ZEPTOMAIL_API_KEY; delete process.env.ZEPTOMAIL_FROM_EMAIL; process.env.RESEND_API_KEY = "test-key"; process.env.ERROR_ALERT_FROM_EMAIL = "alerts@skipwait.me";
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }), { status: 200 }));
    expect(await createTransactionalEmailSender({ fetchImpl: fetchImpl as unknown as typeof fetch })({ to: "a@acme.com", subject: "s", text: "t" })).toEqual({ sent: true, reason: "sent", requestId: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
  });

  it("drops an id that is not a plain token, and a body that is not JSON never turns a sent email into a failure", async () => {
    process.env.ZEPTOMAIL_API_KEY = "test-key"; process.env.ZEPTOMAIL_FROM_EMAIL = "noreply@skipwait.me"; delete process.env.RESEND_API_KEY;
    for (const body of [JSON.stringify({ request_id: "a@acme.com" }), JSON.stringify({ request_id: "x".repeat(200) }), JSON.stringify({ request_id: 42 }), "not json"]) {
      const fetchImpl = vi.fn(async () => new Response(body, { status: 200 }));
      expect(await createTransactionalEmailSender({ fetchImpl: fetchImpl as unknown as typeof fetch })({ to: "a@acme.com", subject: "s", text: "t" })).toEqual({ sent: true, reason: "sent" });
    }
  });
});
