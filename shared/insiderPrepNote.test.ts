import { describe, expect, it } from "vitest";
import {
  INSIDER_PREP_NOTE_ENABLED,
  insiderPrepNoteParamsSchema, insiderPrepNoteReadSchema, insiderPrepNoteRequestSchema,
  insiderPrepNoteSendSchema, renderInsiderPrepNote,
} from "./insiderPrepNote";

const input = {
  firstScreenFocus: "  Explain your approach to a public system-design problem.  ",
  highlight: "Discuss the reliability work you described in your request.",
  publicResourceUrl: "https://engineering.example.com/interviews",
  confidentialityConfirmed: true,
};

describe("insider prep note contract", () => {
  it("keeps multilingual facts as plain text and permits no public-resource link", () => {
    expect(insiderPrepNoteRequestSchema.parse({ ...input, firstScreenFocus: "आपका अनुभव · 你的经验" }).firstScreenFocus).toBe("आपका अनुभव · 你的经验");
    const withoutLink = { firstScreenFocus: input.firstScreenFocus, highlight: input.highlight, confidentialityConfirmed: true };
    expect(insiderPrepNoteRequestSchema.parse(withoutLink).publicResourceUrl).toBeNull();
    expect(insiderPrepNoteRequestSchema.parse({ ...input, publicResourceUrl: null }).publicResourceUrl).toBeNull();
  });
  it.each([
    { ...input, firstScreenFocus: " " }, { ...input, highlight: "x".repeat(601) },
    { ...input, confidentialityConfirmed: false }, { ...input, confidentialityConfirmed: undefined },
    { ...input, recipientId: 42 }, { ...input, referralStatus: "approved" },
    { ...input, highlight: "<script>alert(1)</script>" }, { ...input, highlight: "private\u0000text" },
  ])("refuses empty, oversized, unconfirmed or caller-selected authority", value => {
    expect(insiderPrepNoteRequestSchema.safeParse(value).success).toBe(false);
  });
  it.each([
    "http://public.example.com/guide", "javascript:alert(1)", "https://user:password@example.com/guide",
    "https://localhost/guide", "https://wiki.local/guide", "https://wiki.internal/guide",
    "https://127.0.0.1/guide", "https://[::1]/guide", "not a URL", "https://example.com/" + "x".repeat(600),
  ])("refuses non-public-link shapes: %s", publicResourceUrl => {
    expect(insiderPrepNoteRequestSchema.safeParse({ ...input, publicResourceUrl }).success).toBe(false);
  });
  it("delivers readable conversation text, not hidden JSON or a promise of interview questions", () => {
    const note = insiderPrepNoteRequestSchema.parse(input);
    expect(renderInsiderPrepNote(note)).toBe([
      "Interview prep from your referrer",
      "What our first screen focuses on:\nExplain your approach to a public system-design problem.",
      "One thing to highlight from your background:\nDiscuss the reliability work you described in your request.",
      "Public prep resource:\nhttps://engineering.example.com/interviews",
      "General guidance only. Interview questions and outcomes are not guaranteed.",
    ].join("\n\n"));
    expect(renderInsiderPrepNote({ ...note, publicResourceUrl: null })).not.toContain("Public prep resource:");
    expect(renderInsiderPrepNote({ ...note, firstScreenFocus: "x".repeat(600), highlight: "x".repeat(600) }).length).toBeLessThan(3_000);
  });
  it("has canonical bounded request ids and private message-only results", () => {
    expect(insiderPrepNoteParamsSchema.parse({ requestId: "42" })).toEqual({ requestId: 42 });
    for (const requestId of ["0", "-1", "01", "1e2", "1.5", "2147483648"]) {
      expect(insiderPrepNoteParamsSchema.safeParse({ requestId }).success).toBe(false);
    }
    expect(insiderPrepNoteReadSchema.parse({ note: null })).toEqual({ note: null });
    const note = { messageId: 5, body: "Private guidance" };
    expect(insiderPrepNoteSendSchema.parse({ note, replayed: true })).toEqual({ note, replayed: true });
    expect(insiderPrepNoteSendSchema.safeParse({ note: { ...note, seekerId: 7 }, replayed: false }).success).toBe(false);
  });

  it("ships INSIDER_PREP_NOTE_ENABLED on after release (rollback: false)", () => {
    expect(INSIDER_PREP_NOTE_ENABLED).toBe(true);
  });
});
