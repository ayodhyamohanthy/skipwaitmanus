import { describe, expect, it } from "vitest";
import {
  ATS_EMPLOYER_ATTRIBUTED_PROVIDERS,
  ATS_EMPLOYER_CAPABILITIES,
  ATS_EMPLOYER_PROVIDERS,
  ATS_EMPLOYER_SUBMIT_ENABLED,
  atsEmployerAttributedProviderSchema,
  atsEmployerCapabilitySchema,
  atsEmployerConnectionSchema,
  atsEmployerConnectionStatusSchema,
  atsEmployerConsentFieldSchema,
  atsEmployerConsentIsActive,
  atsEmployerProviderSchema,
  atsEmployerScopeSchema,
  atsEmployerSourceTagProviderSchema,
  atsEmployerSubmissionConsentSchema,
  atsEmployerSubmissionReceiptSchema,
  atsEmployerSubmissionStateSchema,
  atsEmployerSubmitErrorCodeSchema,
  atsEmployerSupportsAttributedReferral,
  atsEmployerTruthLabelSchema,
  atsEmployerTruthLabels,
  type AtsEmployerConnection,
  type AtsEmployerSubmissionConsent,
  type AtsEmployerSubmissionReceipt,
  type AtsEmployerTruthLabel,
} from "./atsEmployerSubmit";

const companyName = "Acme";
const timestamp = "2026-12-18T10:00:00.000Z";
const later = "2026-12-18T10:05:00.000Z";
const digest = "a1".repeat(32);
const greenhouseScopes = [...ATS_EMPLOYER_CAPABILITIES.greenhouse.requiredScopes];
const ashbyScopes = [...ATS_EMPLOYER_CAPABILITIES.ashby.requiredScopes];

function connection(extra: object = {}): AtsEmployerConnection {
  return {
    provider: "greenhouse",
    workspaceId: "greenhouse-workspace-1",
    companyDomain: "acme.test",
    scopes: greenhouseScopes,
    consent: {
      connectedByEmail: "Recruiter@Acme.test",
      agreedAt: timestamp,
      agreementVersion: "employer-ats-2026-12",
    },
    status: "active",
    lastVerifiedAt: timestamp,
    credentialRef: "vault:ats-connection:1",
    ...extra,
  } as AtsEmployerConnection;
}

function consent(extra: object = {}): AtsEmployerSubmissionConsent {
  return {
    referrerActionAt: later,
    seekerApprovedAt: timestamp,
    approvedFields: ["full_name", "email", "resume", "note"],
    fieldsDigest: digest,
    seekerWithdrawnAt: null,
    ...extra,
  } as AtsEmployerSubmissionConsent;
}

function receipt(extra: object = {}): AtsEmployerSubmissionReceipt {
  return {
    requestId: 42,
    connectionId: 7,
    provider: "greenhouse",
    atsJobId: "greenhouse-job-9",
    atsCandidateId: "candidate-1",
    atsApplicationId: "application-1",
    atsReferralId: null,
    idempotencyKeyHash: digest,
    fieldsDigest: digest,
    state: "sent",
    errorCode: null,
    attemptCount: 1,
    createdAt: timestamp,
    updatedAt: later,
    sentAt: later,
    ...extra,
  } as AtsEmployerSubmissionReceipt;
}

const errorCodes = [
  "auth_expired",
  "connection_not_active",
  "duplicate_application",
  "form_field_missing",
  "job_closed",
  "job_company_mismatch",
  "job_not_found",
  "permission_denied",
  "provider_unavailable",
  "provider_unsupported",
  "rate_limited",
  "referrer_not_matched",
  "request_not_accepted",
  "scope_missing",
  "seeker_consent_missing",
  "validation_failed",
] as const;

