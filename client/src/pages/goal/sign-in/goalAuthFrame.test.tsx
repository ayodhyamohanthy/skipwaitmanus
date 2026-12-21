// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { GoalAuthFrame } from "./GoalAuthFrame";

afterEach(cleanup);

describe("GoalAuthFrame skip target (D-973)", () => {
  it("renders one focusable main-content landmark", () => {
    const { container } = render(<GoalAuthFrame screen="test" page="test" goalLine="Test sign in"><p>Body</p></GoalAuthFrame>);
    const mains = container.querySelectorAll("main");
    expect(mains).toHaveLength(1);
    expect(mains[0]?.id).toBe("main-content");
    expect(mains[0]?.getAttribute("tabindex")).toBe("-1");
  });
});
