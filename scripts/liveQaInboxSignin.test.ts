// @vitest-environment node
// QA-test-inbox-signin (D-516, packet §4.2.2): deterministic tests for the focused Testmail sign-in proof.
// All addresses, codes and links below are fixtures. Nothing here may print or persist a body, code, link,
// mailbox address, namespace, token or secret: summaries keep only allowlisted fields and closed reason codes.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SANDBOX_REFERRER_EMAIL, SANDBOX_SEEKER_EMAIL } from "../shared/sandboxRequests.ts";
import { SANDBOX_EMAIL_TAGS, TESTMAIL_NAMESPACE_PATTERN } from "../server/sandboxEmailTransport";
import {
  CANONICAL_ORIGIN,
  FIXED_ACCOUNTS,
  INBOX_LIMIT,
  INBOX_WINDOW_MS,
  JOURNEY_PLAN,
  OTP_RESEND_COOLDOWN_SECONDS,
  RESEND_CELL_SEND_LIMIT,
  ROLES,
  SEND_WINDOW_LIMIT,
  SUMMARY_PATH,
  TESTMAIL_ENDPOINT,
  VIEWPORTS,
  buildMailboxQuery,
  completeJourneyClocks,
  createSendClock,
  extractChallenge,
  findNewChallenge,
  inboxSigninConfig,
  maskSecrets,
  parseMailboxResponse,
  pollForChallenge,
  redactSummary,
  sendWindowWaitMs,
  sinkAddress,
} from "./liveQaInboxSignin.mjs";

const SECRET = "tm_secret_key_private_value";
const NAMESPACE = "skipwaitqa";
const env = { TESTMAIL_API_KEY: SECRET, TESTMAIL_NAMESPACE: NAMESPACE };
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const codeFor = (n: number) => String(100000 + n).padStart(6, "0");

const linkFor = (role: "seeker" | "referrer", code: string, email = FIXED_ACCOUNTS[role].email) =>
  `${CANONICAL_ORIGIN}/sign-in#email-link&e=${encodeURIComponent(email)}&c=${code}&p=${FIXED_ACCOUNTS[role].plane}`;

const bodyFor = (role: "seeker" | "referrer", code: string, link = linkFor(role, code)) =>
  `Your skipwait.me sign-in code is ${code}. It expires in 10 minutes and works once.\n\nOr sign in with one click:\n${link}\n\nIf you did not request it, ignore this email - nothing changes.`;

const mail = ({
  role = "seeker",
  code = "482913",
  id = "m-1",
  timestamp = NOW,
  tag = FIXED_ACCOUNTS[role].tag,
  to = sinkAddress(NAMESPACE, role),
  email = FIXED_ACCOUNTS[role].email,
  plane = FIXED_ACCOUNTS[role].plane,
  subject = `${code} is your skipwait.me sign-in code`,
  text = bodyFor(role, code, linkFor(role, code, email)),
}: {
  role?: "seeker" | "referrer";
  code?: string;
  id?: string | number;
  timestamp?: number;
  tag?: string;
  to?: string;
  email?: string;
  plane?: string;
  subject?: string;
  text?: string;
} = {}) => ({
  id,
  from: "skipwait.me <no-reply@skipwait.me>",
  to,
  tag,
  timestamp,
  subject,
  text,
  html: (() => {
    const found = text.match(/https?:\/\/\S+/)?.[0];
    return found ? `<p><a href="${found.replace(/&/g, "&amp;")}">Sign in</a></p>` : "";
  })(),
  ...(plane === FIXED_ACCOUNTS[role].plane ? {} : {}),
});

