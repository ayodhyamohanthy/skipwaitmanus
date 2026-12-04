import { describe, expect, it } from "vitest";
import {
  BOTH_ROLES_PROMPT_DISMISS_ACTION,
  BOTH_ROLES_PROMPT_DISMISS_PATH,
  bothRolesPromptDismissRequestSchema,
  bothRolesPromptDismissResponseSchema,
  bothRolesPromptQuerySchema,
  bothRolesPromptResponseSchema,
} from "./bothRolesPrompt";

describe("both-roles prompt API contracts", () => {
  it("keeps the GET query and response strict", () => {
    expect(bothRolesPromptQuerySchema.parse({ requestId: "501" })).toEqual({ requestId: 501 });
    expect(bothRolesPromptQuerySchema.safeParse({ requestId: "501", userId: 1 }).success).toBe(false);
    expect(bothRolesPromptResponseSchema.parse({ show: true })).toEqual({ show: true });
    expect(bothRolesPromptResponseSchema.safeParse({ show: true, dismissed: true }).success).toBe(false);
  });

  it("uses a strict requestId-only dismissal contract and identifies its erasure receipt", () => {
    expect(BOTH_ROLES_PROMPT_DISMISS_PATH).toBe("/api/account/both-roles-prompt/dismiss");
    expect(BOTH_ROLES_PROMPT_DISMISS_ACTION).toBe("account.both_roles_prompt_dismissed");
    expect(bothRolesPromptDismissRequestSchema.parse({ requestId: 501 })).toEqual({ requestId: 501 });
    for (const body of [
      { requestId: 0 },
      { requestId: 2_147_483_648 },
      { requestId: "501" },
      { requestId: 501, userId: 1 },
      { requestId: 501, email: "person@example.com" },
    ]) expect(bothRolesPromptDismissRequestSchema.safeParse(body).success).toBe(false);
    expect(bothRolesPromptDismissResponseSchema.parse({ dismissed: true })).toEqual({ dismissed: true });
    expect(bothRolesPromptDismissResponseSchema.safeParse({ dismissed: true, userId: 1 }).success).toBe(false);
  });
});