describe("ATS employer submit switch and capability matrix", () => {
  it("starts off and keeps false as the one-line rollback", () => {
    expect(ATS_EMPLOYER_SUBMIT_ENABLED).toBe(false);
  });

  it("lists the four documented providers and only Greenhouse and Ashby record an attributed referral", () => {
    expect(ATS_EMPLOYER_PROVIDERS).toEqual(["greenhouse", "ashby", "lever", "workable"]);
    expect(ATS_EMPLOYER_ATTRIBUTED_PROVIDERS).toEqual(["greenhouse", "ashby"]);
    expect(atsEmployerProviderSchema.parse("greenhouse")).toBe("greenhouse");
    expect(atsEmployerProviderSchema.parse("ashby")).toBe("ashby");
    expect(atsEmployerProviderSchema.parse("lever")).toBe("lever");
    expect(atsEmployerProviderSchema.parse("workable")).toBe("workable");
    expect(atsEmployerProviderSchema.safeParse("workday").success).toBe(false);
    expect(atsEmployerAttributedProviderSchema.safeParse("lever").success).toBe(false);
    expect(atsEmployerSourceTagProviderSchema.parse("lever")).toBe("lever");
    expect(atsEmployerSourceTagProviderSchema.safeParse("greenhouse").success).toBe(false);
    expect(atsEmployerCapabilitySchema.options).toEqual(["attributed_referral", "source_tag_only"]);

    expect(ATS_EMPLOYER_CAPABILITIES.greenhouse.capability).toBe("attributed_referral");
    expect(ATS_EMPLOYER_CAPABILITIES.ashby.capability).toBe("attributed_referral");
    expect(ATS_EMPLOYER_CAPABILITIES.lever.capability).toBe("source_tag_only");
    expect(ATS_EMPLOYER_CAPABILITIES.workable.capability).toBe("source_tag_only");
    expect(ATS_EMPLOYER_PROVIDERS.filter(atsEmployerSupportsAttributedReferral)).toEqual(["greenhouse", "ashby"]);
    expect(ATS_EMPLOYER_CAPABILITIES.greenhouse.displayName).toBe("Greenhouse");
    expect(ATS_EMPLOYER_CAPABILITIES.ashby.displayName).toBe("Ashby");
    expect(ATS_EMPLOYER_CAPABILITIES.lever.displayName).toBe("Lever");
    expect(ATS_EMPLOYER_CAPABILITIES.workable.displayName).toBe("Workable");
    expect(ATS_EMPLOYER_CAPABILITIES.greenhouse.documentedPath).toContain("referrer_id");
    expect(ATS_EMPLOYER_CAPABILITIES.ashby.documentedPath).toContain("creditedToUserId");
    expect(ATS_EMPLOYER_CAPABILITIES.lever.documentedPath).toContain("no documented referral-create");
    expect(ATS_EMPLOYER_CAPABILITIES.workable.documentedPath).toContain("no documented referral create");
  });

  it("keeps each provider's minimum scopes and allows no broader scope", () => {
    expect(greenhouseScopes).toEqual([
      "harvest:candidates:create", "harvest:applications:create", "harvest:referrers:list",
      "harvest:users:list", "harvest:user_emails:list", "harvest:jobs:list", "harvest:sources:list",
    ]);
    expect([...ATS_EMPLOYER_CAPABILITIES.greenhouse.optionalScopes]).toEqual(["harvest:referrers:create"]);
    expect(ashbyScopes).toEqual(["candidatesWrite", "candidatesRead", "organizationRead", "hiringProcessMetadataRead"]);
    expect(ATS_EMPLOYER_CAPABILITIES.lever.requiredScopes).toEqual([]);
    expect(ATS_EMPLOYER_CAPABILITIES.workable.requiredScopes).toEqual([]);
    for (const scope of [...greenhouseScopes, ...ashbyScopes, "harvest:referrers:create"]) {
      expect(atsEmployerScopeSchema.parse(scope)).toBe(scope);
    }
    for (const broader of ["harvest:candidates:list", "harvest:applications:list", "admin:all", "candidates:admin", ""]) {
      expect(atsEmployerScopeSchema.safeParse(broader).success).toBe(false);
    }
  });
});

