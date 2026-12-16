import { describe, expect, it } from "vitest";
import { BOTH_ROLES_PROMPT_DISMISS_ACTION } from "../shared/bothRolesPrompt";
import { readBothRolesPromptDismissal } from "./bothRolesPromptStore";

describe("both-role dismissal receipts", () => {
  it("recognizes only the typed receipt for this canonical person and request", () => {
    const receipt = {
      action: BOTH_ROLES_PROMPT_DISMISS_ACTION,
      actorUserId: null,
      outcome: "success",
      resourceType: "both_roles_prompt",
      resourceId: "person:42",
      metadata: JSON.stringify({ version: 1, requestId: 501 }),
    };

    expect(readBothRolesPromptDismissal([receipt], { personId: 42, userIds: [7, 8] }, 501)).toBe(true);
    expect(readBothRolesPromptDismissal([receipt], { personId: 42, userIds: [7, 8] }, 502)).toBe(false);
    expect(readBothRolesPromptDismissal([receipt], { personId: 43, userIds: [7, 8] }, 501)).toBe(false);
  });

  it("supports legacy null-person receipts and rejects malformed matching receipts", () => {
    const legacy = {
      action: BOTH_ROLES_PROMPT_DISMISS_ACTION,
      actorUserId: 7,
      outcome: "success",
      resourceType: "both_roles_prompt",
      resourceId: "user:7",
      metadata: JSON.stringify({ version: 1, requestId: 501 }),
    };
    expect(readBothRolesPromptDismissal([legacy], { personId: null, userIds: [7] }, 501)).toBe(true);
    expect(readBothRolesPromptDismissal([legacy], { personId: 42, userIds: [7, 8] }, 501)).toBe(true);
    expect(() => readBothRolesPromptDismissal([{ ...legacy, metadata: "{}" }], { personId: null, userIds: [7] }, 501)).toThrow("Malformed both-role dismissal receipt");
  });
});
