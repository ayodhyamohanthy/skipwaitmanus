// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OpportunityAskRules } from "@shared/opportunityAskRules";
import { PostRulesGate, emptyPostRuleAnswers, isPostRulesComplete, postRulesCountLabel, serializePostRuleAnswers } from "./PostRulesGate";

afterEach(cleanup);

const rules: OpportunityAskRules = [
  { kind: "check", text: "Meet every must-have in the job post" },
  { kind: "ask", text: "Tell me in one line why this role" },
];

describe("PostRulesGate", () => {
  it("shows the count, every rule, the cost line and the report link", () => {
    render(<PostRulesGate rules={rules} answers={emptyPostRuleAnswers(rules)} onChange={vi.fn()} onRequest={vi.fn()} costLine="1 referral credit" />);
    expect(screen.getByText("2 rules before you ask")).toBeTruthy();
    expect(screen.getByText(rules[0].text)).toBeTruthy();
    expect(screen.getByText(rules[1].text)).toBeTruthy();
    expect(screen.getByText("1 referral credit")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Report rules" }).getAttribute("href")).toBe("/report");
  });

  it("keeps Request disabled until every check is ticked and every ask is answered", () => {
    const onRequest = vi.fn();
    const { rerender } = render(<PostRulesGate rules={rules} answers={emptyPostRuleAnswers(rules)} onChange={vi.fn()} onRequest={onRequest} />);
    const button = screen.getByRole("button", { name: "Request a referral" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    rerender(<PostRulesGate rules={rules} answers={[{ met: true, answer: "" }, { met: false, answer: "" }]} onChange={vi.fn()} onRequest={onRequest} />);
    expect(button.disabled).toBe(true);
    rerender(<PostRulesGate rules={rules} answers={[{ met: true, answer: "" }, { met: false, answer: "Payments team" }]} onChange={vi.fn()} onRequest={onRequest} />);
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onRequest).toHaveBeenCalledTimes(1);
  });

  it("reports each answer change and serializes only complete answers", () => {
    const onChange = vi.fn();
    const draft = emptyPostRuleAnswers(rules);
    const { rerender } = render(<PostRulesGate rules={rules} answers={draft} onChange={onChange} onRequest={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onChange).toHaveBeenCalledWith(0, { met: true, answer: "" });
    fireEvent.change(screen.getByPlaceholderText("Your answer (up to 280 characters)"), { target: { value: "Payments team" } });
    expect(onChange).toHaveBeenCalledWith(1, { met: false, answer: "Payments team" });
    expect(isPostRulesComplete(rules, draft)).toBe(false);
    expect(serializePostRuleAnswers(rules, draft)).toBeNull();
    const complete = [{ met: true, answer: "" }, { met: false, answer: " Payments team " }];
    expect(serializePostRuleAnswers(rules, complete)).toEqual([{ kind: "check", met: true }, { kind: "ask", answer: "Payments team" }]);
    expect(postRulesCountLabel(1)).toBe("1 rule before you ask");
  });
});