const apiResponse = (emails: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({
  result: "success",
  message: null,
  count: emails.length,
  limit: INBOX_LIMIT,
  offset: 0,
  emails,
  ...extra,
});
const httpResponse = (body: string, ok = true, status = 200) => ({ ok, status, text: async () => body });

describe("focused Inbox sign-in configuration fails closed", () => {
  it("reads only the two protected names and reports only missing names", () => {
    expect(inboxSigninConfig(env)).toEqual({ apiKey: SECRET, namespace: NAMESPACE });
    for (const bad of [{}, { TESTMAIL_API_KEY: "" }, { TESTMAIL_API_KEY: SECRET, TESTMAIL_NAMESPACE: "  " }]) {
      try {
        inboxSigninConfig(bad);
        throw new Error("expected a config error");
      } catch (error) {
        const err = error as { name?: string; missing?: string[]; invalid?: string[]; message?: string };
        expect(err.name).toBe("InboxSigninConfigError");
        expect(err.missing?.length).toBeGreaterThan(0);
        expect(err.missing?.every(name => name === "TESTMAIL_API_KEY" || name === "TESTMAIL_NAMESPACE")).toBe(true);
        expect(JSON.stringify(err)).not.toContain(SECRET);
        expect(err.message).not.toContain(SECRET);
      }
    }
  });

  it("rejects a malformed namespace, API key or control characters without echoing the value", () => {
    const badValues = ["bad namespace", "ns.example.com", "-leading", "trailing-", "skipwait-qa", "ab", "a".repeat(49), "a/b", "ns\nline", "A".repeat(80), "ключ"];
    for (const value of badValues) {
      try {
        inboxSigninConfig({ TESTMAIL_API_KEY: SECRET, TESTMAIL_NAMESPACE: value });
        throw new Error("expected an invalid config error");
      } catch (error) {
        const err = error as { name?: string; invalid?: string[]; message?: string };
        expect(err.name).toBe("InboxSigninConfigError");
        expect(err.invalid).toContain("TESTMAIL_NAMESPACE");
        expect(JSON.stringify(err)).not.toContain(value);
      }
    }
    for (const value of ["key with space", "key\nline", "x".repeat(300)]) {
      try {
        inboxSigninConfig({ TESTMAIL_API_KEY: value, TESTMAIL_NAMESPACE: NAMESPACE });
        throw new Error("expected an invalid config error");
      } catch (error) {
        expect((error as { invalid?: string[] }).invalid).toContain("TESTMAIL_API_KEY");
      }
    }
  });

  it("binds the fixed canonical identities and distinct deterministic role sinks", () => {
    expect(FIXED_ACCOUNTS.seeker.email).toBe(SANDBOX_SEEKER_EMAIL);
    expect(FIXED_ACCOUNTS.referrer.email).toBe(SANDBOX_REFERRER_EMAIL);
    expect(FIXED_ACCOUNTS.seeker.email).not.toBe(FIXED_ACCOUNTS.referrer.email);
    expect(FIXED_ACCOUNTS.seeker.plane).toBe("s");
    expect(FIXED_ACCOUNTS.referrer.plane).toBe("r");
    // QA-sandbox-email-transport maps the two fixed accounts to these exact deterministic role tags.
    expect(FIXED_ACCOUNTS.seeker.tag).toBe(SANDBOX_EMAIL_TAGS.seeker);
    expect(FIXED_ACCOUNTS.referrer.tag).toBe(SANDBOX_EMAIL_TAGS.referrer);
    expect(FIXED_ACCOUNTS.seeker.tag).not.toBe(FIXED_ACCOUNTS.referrer.tag);
    expect(sinkAddress(NAMESPACE, "seeker")).toBe(`${NAMESPACE}.${FIXED_ACCOUNTS.seeker.tag}@inbox.testmail.app`);
    expect(sinkAddress(NAMESPACE, "referrer")).toBe(`${NAMESPACE}.${FIXED_ACCOUNTS.referrer.tag}@inbox.testmail.app`);
    expect(sinkAddress(NAMESPACE, "seeker")).not.toBe(sinkAddress(NAMESPACE, "referrer"));
    expect(() => sinkAddress(NAMESPACE, "employer" as never)).toThrow();
    expect(() => sinkAddress("bad namespace", "seeker")).toThrow();
    // QA-sandbox-email-transport accepts lowercase alphanumeric 3..48 only: no hyphen, no longer form.
    expect(() => sinkAddress("skipwait-qa", "seeker")).toThrow();
    expect(() => sinkAddress("ab", "seeker")).toThrow();
    expect(() => sinkAddress("a".repeat(49), "seeker")).toThrow();
    expect(NAMESPACE).toMatch(TESTMAIL_NAMESPACE_PATTERN);
    expect(OTP_RESEND_COOLDOWN_SECONDS).toBe(30);
  });
});

describe("Testmail query and response validation", () => {
  it("builds the documented JSON query with exact role tag and bounded timestamps", () => {
    const config = inboxSigninConfig(env);
    const url = new URL(buildMailboxQuery({
      config,
      role: "seeker",
      timestampFrom: NOW - INBOX_WINDOW_MS,
      timestampTo: NOW + 60_000,
      limit: INBOX_LIMIT,
    }));
    expect(url.origin + url.pathname).toBe(TESTMAIL_ENDPOINT);
    expect(url.searchParams.get("apikey")).toBe(SECRET);
    expect(url.searchParams.get("namespace")).toBe(NAMESPACE);
    expect(url.searchParams.get("tag")).toBe(FIXED_ACCOUNTS.seeker.tag);
    expect(url.searchParams.get("timestamp_from")).toBe(String(NOW - INBOX_WINDOW_MS));
    expect(url.searchParams.get("timestamp_to")).toBe(String(NOW + 60_000));
    expect(url.searchParams.get("limit")).toBe(String(INBOX_LIMIT));
    expect(url.searchParams.get("livequery")).toBeNull();
    expect(url.searchParams.get("tag_prefix")).toBeNull();
  });

  it("rejects invalid windows, limits and roles before any provider contact", () => {
    const config = inboxSigninConfig(env);
    const base = { config, role: "seeker" as const, timestampFrom: NOW, timestampTo: NOW + 1000, limit: 10 };
    for (const bad of [
      { ...base, timestampFrom: 1.5 },
      { ...base, timestampTo: NOW - 1 },
      { ...base, limit: 101 },
      { ...base, limit: -1 },
      { ...base, role: "employer" as never },
    ]) {
      expect(() => buildMailboxQuery(bad)).toThrow();
    }
    try {
      buildMailboxQuery({ ...base, timestampFrom: "x" as never });
      throw new Error("expected a range error");
    } catch (error) {
      expect(JSON.stringify(error)).not.toContain(SECRET);
    }
  });

  it("validates the current official response envelope and email fields", () => {
    const parsed = parseMailboxResponse(apiResponse([mail({ id: 17 })]));
    expect(parsed.count).toBe(1);
    expect(parsed.emails[0]).toMatchObject({
      id: "17",
      tag: FIXED_ACCOUNTS.seeker.tag,
      to: sinkAddress(NAMESPACE, "seeker"),
      timestamp: NOW,
      subject: "482913 is your skipwait.me sign-in code",
    });
    expect(parsed.emails[0].text).toContain("Your skipwait.me sign-in code is 482913.");
  });

  it("accepts the documented display-name recipient and ISO timestamp forms while holding the exact role mailbox", () => {
    const seekerSink = sinkAddress(NAMESPACE, "seeker");
    const variants = [
      { to: `SkipWait <${seekerSink}>`, timestamp: NOW },
      { to: seekerSink.toUpperCase(), timestamp: new Date(NOW).toISOString() },
    ];
    for (const variant of variants) {
      const parsed = parseMailboxResponse(apiResponse([mail({ id: "v-1", ...variant })]));
      expect(parsed.emails[0]).toMatchObject({ to: seekerSink, timestamp: NOW });
      expect(extractChallenge(parsed.emails[0], { role: "seeker", namespace: NAMESPACE }).code).toBe("482913");
    }
    // A role is proven by the exact role mailbox, never by a display name or a missing tag.
    const { tag: _tag, ...withoutTag } = mail({ id: "v-2" });
    expect(parseMailboxResponse(apiResponse([withoutTag])).emails[0].tag).toBeUndefined();
    expect(() => extractChallenge(parseMailboxResponse(apiResponse([{ ...withoutTag, to: sinkAddress(NAMESPACE, "referrer") }])).emails[0], { role: "seeker", namespace: NAMESPACE })).toThrow();
  });

  it("fails closed on a provider error, bad JSON, missing envelope fields or malformed email objects", () => {
    const badBodies = [
      "not json",
      JSON.stringify({ result: "fail", message: SECRET, count: 0, limit: 10, offset: 0, emails: [] }),
      JSON.stringify({ result: "success", count: 0, limit: 10, offset: 0, emails: [] }),
      JSON.stringify({ result: "success", message: null, count: "1", limit: 10, offset: 0, emails: [] }),
      JSON.stringify({ result: "success", message: null, count: 1, limit: 10, offset: 0, emails: "no" }),
      JSON.stringify({ result: "success", message: null, count: 1, limit: 101, offset: 0, emails: [] }),
      JSON.stringify({ result: "success", message: null, count: 1, limit: 10, offset: -1, emails: [] }),
      apiResponse([{ ...mail(), id: undefined }]),
      apiResponse([{ ...mail(), timestamp: "today" }]),
      apiResponse([{ ...mail(), to: 42 }]),
      apiResponse([{ ...mail(), subject: undefined }]),
      apiResponse([{ ...mail(), text: 5 }]),
      apiResponse([{ ...mail(), html: [] }]),
    ];
    for (const body of badBodies) {
      try {
        parseMailboxResponse(body);
        throw new Error("expected a provider shape error");
      } catch (error) {
        const err = error as { name?: string; reason?: string; message?: string };
        expect(err.name).toBe("InboxProviderError");
        expect(["bad_json", "provider_rejected", "bad_shape"]).toContain(err.reason);
        expect(JSON.stringify(err)).not.toContain(SECRET);
        expect(err.message).not.toContain(SECRET);
      }
    }
  });
});

describe("in-memory challenge correlation and negative cases", () => {
  it("extracts the email's own code and canonical fragment link for the exact role", () => {
    const challenge = extractChallenge(mail({ role: "seeker", code: "482913", id: "m-9" }), {
      role: "seeker",
      namespace: NAMESPACE,
    });
    expect(challenge).toMatchObject({
      code: "482913",
      link: linkFor("seeker", "482913"),
      email: FIXED_ACCOUNTS.seeker.email,
      plane: "s",
      messageId: "m-9",
      inboxReceivedAt: new Date(NOW).toISOString(),
    });
    expect(extractChallenge(mail({ role: "referrer", code: "654321", id: "m-10" }), {
      role: "referrer",
      namespace: NAMESPACE,
    })).toMatchObject({ code: "654321", plane: "r", email: FIXED_ACCOUNTS.referrer.email });
  });

  it("rejects a canonical link whose fragment carries the sink address or another role/account", () => {
    const cases: Array<[string, string, "sink_email" | "wrong_plane" | "wrong_email"]> = [
      [linkFor("seeker", "482913", sinkAddress(NAMESPACE, "seeker")), "seeker", "sink_email"],
      [linkFor("seeker", "482913").replace("&p=s", "&p=r"), "seeker", "wrong_plane"],
      [linkFor("seeker", "482913", FIXED_ACCOUNTS.referrer.email), "seeker", "wrong_email"],
    ];
    for (const [link, role, reason] of cases) {
      const email = mail({ role: role as "seeker", code: "482913", text: bodyFor(role as "seeker", "482913", link) });
      try {
        extractChallenge(email, { role: role as "seeker", namespace: NAMESPACE });
        throw new Error("expected a challenge rejection");
      } catch (error) {
        expect((error as { reason?: string }).reason).toBe(reason);
      }
    }
  });

  it("rejects wrong recipient, wrong role tag, wrong subject/body code, insecure or foreign links", () => {
    const base = { role: "seeker" as const, namespace: NAMESPACE };
    const rejects = [
      { email: mail({ to: sinkAddress(NAMESPACE, "referrer") }), reason: "wrong_recipient" },
      { email: mail({ tag: FIXED_ACCOUNTS.referrer.tag }), reason: "wrong_role" },
      { email: mail({ subject: "999999 is your skipwait.me sign-in code" }), reason: "subject_mismatch" },
      { email: mail({ text: "Your skipwait.me sign-in code is 111111.\n\nOr sign in with one click:\n" + linkFor("seeker", "482913") }), reason: "code_mismatch" },
      { email: mail({ text: "Your skipwait.me sign-in code is 482913.\n\nOr sign in with one click:\nhttp://skipwait.me/sign-in#email-link&e=seeker%40reviewer.skipwait.me&c=482913&p=s" }), reason: "wrong_link" },
      { email: mail({ text: "Your skipwait.me sign-in code is 482913.\n\nOr sign in with one click:\nhttps://evil.example/sign-in#email-link&e=seeker%40reviewer.skipwait.me&c=482913&p=s" }), reason: "wrong_link" },
      { email: mail({ text: "Your skipwait.me sign-in code is 482913. No link here." }), reason: "missing_link" },
      { email: mail({ text: `${bodyFor("seeker", "482913")}\n${linkFor("referrer", "654321")}` }), reason: "multiple_links" },
    ] as const;
    for (const { email, reason } of rejects) {
      try {
        extractChallenge(email, base);
        throw new Error(`expected ${reason}`);
      } catch (error) {
        expect((error as { reason?: string }).reason).toBe(reason);
        expect(JSON.stringify(error)).not.toContain("482913");
      }
    }
  });

  it("ignores a stale message id, fails a duplicate or concurrent message, and returns null while empty", () => {
    const base = { role: "seeker" as const, namespace: NAMESPACE, startedAt: NOW - 1000, endedAt: NOW + 1000 };
    expect(findNewChallenge([mail({ id: "old", timestamp: NOW })], { ...base, seenIds: new Set(["old"]) })).toBeNull();
    expect(findNewChallenge([], { ...base, seenIds: new Set() })).toBeNull();
    expect(findNewChallenge([mail({ id: "old", timestamp: NOW - 20_000 })], { ...base, seenIds: new Set() })).toBeNull();
    for (const emails of [
      [mail({ id: "a" }), mail({ id: "b", code: "111111" })],
      [mail({ id: "same" }), mail({ id: "same" })],
    ]) {
      try {
        findNewChallenge(emails, { ...base, seenIds: new Set() });
        throw new Error("expected duplicate rejection");
      } catch (error) {
        expect((error as { reason?: string }).reason).toBe("duplicate");
      }
    }
    expect(findNewChallenge([mail({ id: "fresh", timestamp: NOW })], { ...base, seenIds: new Set() })?.code).toBe("482913");
  });

  it("fails wrong-role or wrong-recipient messages in a response instead of ignoring them", () => {
    const base = { role: "seeker" as const, namespace: NAMESPACE, startedAt: NOW - 1000, endedAt: NOW + 1000, seenIds: new Set<string>() };
    for (const [email, reason] of [
      [mail({ role: "referrer", id: "r" }), "wrong_role"],
      [mail({ id: "r", to: sinkAddress(NAMESPACE, "referrer") }), "wrong_recipient"],
    ] as const) {
      try {
        findNewChallenge([email], base);
        throw new Error("expected mismatch");
      } catch (error) {
        expect((error as { reason?: string }).reason).toBe(reason);
      }
    }
  });
});

describe("bounded inbox polling", () => {
  it("polls until one new correlated message arrives and never treats provider acceptance as arrival", async () => {
    let calls = 0;
    let clock = NOW;
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      calls += 1;
      urls.push(url);
      const emails = calls === 1 ? [] : [mail({ id: "fresh", timestamp: NOW + 500 })];
      return httpResponse(apiResponse(emails));
    };
    const result = await pollForChallenge({
      config: inboxSigninConfig(env),
      role: "seeker",
      startedAt: NOW,
      endedAt: NOW + 5000,
      seenIds: new Set(),
      fetchImpl,
      nowMs: () => clock,
      sleep: async ms => { clock += ms; },
      timeoutMs: 5000,
      pollMs: 1000,
    });
    expect(calls).toBe(2);
    expect(result.challenge.code).toBe("482913");
    expect(result.fetched).toBe(1);
    // The provider query carries the same bounded clock-skew window the matcher accepts, so a fast message is
    // never filtered out before the skew allowance applies.
    const query = new URL(urls[0] ?? "");
    expect(query.searchParams.get("timestamp_from")).toBe(String(NOW - 5_000));
    expect(query.searchParams.get("timestamp_to")).toBe(String(NOW + 5000 + 5_000));
  });

  it("times out with a closed reason code and does not resend", async () => {
    let calls = 0;
    let clock = NOW;
    await expect(pollForChallenge({
      config: inboxSigninConfig(env),
      role: "seeker",
      startedAt: NOW,
      endedAt: NOW + 3000,
      seenIds: new Set(),
      fetchImpl: async () => { calls += 1; return httpResponse(apiResponse([])); },
      nowMs: () => clock,
      sleep: async ms => { clock += ms; },
      timeoutMs: 3000,
      pollMs: 1000,
    })).rejects.toMatchObject({ name: "InboxTimeoutError", reason: "inbox_timeout" });
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(4);
  });

  it("returns a closed provider code without restarting or leaking the key-bearing URL", async () => {
    let calls = 0;
    try {
      await pollForChallenge({
        config: inboxSigninConfig(env),
        role: "seeker",
        startedAt: NOW,
        endedAt: NOW + 3000,
        seenIds: new Set(),
        fetchImpl: async () => { calls += 1; return httpResponse(JSON.stringify({ result: "fail", message: `bad key ${SECRET}` }), true, 200); },
        nowMs: () => NOW,
        timeoutMs: 3000,
        pollMs: 1000,
      });
      throw new Error("expected provider error");
    } catch (error) {
      const err = error as { name?: string; reason?: string; message?: string };
      expect(err.name).toBe("InboxProviderError");
      expect(err.reason).toBe("provider_rejected");
      expect(JSON.stringify(err)).not.toContain(SECRET);
      expect(err.message).not.toContain(SECRET);
    }
    expect(calls).toBe(1);
  });

  it("rejects a malformed response immediately rather than retrying it", async () => {
    let calls = 0;
    await expect(pollForChallenge({
      config: inboxSigninConfig(env),
      role: "referrer",
      startedAt: NOW,
      endedAt: NOW + 3000,
      seenIds: new Set(),
      fetchImpl: async () => { calls += 1; return httpResponse("not json"); },
      nowMs: () => NOW,
      timeoutMs: 3000,
      pollMs: 1000,
    })).rejects.toMatchObject({ name: "InboxProviderError", reason: "bad_json" });
    expect(calls).toBe(1);
  });
});

