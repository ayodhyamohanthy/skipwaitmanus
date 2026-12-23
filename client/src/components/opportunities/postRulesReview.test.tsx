// @vitest-environment jsdom
// RULES-referrer-posts (D-517): the poster reads each rule beside the seeker's
// answer and may decline naming the rule the seeker did not follow.
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpportunityAskRuleAnswers, OpportunityAskRules } from "@shared/opportunityAskRules";
import {
  POST_RULES_NOT_FIT_LABEL,
  PostRulesDeclineChoices,
  PostRulesReview,
  postRulesAnswerText,
  postRulesCountLabel,
  postRulesDeclineChoices,
} from "./PostRulesReview";

afterEach(cleanup);

const rules: OpportunityAskRules = [
  { kind: "check", text: "Meet every must-have in the job post" },
  { kind: "ask", text: "Tell me in one line why this role" },
];
const answers: OpportunityAskRuleAnswers = [
  { kind: "check", met: true },
  { kind: "ask", answer: "Payments platform team" },
];

describe("PostRulesReview (D-517)", () => {
  it("renders nothing for a plain request with no rules and no answers", () => {
    const { container } = render(<PostRulesReview />);
    expect(container.firstChild).toBeNull();
  });

  it("shows the poster's rule text beside the seeker's answer, in rule order", () => {
    render(<PostRulesReview rules={rules} answers={answers} />);
    const section = screen.getByTestId("post-rules-review");
    expect(section.textContent).toContain("2 rules before asking");
    expect(section.textContent).toContain("Meet every must-have in the job post");
    expect(section.textContent).toContain("Seeker confirmed they meet this.");
    expect(section.textContent).toContain("Tell me in one line why this role");
    expect(section.textContent).toContain("Payments platform team");
  });

  it("never invents an answer when one is missing", () => {
    render(<PostRulesReview rules={rules} answers={[answers[0]]} />);
    expect(screen.getByTestId("post-rules-review").textContent).toContain("Not answered.");
  });

  it("keeps the stored answers readable when the poster later changed the rules", () => {
    render(<PostRulesReview rules={rules} answers={answers} rulesStillMatch={false} />);
    const section = screen.getByTestId("post-rules-review");
    expect(section.textContent).toContain("edited the rules after this request was sent");
    expect(section.textContent).toContain("Payments platform team");
    expect(section.textContent).not.toContain("Meet every must-have in the job post");
  });

  it("formats answer text without inventing confirmation for an unanswered check", () => {
    expect(postRulesAnswerText(undefined)).toBe("Not answered.");
    expect(postRulesAnswerText({ kind: "check", met: true })).toBe("Seeker confirmed they meet this.");
    expect(postRulesAnswerText({ kind: "ask", answer: "Team match" })).toBe("Answer: “Team match”");
  });

  it("labels one rule and many rules correctly", () => {
    expect(postRulesCountLabel(1)).toBe("1 rule before asking");
    expect(postRulesCountLabel(3)).toBe("3 rules before asking");
  });
});

describe("PostRulesDeclineChoices (D-517)", () => {
  it("offers one named-rule decline chip per rule plus Not a fit for this role", () => {
    expect(postRulesDeclineChoices(rules)).toEqual([
      { index: 0, kind: "rule", label: "Didn't follow: Meet every must-have in the job post" },
      { index: 1, kind: "rule", label: "Didn't follow: Tell me in one line why this role" },
      { index: null, kind: "not_fit", label: POST_RULES_NOT_FIT_LABEL },
    ]);
  });

  it("renders nothing when the post has no rules", () => {
    const { container } = render(<PostRulesDeclineChoices rules={null} working={false} onDecline={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it("sends the chosen rule index, or null for Not a fit, and disables chips while working", () => {
    const onDecline = vi.fn();
    const { rerender } = render(<PostRulesDeclineChoices rules={rules} working={false} onDecline={onDecline} />);
    screen.getByRole("button", { name: "Didn't follow: Tell me in one line why this role" }).click();
    expect(onDecline).toHaveBeenLastCalledWith(1);
    screen.getByRole("button", { name: POST_RULES_NOT_FIT_LABEL }).click();
    expect(onDecline).toHaveBeenLastCalledWith(null);
    rerender(<PostRulesDeclineChoices rules={rules} working onDecline={onDecline} />);
    expect((screen.getByRole("button", { name: /Meet every must-have/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
