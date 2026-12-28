// @vitest-environment jsdom
// Refs #2088: adapted from Cline9058's read-only candidate; preserves live fetch authority.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { companyDirectoryKeys, useCompany } from "./companyDirectory";

const company = { slug: "acme", name: "Acme", initials: "A", industry: "Technology", location: "Global", functions: ["Engineering"], blurb: "Company fact", domains: ["acme.example"], referrerPresence: "none" };
const clients: QueryClient[] = [];
function Probe({ slug }: { slug: string }) {
  const result = useCompany(slug);
  return <div><span data-testid="name">{result.data?.name ?? "Loading"}</span><span data-testid="placeholder">{String(result.isPlaceholderData)}</span><span data-testid="updated">{result.dataUpdatedAt}</span><span data-testid="error">{result.error?.name}</span></div>;
}
function mount(slug = "acme", directoryName?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  clients.push(client);
  if (directoryName) client.setQueryData(companyDirectoryKeys.all, { companies: [{ ...company, name: directoryName }] });
  const tree = (wanted: string) => <QueryClientProvider client={client}><Probe slug={wanted} /></QueryClientProvider>;
  const view = render(tree(slug));
  return { client, navigate: (wanted: string) => view.rerender(tree(wanted)) };
}
function snapshot(value: object) {
  const element = document.createElement("script");
  element.id = "skipwait-company-data";
  element.type = "application/json";
  element.textContent = JSON.stringify(value);
  document.head.append(element);
  return element;
}
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  document.getElementById("skipwait-company-data")?.remove();
  vi.unstubAllGlobals();
});

describe("public company HTML data", () => {
  it("paints immediately as a placeholder, without marking query data fresh or skipping the detail fetch", async () => {
    snapshot({ company });
    const fetcher = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetcher);
    const { client } = mount();
    expect(screen.getByTestId("name").textContent).toBe("Acme");
    expect(screen.getByTestId("placeholder").textContent).toBe("true");
    expect(screen.getByTestId("updated").textContent).toBe("0");
    expect(client.getQueryData(companyDirectoryKeys.one("acme"))).toBeUndefined();
    // READ-DEADLINE ported this assertion: the detail read is still made, same-origin, and now
    // carries the read deadline's signal (client/src/lib/apiFetch.ts). The property is that the
    // placeholder does not skip the detail fetch, not the exact shape of the init.
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/api/companies/acme", expect.objectContaining({ credentials: "same-origin", signal: expect.any(AbortSignal) })));
  });

  it("keeps the directory cache ahead of HTML and replaces the placeholder with live detail", async () => {
    snapshot({ company });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ company: { ...company, name: "Confirmed" } }))));
    mount("acme", "Cached directory");
    expect(screen.getByTestId("name").textContent).toBe("Cached directory");
    await screen.findByText("Confirmed");
    expect(screen.getByTestId("placeholder").textContent).toBe("false");
  });

  it.each(["another", "case-mismatch", "malformed", "not-json", "missing", "wrong-type", "not-script"])("ignores %s snapshots and keeps the normal request path", async mode => {
    if (mode !== "missing") {
      const element = snapshot({ company });
      if (mode === "another") element.textContent = JSON.stringify({ company: { ...company, slug: "other" } });
      if (mode === "case-mismatch") element.textContent = JSON.stringify({ company: { ...company, slug: "Acme" } });
      if (mode === "malformed") element.textContent = JSON.stringify({ company: { slug: "acme", name: "Wrong" } });
      if (mode === "not-json") element.textContent = "{";
      if (mode === "wrong-type") element.type = "text/plain";
      if (mode === "not-script") { const div = document.createElement("div"); div.id = element.id; div.textContent = element.textContent; div.setAttribute("type", "application/json"); element.replaceWith(div); }
    }
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ company }))));
    mount();
    expect(screen.getByTestId("name").textContent).toBe("Loading");
    await screen.findByText("Acme");
    expect(screen.queryByText("Wrong")).toBeNull();
  });

  it("does not reuse the document snapshot when navigating to another slug", () => {
    snapshot({ company });
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const { navigate, client } = mount();
    expect(screen.getByTestId("name").textContent).toBe("Acme");
    navigate("other");
    expect(screen.getByTestId("name").textContent).toBe("Loading");
    expect(client.getQueryData(companyDirectoryKeys.one("other"))).toBeUndefined();
  });

  it("still treats a detail 404 as final, discarding the placeholder", async () => {
    snapshot({ company });
    const fetcher = vi.fn(async () => new Response("{}", { status: 404 }));
    vi.stubGlobal("fetch", fetcher);
    const { client } = mount();
    await waitFor(() => expect(client.getQueryState(companyDirectoryKeys.one("acme"))?.status).toBe("error"));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(companyDirectoryKeys.one("acme"))?.error?.constructor.name).toBe("CompanyNotFoundError");
    expect(screen.getByTestId("name").textContent).toBe("Loading");
  });

  it("retains one transient retry and the final error rather than caching HTML as success", async () => {
    snapshot({ company });
    const fetcher = vi.fn(async () => { throw new Error("offline"); });
    vi.stubGlobal("fetch", fetcher);
    const { client } = mount();
    await waitFor(() => expect(client.getQueryState(companyDirectoryKeys.one("acme"))?.status).toBe("error"));
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(companyDirectoryKeys.one("acme"))).toBeUndefined();
    expect(screen.getByTestId("name").textContent).toBe("Loading");
  });
});