describe("journey plan and redaction", () => {
  it("covers both roles, both viewports and both code and link paths with a resend in one code and one link cell per role", () => {
    expect(ROLES).toEqual(["seeker", "referrer"]);
    expect(VIEWPORTS.map(viewport => viewport.width)).toEqual([1280, 390]);
    expect(JOURNEY_PLAN).toHaveLength(4);
    expect(new Set(JOURNEY_PLAN.map(cell => `${cell.viewport}-${cell.path}`))).toEqual(new Set(["1280-code", "1280-link", "390-code", "390-link"]));
    expect(JOURNEY_PLAN.filter(cell => cell.needsResend)).toHaveLength(2);
    expect(JOURNEY_PLAN.filter(cell => cell.needsResend && cell.path === "code")).toHaveLength(1);
    expect(JOURNEY_PLAN.filter(cell => cell.needsResend && cell.path === "link")).toHaveLength(1);
    expect(JOURNEY_PLAN.filter(cell => cell.path === "code")).toHaveLength(2);
    expect(JOURNEY_PLAN.filter(cell => cell.path === "link")).toHaveLength(2);
  });

  it("keeps one clock per send and stamps the completed sign-in time on every send, not only the first", () => {
    const first = createSendClock({
      requestStartedAt: new Date(NOW).toISOString(),
      requestEndedAt: new Date(NOW + 1000).toISOString(),
    });
    const resend = createSendClock({
      requestStartedAt: new Date(NOW + 30_000).toISOString(),
      requestEndedAt: new Date(NOW + 31_000).toISOString(),
    });
    first.inboxReceivedAt = new Date(NOW + 1500).toISOString();
    resend.inboxReceivedAt = new Date(NOW + 31_500).toISOString();
    const clocks = completeJourneyClocks([first, resend], new Date(NOW + 32_000).toISOString());
    expect(clocks).toHaveLength(2);
    expect(clocks.map(clock => clock.requestStartedAt)).toEqual([
      new Date(NOW).toISOString(),
      new Date(NOW + 30_000).toISOString(),
    ]);
    expect(clocks.map(clock => clock.inboxReceivedAt)).toEqual([
      new Date(NOW + 1500).toISOString(),
      new Date(NOW + 31_500).toISOString(),
    ]);
    expect(clocks.map(clock => clock.completedAt)).toEqual([
      new Date(NOW + 32_000).toISOString(),
      new Date(NOW + 32_000).toISOString(),
    ]);
  });

  it("starts an untimed send clock empty instead of borrowing another send's times", () => {
    expect(createSendClock({
      requestStartedAt: new Date(NOW).toISOString(),
      requestEndedAt: new Date(NOW + 1000).toISOString(),
    })).toEqual({
      requestStartedAt: new Date(NOW).toISOString(),
      requestEndedAt: new Date(NOW + 1000).toISOString(),
      inboxReceivedAt: null,
      completedAt: null,
      providerLatencyMs: null,
    });
  });

  it("keeps only allowlisted summary fields and removes every code, link, email, mailbox, namespace and secret", () => {
    const code = codeFor(42);
    const sensitiveEmail = FIXED_ACCOUNTS.seeker.email;
    const sensitiveLink = linkFor("seeker", code);
    const sensitiveSink = sinkAddress(NAMESPACE, "seeker");
    const summary = redactSummary({
      ok: false,
      startedAt: new Date(NOW).toISOString(),
      finishedAt: new Date(NOW + 2000).toISOString(),
      release: { api: "a".repeat(40), web: "b".repeat(40), stable: true },
      failureCode: "challenge_mismatch",
      secret: SECRET,
      namespace: NAMESPACE,
      releaseNote: `body ${sensitiveEmail}`,
      roles: [{
        role: "seeker",
        ready: true,
        journeys: [{
          role: "seeker",
          viewport: 1280,
          path: "code",
          pass: false,
          captures: ["live-qa/inbox-signin/desktop-code-1280.png"],
          steps: [{
            name: "code-entry",
            pass: true,
            status: 200,
            elapsedMs: 123,
            at: new Date(NOW).toISOString(),
            reason: null,
            email: sensitiveEmail,
            code,
            link: sensitiveLink,
            raw: `secret ${SECRET}`,
          }],
          clocks: [
            {
              requestStartedAt: new Date(NOW).toISOString(),
              requestEndedAt: new Date(NOW + 1000).toISOString(),
              inboxReceivedAt: new Date(NOW + 1500).toISOString(),
              completedAt: new Date(NOW + 1900).toISOString(),
              providerLatencyMs: null,
              raw: `latency from ${sensitiveSink}`,
            },
            {
              requestStartedAt: new Date(NOW + 30_000).toISOString(),
              requestEndedAt: new Date(NOW + 31_000).toISOString(),
              inboxReceivedAt: new Date(NOW + 31_500).toISOString(),
              completedAt: null,
              providerLatencyMs: 467,
              raw: `second send ${sensitiveSink}`,
            },
          ],
          counts: { sends: 2, inbox: 2, replays: 1, negative: 3, raw: sensitiveSink },
          problems: ["older_code_refused", `bad ${code}`],
          body: bodyFor("seeker", code),
        }],
        problems: [`leak ${sensitiveLink}`],
        raw: sensitiveEmail,
      }],
    });
    const json = JSON.stringify(summary);
    expect(summary).toMatchObject({
      ok: false,
      mode: "inbox-signin",
      origin: CANONICAL_ORIGIN,
      failureCode: "challenge_mismatch",
      release: { api: "a".repeat(40), web: "b".repeat(40), stable: true },
    });
    expect(json).toContain("desktop-code-1280.png");
    expect(json).toContain("older_code_refused");
    expect(summary.roles[0].journeys[0].clocks).toEqual([
      {
        requestStartedAt: new Date(NOW).toISOString(),
        requestEndedAt: new Date(NOW + 1000).toISOString(),
        inboxReceivedAt: new Date(NOW + 1500).toISOString(),
        completedAt: new Date(NOW + 1900).toISOString(),
        providerLatencyMs: null,
      },
      {
        requestStartedAt: new Date(NOW + 30_000).toISOString(),
        requestEndedAt: new Date(NOW + 31_000).toISOString(),
        inboxReceivedAt: new Date(NOW + 31_500).toISOString(),
        completedAt: null,
        providerLatencyMs: 467,
      },
    ]);
    for (const forbidden of [SECRET, NAMESPACE, code, sensitiveEmail, sensitiveLink, sensitiveSink, "body", "email-link", "providerLatencyMs\":\""]) {
      if (forbidden === "providerLatencyMs\":\"") expect(json).not.toContain(forbidden);
      else expect(json).not.toContain(forbidden);
    }
    expect(summary).not.toHaveProperty("secret");
    expect(summary).not.toHaveProperty("namespace");
    expect(summary).not.toHaveProperty("releaseNote");
    expect(JSON.stringify(summary.roles[0].journeys[0].steps[0])).not.toContain("raw");
    expect(JSON.stringify(summary.roles[0].journeys[0])).not.toContain("body");
  });

  it("masks every supplied secret and generic address from log lines", () => {
    const line = `sent ${codeFor(7)} to ${FIXED_ACCOUNTS.seeker.email} via ${sinkAddress(NAMESPACE, "seeker")} link ${linkFor("seeker", codeFor(7))} key ${SECRET}`;
    const masked = maskSecrets(line, [
      SECRET,
      NAMESPACE,
      codeFor(7),
      FIXED_ACCOUNTS.seeker.email,
      FIXED_ACCOUNTS.referrer.email,
      linkFor("seeker", codeFor(7)),
      sinkAddress(NAMESPACE, "seeker"),
    ]);
    expect(masked).not.toContain(SECRET);
    expect(masked).not.toContain(codeFor(7));
    expect(masked).not.toContain(FIXED_ACCOUNTS.seeker.email);
    expect(masked).not.toContain("@inbox.testmail.app");
    expect(masked).not.toContain("email-link");
  });
});

