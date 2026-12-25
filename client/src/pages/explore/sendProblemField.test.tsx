// @vitest-environment jsdom
// ASK-send-tap-goes-somewhere (#5415): Send stays enabled while the form is incomplete, so a tap has to go
// somewhere. These pin the two halves - which field a given problem points at, and that revealing it actually
// scrolls and focuses a control - without needing the whole composer rendered.
import { afterEach, describe, expect, it, vi } from "vitest";
import { revealSendProblemField, sendProblemFieldFor } from "./sendProblemField";

const clean = { linkOk: true, resumeMissing: false, rulesIncomplete: false, reasonsTooLong: false, reasonsTooShort: false, contactError: null };

describe("sendProblemFieldFor", () => {
  it("points at the first thing missing, in the order the form is read", () => {
    expect(sendProblemFieldFor({ ...clean, linkOk: false, resumeMissing: true })).toBe("link");
    expect(sendProblemFieldFor({ ...clean, resumeMissing: true, reasonsTooShort: true })).toBe("resume");
    expect(sendProblemFieldFor({ ...clean, rulesIncomplete: true, contactError: "Add a phone number." })).toBe("reasons");
    expect(sendProblemFieldFor({ ...clean, reasonsTooLong: true })).toBe("reasons");
    expect(sendProblemFieldFor({ ...clean, reasonsTooShort: true })).toBe("reasons");
  });

  it("reaches the contact details, which the old three-value version never did", () => {
    expect(sendProblemFieldFor({ ...clean, contactError: "That email looks incomplete." })).toBe("contact");
  });

  it("points nowhere when nothing is missing", () => {
    expect(sendProblemFieldFor(clean)).toBeNull();
  });
});

describe("revealSendProblemField", () => {
  const scrolled: Element[] = [];
  const mount = (field: string, control: string) => {
    document.body.innerHTML = `<div data-ask-send-field="${field}"><label>Field</label>${control}</div>`;
    const host = document.querySelector(`[data-ask-send-field="${field}"]`) as HTMLElement;
    host.scrollIntoView = vi.fn(() => scrolled.push(host));
    return host;
  };

  afterEach(() => { scrolled.length = 0; document.body.innerHTML = ""; vi.restoreAllMocks(); });

  it("scrolls the field into view and focuses its first real control", () => {
    const host = mount("reasons", "<textarea aria-label=\"Why me\"></textarea>");
    expect(revealSendProblemField("reasons")).toBe(true);
    expect(host.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
  });

  it("skips the hidden file input the resume field carries and focuses the visible control", () => {
    mount("resume", "<input class=\"sr-only\" type=\"file\" /><button type=\"button\">Add your resume</button>");
    expect(revealSendProblemField("resume")).toBe(true);
    expect(document.activeElement?.tagName).toBe("BUTTON");
  });

  it("does nothing, and says so, when the field is not on this surface", () => {
    document.body.innerHTML = "<div>no fields here</div>";
    expect(revealSendProblemField("contact")).toBe(false);
    expect(scrolled).toHaveLength(0);
  });

  it("does nothing for a tap that has no missing field", () => {
    expect(revealSendProblemField(null)).toBe(false);
  });
});
