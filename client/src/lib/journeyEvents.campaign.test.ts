// @vitest-environment jsdom
// ANALYTICS-signup-attribution-campaign-memory (D-1535): the landing campaign
// labels are remembered without analytics consent and survive navigation.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { journeyDimensions, rememberJourneyCampaign } from "./journeyEvents";

const stored = () => JSON.parse(sessionStorage.getItem("skipwait:journey-campaign") ?? "null");

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("rememberJourneyCampaign", () => {
  it("stores the landing URL's closed labels and keeps them through navigation", () => {
    expect(rememberJourneyCampaign("?utm_campaign=launch&utm_source=linkedin")).toEqual({ experiment: "launch", channel: "linkedin" });
    expect(stored()).toEqual({ experiment: "launch", channel: "linkedin" });
    window.history.replaceState(null, "", "/explore?q=stripe");
    expect(journeyDimensions()).toMatchObject({ experiment: "launch", channel: "linkedin" });
  });

  it("keeps the remembered labels on a bare search, and a later URL naming another experiment replaces them", () => {
    rememberJourneyCampaign("?utm_campaign=launch&utm_source=linkedin");
    expect(rememberJourneyCampaign("?q=stripe")).toEqual({ experiment: "launch", channel: "linkedin" });
    expect(rememberJourneyCampaign("?utm_campaign=referral-guide&utm_source=organic")).toEqual({ experiment: "referral-guide", channel: "organic" });
    expect(stored()).toEqual({ experiment: "referral-guide", channel: "organic" });
  });

  it("defaults to the current search and yields none/none on an empty store with a bare search", () => {
    window.history.replaceState(null, "", "/?utm_campaign=launch&utm_source=linkedin");
    expect(rememberJourneyCampaign()).toEqual({ experiment: "launch", channel: "linkedin" });
    sessionStorage.clear();
    expect(rememberJourneyCampaign("")).toEqual({ experiment: "none", channel: "none" });
  });

  it("is safe with no window and returns none/none without throwing", () => {
    vi.stubGlobal("window", undefined);
    expect(rememberJourneyCampaign("?utm_campaign=launch&utm_source=linkedin")).toEqual({ experiment: "none", channel: "none" });
  });
});