describe("ten-minute send window pacing", () => {
  it("does not wait while the fixed ten-minute window has room for the next send", () => {
    expect(sendWindowWaitMs({ nowMs: NOW + 60_000, sendStarts: [NOW + 10_000, NOW + 20_000], limit: SEND_WINDOW_LIMIT })).toBe(0);
    expect(sendWindowWaitMs({ nowMs: NOW + 60_000, sendStarts: [NOW + 10_000, NOW + 20_000, NOW + 30_000], limit: RESEND_CELL_SEND_LIMIT })).toBe(0);
  });

  it("waits out a window that already holds the limit so the next send lands in the next window with a margin", () => {
    const starts = [10_000, 11_000, 12_000, 13_000].map(offset => NOW + offset);
    expect(sendWindowWaitMs({ nowMs: NOW + 60_000, sendStarts: starts, limit: RESEND_CELL_SEND_LIMIT })).toBe(545_000);
    expect(sendWindowWaitMs({ nowMs: NOW + 60_000, sendStarts: [...starts, NOW + 14_000], limit: SEND_WINDOW_LIMIT })).toBe(545_000);
  });

  it("counts a send started just before the boundary against the new window it may land in", () => {
    const wait = sendWindowWaitMs({ nowMs: NOW + 600_500, sendStarts: [NOW + 598_000], limit: 1 });
    expect(wait).toBeGreaterThan(0);
    expect(sendWindowWaitMs({ nowMs: NOW + 600_500, sendStarts: [NOW + 590_000], limit: 1 })).toBe(0);
  });

  it("rejects malformed pacing inputs and ignores non-integer send starts", () => {
    expect(() => sendWindowWaitMs({ nowMs: -1 })).toThrow(RangeError);
    expect(() => sendWindowWaitMs({ nowMs: NOW, limit: 0 })).toThrow(RangeError);
    expect(sendWindowWaitMs({ nowMs: NOW + 60_000, sendStarts: [Number.NaN, 1.5], limit: 1 })).toBe(0);
    expect(SEND_WINDOW_LIMIT).toBe(5);
    expect(RESEND_CELL_SEND_LIMIT).toBe(4);
  });
});

