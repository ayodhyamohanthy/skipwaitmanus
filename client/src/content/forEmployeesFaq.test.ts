import { describe, expect, it } from "vitest";
import { guideFor, guideInlinePlainText } from "./guides";

const entry = guideFor("/for-employees")?.faq.find(item => item.question === "Will a seeker see my name?");
const answer = entry?.answer ?? "";

describe("for-employees FAQ: will a seeker see my name", () => {
  it("answers about the referrer's own name and when the seeker sees it", () => {
    expect(entry).toBeDefined();
    expect(answer).toMatch(/your name/i);
    expect(answer).toMatch(/before you accept|until then/i);
    expect(answer).toMatch(/after you accept/i);
    expect(answer).toMatch(/title/i);
  });

  it("does not answer with the seeker's name staying hidden from the referrer", () => {
    expect(answer).not.toMatch(/A seeker's name stays hidden from you/i);
  });

  it("keeps the visible answer as plain text", () => {
    expect(guideInlinePlainText(answer)).toBe("Not before you accept. Until then your name and work email stay hidden from the seeker. After you accept, the seeker sees your name and title so they know who is referring them.");
  });
});
