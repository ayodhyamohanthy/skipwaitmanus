// @vitest-environment node
// QA-test-inbox (D-482, packet §4.2): the testmail.app reader proves the sandbox seeker's real emails
// arrive once with the right link. These tests are written before the module; bodies and links are
// fixtures only and must never reach a public log or summary.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CANONICAL_ORIGIN,
  INBOX_LIMIT,
  INBOX_STEPS,
  INBOX_WINDOW_MS,
  TESTMAIL_ENDPOINT,
  buildInboxUrl,
  inboxCredentials,
  parseInboxResponse,
  redactStep,
  redactSummary,
  runInboxQa,
  verifyStep,
} from "./liveQaInbox.mjs";

const SECRET = "sk_live_private_key_value";
const NAMESPACE = "skipwaitqa";
const TAG = "qa-inbox-42";
const env = { TESTMAIL_API_KEY: SECRET, TESTMAIL_NAMESPACE: NAMESPACE, LIVE_QA_INBOX_TAG: TAG };
const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);

const signinBody = (code = "123456") =>
  `Your skipwait.me sign-in code is ${code}.\n\nOr sign in with one click:\n${CANONICAL_ORIGIN}/sign-in#email-link&e=seeker%40inbox.testmail.app&c=${code}&p=s\n\nIgnore if you did not request it.`;
const email = (subject: string, text: string, extra: Record<string, unknown> = {}) => ({ subject, text, tag: TAG, timestamp: NOW, ...extra });
const signinEmail = (code = "123456") => email(`${code} is your skipwait.me sign-in code`, signinBody(code));

const signinStep = INBOX_STEPS.find(step => step.id === "signin")!;
const exportStep = INBOX_STEPS.find(step => step.id === "export")!;
const referredStep = INBOX_STEPS.find(step => step.id === "referred")!;
const digestStep = INBOX_STEPS.find(step => step.id === "digest")!;
const referredEmail = (subject = "You've been referred at acme.com", text = `A verified employee at acme.com marked your referral as Referred.\n\nOpen your referral conversation: ${CANONICAL_ORIGIN}/conversation/81`) => email(subject, text);
const digestEmail = (count = 2, subject = `You have ${count} unread message${count === 1 ? "" : "s"} on SkipWait`, text = `You have ${count} unread message${count === 1 ? "" : "s"} on SkipWait.\n\nOpen your messages: ${CANONICAL_ORIGIN}/messages`) => email(subject, text);

const response = (emails: unknown[], count = emails.length) => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify({ result: "success", message: null, count, limit: INBOX_LIMIT, offset: 0, emails }),
});
const fetcher = (payload: unknown) => {
  const calls: string[] = [];
  const impl = async (url: string) => {
    calls.push(url);
    return typeof payload === "function" ? (payload as (u: string) => unknown)(url) : payload;
  };
  return { impl, calls };
};

describe("testmail inbox configuration fails closed", () => {
  it("reads only the documented names and never echoes a value", () => {
    expect(inboxCredentials(env)).toEqual({ apiKey: SECRET, namespace: NAMESPACE, tag: TAG });
  });
  it("names only the missing keys, blank included", () => {
    for (const bad of [{}, { TESTMAIL_API_KEY: "", TESTMAIL_NAMESPACE: "ns" }, { TESTMAIL_API_KEY: SECRET, TESTMAIL_NAMESPACE: "  " }]) {
      try {
        inboxCredentials(bad);
        throw new Error("expected a config error");
      } catch (error) {
        const err = error as { name?: string; missing?: string[]; message?: string };
        expect(err.name).toBe("InboxConfigError");
        expect(err.missing!.length).toBeGreaterThan(0);
        expect(err.missing!.every(name => /^TESTMAIL_(API_KEY|NAMESPACE)$/.test(name))).toBe(true);
        expect(JSON.stringify(err)).not.toContain(SECRET);
        expect(err.message).not.toContain(SECRET);
      }
    }
  });
  it("uses a neutral run tag when none is supplied", () => {
    expect(inboxCredentials({ TESTMAIL_API_KEY: SECRET, TESTMAIL_NAMESPACE: NAMESPACE }).tag).toBe("qa-inbox");
  });
});