describe("ATS employer connection contract", () => {
  it("accepts an active employer-authorized connection with its minimum scopes and consent", () => {
    const parsed = atsEmployerConnectionSchema.parse(connection());
    expect(parsed.consent.connectedByEmail).toBe("Recruiter@acme.test");
    expect(parsed.companyDomain).toBe("acme.test");
    expect(atsEmployerConnectionStatusSchema.options).toEqual(["active", "needs_reauth", "scope_missing", "revoked"]);
  });

  it("accepts the Ashby minimum scopes and an active connection without optional Greenhouse scopes", () => {
    expect(atsEmployerConnectionSchema.parse(connection({ provider: "ashby", scopes: ashbyScopes })).provider).toBe("ashby");
    expect(atsEmployerConnectionSchema.parse(connection({ scopes: greenhouseScopes })).scopes).toEqual(greenhouseScopes);
    expect(atsEmployerConnectionSchema.parse(connection({ scopes: [...greenhouseScopes, "harvest:referrers:create"] })).scopes).toContain("harvest:referrers:create");
  });

  it("refuses broader, foreign, duplicate or missing scopes on an active connection", () => {
    for (const scopes of [
      greenhouseScopes.filter(scope => scope !== "harvest:sources:list"),
      ["harvest:candidates:list"],
      ["candidatesWrite"],
      [...greenhouseScopes, ...greenhouseScopes],
      [...greenhouseScopes, "harvest:referrers:create", "harvest:candidates:list"],
    ]) {
      expect(atsEmployerConnectionSchema.safeParse(connection({ scopes })).success).toBe(false);
    }
    expect(atsEmployerConnectionSchema.safeParse(connection({ provider: "lever", scopes: greenhouseScopes })).success).toBe(false);
    expect(atsEmployerConnectionSchema.safeParse(connection({ scopes: greenhouseScopes.filter(scope => scope !== "harvest:sources:list"), status: "scope_missing" })).success).toBe(true);
  });

  it("requires the connecting work email at the company's own domain and refuses unknown fields or credentials in the clear", () => {
    expect(atsEmployerConnectionSchema.safeParse(connection({ consent: { ...connection().consent, connectedByEmail: "recruiter@other.test" } })).success).toBe(false);
    expect(atsEmployerConnectionSchema.safeParse(connection({ consent: { ...connection().consent, connectedByEmail: "recruiter@mail.acme.test" } })).success).toBe(true);
    expect(atsEmployerConnectionSchema.safeParse(connection({ accessToken: "secret" })).success).toBe(false);
    expect(atsEmployerConnectionSchema.safeParse(connection({ provider: "workday" })).success).toBe(false);
    expect(atsEmployerConnectionSchema.safeParse(connection({ status: "connected" })).success).toBe(false);
    expect(atsEmployerConnectionSchema.safeParse(connection({ credentialRef: null })).success).toBe(false);
    expect(atsEmployerConnectionSchema.safeParse(connection({ status: "revoked", credentialRef: "vault:still-there" })).success).toBe(false);
    expect(atsEmployerConnectionSchema.safeParse(connection({ status: "revoked", credentialRef: null })).success).toBe(true);
    expect(atsEmployerConnectionSchema.safeParse(connection({ lastVerifiedAt: "2026-12-18T10:00:00+00:00" })).success).toBe(false);
    expect(atsEmployerConnectionSchema.safeParse(connection({ consent: { ...connection().consent, extra: "nope" } })).success).toBe(false);
  });
});

