// @vitest-environment jsdom
// SEARCH-full-description (D-465 (6)): the full description under the stored summary on the /jobs
// detail panel. Off means no request and no words. Provider text is drawn as text, never as markup.
// A failure says what happened in plain words and never replaces the summary or the careers link,
// which belong to the panel above. Fixtures are synthetic.
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobDescriptionResponse, JobDescriptionUnavailableReason } from "@shared/jobDescription";
import { JobDescription } from "./JobDescription";
import { resetJobPagePreloadForTest } from "./jobPagePreload";
import { resolve } from "node:path";
import { jobsResultsJobSchema } from "@shared/jobsResults";

const { flag } = vi.hoisted(() => ({ flag: { on: true } }));
vi.mock("@shared/jobDescription", async importOriginal => {
  const actual = await importOriginal<typeof import("@shared/jobDescription")>();
  return { ...actual, get JOB_FULL_DESCRIPTION_ENABLED() { return flag.on; } };
});

type Reply = { ok: boolean; status: number; url: string; json: () => Promise<unknown> };
const reply = (status: number, body: unknown): Reply => ({ ok: status >= 200 && status < 300, status, url: "http://localhost/api/jobs/7/description", json: async () => body });
const available = (overrides: Partial<Extract<JobDescriptionResponse, { state: "available" }>> = {}): JobDescriptionResponse => ({
  state: "available", jobId: 7, companyName: "Example Labs", sourceUrl: "https://boards.greenhouse.io/examplelabs/jobs/4012345",
  readAt: "2026-12-09T10:00:00.000Z", expiresAt: "2026-12-09T10:15:00.000Z",
  blocks: [
    { type: "heading", level: 2, text: "About the role" },
    { type: "paragraph", text: "Build the ledger & keep it right." },
    { type: "list", ordered: false, items: ["Own a service", "Mentor two engineers"] },
    { type: "heading", level: 3, text: "How we hire" },
    { type: "list", ordered: true, items: ["A call", "A work sample"] },
  ],
  ...overrides,
});
const unavailable = (reason: JobDescriptionUnavailableReason, jobId = 7): JobDescriptionResponse => ({ state: "unavailable", jobId, reason });

function mount(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (child: React.ReactNode) => <QueryClientProvider client={client}>{child}</QueryClientProvider>;
  const view = render(wrap(node));
  return { ...view, update: (next: React.ReactNode) => view.rerender(wrap(next)) };
}
const section = () => screen.queryByRole("region", { name: "Full description" });
const urls = (mock: ReturnType<typeof vi.fn>) => mock.mock.calls.map(call => String(call[0]));

function preloadDescription(value: unknown) {
  const script = document.createElement("script");
  script.type = "application/json";
  script.setAttribute("data-skipwait-job-description", "");
  script.textContent = JSON.stringify(value);
  document.head.appendChild(script);
}

beforeEach(() => { flag.on = true; resetJobPagePreloadForTest(); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetJobPagePreloadForTest();
  document.querySelectorAll("script[data-skipwait-job-description]").forEach(node => node.remove());
});

describe("full job description: switch off", () => {
  it("renders nothing and asks for nothing", async () => {
    flag.on = false;
    const fetchMock = vi.fn(async () => reply(200, available()));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = mount(<JobDescription jobId={7} companyName="Example Labs" />);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ships with the shared switch on (SEARCH-full-description-release)", async () => {
    const actual = await vi.importActual<typeof import("@shared/jobDescription")>("@shared/jobDescription");
    expect(actual.JOB_FULL_DESCRIPTION_ENABLED).toBe(true);
  });
});

