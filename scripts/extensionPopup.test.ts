// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { popupCopy, localeFor } from "../extension/popupCopy";
import { canonicalJobUrl, jobShapedUrl, type JobPostingRead } from "../extension/jobPosting";
import {
  extensionHandoffUrl,
  mountPopup,
  previewLabel,
  readableJobUrl,
  type PopupEnvironment,
} from "../extension/popup";

const HTML = readFileSync(join(import.meta.dirname, "..", "extension", "popup.html"), "utf8");

function resetDocument() {
  document.documentElement.innerHTML = HTML.replace(/<!doctype html>/i, "").replace(/<head>[\s\S]*?<\/head>/i, "").replace(/<\/?html[^>]*>/gi, "").trim();
  document.documentElement.lang = "en";
  document.body.innerHTML = HTML.match(/<body>([\s\S]*?)<\/body>/i)?.[1] ?? "";
}

const POSTING: JobPostingRead = {
  isJobPosting: true,
  title: "Senior Product Designer",
  company: "Stripe",
  location: "Bengaluru, India",
  canonical: "https://boards.greenhouse.io/stripe/jobs/42?utm_source=linkedin",
  roles: [],
  roleCount: 0,
};

const LIST_PAGE: JobPostingRead = { isJobPosting: false, title: "", company: "", location: "", canonical: "", roles: [], roleCount: 0 };

const ROLES = [
  { title: "Senior Product Designer", url: "https://careers.atherenergy.com/jobs/101" },
  { title: "Staff Engineer, Battery", url: "https://careers.atherenergy.com/jobs/102" },
  { title: "Supply Chain Analyst", url: "https://careers.atherenergy.com/jobs/103" },
];
const ROLES_PAGE: JobPostingRead = { isJobPosting: false, title: "", company: "", location: "", canonical: "", roles: ROLES, roleCount: 3 };

function environment(overrides: Partial<PopupEnvironment> = {}): PopupEnvironment & { created: string[] } {
  const created: string[] = [];
  return {
    created,
    language: () => "en",
    queryActiveTab: async () => ({ id: 7, url: "https://boards.greenhouse.io/stripe/jobs/42" }),
    createTab: async url => { created.push(url); },
    readPage: async () => POSTING,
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

describe("the popup reads the posting it was clicked on", () => {
  it("shows the role, company and place it read, and sends a canonical link without tracking", async () => {
    const env = environment({
      queryActiveTab: async () => ({ id: 7, url: "https://boards.greenhouse.io/stripe/jobs/42?utm_source=linkedin&gh_src=x#apply" }),
    });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("ready"));

    expect(document.getElementById("job-title")?.textContent).toBe("Senior Product Designer");
    expect(document.getElementById("job-title")?.hidden).toBe(false);
    expect(document.getElementById("job-meta")?.textContent).toBe("Stripe · Bengaluru, India");
    expect(document.getElementById("job-url")?.textContent).toBe("boards.greenhouse.io/stripe/jobs/42");
    expect(document.getElementById("status")?.textContent).toBe("This posting is ready for SkipWait.");

    (document.getElementById("primary") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(env.created).toHaveLength(1));
    // The page's own canonical address wins on the same host, and utm_source never reaches SkipWait.
    expect(env.created[0]).toBe(`https://skipwait.me/start?jobUrl=${encodeURIComponent("https://boards.greenhouse.io/stripe/jobs/42")}&src=ext`);
  });

  it("hides the role lines when the page carries none instead of inventing them", async () => {
    const env = environment({ readPage: async () => ({ ...POSTING, title: "", company: "", location: "", canonical: "" }) });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("ready"));
    expect(document.getElementById("job-title")?.hidden).toBe(true);
    expect(document.getElementById("job-meta")?.hidden).toBe(true);
  });

  it("says a jobs list is not a posting instead of opening SkipWait with a useless link", async () => {
    const env = environment({
      queryActiveTab: async () => ({ id: 7, url: "https://careers.atherenergy.com/jobs" }),
      readPage: async () => LIST_PAGE,
    });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("notjob"));

    expect(document.getElementById("status")?.textContent).toBe("This page isn't a job posting.");
    expect(document.getElementById("fallback-text")?.textContent).toBe("Open the role you want, then click Refer me.");
    expect(document.getElementById("primary")?.hidden).toBe(true);
    expect(env.created).toHaveLength(0);
    const anyway = document.getElementById("anyway") as HTMLButtonElement;
    expect(anyway.hidden).toBe(false);
    expect(anyway.textContent).toBe("Open SkipWait with this link anyway");
    expect(document.activeElement?.id).toBe("anyway");
  });

  it("keeps one explicit way forward from a not-a-posting page, so a wrong guess is never a dead end", async () => {
    const env = environment({
      queryActiveTab: async () => ({ id: 7, url: "https://careers.atherenergy.com/jobs" }),
      readPage: async () => LIST_PAGE,
    });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("notjob"));
    (document.getElementById("anyway") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(env.created).toHaveLength(1));
    expect(env.created[0]).toBe(`https://skipwait.me/start?jobUrl=${encodeURIComponent("https://careers.atherenergy.com/jobs")}&src=ext`);
    expect(document.getElementById("search")?.getAttribute("href")).toBe("https://skipwait.me/explore");
  });

  it("believes a posting the browser refused to let it read, from the address alone", async () => {
    const env = environment({ readPage: async () => null });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("ready"));
    expect(document.getElementById("job-url")?.textContent).toBe("boards.greenhouse.io/stripe/jobs/42");
  });

  it("still refuses an ordinary page when the browser refused to let it read", async () => {
    const env = environment({ queryActiveTab: async () => ({ id: 7, url: "https://example.com/about-us" }), readPage: async () => null });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("notjob"));
    expect(env.created).toHaveLength(0);
  });

  it("keeps working when the scripting call throws", async () => {
    const env = environment({ readPage: async () => { throw new Error("cannot inject"); } });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("ready"));
  });

  it("never uses a page canonical address from another host", async () => {
    const env = environment({ readPage: async () => ({ ...POSTING, canonical: "https://evil.example/jobs/1" }) });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("ready"));
    (document.getElementById("primary") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(env.created).toHaveLength(1));
    expect(env.created[0]).toContain(encodeURIComponent("https://boards.greenhouse.io/stripe/jobs/42"));
    expect(env.created[0]).not.toContain("evil.example");
  });
});


