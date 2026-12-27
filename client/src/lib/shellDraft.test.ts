// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { clearShellDraft, readAskShellDraft, readExploreShellDraft, writeAskShellDraft, writeExploreShellDraft } from "./shellDraft";

beforeEach(() => sessionStorage.clear());

describe("shell draft", () => {
  it("round-trips an ask draft and an explore draft", () => {
    writeAskShellDraft({ url: "https://acme.test/jobs/1", reasons: ["a", "b", "c"] });
    writeExploreShellDraft({ query: "backend" });
    expect(readAskShellDraft()).toEqual({ url: "https://acme.test/jobs/1", reasons: ["a", "b", "c"] });
    expect(readExploreShellDraft()).toEqual({ query: "backend" });
  });

  it("treats an empty draft as no draft, so a blank field never looks restored", () => {
    writeAskShellDraft({ url: "   ", reasons: ["", "", ""] });
    writeExploreShellDraft({ query: "  " });
    expect(readAskShellDraft()).toBeNull();
    expect(readExploreShellDraft()).toBeNull();
  });

  it("ignores junk instead of throwing, because browser storage is untrusted", () => {
    sessionStorage.setItem("skipwait-shell-draft:ask", "{not json");
    sessionStorage.setItem("skipwait-shell-draft:explore", JSON.stringify({ query: 42 }));
    expect(readAskShellDraft()).toBeNull();
    expect(readExploreShellDraft()).toBeNull();
  });

  it("bounds what it keeps", () => {
    writeExploreShellDraft({ query: "x".repeat(5000) });
    expect(readExploreShellDraft()?.query.length).toBe(2048);
  });

  it("clears", () => {
    writeExploreShellDraft({ query: "backend" });
    clearShellDraft("explore");
    expect(readExploreShellDraft()).toBeNull();
  });
});