describe("inbox request URL", () => {
  it("is the documented JSON endpoint with scoped filters", () => {
    const url = new URL(buildInboxUrl({ apiKey: SECRET, namespace: NAMESPACE, tag: TAG, timestampFrom: NOW - INBOX_WINDOW_MS, limit: INBOX_LIMIT }));
    expect(url.origin + url.pathname).toBe(TESTMAIL_ENDPOINT);
    expect(url.searchParams.get("apikey")).toBe(SECRET);
    expect(url.searchParams.get("namespace")).toBe(NAMESPACE);
    expect(url.searchParams.get("tag")).toBe(TAG);
    expect(url.searchParams.get("timestamp_from")).toBe(String(NOW - INBOX_WINDOW_MS));
    expect(url.searchParams.get("limit")).toBe(String(INBOX_LIMIT));
    expect(url.searchParams.get("livequery")).toBeNull();
  });
  it("rejects a non-integer window or limit instead of sending a malformed query", () => {
    expect(() => buildInboxUrl({ apiKey: SECRET, namespace: NAMESPACE, tag: TAG, timestampFrom: 1.5, limit: 10 })).toThrow();
    expect(() => buildInboxUrl({ apiKey: SECRET, namespace: NAMESPACE, tag: TAG, timestampFrom: NOW, limit: 101 })).toThrow();
  });
});

describe("testmail response parsing", () => {
  it("accepts a successful response and ignores added fields", () => {
    const parsed = parseInboxResponse(JSON.stringify({ result: "success", message: null, count: 1, emails: [signinEmail()] }));
    expect(parsed.count).toBe(1);
    expect(parsed.emails).toHaveLength(1);
  });
  it("fails closed with a reason code on a failed result, bad json or a bad shape", () => {
    const bad = [
      "not json",
      JSON.stringify({ result: "fail", message: SECRET, count: 0, emails: [] }),
      JSON.stringify({ result: "success", count: "many", emails: [] }),
      JSON.stringify({ result: "success", count: 1, emails: "nope" }),
      JSON.stringify({ result: "success", count: 1, emails: [{ text: "no subject" }] }),
    ];
    for (const body of bad) {
      try {
        parseInboxResponse(body);
        throw new Error("expected a provider error");
      } catch (error) {
        const err = error as { name?: string; reason?: string; message?: string };
        expect(err.name).toBe("InboxProviderError");
        expect(err.reason).toMatch(/^(bad_json|provider_rejected|bad_shape|http)$/);
        expect(JSON.stringify(err)).not.toContain(SECRET);
        expect(err.message).not.toContain(SECRET);
      }
    }
  });
});