describe("a page that holds many roles", () => {
  it("shows the roles it read, in the page's order, with the count in the header", async () => {
    const env = environment({
      queryActiveTab: async () => ({ id: 7, url: "https://careers.atherenergy.com/jobs" }),
      readPage: async () => ROLES_PAGE,
    });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("roles"));

    expect(document.getElementById("status")?.textContent).toBe("3 roles on this page. Pick the one you mean.");
    const items = Array.from(document.querySelectorAll("#roles-list .popup__role-title")).map(node => node.textContent);
    expect(items).toEqual(["Senior Product Designer", "Staff Engineer, Battery", "Supply Chain Analyst"]);
    expect(document.getElementById("roles-more")?.hidden).toBe(true);
    expect(document.getElementById("anyway")?.hidden).toBe(true);
    expect(env.created).toHaveLength(0);
    expect(document.activeElement?.className).toBe("popup__role");
  });

  it("sends the picked role's own canonical link, not the list address", async () => {
    const env = environment({
      queryActiveTab: async () => ({ id: 7, url: "https://careers.atherenergy.com/jobs" }),
      readPage: async () => ROLES_PAGE,
    });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("roles"));
    (document.querySelectorAll("#roles-list .popup__role")[1] as HTMLButtonElement).click();
    await vi.waitFor(() => expect(env.created).toHaveLength(1));
    expect(env.created[0]).toBe(`https://skipwait.me/start?jobUrl=${encodeURIComponent("https://careers.atherenergy.com/jobs/102")}&src=ext`);
    await vi.waitFor(() => expect(document.getElementById("status")?.textContent).toBe("SkipWait opened in a new tab."));
  });

  it("caps the list and says how many more there are", async () => {
    const env = environment({
      queryActiveTab: async () => ({ id: 7, url: "https://careers.atherenergy.com/jobs" }),
      readPage: async () => ({ ...ROLES_PAGE, roleCount: 34 }),
    });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("roles"));
    expect(document.querySelectorAll("#roles-list .popup__role")).toHaveLength(3);
    expect(document.getElementById("roles-more")?.hidden).toBe(false);
    expect(document.getElementById("roles-more")?.textContent).toBe("31 more on this page");
    expect(document.getElementById("anyway")?.hidden).toBe(false);
  });

  it("falls back to the honest not-a-posting state when it cannot read a single role", async () => {
    const env = environment({
      queryActiveTab: async () => ({ id: 7, url: "https://careers.atherenergy.com/jobs" }),
      readPage: async () => LIST_PAGE,
    });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("notjob"));
    expect(document.getElementById("roles")?.hidden).toBe(true);
  });

  it("never lists a role from another host", async () => {
    const env = environment({
      queryActiveTab: async () => ({ id: 7, url: "https://careers.atherenergy.com/jobs" }),
      readPage: async () => ({ ...ROLES_PAGE, roles: [{ title: "Elsewhere", url: "https://evil.example/jobs/1" }], roleCount: 1 }),
    });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("roles"));
    (document.querySelector("#roles-list .popup__role") as HTMLButtonElement).click();
    // The picker re-validates the link; a refused one never opens SkipWait.
    await Promise.resolve();
    expect(env.created).toHaveLength(0);
  });
});