describe("two-sided submission consent contract", () => {
  it("records both the referrer action and the seeker's exact approved fields", () => {
    const parsed = atsEmployerSubmissionConsentSchema.parse(consent());
    expect(atsEmployerConsentIsActive(parsed)).toBe(true);
    expect(atsEmployerConsentFieldSchema.options).toEqual(["full_name", "email", "phone", "resume", "note"]);
    expect(atsEmployerSubmissionConsentSchema.parse(consent({ approvedFields: ["full_name", "email"] })).approvedFields).toEqual(["full_name", "email"]);
    expect(atsEmployerSubmissionConsentSchema.parse(consent({ approvedFields: ["full_name", "email", "phone"] })).approvedFields).toEqual(["full_name", "email", "phone"]);
  });

  it("stops consent from being used after the seeker withdraws", () => {
    const withdrawn = atsEmployerSubmissionConsentSchema.parse(consent({ seekerWithdrawnAt: later }));
    expect(atsEmployerConsentIsActive(withdrawn)).toBe(false);
    expect(atsEmployerSubmissionConsentSchema.safeParse(consent({ seekerWithdrawnAt: "2026-12-18T09:59:00.000Z" })).success).toBe(false);
    expect(atsEmployerSubmissionConsentSchema.safeParse(consent({ seekerWithdrawnAt: "2026-12-18T10:06:00+05:30" })).success).toBe(false);
  });

  it("refuses fields outside the allowed candidate identity set and missing or duplicate identity fields", () => {
    for (const fields of [
      [],
      ["email"],
      ["full_name"],
      ["full_name", "email", "email"],
      ["full_name", "email", "eeo_gender"],
      ["full_name", "email", "salary"],
      ["full_name", "email", "other_companies"],
      ["full_name", "email", "other_requests"],
      ["full_name", "email", "demographic"],
    ]) {
      expect(atsEmployerSubmissionConsentSchema.safeParse(consent({ approvedFields: fields })).success).toBe(false);
    }
    expect(atsEmployerConsentFieldSchema.safeParse("eeo_gender").success).toBe(false);
    expect(atsEmployerConsentFieldSchema.safeParse("salary").success).toBe(false);
  });

  it("refuses unknown fields and requires one sha-256 digest of the exact fields sent", () => {
    expect(atsEmployerSubmissionConsentSchema.safeParse(consent({ extra: true })).success).toBe(false);
    for (const badDigest of ["", "abc", "A1".repeat(32), "g1".repeat(32)]) {
      expect(atsEmployerSubmissionConsentSchema.safeParse(consent({ fieldsDigest: badDigest })).success).toBe(false);
    }
    expect(atsEmployerSubmissionConsentSchema.safeParse(consent({ referrerActionAt: "2026-12-18T10:05:00+05:30" })).success).toBe(false);
  });
});

describe("ATS employer submission receipt and closed errors", () => {
  it("accepts a truthful sent receipt only from an attributed-referral provider after provider acknowledgement", () => {
    const parsed = atsEmployerSubmissionReceiptSchema.parse(receipt());
    expect(parsed.state).toBe("sent");
    expect(atsEmployerSubmissionStateSchema.options).toEqual(["queued", "sending", "sent", "failed", "needs_reauth", "reconcile_pending"]);
    expect(atsEmployerSubmissionReceiptSchema.parse(receipt({ provider: "ashby", atsApplicationId: "ashby-app-1", atsReferralId: "ashby-ref-1", atsCandidateId: null })).state).toBe("sent");
    expect(atsEmployerSubmissionReceiptSchema.parse(receipt({ atsApplicationId: null, atsReferralId: "greenhouse-ref-1" })).state).toBe("sent");
    expect(atsEmployerSubmissionReceiptSchema.parse(receipt({ provider: "ashby", atsApplicationId: null, atsReferralId: "ashby-ref-1", atsCandidateId: null })).sentAt).toBe(later);
  });

  it("never accepts a receipt for a source-tag-only provider or a sent receipt without a provider reference", () => {
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ provider: "lever" })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ provider: "workable" })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ atsApplicationId: null, atsReferralId: null })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ sentAt: null })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ errorCode: "job_closed" })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ atsCandidateId: null, atsApplicationId: null, atsReferralId: null })).success).toBe(false);
  });

  it("keeps non-sent states closed and rejects impossible timestamps or unknown fields", () => {
    const failed = receipt({ state: "failed", errorCode: "job_closed", sentAt: null, atsApplicationId: null, atsReferralId: null });
    expect(atsEmployerSubmissionReceiptSchema.parse(failed).errorCode).toBe("job_closed");
    expect(atsEmployerSubmissionReceiptSchema.safeParse({ ...failed, errorCode: null }).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ state: "queued", sentAt: null, errorCode: "job_closed", atsApplicationId: null, atsReferralId: null })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ state: "sending", sentAt: null, errorCode: "auth_expired", atsApplicationId: null, atsReferralId: null })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ state: "needs_reauth", sentAt: null, errorCode: "auth_expired", atsApplicationId: null, atsReferralId: null })).success).toBe(true);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ state: "reconcile_pending", sentAt: null, errorCode: "provider_unavailable", atsApplicationId: null, atsReferralId: null })).success).toBe(true);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ state: "sent", sentAt: "2026-12-18T09:00:00.000Z" })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ updatedAt: "2026-12-18T09:00:00.000Z" })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ attemptCount: -1 })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ attemptCount: 1.5 })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ rawBody: "provider response" })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ candidateEmail: "candidate@example.net" })).success).toBe(false);
    expect(atsEmployerSubmissionReceiptSchema.safeParse(receipt({ idempotencyKeyHash: "not-a-digest" })).success).toBe(false);
  });

  it("closes the error codes to the design's documented set", () => {
    expect([...atsEmployerSubmitErrorCodeSchema.options]).toEqual(errorCodes);
    for (const code of errorCodes) expect(atsEmployerSubmitErrorCodeSchema.parse(code)).toBe(code);
    for (const unknown of ["unknown_error", "timeout", "http_500", "job_unknown", ""]) {
      expect(atsEmployerSubmitErrorCodeSchema.safeParse(unknown).success).toBe(false);
    }
  });
});

