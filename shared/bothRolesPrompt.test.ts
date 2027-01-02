import { describe, expect, it } from "vitest";
import {
  BOTH_ROLES_PROMPT_DISMISS_ACTION,
  BOTH_ROLES_PROMPT_DISMISS_PATH,
  bothRolesPromptDismissRequestSchema,
  bothRolesPromptDismissResponseSchema,
  bothRolesPromptQuerySchema,
  bothRolesPromptResponseSchema,
  BOTH_ROLES_PROMPT_OFFERED_ACTION,
  bothRolesSessionPromptDismissRequestSchema,
  bothRolesSessionPromptQuerySchema,
  bothRolesOfferCohort,
  bothRolesOfferedMetadataSchema,
  shouldShowSessionPrompt,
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

describe("first-session offer (owner, 31 Dec 2026)", () => {
  it("keeps the first-session query and dismissal strict, and names its cohort anchor", () => {
    expect(bothRolesSessionPromptQuerySchema.parse({ trigger: "first_session" })).toEqual({ trigger: "first_session" });
    for (const query of [{}, { trigger: "first_request" }, { trigger: "first_session", requestId: "1" }]) {
      expect(bothRolesSessionPromptQuerySchema.safeParse(query).success).toBe(false);
    }
    expect(bothRolesSessionPromptDismissRequestSchema.parse({ trigger: "first_session" })).toEqual({ trigger: "first_session" });
    for (const body of [{}, { requestId: 501 }, { trigger: "first_session", requestId: 501 }]) {
      expect(bothRolesSessionPromptDismissRequestSchema.safeParse(body).success).toBe(false);
    }
    expect(BOTH_ROLES_PROMPT_OFFERED_ACTION).toBe("both_roles_prompt.offered");
  });

  it("offers only to a person with no request, no verified work email and nothing dismissed", () => {
    expect(shouldShowSessionPrompt({ hasVerifiedWorkEmail: false, hasAnyRequest: false, dismissed: false })).toBe(true);
    // A person who already asked gets the request trigger instead; the two never show in one session.
    expect(shouldShowSessionPrompt({ hasVerifiedWorkEmail: false, hasAnyRequest: true, dismissed: false })).toBe(false);
    expect(shouldShowSessionPrompt({ hasVerifiedWorkEmail: true, hasAnyRequest: false, dismissed: false })).toBe(false);
    // Once per person: a dismissal from either trigger ends the offer.
    expect(shouldShowSessionPrompt({ hasVerifiedWorkEmail: false, hasAnyRequest: false, dismissed: true })).toBe(false);
  });
});

describe("offered receipt cohorts (owner, 31 Dec 2026)", () => {
  it("splits pre-existing accounts from new sign-ups and carries nothing else", () => {
    expect(bothRolesOfferCohort("2026-12-30T18:00:00.000Z")).toBe("pre_existing");
    expect(bothRolesOfferCohort(new Date("2027-01-02T00:00:00.000Z"))).toBe("new_signup");
    // An unreadable creation instant is treated as pre-existing rather than inflating new sign-ups.
    expect(bothRolesOfferCohort(null)).toBe("pre_existing");
    expect(bothRolesOfferedMetadataSchema.parse({ version: 2, trigger: "first_session", cohort: "pre_existing" }))
      .toEqual({ version: 2, trigger: "first_session", cohort: "pre_existing" });
    expect(bothRolesOfferedMetadataSchema.safeParse({ version: 2, trigger: "first_session", cohort: "pre_existing", email: "person@example.com" }).success).toBe(false);
  });
});