describe("step verification", () => {
  it("passes one matching email whose canonical link is intact", () => {
    expect(verifyStep([signinEmail()], signinStep)).toEqual({ id: "signin", ok: true, matches: 1, problems: [] });
  });
  it("requires exactly one match — a duplicate fails closed under D-060", () => {
    const result = verifyStep([signinEmail(), signinEmail("654321")], signinStep);
    expect(result.ok).toBe(false);
    expect(result.problems).toContain("duplicate");
  });
  it("reports a missing step without ever reading a body", () => {
    const result = verifyStep([email("Unrelated note", "nothing here")], signinStep);
    expect(result.problems).toContain("missing");
    expect(JSON.stringify(result)).not.toContain("nothing here");
  });
  it("rejects a wrong host or an insecure link", () => {
    const wrong = verifyStep([email("777777 is your skipwait.me sign-in code", `https://evil.example/sign-in#email-link`)], signinStep);
    const insecure = verifyStep([email("000002 is your skipwait.me sign-in code", "http://skipwait.me/sign-in#email-link")], signinStep);
    expect(wrong.problems).toContain("wrong_host");
    expect(insecure.problems).toContain("insecure_link");
  });
  it("checks the configured path and fragment", () => {
    const wrongPath = verifyStep([email("000003 is your skipwait.me sign-in code", `${CANONICAL_ORIGIN}/requests#email-link&c=000003`)], signinStep);
    const wrongFragment = verifyStep([email("000004 is your skipwait.me sign-in code", `${CANONICAL_ORIGIN}/sign-in#other`)], signinStep);
    expect(wrongPath.problems).toContain("path_mismatch");
    expect(wrongFragment.problems).toContain("fragment_mismatch");
  });
  it("reports no_canonical_link when the body has no link", () => {
    expect(verifyStep([email("000005 is your skipwait.me sign-in code", "code only, no link")], signinStep).problems).toContain("no_canonical_link");
  });
  it("exposes all four named steps with stable ids", () => {
    expect(INBOX_STEPS.map(step => step.id)).toEqual(["signin", "export", "referred", "digest"]);
    expect(exportStep.subjectPattern.test("Your skipwait.me personal data export is ready")).toBe(true);
    expect(referredStep.subjectPattern.test("You've been referred at acme.com")).toBe(true);
    expect(digestStep.subjectPattern.test("You have 2 unread messages on SkipWait")).toBe(true);
    expect(digestStep.subjectPattern.test("You have 1 unread message on SkipWait")).toBe(true);
  });
  it("requires the referred email to link to the conversation and use referral-only words", () => {
    expect(verifyStep([referredEmail()], referredStep)).toEqual({ id: "referred", ok: true, matches: 1, problems: [] });
    expect(verifyStep([referredEmail("You've been referred at acme.com", `${CANONICAL_ORIGIN}/requests`)], referredStep).problems).toContain("path_mismatch");
    expect(verifyStep([referredEmail("You've been referred at acme.com", `Your credit is confirmed. ${CANONICAL_ORIGIN}/conversation/81`)], referredStep).problems).toContain("unsafe_copy");
  });
  it("requires the daily digest to link to messages and rejects a duplicate or unsafe copy", () => {
    expect(verifyStep([digestEmail()], digestStep)).toEqual({ id: "digest", ok: true, matches: 1, problems: [] });
    expect(verifyStep([digestEmail(), digestEmail()], digestStep).problems).toContain("duplicate");
    expect(verifyStep([digestEmail(1)], digestStep).ok).toBe(true);
    expect(verifyStep([digestEmail(2, "You have 2 unread messages on SkipWait", `${CANONICAL_ORIGIN}/conversation/81`)], digestStep).problems).toContain("path_mismatch");
    expect(verifyStep([digestEmail(2, "You have 2 unread messages on SkipWait", `Ask a verified employee. ${CANONICAL_ORIGIN}/messages`)], digestStep).problems).toContain("unsafe_copy");
  });
});

describe("redaction", () => {
  it("keeps only ids, counts, verdicts and reason codes", () => {
    const result = verifyStep([signinEmail("999999")], signinStep);
    const json = JSON.stringify(redactStep(result));
    expect(json).toContain('"id":"signin"');
    expect(json).toContain('"ok":true');
    expect(json).not.toContain("999999");
    expect(json).not.toContain("sign-in#email-link");
    expect(json).not.toContain(SECRET);
  });
  it("redacts a whole summary", () => {
    const summary = redactSummary({ ok: false, startedAt: new Date(NOW).toISOString(), fetched: 2, steps: [verifyStep([signinEmail(), signinEmail("111111")], signinStep)] });
    const json = JSON.stringify(summary);
    expect(json).toContain('"duplicate"');
    expect(json).not.toContain("111111");
    expect(json).not.toContain("skip-in#email-link");
  });
});

