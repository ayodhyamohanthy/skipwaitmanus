// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { popupCopy, localeFor } from "../extension/popupCopy";
import {
  extensionHandoffUrl,
  mountPopup,
  previewLabel,
  readableJobUrl,
  type ActiveTabInfo,
  type PopupEnvironment,
} from "../extension/popup";

const HTML = readFileSync(join(import.meta.dirname, "..", "extension", "popup.html"), "utf8");

function resetDocument() {
  document.documentElement.innerHTML = HTML.replace(/<!doctype html>/i, "").replace(/<head>[\s\S]*?<\/head>/i, "").replace(/<\/?html[^>]*>/gi, "").trim();
  document.documentElement.lang = "en";
  // Re-parse the body so the markup matches what the popup document provides.
  document.body.innerHTML = HTML.match(/<body>([\s\S]*?)<\/body>/i)?.[1] ?? "";
}

function environment(overrides: Partial<PopupEnvironment> = {}): PopupEnvironment & { created: string[] } {
  const created: string[] = [];
  return {
    created,
    language: () => "en",
    queryActiveTab: async () => ({ url: "https://boards.greenhouse.io/stripe/jobs/42" }),
    createTab: async url => { created.push(url); },
    ...overrides,
  };
}

beforeEach(() => {
  resetDocument();
});

describe("job URL admission for the popup", () => {
  it("keeps a public HTTPS posting, stripping credentials and fragments", () => {
    expect(readableJobUrl("https://person:secret@careers.wipro.com/jobs/42?team=design#apply"))
      .toBe("https://careers.wipro.com/jobs/42?team=design");
  });

  it.each([
    undefined,
    "",
    "chrome://extensions",
    "edge://settings",
    "about:blank",
    "file:///Users/me/job.html",
    "http://careers.wipro.com/jobs/42",
    "https://localhost/jobs/42",
    "https://127.0.0.1/jobs/42",
    "https://skipwait.me/ask",
    "https://www.skipwait.me/start",
    "https://skipwait.tech/jobs",
    "https://www.skipwait.tech/jobs",
    "javascript:alert(1)",
  ])("treats a non-web or SkipWait tab as no job: %s", url => {
    expect(readableJobUrl(url)).toBeNull();
  });

  it("builds the documented /start handoff with an encoded URL and src=ext", () => {
    const job = "https://jobs.lever.co/stripe/42?team=design";
    expect(extensionHandoffUrl(job)).toBe(`https://skipwait.me/start?jobUrl=${encodeURIComponent(job)}&src=ext`);
  });

  it("shows host and path only in the preview, never the query or fragment", () => {
    expect(previewLabel("https://careers.wipro.com/jobs/42?token=private#apply")).toBe("careers.wipro.com/jobs/42");
  });

  it("canonicalizes LinkedIn like the receiver without keeping tracking parameters", () => {
    expect(readableJobUrl("https://www.linkedin.com/jobs/view/Product-Designer-4446365088/?trackingId=private#apply"))
      .toBe("https://linkedin.com/jobs/view/4446365088");
  });
});

