import { describe, expect, it } from "vitest";
import { guideFor, guideInlinePlainText, guideInlineSegments } from "./guides";

const gettingStarted = guideFor("/for-employees")?.sections.find(section => section.heading === "Getting started")?.paragraphs[0] ?? "";

describe("for-employees guide getting started", () => {
  it("links the referrer door where the getting-started sentence names it", () => {
    const links = guideInlineSegments(gettingStarted).filter(segment => segment.kind === "link");
    expect(links).toContainEqual({ kind: "link", text: "Join as a referrer", href: "/refer" });
  });

  it("does not point at a site-footer link the guide footer does not carry", () => {
    expect(gettingStarted).not.toMatch(/site footer/i);
  });

  it("keeps the readable sentence when the inline link is flattened for plain text", () => {
    expect(guideInlinePlainText(gettingStarted)).toBe("Use Join as a referrer and verify your work email with the one-time code.");
  });
});