describe("truthful labels (D-179, D-323)", () => {
  const label = (value: object): AtsEmployerTruthLabel => atsEmployerTruthLabelSchema.parse(value) as AtsEmployerTruthLabel;

  it("accepts each closed truth state and refuses a referral-sent label for Lever or Workable", () => {
    const valid = [
      { state: "not_connected", companyName },
      { state: "unsupported_provider", companyName, provider: "lever" },
      { state: "referrer_not_matched", companyName, provider: "greenhouse" },
      { state: "awaiting_seeker_consent", companyName, provider: "greenhouse" },
      { state: "ready_to_send", companyName, provider: "ashby", seekerFirstName: "Maya" },
      { state: "sending", companyName, provider: "greenhouse" },
      { state: "sent_to_ats", companyName, provider: "greenhouse", sentAt: later, providerReference: "application-1" },
      { state: "failed", companyName, provider: "greenhouse", errorCode: "job_closed" },
      { state: "reconcile_pending", companyName, provider: "ashby" },
      { state: "reported_by_referrer", companyName },
    ];
    for (const value of valid) expect(atsEmployerTruthLabelSchema.safeParse(value).success).toBe(true);
    for (const provider of ["lever", "workable"]) {
      expect(atsEmployerTruthLabelSchema.safeParse({ state: "sent_to_ats", companyName, provider, sentAt: later, providerReference: null }).success).toBe(false);
      expect(atsEmployerTruthLabelSchema.safeParse({ state: "ready_to_send", companyName, provider, seekerFirstName: "Maya" }).success).toBe(false);
    }
    expect(atsEmployerTruthLabelSchema.safeParse({ state: "sent_to_ats", companyName, provider: "greenhouse", sentAt: later }).success).toBe(false);
    expect(atsEmployerTruthLabelSchema.safeParse({ state: "failed", companyName, provider: "greenhouse" }).success).toBe(false);
    expect(atsEmployerTruthLabelSchema.safeParse({ state: "reported_by_referrer", companyName, provider: "greenhouse" }).success).toBe(false);
    expect(atsEmployerTruthLabelSchema.safeParse({ state: "unknown", companyName }).success).toBe(false);
  });

  it("says Sent to <Company>'s <Provider> as your referral only after the provider acknowledges it", () => {
    const sent = atsEmployerTruthLabels(label({ state: "sent_to_ats", companyName, provider: "greenhouse", sentAt: later, providerReference: "application-1" }));
    expect(sent).toEqual({
      referrer: "Sent to Acme's Greenhouse as your referral (reference application-1)",
      seeker: "Your referrer sent your application to Acme's Greenhouse as their referral",
    });
    for (const text of [sent.referrer, sent.seeker]) expect(text ?? "").not.toMatch(/\b(accepted|confirmed|referred|hired|guaranteed)\b/i);
    expect(atsEmployerTruthLabels(label({ state: "sent_to_ats", companyName, provider: "ashby", sentAt: later, providerReference: null }))).toEqual({
      referrer: "Sent to Acme's Ashby as your referral",
      seeker: "Your referrer sent your application to Acme's Ashby as their referral",
    });
  });

  it("keeps the D-179 self-report distinct from an ATS-sent referral", () => {
    const reported = atsEmployerTruthLabels(label({ state: "reported_by_referrer", companyName }));
    expect(reported).toEqual({
      referrer: "Reported by you — not confirmed by Acme's system",
      seeker: "Your referrer reported submitting your referral — not confirmed by Acme's system.",
    });
    expect(reported.referrer).toContain("not confirmed");
    expect(reported.seeker).toContain("not confirmed");
  });

  it("never labels a source-tag-only provider as a referral and never calls an unconnected employer unsupported", () => {
    const unsupported = atsEmployerTruthLabels(label({ state: "unsupported_provider", companyName, provider: "lever" }));
    expect(unsupported.referrer).toBe("Acme's Lever connection cannot record an attributed referral. Mark it as referred yourself and apply through Acme's careers site.");
    expect(unsupported.referrer ?? "").not.toMatch(/as your referral/i);
    const unconnected = atsEmployerTruthLabels(label({ state: "not_connected", companyName }));
    expect(unconnected.referrer).toBe("Acme has not connected an ATS here yet.");
    expect(unconnected.referrer ?? "").not.toMatch(/not supported/i);
  });

  it("gives the referrer and seeker honest, plain-language states and failures", () => {
    expect(atsEmployerTruthLabels(label({ state: "referrer_not_matched", companyName, provider: "greenhouse" })).referrer)
      .toBe("We couldn't confirm your employee record at Acme in Greenhouse. Mark it as referred yourself and apply through Acme's careers site.");
    expect(atsEmployerTruthLabels(label({ state: "awaiting_seeker_consent", companyName, provider: "greenhouse" })).seeker)
      .toBe("Your referrer can send your application into Acme's Greenhouse as their referral. You choose whether to share these fields.");
    expect(atsEmployerTruthLabels(label({ state: "ready_to_send", companyName, provider: "greenhouse", seekerFirstName: "Maya" })).referrer)
      .toBe("Send Maya to Acme's Greenhouse as your referral");
    expect(atsEmployerTruthLabels(label({ state: "sending", companyName, provider: "greenhouse" })).referrer).toBe("Sending to Greenhouse…");
    expect(atsEmployerTruthLabels(label({ state: "reconcile_pending", companyName, provider: "ashby" })).referrer)
      .toBe("We're checking this submission with Ashby.");
    expect(atsEmployerTruthLabels(label({ state: "failed", companyName, provider: "greenhouse", errorCode: "job_closed" })).referrer)
      .toBe("Greenhouse didn't accept this referral: the job is no longer open.");
    expect(atsEmployerTruthLabels(label({ state: "failed", companyName, provider: "ashby", errorCode: "auth_expired" })).referrer)
      .toBe("We couldn't confirm the connection. Acme needs to reconnect Ashby.");
    expect(atsEmployerTruthLabels(label({ state: "failed", companyName, provider: "greenhouse", errorCode: "provider_unavailable" })).referrer)
      .toBe("Something went wrong on Greenhouse's side; we'll retry safely.");
    for (const code of ["scope_missing", "permission_denied", "connection_not_active", "job_not_found", "job_company_mismatch", "form_field_missing", "validation_failed", "rate_limited", "duplicate_application", "provider_unsupported", "referrer_not_matched", "seeker_consent_missing", "request_not_accepted"] as const) {
      const text = atsEmployerTruthLabels(label({ state: "failed", companyName, provider: "greenhouse", errorCode: code })).referrer;
      expect(text).toBeTruthy();
      expect(text ?? "").not.toMatch(/\b(accepted|confirmed|hired|guaranteed)\b/i);
    }
  });
});