describe("popup controller states", () => {
  it("shows the sanitized link and one primary action when the tab is a job posting", async () => {
    const env = environment({
      queryActiveTab: async () => ({ url: "https://person:secret@boards.greenhouse.io/stripe/jobs/42?utm_source=x#apply" }),
    });
    const controller = mountPopup(document, env);
    await controller.ready;

    expect(document.getElementById("app")?.dataset.state).toBe("ready");
    expect(document.getElementById("job")?.hidden).toBe(false);
    expect(document.getElementById("job-url")?.textContent).toBe("boards.greenhouse.io/stripe/jobs/42");
    expect(document.getElementById("job-url")?.textContent).not.toContain("secret");
    expect(document.getElementById("job-url")?.textContent).not.toContain("utm_source");
    expect(document.getElementById("primary")?.hidden).toBe(false);
    expect(document.getElementById("primary-label")?.textContent).toBe("Request a referral on SkipWait");
    expect(document.getElementById("privacy")?.textContent)
      .toBe("Reads only this tab's URL when you click. Nothing is stored or tracked.");
    expect(document.getElementById("fallback")?.hidden).toBe(true);
    expect(document.getElementById("status")?.textContent).toBe("This posting is ready for SkipWait.");
  });

  it("opens SkipWait /start in a new tab through the browser API with the exact URL", async () => {
    const env = environment();
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("primary")?.hidden).toBe(false));
    (document.getElementById("primary") as HTMLButtonElement).click();

    await vi.waitFor(() => expect(env.created).toHaveLength(1));
    expect(env.created[0]).toBe(
      `https://skipwait.me/start?jobUrl=${encodeURIComponent("https://boards.greenhouse.io/stripe/jobs/42")}&src=ext`,
    );
    await vi.waitFor(() => expect(document.getElementById("status")?.textContent).toBe("SkipWait opened in a new tab."));
    expect((document.getElementById("primary") as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not open a duplicate tab on double click", async () => {
    const env = environment({ createTab: async url => { env.created.push(url); await Promise.resolve(); } });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("primary")?.hidden).toBe(false));
    const button = document.getElementById("primary") as HTMLButtonElement;
    button.click();
    button.click();
    await vi.waitFor(() => expect(env.created).toHaveLength(1));
    // Give a late second event a chance to run before asserting it did not.
    await Promise.resolve();
    expect(env.created).toHaveLength(1);
  });

  it("explains the fallback and links to company search on a non-web tab", async () => {
    const env = environment({ queryActiveTab: async () => ({ url: "chrome://extensions" }) });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("fallback"));

    expect(document.getElementById("fallback")?.hidden).toBe(false);
    expect(document.getElementById("fallback-text")?.textContent)
      .toBe("Open any job posting on a company careers site or job board, then click Refer me.");
    const search = document.getElementById("search") as HTMLAnchorElement;
    expect(search.hidden).toBe(false);
    expect(search.textContent).toBe("Search companies on SkipWait");
    expect(search.href).toBe("https://skipwait.me/explore");
    expect(search.rel).toContain("noopener");
    expect(document.getElementById("primary")?.hidden).toBe(true);
    expect(document.getElementById("job")?.hidden).toBe(true);
  });

  it("explains a read failure and recovers on Try again", async () => {
    let attempts = 0;
    const env = environment({
      queryActiveTab: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("tabs unavailable");
        return { url: "https://jobs.ashbyhq.com/stripe/42" };
      },
    });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("error"));

    expect(document.getElementById("error")?.hidden).toBe(false);
    expect(document.getElementById("error-text")?.textContent).toBe("Couldn't read this tab. Close and reopen Refer me, or try again.");
    expect((document.getElementById("retry") as HTMLButtonElement).textContent).toBe("Try again");
    expect(document.activeElement?.id).toBe("retry");

    (document.getElementById("retry") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("ready"));
    expect(document.getElementById("job-url")?.textContent).toBe("jobs.ashbyhq.com/stripe/42");
  });

  it("keeps the link and offers retry when opening SkipWait fails", async () => {
    let attempts = 0;
    const env = environment({
      createTab: async url => {
        attempts += 1;
        if (attempts === 1) throw new Error("network down");
        env.created.push(url);
      },
    });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("primary")?.hidden).toBe(false));
    (document.getElementById("primary") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("error"));

    expect(document.getElementById("error-text")?.textContent)
      .toBe("Couldn't open SkipWait. Check your connection, then try again.");
    expect(document.getElementById("job")?.hidden).toBe(false);
    expect(document.getElementById("job-url")?.textContent).toBe("boards.greenhouse.io/stripe/jobs/42");

    (document.getElementById("retry") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(env.created).toHaveLength(1));
    expect(document.getElementById("status")?.textContent).toBe("SkipWait opened in a new tab.");
  });

  it("handles an empty active-tab query without inventing a job", async () => {
    const env = environment({ queryActiveTab: async () => undefined });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("error"));
    expect(document.getElementById("job")?.hidden).toBe(true);
  });

  it("follows the browser language for English, Spanish and Brazilian Portuguese with English fallback", async () => {
    expect(localeFor("es-MX")).toBe("es");
    expect(localeFor("pt-BR")).toBe("pt-BR");
    expect(localeFor("pt-PT")).toBe("pt-BR");
    expect(localeFor("fr-FR")).toBe("en");
    expect(localeFor(undefined)).toBe("en");
    expect(popupCopy("es").primaryLabel).toBe("Solicitar una recomendación en SkipWait");
    expect(popupCopy("pt-BR").primaryLabel).toBe("Pedir uma indicação no SkipWait");
    expect(popupCopy("de").primaryLabel).toBe(popupCopy("en").primaryLabel);

    const env = environment({ language: () => "pt-BR" });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("ready"));
    expect(document.documentElement.lang).toBe("pt-BR");
    expect(document.getElementById("primary-label")?.textContent).toBe("Pedir uma indicação no SkipWait");
  });

  it("never writes the raw tab URL, credentials or query into the page or storage", async () => {
    const storageSet = vi.spyOn(Storage.prototype, "setItem");
    const raw = "https://user:secret@careers.wipro.com/jobs/42?session=private#frag";
    const env = environment({ queryActiveTab: async () => ({ url: raw }) });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("ready"));
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("secret");
    expect(text).not.toContain("session=private");
    expect(text).not.toContain("#frag");
    expect(storageSet).not.toHaveBeenCalled();
    storageSet.mockRestore();
  });
});

describe("popup markup accessibility", () => {
  it("announces status and errors and names the controls", () => {
    const status = document.getElementById("status");
    expect(status?.getAttribute("role")).toBe("status");
    expect(status?.getAttribute("aria-live")).toBe("polite");
    expect(document.getElementById("error")?.getAttribute("role")).toBe("alert");
    const search = document.getElementById("search");
    expect(search?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(search?.getAttribute("target")).toBe("_blank");
    expect(document.querySelectorAll("script")).toHaveLength(1);
    expect(document.querySelector("script")?.getAttribute("src")).toBe("popup.js");
  });
});
