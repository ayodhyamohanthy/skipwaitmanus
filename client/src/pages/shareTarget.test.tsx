// @vitest-environment jsdom
// MOBILE-device-native (D-435 (3)): a job link shared to SkipWait from another
// Android app opens the request composer prefilled; anything else gets an
// honest next step. Switch off, /share-target is the ordinary not-found page.
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ASK_PREFILL_KEY, readAskPrefill } from "@/lib/askPrefill";
import { setDeviceNativeForTests } from "@/lib/deviceNative";
import ShareTarget from "./ShareTarget";

function renderAt(search: string) {
  const location = memoryLocation({ path: `/share-target${search}`, record: true });
  render(<Router hook={location.hook} searchHook={location.searchHook}><ShareTarget /></Router>);
  return location;
}

beforeEach(() => { window.sessionStorage.clear(); });
afterEach(() => { cleanup(); setDeviceNativeForTests(null); window.sessionStorage.clear(); });

describe("/share-target", () => {
  it("switch off: the not-found page, and nothing is saved", async () => {
    setDeviceNativeForTests(false);
    renderAt("?url=https%3A%2F%2Fjobs.lever.co%2Fnotion%2F123");
    expect(await screen.findByRole("heading", { name: "This page isn't here." })).toBeTruthy();
    expect(window.sessionStorage.getItem(ASK_PREFILL_KEY)).toBeNull();
  });

  it("switch on: a shared job link prefills the composer and replaces /share-target with /ask", async () => {
    setDeviceNativeForTests(true);
    const location = renderAt(`?title=${encodeURIComponent("Senior Engineer")}&text=${encodeURIComponent("Look at this job https://www.linkedin.com/jobs/view/3971835 via LinkedIn")}`);
    await waitFor(() => expect(location.history?.at(-1)).toBe("/ask"));
    expect(readAskPrefill()).toMatchObject({ companySlug: null, targetRoleUrl: "https://www.linkedin.com/jobs/view/3971835", note: "" });
  });

  it("switch on: no link in the share gives two honest ways forward and saves nothing", async () => {
    setDeviceNativeForTests(true);
    renderAt(`?text=${encodeURIComponent("great company")}`);
    expect(await screen.findByRole("heading", { name: "That share didn't include a job link." })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Paste a job link" }).getAttribute("href")).toBe("/ask");
    expect(screen.getByRole("link", { name: "Find a company" }).getAttribute("href")).toBe("/explore");
    expect(window.sessionStorage.getItem(ASK_PREFILL_KEY)).toBeNull();
  });

  it("switch on: a non-web link is refused like no link", async () => {
    setDeviceNativeForTests(true);
    renderAt(`?url=${encodeURIComponent("javascript:alert(1)")}`);
    expect(await screen.findByRole("heading", { name: "That share didn't include a job link." })).toBeTruthy();
  });
});