describe("preloaded description (PERF-job-page-description-lcp)", () => {
  it("renders the preloaded description on first paint with no loading line and no fetch", () => {
    preloadDescription(available());
    const fetchMock = vi.fn(async () => reply(200, available()));
    vi.stubGlobal("fetch", fetchMock);
    mount(<JobDescription jobId={7} companyName="Example Labs" />);
    expect(screen.queryByText(/Loading the full description/)).toBeNull();
    expect(screen.getByText("Build the ledger & keep it right.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 4, name: "About the role" })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders a preloaded unavailable state without a fetch", () => {
    preloadDescription(unavailable("no_description"));
    const fetchMock = vi.fn(async () => reply(200, available()));
    vi.stubGlobal("fetch", fetchMock);
    mount(<JobDescription jobId={7} companyName="Example Labs" />);
    expect(screen.getByText("This posting has no description we can show here.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores a preloaded description for another job", async () => {
    preloadDescription(available({ jobId: 8 }));
    const fetchMock = vi.fn(async () => reply(200, available()));
    vi.stubGlobal("fetch", fetchMock);
    mount(<JobDescription jobId={7} companyName="Example Labs" />);
    expect(screen.getByText(/Loading the full description/)).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});

describe("full job description", () => {
  it("says it is loading, then shows the posting's own headings, paragraphs and lists with where and when it was read", async () => {
    let answer: (value: Reply) => void = () => {};
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => new Promise<Reply>(resolve => { answer = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    mount(<JobDescription jobId={7} companyName="Example Labs" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(urls(fetchMock)).toEqual(["/api/jobs/7/description"]);
    expect(section()?.getAttribute("aria-busy")).toBe("true");
    expect(within(section() as HTMLElement).getByText("Loading the full description from Example Labs’s careers site…")).toBeTruthy();

    await act(async () => { answer(reply(200, available())); });
    const region = await waitFor(() => { const node = section(); if (!node || node.getAttribute("aria-busy")) throw new Error("still loading"); return node; });
    expect(within(region).getByRole("heading", { level: 3, name: "Full description" })).toBeTruthy();
    expect(within(region).getByRole("heading", { level: 4, name: "About the role" })).toBeTruthy();
    expect(within(region).getByRole("heading", { level: 5, name: "How we hire" })).toBeTruthy();
    expect(within(region).getByText("Build the ledger & keep it right.")).toBeTruthy();
    const lists = within(region).getAllByRole("list");
    expect(lists.map(list => list.tagName)).toEqual(["UL", "OL"]);
    expect(within(lists[0]).getAllByRole("listitem").map(item => item.textContent)).toEqual(["Own a service", "Mentor two engineers"]);
    const source = within(region).getByTestId("job-description-source");
    expect(source.textContent).toMatch(/^From Example Labs’s careers site · updated /);
    expect(source.querySelector("time")?.getAttribute("datetime")).toBe("2026-12-09T10:00:00.000Z");
  });

  it("draws provider text as text: tags, entities and handlers in it never become elements", async () => {
    const hostile = "<img src=x onerror=alert(1)><script>alert(2)</script> &lt;b&gt;bold&lt;/b&gt; <a href=\"javascript:alert(3)\">link</a>";
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, available({ blocks: [{ type: "paragraph", text: hostile }, { type: "list", ordered: false, items: [hostile] }, { type: "heading", level: 4, text: hostile }] }))));
    mount(<JobDescription jobId={7} companyName="Example Labs" />);
    const region = await waitFor(() => { const node = section(); if (!node || node.getAttribute("aria-busy")) throw new Error("still loading"); return node; });
    expect(region.querySelector("img,script,a,b")).toBeNull();
    expect(within(region).getAllByText(hostile)).toHaveLength(3);
  });

  it.each([
    ["posting_removed", "This posting is no longer on Example Labs’s careers site.", false],
    ["no_description", "This posting has no description we can show here.", false],
    ["policy_disallowed", "We can’t read this posting here. Read it on Example Labs’s careers site.", false],
    ["invalid_content", "We couldn’t show this description safely. Read it on Example Labs’s careers site.", false],
    ["over_cap", "We couldn’t show this description safely. Read it on Example Labs’s careers site.", false],
    ["source_unavailable", "We couldn’t reach Example Labs’s careers site just now.", true],
    ["unsupported_source", "We don’t read Example Labs’s careers site here. Read it on Example Labs’s careers site.", false],
    ["timeout", "Example Labs’s careers site took too long to answer.", true],
    ["busy", "Example Labs’s careers site is busy. Try again in a few minutes.", true],
  ] as const)("says plainly what happened for %s", async (reason, words, retry) => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, unavailable(reason))));
    mount(<JobDescription jobId={7} companyName="Example Labs" />);
    const status = await screen.findByRole("status");
    expect(status.textContent).toBe(words);
    expect(Boolean(screen.queryByRole("button", { name: "Try again" }))).toBe(retry);
    expect(screen.queryByTestId("job-description-source")).toBeNull();
    expect(screen.queryByText(/updated/)).toBeNull();
  });

  it("recovers on Try again after a passing failure", async () => {
    let failing = true;
    const fetchMock = vi.fn(async () => reply(200, failing ? unavailable("source_unavailable") : available()));
    vi.stubGlobal("fetch", fetchMock);
    mount(<JobDescription jobId={7} companyName="Example Labs" />);
    await screen.findByRole("status");
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { level: 4, name: "About the role" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says the description did not load when offline, the server fails or the answer is malformed, and never invents text", async () => {
    for (const fetchImpl of [
      async () => { throw new TypeError("Failed to fetch"); },
      async () => reply(503, { error: "We could not load this job description right now. Please try again." }),
      async () => reply(429, { error: "Too many job descriptions. Wait a minute and try again." }),
      async () => reply(200, { ...available(), html: "<p>raw</p>" }),
      async () => reply(200, { ...available(), jobId: 8 }),
      async () => reply(200, { ...available(), blocks: [] }),
    ]) {
      vi.stubGlobal("fetch", vi.fn(fetchImpl));
      mount(<JobDescription jobId={7} companyName="Example Labs" />);
      const status = await screen.findByRole("status");
      expect(status.textContent).toBe("The full description didn’t load. The summary and the posting link in the title above still work.");
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      expect(screen.queryByRole("heading", { level: 4 })).toBeNull();
      cleanup();
    }
  });

  it("shows nothing when the server no longer offers the description for this job", async () => {
    for (const status of [404, 400]) {
      vi.stubGlobal("fetch", vi.fn(async () => reply(status, { error: "Not found" })));
      const { container } = mount(<JobDescription jobId={7} companyName="Example Labs" />);
      await waitFor(() => expect(section()).toBeNull());
      expect(container.textContent).toBe("");
      cleanup();
    }
  });

  it("never shows the previous job's description after the selection changes, even when it arrives late", async () => {
    const pending = new Map<string, (value: Reply) => void>();
    const fetchMock = vi.fn((url: string) => new Promise<Reply>(resolve => { pending.set(String(url), resolve); }));
    vi.stubGlobal("fetch", fetchMock);
    const view = mount(<JobDescription jobId={7} companyName="Example Labs" />);
    await waitFor(() => expect(pending.has("/api/jobs/7/description")).toBe(true));
    view.update(<JobDescription jobId={8} companyName="Other Works" />);
    await waitFor(() => expect(pending.has("/api/jobs/8/description")).toBe(true));
    await act(async () => { pending.get("/api/jobs/7/description")?.(reply(200, available())); });
    expect(screen.queryByText("About the role")).toBeNull();
    expect(section()?.getAttribute("aria-busy")).toBe("true");
    await act(async () => { pending.get("/api/jobs/8/description")?.(reply(200, available({ jobId: 8, companyName: "Other Works", blocks: [{ type: "paragraph", text: "Other duties." }] }))); });
    await screen.findByText("Other duties.");
    expect(screen.getByTestId("job-description-source").textContent).toMatch(/^From Other Works’s careers site/);
  });

  it("asks once for two panels showing the same job", async () => {
    const fetchMock = vi.fn(async (_url: string) => reply(200, available()));
    vi.stubGlobal("fetch", fetchMock);
    mount(<><JobDescription jobId={7} companyName="Example Labs" /><JobDescription jobId={7} companyName="Example Labs" /></>);
    await waitFor(() => expect(screen.getAllByRole("heading", { level: 4, name: "About the role" })).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never requests anything but the catalog number it was given", async () => {
    const fetchMock = vi.fn(async (_url: string) => reply(200, available()));
    vi.stubGlobal("fetch", fetchMock);
    for (const jobId of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      const { container } = mount(<JobDescription jobId={jobId} companyName="Example Labs" />);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(container.textContent).toBe("");
      cleanup();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// PERF-job-page-perf (D-1233): the served job snapshot is the LCP. Its paint must not wait on the
// 42 KiB app stylesheet, and the stylesheet must still apply (with a no-JS fallback) once it arrives.
describe("job page first-paint stylesheet", () => {
  // The Pages Function uses Cloudflare's PagesFunction global; client tsc has no such type. Load the module by
  // path at run time so the test exercises the real function without dragging functions/ into the client program.
  const renderJobPage = async (shell: string, job: unknown, description: unknown): Promise<string | null> => {
    const file = resolve(process.cwd(), "functions/jobs/[id].ts");
    const mod = (await import(/* @vite-ignore */ file)) as { renderJobPage: (shell: string, job: unknown, description: unknown) => string | null };
    return mod.renderJobPage(shell, job, description);
  };
  const JOB = jobsResultsJobSchema.parse({
    id: 91, companySlug: "acme", companyName: "Acme", title: "Senior Software Engineer",
    locations: ["Bengaluru", "Remote"], workMode: "hybrid", department: "Engineering", jobFunction: "Engineering",
    level: 4, applyUrl: "https://careers.example.test/jobs/91", snippet: "Build reliable systems.",
    publishedAt: "2026-12-10T08:00:00.000Z", referrerPresence: "none", employmentType: "full_time",
    postedSalary: null,
  });
  const SHELL = `<!doctype html><html><head><title>Generic</title><link rel="stylesheet" crossorigin href="/assets/index-abc.css" /></head><body><div id="root"></div></body></html>`;

  it("inlines the snapshot's critical CSS and keeps the app stylesheet non-blocking", async () => {
    const html = await renderJobPage(SHELL, JOB, null);
    expect(html).not.toBeNull();
    const out = html!;
    expect(out).toContain("<style data-skipwait-job-critical>");
    for (const selector of [".mt-2", ".mt-3", ".mt-5", ".text-g-body", ".text-g-ink", ".text-g-ink-2", ".text-g-label", ".list-disc", ".list-decimal", ".whitespace-pre-wrap", ".grid", ".pl-5"]) {
      expect(out).toContain(selector);
    }
    expect(out).toContain('<link rel="preload" as="style" href="/assets/index-abc.css" />');
    expect(out).toContain(`<link rel="stylesheet" href="/assets/index-abc.css" media="print" onload="this.media='all'" />`);
    expect(out).toContain('<noscript><link rel="stylesheet" href="/assets/index-abc.css" /></noscript>');
    expect(out).not.toContain('<link rel="stylesheet" crossorigin href="/assets/index-abc.css" />');
    expect(out).toContain('data-skipwait-snapshot="job"');
  });

  it("renders the snapshot even when a shell has no stylesheet to defer", async () => {
    const html = await renderJobPage('<!doctype html><html><head><title>Generic</title></head><body><div id="root"></div></body></html>', JOB, null);
    expect(html).toContain('data-skipwait-snapshot="job"');
    expect(html).not.toContain("data-skipwait-job-critical");
  });
});