describe("popup controller states", () => {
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
    await Promise.resolve();
    expect(env.created).toHaveLength(1);
  });

  it("explains the fallback and links to company search on a non-web tab", async () => {
    const env = environment({ queryActiveTab: async () => ({ id: 1, url: "chrome://extensions" }) });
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
    expect(document.getElementById("anyway")?.hidden).toBe(true);
  });

  it("explains a read failure and recovers on Try again", async () => {
    let attempts = 0;
    const env = environment({
      queryActiveTab: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("tabs unavailable");
        return { id: 7, url: "https://jobs.ashbyhq.com/stripe/42" };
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
    expect(popupCopy("es").notAJobStatus).toBe("Esta página no es una oferta de empleo.");
    expect(popupCopy("pt-BR").openAnyway).toBe("Abrir o SkipWait com este link mesmo assim");

    const env = environment({ language: () => "pt-BR" });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("ready"));
    expect(document.documentElement.lang).toBe("pt-BR");
    expect(document.getElementById("primary-label")?.textContent).toBe("Pedir uma indicação no SkipWait");
  });

  it("never writes the raw tab URL, credentials or query into the page or storage", async () => {
    const storageSet = vi.spyOn(Storage.prototype, "setItem");
    const raw = "https://user:secret@careers.wipro.com/jobs/42?session=private#frag";
    const env = environment({ queryActiveTab: async () => ({ id: 7, url: raw }), readPage: async () => POSTING });
    mountPopup(document, env);
    await vi.waitFor(() => expect(document.getElementById("app")?.dataset.state).toBe("ready"));
    const text = document.body.textContent ?? "";
    expect(text).not.toContain("secret");
    expect(text).not.toContain("session=private");
    expect(text).not.toContain("#frag");
    expect(storageSet).not.toHaveBeenCalled();
    storageSet.mockRestore();
  });

  it("keeps the privacy line honest about reading the posting", () => {
    expect(popupCopy("en").privacy).toBe("Reads this tab's job details when you click. Nothing is stored, and only the link is sent.");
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

  it("keeps the new controls real buttons, so they are keyboard reachable and labelled", () => {
    for (const id of ["primary", "anyway", "retry"]) {
      expect(document.getElementById(id)?.tagName).toBe("BUTTON");
      expect(document.getElementById(id)?.getAttribute("type")).toBe("button");
    }
  });
});

describe("canonical link the popup hands over", () => {
  it("drops tracking and session parameters but keeps the job id", () => {
    expect(canonicalJobUrl("https://fivetran.com/careers/job?gh_jid=8237447003&utm_source=linkedin&gclid=abc"))
      .toBe("https://fivetran.com/careers/job?gh_jid=8237447003");
    expect(canonicalJobUrl("https://boards.greenhouse.io/stripe/jobs/42?utm_campaign=x&ref=feed&gh_src=y"))
      .toBe("https://boards.greenhouse.io/stripe/jobs/42");
  });

  it("keeps a hash route but drops a scroll anchor", () => {
    expect(canonicalJobUrl("https://acme.com/#/jobs/42")).toBe("https://acme.com/#/jobs/42");
    expect(canonicalJobUrl("https://acme.com/jobs/42#apply")).toBe("https://acme.com/jobs/42");
  });

  it("prefers the page's own canonical address on the same host and ignores one from another host", () => {
    expect(canonicalJobUrl("https://boards.greenhouse.io/stripe/jobs/42?utm_source=x", "https://boards.greenhouse.io/stripe/jobs/42"))
      .toBe("https://boards.greenhouse.io/stripe/jobs/42");
    expect(canonicalJobUrl("https://boards.greenhouse.io/stripe/jobs/42", "https://evil.example/jobs/42"))
      .toBe("https://boards.greenhouse.io/stripe/jobs/42");
  });

  it("reads a list and a posting apart from the address alone", () => {
    expect(jobShapedUrl("https://careers.atherenergy.com/jobs")).toBe(false);
    expect(jobShapedUrl("https://boards.greenhouse.io/stripe")).toBe(false);
    expect(jobShapedUrl("https://example.com/about-us")).toBe(false);
    expect(jobShapedUrl("https://careers.atherenergy.com/jobs/12345")).toBe(true);
    expect(jobShapedUrl("https://jobs.ashbyhq.com/stripe/42")).toBe(true);
    expect(jobShapedUrl("https://fivetran.com/careers/job?gh_jid=8237447003")).toBe(true);
  });
});
