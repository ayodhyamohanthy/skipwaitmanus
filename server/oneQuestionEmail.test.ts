import { describe, expect, it, vi } from "vitest";
import { ONE_QUESTION_BODY, ONE_QUESTION_SUBJECT, RECIPIENT_SQL, planRecipients, runOneQuestionEmail } from "./oneQuestionEmail";

const ok = (requestId = "req-1") => ({ sent: true, reason: "sent" as const, requestId });

describe("one-question email", () => {
  it("re-derives the list with the agreed rule rather than taking a number", () => {
    expect(RECIPIENT_SQL).toContain("u.role = 'user'");
    expect(RECIPIENT_SQL).toContain("u.suspended = 0");
    expect(RECIPIENT_SQL).toContain("<> 'skipwait.me'");
    expect(RECIPIENT_SQL).toContain("NOT LIKE '%.skipwait.me'");
    expect(RECIPIENT_SQL).toContain("NOT EXISTS (SELECT 1 FROM referralRequests r WHERE r.jobSeekerId = u.id)");
  });

  it("keeps the frozen words: one question, a reply route, and the stop line", () => {
    expect(ONE_QUESTION_SUBJECT).toBe("What did you come to skipwait.me to do?");
    expect(ONE_QUESTION_BODY).toContain("what were you trying to do when you signed up, and where did it stop?");
    expect(ONE_QUESTION_BODY).toContain('reply with "stop"');
    expect(ONE_QUESTION_BODY).not.toMatch(/https?:\/\//);
  });

  it("sends nothing in a dry run but still reports the derived count", async () => {
    const send = vi.fn(async () => ok());
    const summary = await runOneQuestionEmail({
      query: async () => [{ id: 1, email: "a@acme.com" }, { id: 2, email: "b@acme.com" }],
      send,
      dryRun: true,
    });
    expect(send).not.toHaveBeenCalled();
    expect(summary.derived).toBe(2);
    expect(summary.sent).toBe(0);
  });

  it("skips anyone who said stop, case-insensitively, and anyone undeliverable", () => {
    const { sendable, skipped } = planRecipients(
      [
        { id: 1, email: "Stop@Acme.com" },
        { id: 2, email: "reviewer@reviewer.skipwait.me" },
        { id: 3, email: "c@acme.com" },
      ],
      ["stop@acme.com"],
    );
    expect(sendable.map(r => r.email)).toEqual(["c@acme.com"]);
    expect(skipped.map(s => s.status)).toEqual(["skipped_stopped", "skipped_undeliverable"]);
  });

  it("sends one copy per address even when two accounts share an inbox", () => {
    const { sendable, skipped } = planRecipients([
      { id: 1, email: "same@acme.com" },
      { id: 2, email: "SAME@acme.com" },
    ]);
    expect(sendable).toHaveLength(1);
    expect(skipped).toHaveLength(1);
  });

  it("sends the frozen subject and body to each recipient and records what it sent", async () => {
    const sent: string[] = [];
    const recorded: unknown[] = [];
    const summary = await runOneQuestionEmail({
      query: async () => [{ id: 7, email: "d@acme.com" }],
      send: async input => {
        sent.push(`${input.to}|${input.subject}`);
        expect(input.text).toBe(ONE_QUESTION_BODY);
        return ok("req-42");
      },
      record: outcome => {
        recorded.push(outcome);
      },
    });
    expect(sent).toEqual(["d@acme.com|What did you come to skipwait.me to do?"]);
    expect(recorded).toEqual([{ userId: 7, email: "d@acme.com", status: "sent", requestId: "req-42" }]);
    expect(summary).toMatchObject({ derived: 1, sent: 1, failed: 0 });
  });

  it("records a provider refusal with its status instead of failing the run", async () => {
    const recorded: Array<{ status: string; providerStatus?: number }> = [];
    const summary = await runOneQuestionEmail({
      query: async () => [{ id: 9, email: "e@acme.com" }],
      send: async () => ({ sent: false, reason: "delivery_failed", providerStatus: 422 }),
      record: outcome => {
        recorded.push(outcome);
      },
    });
    expect(recorded).toEqual([{ userId: 9, email: "e@acme.com", status: "failed", providerStatus: 422 }]);
    expect(summary.failed).toBe(1);
    expect(summary.sent).toBe(0);
  });
});
