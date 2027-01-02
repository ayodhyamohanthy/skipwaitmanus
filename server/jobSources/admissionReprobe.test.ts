import { beforeEach, describe, expect, it } from "vitest";
import {
  ADMISSION_REFUSAL_REPROBE_MS, admissionProbeDue, isSourceAdmitted, noteAdmissionProbeSuccess,
  refusalClassFor, resetAdmissionProbesForTests, workdayTargetAdmitted,
} from "./sourceAdmission";
import { fetchWorkdayJobBoard } from "./workday";
import { readOneSource, type CatalogSourceRow } from "./sync";

// JOBS-admission-reprobe (owner, 3 Jan 2027): a refusal used to be permanent because nothing ever asked the host again,
// while the measurements say these refusals are not one thing - browserstack answered 200 on 2 Jan and 429 on 3 Jan,
// citi's robots.txt disallows its own site on every day, and a 2,000-posting board is 100 pages whatever the day says.
// So only a challenge refusal is re-probed, once per interval, and the probe's own outcome decides admission.

const GHR = { host: "ghr.wd1.myworkdayjobs.com", site: "lateral-us" };
const CITI = { host: "citi.wd5.myworkdayjobs.com", site: "2" };
const TARGET = { host: "target.wd5.myworkdayjobs.com", site: "targetcareers" };
const WORKDAY = { host: "workday.wd5.myworkdayjobs.com", site: "Workday" };
const ACCENTURE = { host: "accenture.wd103.myworkdayjobs.com", site: "AccentureCareers" };
const ADMITTED = { host: "genpact.wd108.myworkdayjobs.com", site: "External_Careers" };

beforeEach(() => resetAdmissionProbesForTests());

describe("a refusal is re-probed only when the day can change its answer", () => {
  it("passes a challenge refusal for one probe and refuses it without the flag", () => {
    expect(workdayTargetAdmitted(GHR)).toBe(false);
    expect(workdayTargetAdmitted(GHR, { probe: true })).toBe(true);
    expect(isSourceAdmitted("workday", "ghr.wd1.myworkdayjobs.com/lateral-us")).toBe(false);
    expect(isSourceAdmitted("workday", "ghr.wd1.myworkdayjobs.com/lateral-us", { probe: true })).toBe(true);
  });

  it("never probes a robots refusal, because the probe is the request the file forbids", () => {
    expect(workdayTargetAdmitted(CITI)).toBe(false);
    expect(workdayTargetAdmitted(CITI, { probe: true })).toBe(false);
    expect(isSourceAdmitted("workday", "citi.wd5.myworkdayjobs.com/2", { probe: true })).toBe(false);
  });

  it("never probes a page_count refusal, because a bigger window is not what the day changes", () => {
    for (const target of [TARGET, WORKDAY, ACCENTURE]) {
      expect(workdayTargetAdmitted(target)).toBe(false);
      expect(workdayTargetAdmitted(target, { probe: true })).toBe(false);
    }
  });

  it("never probes a terms refusal, whatever provider names it", () => {
    expect(isSourceAdmitted("sitemap", "careers.hcltech.com", { probe: true })).toBe(false);
    expect(isSourceAdmitted("sitemap", "careers.wipro.com", { probe: true })).toBe(false);
    // careers_page is admitted as a provider and refuses per host inside its reader (refusedCareerHost), so the class
    // is what must stay empty here: a terms refusal never earns an interval.
    expect(refusalClassFor("careers_page", "careers.hcltech.com")).toBe(null);
  });

  it("still admits what was already admitted, with and without the flag", () => {
    expect(workdayTargetAdmitted(ADMITTED)).toBe(true);
    expect(workdayTargetAdmitted(ADMITTED, { probe: true })).toBe(true);
  });
});

describe("what the probe's own outcome does", () => {
  it("admits a host that came back with postings, until the process restarts", () => {
    expect(workdayTargetAdmitted(GHR)).toBe(false);
    noteAdmissionProbeSuccess("workday", "ghr.wd1.myworkdayjobs.com/lateral-us");
    expect(workdayTargetAdmitted(GHR)).toBe(true);
    expect(isSourceAdmitted("workday", "ghr.wd1.myworkdayjobs.com/lateral-us")).toBe(true);
    resetAdmissionProbesForTests();
    expect(workdayTargetAdmitted(GHR)).toBe(false);
  });

  it("does not admit a host that keeps refusing: the gate closes again after the probe", () => {
    expect(workdayTargetAdmitted(GHR, { probe: true })).toBe(true);
    // A refused probe notes nothing, so the next sweep's read without the flag is refused as before.
    expect(workdayTargetAdmitted(GHR)).toBe(false);
  });
});