describe("live QA workflow wiring", () => {
  const workflow = readFileSync(new URL("../.github/workflows/live-qa.yml", import.meta.url), "utf8");
  const start = workflow.indexOf("\n  inbox-signin:\n");
  const end = start < 0 ? -1 : workflow.indexOf("\n  # QA-test-inbox (D-482", start);
  const job = start < 0 ? "" : workflow.slice(start, end < 0 ? undefined : end);

  it("adds inbox-signin as a manual-only dispatch mode isolated from scheduled navigation", () => {
    const options = workflow.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim()) ?? [];
    expect(options).toContain("inbox-signin");
    expect(workflow).toContain("inputs.mode != 'inbox-signin'");
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'inbox-signin'");
    expect(job).not.toMatch(/schedule|workflow_run/);
    expect(job).toMatch(/permissions:\n\s+contents: read\n/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs|GH_TOKEN/);
  });

  it("keys the live-qa concurrency group by trigger and mode so inbox-signin sends do not overlap a repeat run", () => {
    const concurrency = workflow.match(/^concurrency:\n(?: {2}.*\n)+/m)?.[0] ?? "";
    expect(concurrency).toContain("  group: live-qa-${{ github.event_name }}${{ github.event_name == 'workflow_dispatch' && format('-%s', inputs.mode) || '' }}\n");
    expect(concurrency).not.toMatch(/^ {2}group: live-qa$/m);
    expect(concurrency).toContain("  cancel-in-progress: false\n");
  });

  it("masks every secret and password before running the focused runner", () => {
    const command = "node scripts/live-qa-inbox-signin.mjs";
    expect(job.indexOf("::add-mask::$TESTMAIL_KEY")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$TESTMAIL_NS")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$SEEKER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$REFERRER")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$TESTMAIL_KEY")).toBeLessThan(job.indexOf(command));
    expect(job.indexOf("::add-mask::$TESTMAIL_NS")).toBeLessThan(job.indexOf(command));
    expect(job.indexOf("::add-mask::$SEEKER")).toBeLessThan(job.indexOf(command));
    expect(job.indexOf("::add-mask::$REFERRER")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("TESTMAIL_API_KEY: ${{ secrets.TESTMAIL_API_KEY }}");
    expect(job).toContain("TESTMAIL_NAMESPACE: ${{ secrets.TESTMAIL_NAMESPACE }}");
    expect(job).toContain("REVIEWER_SEEKER_PASSWORD: ${{ secrets.REVIEWER_SEEKER_PASSWORD }}");
    expect(job).toContain("REVIEWER_REFERRER_PASSWORD: ${{ secrets.REVIEWER_REFERRER_PASSWORD }}");
    expect(job).toContain(command);
    expect(job).not.toMatch(/TESTMAIL_API_KEY[^\n]*LIVE_QA|echo[^\n]*TESTMAIL_API_KEY/);
  });

  it("uploads only the redacted summary and captures, and keeps the job long enough for rate-limit windows", () => {
    expect(job).toContain(`hashFiles('${SUMMARY_PATH}') != ''`);
    expect(job).toContain("path: live-qa/inbox-signin/");
    expect(job).not.toContain("qa-file-bugs");
    expect(Number(job.match(/timeout-minutes: (\d+)/)?.[1])).toBeGreaterThanOrEqual(30);
  });
});
