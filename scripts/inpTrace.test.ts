// QUALITY-unmeasured-lines (D-1237, issue #5056): the lab INP trace's pure helpers. Every number
// carries its source, date and sample; no interaction recorded is unmeasured, never a pass.
import { describe, expect, it } from "vitest";
import { INP_BAR_MS, INTERACTIONS, buildInpReport, inpVerdict, summarizeEventEntries } from "./inp-trace.mjs";

describe("INP event timing summary", () => {
  it("takes the longest event duration per interactionId and ignores non-interaction entries", () => {
    const summary = summarizeEventEntries([
      { name: "pointerdown", duration: 24, interactionId: 7 },
      { name: "click", duration: 96, interactionId: 7 },
      { name: "keydown", duration: 40, interactionId: 8 },
      { name: "scroll", duration: 300, interactionId: 0 },
      { name: "pointermove", duration: 12 },
    ]);
    expect(summary.sample).toBe(2);
    expect(summary.inpMs).toBe(96);
    expect(summary.interactions.map(item => [item.interactionId, item.duration])).toEqual([[7, 96], [8, 40]]);
  });

  it("reports no number when no interaction was recorded", () => {
    expect(summarizeEventEntries([])).toEqual({ interactions: [], inpMs: null, sample: 0 });
    expect(summarizeEventEntries([{ name: "scroll", duration: 300, interactionId: 0 }])).toEqual({ interactions: [], inpMs: null, sample: 0 });
  });

  it("uses the worst interaction below 50 samples and the 98th percentile at 50 or more", () => {
    const few = Array.from({ length: 10 }, (_, index) => ({ name: "click", duration: 20 + index * 10, interactionId: index + 1 }));
    expect(summarizeEventEntries(few).inpMs).toBe(110);
    const many = Array.from({ length: 50 }, (_, index) => ({ name: "click", duration: 20 + index * 10, interactionId: index + 1 }));
    // 50 samples: durations 20..510; 98th percentile index ceil(0.98*50)-1 = 48 -> 500.
    expect(summarizeEventEntries(many).inpMs).toBe(500);
  });
});

describe("INP verdict against the published 200 ms bar", () => {
  it("labels good, needs-improvement, poor and unmeasured", () => {
    expect(INP_BAR_MS).toBe(200);
    expect(inpVerdict(200)).toBe("good");
    expect(inpVerdict(201)).toBe("needs-improvement");
    expect(inpVerdict(500)).toBe("needs-improvement");
    expect(inpVerdict(501)).toBe("poor");
    expect(inpVerdict(null)).toBe("unmeasured");
    expect(inpVerdict(undefined)).toBe("unmeasured");
  });
});

describe("INP report", () => {
  it("carries source, date, runs, method and the worst measured interaction", () => {
    const report = buildInpReport({
      url: "https://skipwait.me", date: "2026-12-25", runs: 3,
      interactions: [
        { name: "tap", path: "/", runs: 3, inpMs: 48, sample: 3 },
        { name: "search-submit", path: "/", runs: 3, inpMs: 132, sample: 3 },
        { name: "ask-submit", path: "/ask", runs: 0, inpMs: null, sample: 0 },
      ],
    });
    expect(report.kind).toBe("lab-inp-trace");
    expect(report.source).toBe("https://skipwait.me");
    expect(report.date).toBe("2026-12-25");
    expect(report.runs).toBe(3);
    expect(report.barMs).toBe(200);
    expect(report.method).toContain("Lab proxy, not field data");
    expect(report.worstInpMs).toBe(132);
    expect(report.verdict).toBe("good");
    expect(report.interactions.find(row => row.name === "ask-submit")).toMatchObject({ inpMs: null, sample: 0, verdict: "unmeasured" });
  });

  it("never invents a number when every interaction is unmeasured", () => {
    const report = buildInpReport({ url: "https://skipwait.me", date: "2026-12-25", runs: 3, interactions: [{ name: "tap", path: "/", runs: 0, inpMs: null, sample: 0 }] });
    expect(report.worstInpMs).toBeNull();
    expect(report.verdict).toBe("unmeasured");
  });

  it("scripts the four interactions the packet names", () => {
    expect(INTERACTIONS.map(item => item.name)).toEqual(["tap", "search-submit", "ask-submit", "checkout-tap"]);
    expect(INTERACTIONS.map(item => item.path)).toEqual(["/", "/jobs", "/ask", "/plans"]);
  });
});
