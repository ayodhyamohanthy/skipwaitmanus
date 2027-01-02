// BUG-8057 / QA-device-referrer-queue-branch: on the iPhone 16 Pro Max (run 53144373879, build cb79de308c) the
// referrer-queue step followed the referrer home's "Open referral queue" link to /queue and then waited for
// `a[href="/conversation/<id>?from=inbox"]` - an anchor only /inbox renders. /queue lists the same request as a
// GoalListRow button (no href), so the step failed on a page that was working. These tests read the journey and the
// two surfaces from source, red first: the step must know which surface arrived, click the queue's own row button,
// accept either end state, and name rows-instead-of-anchors in its failure.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const journeys = readFileSync(path.join(root, "e2e/devices/journeys.ts"), "utf8");
const queue = readFileSync(path.join(root, "client/src/pages/MyCompanyInbox.tsx"), "utf8");
const row = readFileSync(path.join(root, "client/src/components/goal/GoalListRow.tsx"), "utf8");
const home = readFileSync(path.join(root, "client/src/pages/goal/referrer-home/GoalReferrerHome.tsx"), "utf8");

function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  return from >= 0 && to > from ? source.slice(from, to) : "";
}

const queueStep = between(journeys, 'await step(page, info, "referrer-queue"', 'await step(page, info, "accept"');
const rowReport = between(journeys, "async function rowReport(", "async function signInAt(");

describe("the device journey's referrer-queue branch (BUG-8057)", () => {
  it("detects whether the inbox row or the referral queue link is the surface that arrived", () => {
    expect(queueStep).not.toBe("");
    expect(queueStep).toContain("Open referral queue");
    expect(queueStep).toMatch(/expect\.poll\(async \(\) => \{/);
    expect(queueStep).toMatch(/a\[href="\/conversation\/\$\{requestId\}\?from=inbox"\]/);
  });

  it("drives the queue's own GoalListRow button on the queue branch instead of an a[href]", () => {
    expect(queueStep).toContain("`#queue-row-${requestId}`");
    expect(queueStep).toMatch(/page\.locator\(`#queue-row-\$\{requestId\}`\)\.getByRole\(["']button["']\)/);
    const queueBranch = queueStep.slice(queueStep.indexOf('surface === "queue"'));
    expect(queueBranch).toContain("await queue.click();");
    expect(queueBranch).toContain("await queueRow.click();");
  });

  it("accepts each surface's own end state: the conversation route or the queue's ?request= detail", () => {
    expect(queueStep).toContain("/queue?request=${id}");
    expect(queueStep).toContain("reading the request in their referral queue");
    expect(queueStep).toContain("/conversation/${requestId}");
    expect(queueStep).toContain("the referrer is on the request's conversation");
  });

  it("names rows-instead-of-anchors in the diagnostics so anchors=0 with rows is a wrong locator, not an empty queue", () => {
    expect(rowReport).not.toBe("");
    expect(rowReport).toMatch(/anchors\.length === 0 && listRows\.length > 0/);
    expect(rowReport).toContain("wrong locator, not an empty queue");
    expect(rowReport).toMatch(/rows=\$\{listRows\.length\}/);
    expect(rowReport).toMatch(/rowButtons=\$\{rowButtons\}/);
  });
});

describe("the rendered surfaces the branch locators match", () => {
  it("marks each queue row with id=queue-row-<requestId> and selects it with a button, not a link", () => {
    expect(queue).toMatch(/id=\{`queue-row-\$\{item\.id\}`\}/);
    expect(queue).toMatch(/<GoalListRow[\s\S]*?onSelect=\{/);
  });

  it("renders a GoalListRow without href as a button", () => {
    expect(row).toMatch(/<button type="button"[^>]*onClick=\{onSelect\}/);
  });

  it("keeps the referrer home's Open referral queue link pointing at /queue", () => {
    expect(home).toContain('<Link href="/queue">Open referral queue</Link>');
  });
});