describe("runInboxQa orchestration", () => {
  it("fails closed before any fetch when the secrets are absent", async () => {
    const f = fetcher(response([signinEmail()]));
    const result = await runInboxQa({ env: {}, nowMs: NOW, fetchImpl: f.impl });
    expect(result.ok).toBe(false);
    expect(result.error).toEqual({ code: "missing_secrets", missing: ["TESTMAIL_API_KEY", "TESTMAIL_NAMESPACE"] });
    expect(f.calls).toHaveLength(0);
  });
  it("reads the run-scoped inbox once and verifies every requested step", async () => {
    const f = fetcher(response([signinEmail(), email("Your skipwait.me personal data export is ready", `${CANONICAL_ORIGIN}/data-export/7/download`), referredEmail(), digestEmail()]));
    const result = await runInboxQa({ env, nowMs: NOW, fetchImpl: f.impl });
    expect(f.calls).toHaveLength(1);
    expect(result.ok).toBe(true);
    expect(result.fetched).toBe(4);
    expect(result.steps.map(step => step.id)).toEqual(["signin", "export", "referred", "digest"]);
    expect(result.steps.every(step => step.ok)).toBe(true);
  });
  it("honours a step subset so a step that has not landed is not demanded", async () => {
    const f = fetcher(response([signinEmail()]));
    const result = await runInboxQa({ env, nowMs: NOW, steps: [signinStep], fetchImpl: f.impl });
    expect(result.ok).toBe(true);
    expect(result.steps).toHaveLength(1);
  });
  it("turns a provider failure into a closed code without the response body", async () => {
    const f = fetcher({ ok: false, status: 429, text: async () => SECRET });
    const result = await runInboxQa({ env, nowMs: NOW, fetchImpl: f.impl });
    expect(result.ok).toBe(false);
    expect(result.error).toEqual({ code: "http" });
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });
  it("never writes a code, link or body into a redacted result", async () => {
    const f = fetcher(response([email("000006 is your skipwait.me sign-in code", `secret body ${CANONICAL_ORIGIN}/sign-in#email-link&c=000006 `)]));
    const result = await runInboxQa({ env, nowMs: NOW, fetchImpl: f.impl });
    expect(JSON.stringify(result)).not.toContain("secret body");
    expect(JSON.stringify(result)).not.toContain("000006");
  });
});

describe("workflow wiring", () => {
  const workflow = readFileSync(new URL("../.github/workflows/live-qa.yml", import.meta.url), "utf8");

  it("offers an inbox mode next to the other manual-only QA jobs", () => {
    const modes = (workflow.match(/options: \[(navigate[^\]\n]+)\]/)?.[1] ?? "").split(",").map(value => value.trim());
    expect(modes).toEqual(expect.arrayContaining(["navigate", "inbox", "meanwhile", "push"]));
    expect(workflow).toMatch(/\n  inbox:\n/);
    const start = workflow.indexOf("\n  inbox:\n");
    const job = workflow.slice(start, workflow.indexOf("\n  # SEEKER-meanwhile-release", start));
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'inbox'");
    expect(job).not.toMatch(/schedule|workflow_run/);
  });
  it("masks both secrets before the reader runs and retains redacted evidence", () => {
    const start = workflow.indexOf("\n  inbox:\n");
    const job = workflow.slice(start, workflow.indexOf("\n  # SEEKER-meanwhile-release", start));
    expect(job).toContain("::add-mask::$TESTMAIL_KEY");
    expect(job).toContain("::add-mask::$TESTMAIL_NS");
    expect(job).toContain("TESTMAIL_API_KEY: ${{ secrets.TESTMAIL_API_KEY }}");
    expect(job).toContain("TESTMAIL_NAMESPACE: ${{ secrets.TESTMAIL_NAMESPACE }}");
    expect(job.indexOf("::add-mask::$TESTMAIL_KEY")).toBeLessThan(job.indexOf("node scripts/liveQaInbox.mjs"));
    expect(job).toContain("LIVE_QA_INBOX_TAG: qa-seeker");
    expect(job).toContain("node scripts/liveQaInbox.mjs");
    expect(job).toContain("path: live-qa/inbox/");
    expect(job).toContain("if: ${{ always() && hashFiles('live-qa/inbox/summary.json') != '' }}");
    expect(job).not.toContain("qa-file-bugs.mjs");
  });
  it("keeps the navigate job away from inbox mode", () => {
    expect(workflow).toContain("inputs.mode != 'inbox'");
  });
});
