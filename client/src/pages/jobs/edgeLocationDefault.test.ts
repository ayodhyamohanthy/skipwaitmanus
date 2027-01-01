// @vitest-environment jsdom
// PERF-jobs-lighthouse (D-1150, D-514): the app starts in the country the /jobs edge ranked a first visit by, and
// never over a place the seeker chose or cleared, a link that names a place or a job, or a broken head value.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adoptEdgeLocationDefault, adoptedEdgeLocationDefault, resetEdgeLocationDefaultForTest } from "./edgeLocationDefault";

function countryMeta(content: string) {
  const meta = document.createElement("meta");
  meta.name = "skipwait-location-default";
  meta.content = content;
  document.head.appendChild(meta);
}
const saved = () => [localStorage.getItem("skipwait:preferred-location"), localStorage.getItem("skipwait:preferred-location-source")];

beforeEach(() => { localStorage.clear(); resetEdgeLocationDefaultForTest(); });
afterEach(() => {
  document.head.querySelectorAll('meta[name="skipwait-location-default"]').forEach(meta => meta.remove());
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

describe("adoptEdgeLocationDefault", () => {
  it.each([
    ["/jobs", "?loc=United+States"],
    ["/jobs/", "?loc=United+States"],
    ["/jobs?q=R%26D+engineer&workMode=hybrid", "?q=R%26D+engineer&loc=United+States&workMode=hybrid"],
  ])("ranks %s by the edge's country and saves it as the connection's default", (path, search) => {
    window.history.replaceState(null, "", path);
    countryMeta("United States");
    expect(adoptEdgeLocationDefault()).toBe("United States");
    expect(window.location.pathname).toBe("/jobs");
    expect(window.location.search).toBe(search);
    expect(saved()).toEqual(["United States", "network"]);
    expect(adoptedEdgeLocationDefault()).toBe("United States");
  });

  it("keeps a country name with an apostrophe exactly", () => {
    window.history.replaceState(null, "", "/jobs");
    countryMeta("Côte d'Ivoire");
    expect(adoptEdgeLocationDefault()).toBe("Côte d'Ivoire");
    expect(new URLSearchParams(window.location.search).get("loc")).toBe("Côte d'Ivoire");
  });

  it.each([
    ["no country in the head", "/jobs", null, () => {}],
    ["an empty country", "/jobs", " ", () => {}],
    ["a typed place", "/jobs", "United States", () => { localStorage.setItem("skipwait:preferred-location", "Bengaluru"); localStorage.setItem("skipwait:preferred-location-source", "typed"); }],
    ["a cleared place", "/jobs", "United States", () => localStorage.setItem("skipwait:preferred-location-source", "cleared")],
    ["a saved network place", "/jobs", "United States", () => { localStorage.setItem("skipwait:preferred-location", "India"); localStorage.setItem("skipwait:preferred-location-source", "network"); }],
    ["a ranked place in the link", "/jobs?loc=India", "United States", () => {}],
    ["a strict place in the link", "/jobs?location=London", "United States", () => {}],
    ["a selected job", "/jobs?job=7", "United States", () => {}],
    ["a job page", "/jobs/7-platform-engineer", "United States", () => {}],
    ["another page", "/explore", "United States", () => {}],
    ["a malformed link", "/jobs?workMode=underwater", "United States", () => {}],
  ])("adopts nothing for %s", (_case, path, content, prepare) => {
    window.history.replaceState(null, "", path);
    prepare();
    const before = saved();
    if (content !== null) countryMeta(content);
    const href = window.location.href;
    expect(adoptEdgeLocationDefault()).toBeNull();
    expect(window.location.href).toBe(href);
    expect(saved()).toEqual(before);
    expect(adoptedEdgeLocationDefault()).toBeNull();
  });

  it("keeps the address and today's lookup when the browser cannot store the place", () => {
    window.history.replaceState(null, "", "/jobs");
    countryMeta("United States");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(adoptEdgeLocationDefault()).toBeNull();
    expect(window.location.search).toBe("");
    expect(adoptedEdgeLocationDefault()).toBeNull();
  });
});