describe("the interval a refused host is asked on", () => {
  const now = new Date("2027-01-03T00:30:00Z");
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it("is the same twenty hours a failed read is retried on", () => {
    expect(ADMISSION_REFUSAL_REPROBE_MS).toBe(20 * 60 * 60_000);
  });

  it("asks a challenge refusal once the interval has passed, not before", () => {
    expect(admissionProbeDue({ refusal: "challenge", lastAttemptAt: ago(19 * 60 * 60_000) }, now)).toBe(false);
    expect(admissionProbeDue({ refusal: "challenge", lastAttemptAt: ago(21 * 60 * 60_000) }, now)).toBe(true);
    expect(admissionProbeDue({ refusal: "challenge", lastAttemptAt: null }, now)).toBe(true);
  });

  it("never asks a robots or page_count refusal, however long it has been", () => {
    expect(admissionProbeDue({ refusal: "robots", lastAttemptAt: null }, now)).toBe(false);
    expect(admissionProbeDue({ refusal: "page_count", lastAttemptAt: ago(365 * 24 * 60 * 60_000) }, now)).toBe(false);
    expect(admissionProbeDue({ refusal: null, lastAttemptAt: ago(365 * 24 * 60 * 60_000) }, now)).toBe(false);
  });
});

describe("a stored source's refusal class", () => {
  it("names the class per measured host and nothing for a host that is not refused", () => {
    expect(refusalClassFor("workday", "ghr.wd1.myworkdayjobs.com/lateral-us")).toBe("challenge");
    expect(refusalClassFor("workday", "citi.wd5.myworkdayjobs.com/2")).toBe("robots");
    expect(refusalClassFor("workday", "target.wd5.myworkdayjobs.com/targetcareers")).toBe("page_count");
    expect(refusalClassFor("workday", "accenture.wd103.myworkdayjobs.com/AccentureCareers")).toBe("page_count");
    expect(refusalClassFor("workday", "genpact.wd108.myworkdayjobs.com/External_Careers")).toBe(null);
    expect(refusalClassFor("radancy", "jobs.intuit.com")).toBe(null);
  });
});

describe("the reader and the probe flag", () => {
  it("refuses a challenge host without the flag and reaches the host with it", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      return new Response("not found", { status: 404 });
    }) as unknown as NonNullable<Parameters<typeof fetchWorkdayJobBoard>[1]>["fetchImpl"];

    const closed = await fetchWorkdayJobBoard({ provider: "workday", boardToken: "ghr.wd1.myworkdayjobs.com/lateral-us" }, { fetchImpl });
    expect(closed.ok).toBe(false);
    expect(closed.ok === false && closed.reason).toBe("invalid_input");
    expect(calls).toEqual([]);

    const probed = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: "ghr.wd1.myworkdayjobs.com/lateral-us" },
      { fetchImpl, probeAdmission: true },
    );
    // The gate opened: the request went out, and the 404 the stub answers is the host's answer, not a refusal of ours.
    expect(calls.length).toBeGreaterThan(0);
    expect(probed.ok === false && probed.reason).toBe("http_error");
  });

  it("does not let the flag open a robots refusal at the reader either", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: 200 });
    }) as unknown as NonNullable<Parameters<typeof fetchWorkdayJobBoard>[1]>["fetchImpl"];
    const result = await fetchWorkdayJobBoard(
      { provider: "workday", boardToken: "citi.wd5.myworkdayjobs.com/2" },
      { fetchImpl, probeAdmission: true },
    );
    expect(result.ok === false && result.reason).toBe("invalid_input");
    expect(calls).toEqual([]);
  });
});

describe("the sweep asks a refused host once per interval, not once per sweep", () => {
  const row = (lastAttemptAt: Date | null): CatalogSourceRow => ({
    id: 1, companyId: 1, provider: "workday", boardToken: "ghr.wd1.myworkdayjobs.com/lateral-us",
    status: "failing", lastFetchedAt: null, lastAttemptAt,
  });
  const io = () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      return new Response("not found", { status: 404 });
    }) as unknown as Parameters<typeof readOneSource>[1];
    return { fetchImpl, calls };
  };

  it("probes a challenge row whose last attempt is older than the interval", async () => {
    const { fetchImpl, calls } = io();
    const read = await readOneSource(row(new Date(Date.now() - 21 * 60 * 60_000)), fetchImpl);
    expect(calls.length).toBeGreaterThan(0);
    expect(read.result.ok === false && read.result.reason).toBe("http_error");
  });

  it("does not probe the same row again before the interval has passed", async () => {
    const { fetchImpl, calls } = io();
    const read = await readOneSource(row(new Date(Date.now() - 60 * 60_000)), fetchImpl);
    expect(calls).toEqual([]);
    expect(read.result.ok === false && read.result.reason).toBe("invalid_input");
  });

  it("never probes a page_count row, however long it has been", async () => {
    const { fetchImpl, calls } = io();
    const stale: CatalogSourceRow = { ...row(new Date(Date.now() - 400 * 24 * 60 * 60_000)), boardToken: "target.wd5.myworkdayjobs.com/targetcareers" };
    const read = await readOneSource(stale, fetchImpl);
    expect(calls).toEqual([]);
    expect(read.result.ok === false && read.result.reason).toBe("invalid_input");
  });
});
