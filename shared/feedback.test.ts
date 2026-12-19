import { describe, expect, it } from "vitest";
import {
  GIVE_FEEDBACK_ENABLED, FEEDBACK_TYPES, FEEDBACK_TYPE_COPY, feedbackTypeSchema,
  feedbackStatusSchema, feedbackDiagnosticsSchema, scrubFeedbackPath,
  feedbackScreenshotMetadataSchema, validateFeedbackScreenshot, feedbackScreenshotValidationSchema,
  feedbackSubmissionSchema, feedbackSubmissionResultSchema, feedbackAdminListQuerySchema,
  feedbackAdminItemSchema, feedbackAdminListResultSchema, feedbackAdminStatusSchema,
  feedbackSessionResultSchema, feedbackScreenshotUploadRequestSchema, feedbackScreenshotUploadResultSchema,
  feedbackAdminStatusResultSchema, feedbackAdminScreenshotResultSchema,
} from "./feedback";

const requestId = "f8f790fe-3cb5-4e53-9b8a-35a2f1529490";
const diagnostics = { pathname: "/jobs", viewport: { width: 390, height: 664 }, online: false, releaseSha: null, errors: [] };
const submission = { clientRequestId: requestId, feedbackType: "bug_report", description: "The list stays empty", sendAsUser: false, diagnostics: null };
const item = {
  id: 12, publicRef: "FB-12", feedbackType: "bug_report", description: "The list stays empty",
  stepsToReproduce: null, contact: { kind: "anonymous" }, diagnostics: null, screenshot: null,
  status: "new", adminNote: null, reviewedAt: null,
  createdAt: "2026-12-05T10:00:00.000Z", updatedAt: "2026-12-05T10:00:00.000Z",
};
const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const jpeg = Uint8Array.of(255, 216, 255, 224);
function webp(marker = "VP8L", chunkSize = 5): Uint8Array {
  const bytes = new Uint8Array(20 + chunkSize + chunkSize % 2);
  bytes.set(new TextEncoder().encode("RIFF"));
  bytes.set(new TextEncoder().encode(`WEBP${marker}`), 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(16, chunkSize, true);
  return bytes;
}

describe("feedback contract and frozen copy", () => {
  it("ships on since FEEDBACK-release (false stays the rollback) and offers exactly the five owner-approved types", () => {
    expect(GIVE_FEEDBACK_ENABLED).toBe(true);
    expect(FEEDBACK_TYPES).toEqual(["bug_report", "feature_request", "auth_and_billing", "referral_or_company_issue", "general_feedback"]);
    for (const type of FEEDBACK_TYPES) expect(feedbackTypeSchema.parse(type)).toBe(type);
    for (const value of ["bug", "Bug Report", "", null]) expect(feedbackTypeSchema.safeParse(value).success).toBe(false);
    expect(Object.keys(FEEDBACK_TYPE_COPY)).toEqual(FEEDBACK_TYPES);
  });
  it("preserves every label, helper, bullet and placeholder from packet §2.2", () => {
    expect(FEEDBACK_TYPE_COPY).toEqual({
      bug_report: {
        label: "Bug Report", helper: "Please describe the issue in detail. The more actionable your feedback, the quicker our team can address your request. Some helpful information includes:",
        bullets: ["Steps to reproduce the issue", "Expected behavior", "Actual behavior", "Any error messages", "Any relevant information"],
        descriptionPlaceholder: "Describe the bug you encountered...", stepsPlaceholder: "Please list the steps to reproduce the issue",
      },
      feature_request: {
        label: "Feature Request", helper: "Please describe the feature you'd like to see. The more detailed the requirements, the easier it will be for our team to incorporate your ideas. Some helpful information includes:",
        bullets: ["What is missing in your workflow", "What you would like to see to address this gap in your workflow", "How this feature would help you and other users"],
        descriptionPlaceholder: "Describe the feature you would like to see...",
      },
      auth_and_billing: {
        label: "Auth and Billing", helper: "Please describe the sign-in, work-email verification, plan, or payment issue. Never include passwords, one-time codes, or full card numbers. Helpful details include:",
        bullets: ["Which email domain or sign-in method you used", "What happened vs. what you expected", "Any payment or request reference (for example Ref- or receipt id)"],
        descriptionPlaceholder: "Describe the sign-in or billing issue...",
      },
      referral_or_company_issue: {
        label: "Referral & Company Issue", helper: "Please describe the company, job listing, or referral flow issue so we can fix it:",
        bullets: ["Company name or job link", "What happened on the page", "What you expected to see"], descriptionPlaceholder: "Describe the referral or company issue...",
      },
      general_feedback: {
        label: "General Feedback", helper: "For any feedback that does not fit into the above categories.",
        bullets: [], descriptionPlaceholder: "Enter your feedback here...",
      },
    });
  });
  it("has a closed status vocabulary", () => {
    for (const status of ["new", "triaged", "planned", "resolved", "archived"]) expect(feedbackStatusSchema.safeParse(status).success).toBe(true);
    expect(feedbackStatusSchema.safeParse("deleted").success).toBe(false);
  });
});

describe("private, retryable submission", () => {
  it("trims plain text, keeps multilingual comparisons and counts Unicode code points", () => {
    expect(feedbackSubmissionSchema.parse({ ...submission, description: "  السعر < 5 و > 2\n日本語🙂  " }).description).toBe("السعر < 5 و > 2\n日本語🙂");
    expect(feedbackSubmissionSchema.safeParse({ ...submission, description: "🙂".repeat(4000) }).success).toBe(true);
    for (const description of ["", " \n ", "🙂".repeat(4001), "<script>alert(1)</script>", "<img src=x onerror=x>", "<!--hidden-->", "<svg/onload=x>", "<script", "bad\u0000text"]) {
      expect(feedbackSubmissionSchema.safeParse({ ...submission, description }).success, description.slice(0, 40)).toBe(false);
    }
  });
  it("accepts bug-only steps and refuses stale nonempty steps for all other types", () => {
    expect(feedbackSubmissionSchema.safeParse({ ...submission, stepsToReproduce: "🙂".repeat(4000) }).success).toBe(true);
    for (const stepsToReproduce of ["a".repeat(4001), "<b>click</b>"]) expect(feedbackSubmissionSchema.safeParse({ ...submission, stepsToReproduce }).success).toBe(false);
    for (const feedbackType of FEEDBACK_TYPES.filter(type => type !== "bug_report")) {
      expect(feedbackSubmissionSchema.safeParse({ ...submission, feedbackType, stepsToReproduce: "Click" }).success).toBe(false);
      expect(feedbackSubmissionSchema.parse({ ...submission, feedbackType, stepsToReproduce: "  " }).stepsToReproduce).toBe("");
    }
  });
  it("requires explicit identity/diagnostic choices and a UUID retry key", () => {
    const { sendAsUser: _identity, ...noIdentity } = submission;
    const { diagnostics: _diagnostics, ...noDiagnostics } = submission;
    const { clientRequestId: _request, ...noRequest } = submission;
    for (const value of [noIdentity, noDiagnostics, noRequest, { ...submission, sendAsUser: "false" }, { ...submission, clientRequestId: "12" }]) {
      expect(feedbackSubmissionSchema.safeParse(value).success).toBe(false);
    }
    expect(feedbackSubmissionSchema.parse({ ...submission, sendAsUser: true, contactEmail: null })).toMatchObject({ sendAsUser: true });
    expect(feedbackSubmissionSchema.safeParse({ ...submission, contactEmail: "visitor@example.test" }).success).toBe(true);
    for (const contactEmail of ["bad", "a".repeat(310) + "@example.test"]) expect(feedbackSubmissionSchema.safeParse({ ...submission, contactEmail }).success).toBe(false);
    expect(feedbackSubmissionSchema.safeParse({ ...submission, sendAsUser: true, contactEmail: "spoof@example.test" }).success).toBe(false);
  });
  it.each(["userId", "canonicalPersonId", "contactEmailVerified", "screenshotKey", "screenshotUrl", "base64", "unexpected"])("rejects client-owned %s", key => {
    expect(feedbackSubmissionSchema.safeParse({ ...submission, [key]: "untrusted" }).success).toBe(false);
  });
  it("accepts only opaque upload UUIDs and round-trips its sanitized wire form", () => {
    for (const screenshotUploadId of [null, requestId]) expect(feedbackSubmissionSchema.safeParse({ ...submission, screenshotUploadId }).success).toBe(true);
    for (const screenshotUploadId of ["feedback-screenshots/photo.png", "https://example.test/x", "data:image/png;base64,eA=="]) expect(feedbackSubmissionSchema.safeParse({ ...submission, screenshotUploadId }).success).toBe(false);
    const parsed = feedbackSubmissionSchema.parse({ ...submission, diagnostics: { ...diagnostics, pathname: "/fast/secret?code=123#email" } });
    expect(parsed.diagnostics?.pathname).toBe("/fast/:redacted");
    expect(feedbackSubmissionSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });
  it("acknowledges only a confirmed reference, never raw identity or object storage", () => {
    expect(feedbackSubmissionResultSchema.parse({ ok: true, publicRef: "FB-123" })).toEqual({ ok: true, publicRef: "FB-123" });
    for (const value of [{ ok: false, publicRef: "FB-1" }, { ok: true, publicRef: "FB-0" }, { ok: true, publicRef: "FB-x" }, { ok: true, publicRef: "FB-1", userId: 1 }, { ok: true, publicRef: "FB-1", screenshotKey: "private" }]) {
      expect(feedbackSubmissionResultSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe("fail-closed diagnostic paths", () => {
  it.each([
    ["/", "/"], ["/jobs?email=person@example.test#code", "/jobs"], ["/company/claim#token", "/company/claim"], ["/sign-in#email=secret", "/sign-in"],
    ["/email-review/secret", "/email-review/:redacted"], ["/fast/secret", "/fast/:redacted"], ["/share-card/secret", "/share-card/:redacted"],
    ["/r/secret", "/r/:redacted"], ["/p/person", "/p/:redacted"], ["/refer/company/alias", "/refer/:redacted/:redacted"],
    ["/conversation/123", "/conversation/:redacted"], ["/thread/123", "/thread/:redacted"], ["/request-share/secret", "/request-share/:redacted"],
    ["/explore/company", "/explore/:redacted"], ["/company/dashboard/company", "/company/dashboard/:redacted"],
    ["/admin/users/123/support", "/admin/users/:redacted/support"], ["/admin/approvals/kind/123", "/admin/approvals/:redacted/:redacted"],
    ["/reset-password", "/reset-password"], ["/reset-password/secret/nested", "/reset-password/:redacted"], ["/support/", "/support"],
  ])("scrubs %s to its known route template", (input, expected) => {
    expect(scrubFeedbackPath(input)).toBe(expected);
    expect(scrubFeedbackPath(scrubFeedbackPath(input))).toBe(expected);
  });
  it.each([
    "", "secret", "https://skipwait.me/support", "//evil.test/support", "/\\evil.test/support", "/support\u0000", "/support\n",
    "/support/../jobs", "/./support", "/fast/%2fsecret", "/fast/%252fsecret", "/%73upport", "/support%3fsecret", "/support%253fsecret",
    "/%2e%2e/support", "/%252e%252e/support", "/support//", "/fast/secret/extra", "/not-a-route/person@example.test", "/api/private/secret",
  ])("never copies unknown or ambiguous segments from %s", input => {
    expect(scrubFeedbackPath(input)).toBe("/:redacted");
    expect(scrubFeedbackPath(scrubFeedbackPath(input))).toBe("/:redacted");
  });
});

describe("strict, consented diagnostics", () => {
  it("accepts offline/hidden viewports, hex releases and closed errors, scrubbing at the boundary", () => {
    const value = { ...diagnostics, pathname: "/thread/secret?token=private", viewport: { width: 0, height: 0 }, releaseSha: "a".repeat(40), errors: ["TypeError", "AbortError"] };
    expect(feedbackDiagnosticsSchema.parse(value)).toEqual({ ...value, pathname: "/thread/:redacted" });
    for (const error of ["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "NetworkError", "AbortError", "ChunkLoadError", "TimeoutError"]) {
      expect(feedbackDiagnosticsSchema.safeParse({ ...diagnostics, errors: [error] }).success).toBe(true);
    }
  });
  it.each(["cookies", "headers", "ip", "email", "userAgent", "storage", "requestBody"])("refuses %s instead of silently stripping it", key => {
    expect(feedbackDiagnosticsSchema.safeParse({ ...diagnostics, [key]: "private" }).success).toBe(false);
  });
  it("rejects nested extras, invalid dimensions/releases and arbitrary error strings", () => {
    const invalid = [
      { ...diagnostics, viewport: { width: 390, height: 664, email: "private" } },
      ...[-1, 0.5, 32769, Infinity].map(width => ({ ...diagnostics, viewport: { width, height: 664 } })),
      ...["abc123", "g".repeat(7), "a".repeat(41)].map(releaseSha => ({ ...diagnostics, releaseSha })),
      ...["person@example.test", "https://private.test/token", "Error: token=secret"].map(error => ({ ...diagnostics, errors: [error] })),
      { ...diagnostics, errors: Array(6).fill("Error") }, { ...diagnostics, online: "false" },
    ];
    for (const value of invalid) expect(feedbackDiagnosticsSchema.safeParse(value).success).toBe(false);
  });
  it("enforces the 2 KiB UTF-8 admission limit, not JS string length or post-redaction size", () => {
    const prefix = { ...diagnostics, pathname: "/" };
    const available = 2048 - new TextEncoder().encode(JSON.stringify(prefix)).length;
    expect(feedbackDiagnosticsSchema.safeParse({ ...prefix, pathname: "/" + "x".repeat(available) }).success).toBe(true);
    expect(feedbackDiagnosticsSchema.safeParse({ ...prefix, pathname: "/" + "x".repeat(available + 1) }).success).toBe(false);
    expect(feedbackDiagnosticsSchema.safeParse({ ...prefix, pathname: "/" + "界".repeat(700) }).success).toBe(false);
  });
});

describe("bounded screenshot signatures, not image decoding", () => {
  it.each<[Uint8Array, string]>([[png, "image/png"], [jpeg, "image/jpeg"], [webp(), "image/webp"], [webp("VP8 ", 10), "image/webp"], [webp("VP8X", 10), "image/webp"]])("recognizes declared %s bytes", (bytes, mimeType) => {
    const result = validateFeedbackScreenshot(bytes, mimeType);
    expect(result).toEqual({ ok: true, metadata: { mimeType, byteSize: bytes.length } });
    expect(feedbackScreenshotValidationSchema.parse(JSON.parse(JSON.stringify(result)))).toEqual(result);
  });
  it("respects typed-array offsets rather than reading another view's header", () => {
    const image = webp();
    const backing = new Uint8Array(image.length + 8); backing.set(image, 4);
    expect(validateFeedbackScreenshot(backing.subarray(4, image.length + 4), "image/webp").ok).toBe(true);
    expect(validateFeedbackScreenshot(backing, "image/webp")).toEqual({ ok: false, reason: "invalid_magic" });
  });
  it("enforces exact byte limits and disallows a filename, storage key or URL", () => {
    expect(feedbackScreenshotMetadataSchema.safeParse({ mimeType: "image/png", byteSize: 5242880 }).success).toBe(true);
    for (const byteSize of [0, -1, 1.5, 5242881]) expect(feedbackScreenshotMetadataSchema.safeParse({ mimeType: "image/png", byteSize }).success).toBe(false);
    for (const key of ["filename", "path", "url", "screenshotKey"]) expect(feedbackScreenshotMetadataSchema.safeParse({ mimeType: "image/png", byteSize: 8, [key]: "private" }).success).toBe(false);
    const largest = new Uint8Array(5242880); largest.set(png);
    expect(validateFeedbackScreenshot(largest, "image/png").ok).toBe(true);
    expect(validateFeedbackScreenshot(new Uint8Array(5242881), "image/png")).toEqual({ ok: false, reason: "too_large" });
    expect(validateFeedbackScreenshot(new Uint8Array(), "image/png")).toEqual({ ok: false, reason: "empty" });
  });
  it("rejects MIME lies, truncated signatures and corrupt/unsupported WebP containers", () => {
    for (const mimeType of ["image/jpeg", "text/plain", "IMAGE/PNG"]) expect(validateFeedbackScreenshot(png, mimeType)).toEqual({ ok: false, reason: "mime_mismatch" });
    const corruptLength = webp(); corruptLength[4] = 0;
    const corruptChunk = webp(); corruptChunk[16] = 255;
    for (const bytes of [png.slice(0, 7), jpeg.slice(0, 2), Uint8Array.of(71, 73, 70), webp("JUNK"), webp("VP8L", 4), corruptLength, corruptChunk]) {
      expect(validateFeedbackScreenshot(bytes, "image/webp")).toEqual({ ok: false, reason: "invalid_magic" });
    }
    expect(feedbackScreenshotValidationSchema.safeParse({ ok: false, reason: "provider failed: secret" }).success).toBe(false);
    expect(feedbackScreenshotValidationSchema.safeParse({ ok: true, metadata: { mimeType: "image/png", byteSize: 8 }, key: "private" }).success).toBe(false);
  });
});

describe("private administrator wire contracts", () => {
  it("bounds parsed query numbers, defaults to 50 and refuses sorting/SQL bags", () => {
    expect(feedbackAdminListQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(feedbackAdminListQuerySchema.parse({ limit: "100", cursor: "12", status: "new", feedbackType: "bug_report" })).toEqual({ limit: 100, cursor: 12, status: "new", feedbackType: "bug_report" });
    for (const value of [{ limit: 101 }, { limit: 0 }, { limit: true }, { limit: "1e2" }, { cursor: -1 }, { cursor: "12 OR 1=1" }, { cursor: 2147483648 }, { sort: "createdAt DESC" }, { status: "all" }, { feedbackType: "other" }]) {
      expect(feedbackAdminListQuerySchema.safeParse(value).success).toBe(false);
    }
  });
  it("round-trips anonymous and explicitly labelled contact badges without identity claims", () => {
    for (const contact of [{ kind: "anonymous" }, { kind: "verified_account", email: "member@example.test" }, { kind: "unverified_visitor", email: "visitor@example.test" }]) {
      const parsed = feedbackAdminItemSchema.parse({ ...item, contact });
      expect(feedbackAdminItemSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    }
    for (const contact of [{ kind: "anonymous", email: "private@example.test" }, { kind: "verified_account" }, { kind: "visitor", email: "visitor@example.test" }]) expect(feedbackAdminItemSchema.safeParse({ ...item, contact }).success).toBe(false);
  });
  it("rejects malformed dates, plain-text violations, nested extras and storage disclosures", () => {
    for (const value of [
      { ...item, createdAt: "2026-02-30T10:00:00.000Z" }, { ...item, updatedAt: "2026-12-05" }, { ...item, updatedAt: "2026-12-04T10:00:00.000Z" },
      { ...item, adminNote: "<script>x</script>" }, { ...item, adminNote: "a".repeat(1001) }, { ...item, screenshotKey: "private" },
      { ...item, screenshot: { mimeType: "image/png", byteSize: 8, url: "https://private.test" } }, { ...item, feedbackType: "general_feedback", stepsToReproduce: "stale" },
    ]) expect(feedbackAdminItemSchema.safeParse(value).success).toBe(false);
  });
  it("has bounded, descending-id list pages and an honest nullable continuation", () => {
    expect(feedbackAdminListResultSchema.parse({ items: [], nextCursor: null })).toEqual({ items: [], nextCursor: null });
    expect(feedbackAdminListResultSchema.safeParse({ items: [item], nextCursor: 12 }).success).toBe(true);
    for (const value of [{ items: [], nextCursor: 12 }, { items: [item], nextCursor: 11 }, { items: [item, item], nextCursor: null }, { items: Array(101).fill(item), nextCursor: null }, { items: [], nextCursor: null, query: "secret" }]) expect(feedbackAdminListResultSchema.safeParse(value).success).toBe(false);
  });
  it("requires a bounded status write with a retry key, never reviewer identity", () => {
    expect(feedbackAdminStatusSchema.parse({ clientRequestId: requestId, status: "triaged", adminNote: "  Investigating  " }).adminNote).toBe("Investigating");
    for (const value of [{ status: "triaged" }, { clientRequestId: requestId, status: "deleted" }, { clientRequestId: requestId, status: "new", reviewedByUserId: 1 }, { clientRequestId: requestId, status: "planned", adminNote: "x".repeat(1001) }]) expect(feedbackAdminStatusSchema.safeParse(value).success).toBe(false);
  });
});

describe("feedback transport wire contracts", () => {
  it("acknowledges bootstrap without exposing a nonce or any session/identity data", () => {
    expect(feedbackSessionResultSchema.parse({ ok: true })).toEqual({ ok: true });
    for (const value of [{}, { ok: false }, { ok: "true" }, { ok: true, nonce: requestId }, { ok: true, cookie: "private" }, { ok: true, userId: 1 }]) {
      expect(feedbackSessionResultSchema.safeParse(value).success).toBe(false);
    }
  });
  it("requires only a normalized request UUID and explicit identity choice for binary uploads", () => {
    for (const sendAsUser of [true, false]) expect(feedbackScreenshotUploadRequestSchema.parse({ clientRequestId: requestId.toUpperCase(), sendAsUser })).toEqual({ clientRequestId: requestId, sendAsUser });
    for (const value of [{}, { clientRequestId: requestId }, { sendAsUser: false }, { clientRequestId: "bad", sendAsUser: false }, { clientRequestId: requestId, sendAsUser: "false" }]) {
      expect(feedbackScreenshotUploadRequestSchema.safeParse(value).success).toBe(false);
    }
    for (const key of ["key", "screenshotKey", "filename", "url", "userId", "canonicalPersonId", "contactEmailVerified", "base64", "mimeType", "byteSize"]) {
      expect(feedbackScreenshotUploadRequestSchema.safeParse({ clientRequestId: requestId, sendAsUser: false, [key]: "untrusted" }).success).toBe(false);
    }
  });
  it("returns only an opaque upload UUID", () => {
    expect(feedbackScreenshotUploadResultSchema.parse({ uploadId: requestId })).toEqual({ uploadId: requestId });
    for (const value of [{}, { uploadId: "private/object.png" }, { uploadId: requestId, ok: true }, { uploadId: requestId, key: "private" }, { uploadId: requestId, url: "https://private.test" }]) {
      expect(feedbackScreenshotUploadResultSchema.safeParse(value).success).toBe(false);
    }
  });
  it("returns the immutable status receipt projection with a required time and nullable note", () => {
    const result = { ok: true, status: "triaged", adminNote: null, reviewedAt: "2026-12-07T12:00:00.000Z" };
    expect(feedbackAdminStatusResultSchema.parse(result)).toEqual(result);
    expect(feedbackAdminStatusResultSchema.parse({ ...result, adminNote: "  調査🙂  " }).adminNote).toBe("調査🙂");
    const { adminNote: _note, ...withoutNote } = result;
    for (const value of [withoutNote, { ...result, ok: false }, { ...result, status: "deleted" }, { ...result, reviewedAt: null }, { ...result, reviewedAt: "2026-02-30T12:00:00.000Z" }, { ...result, reviewedAt: "2026-12-07" }, { ...result, adminNote: "🙂".repeat(1001) }, { ...result, adminNote: "<script>bad</script>" }, { ...result, reviewedByUserId: 1 }, { ...result, feedbackId: 1 }]) {
      expect(feedbackAdminStatusResultSchema.safeParse(value).success).toBe(false);
    }
  });
  it("accepts a private signed HTTPS URL but rejects credentials, fragments and extra fields", () => {
    const url = "https://private.example.test/object.png?X-Amz-Signature=abcdef&X-Amz-Expires=60&response-content-disposition=inline%3B%20filename%3Dimage.png";
    expect(feedbackAdminScreenshotResultSchema.parse({ url })).toEqual({ url });
    for (const value of ["http://private.example.test/image", "//private.example.test/image", "data:image/png;base64,eA==", "https://user:password@private.example.test/image", "https://user@private.example.test/image", "https://@private.example.test/image", `${url}#fragment`, `${url}#`, "https://private.example.test/\nimage", "https://private.example.test/\u0000image", "https://private.example.test/\u007fimage", "https:\\private.example.test/image", "https://", "not-a-url"]) {
      expect(feedbackAdminScreenshotResultSchema.safeParse({ url: value }).success, value).toBe(false);
    }
    for (const value of [{}, { url, key: "private" }, { url, reviewedByUserId: 1 }]) expect(feedbackAdminScreenshotResultSchema.safeParse(value).success).toBe(false);
  });
});
