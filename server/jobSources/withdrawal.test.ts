// JOBS-terms-withdrawal (owner, 28 Dec 2026): the thirteen readers withdrawn on their publishers' terms, pinned so a
// future allowlist, seed entry or admin row cannot quietly bring one back. Two things are proved for each: the token
// answers false, and the reader makes no network call at all - a guard that denies after the first request is not a
// guard. No seam here touches the refusal list: there is none. This file pins production, and the readers' own tests
// exercise their parsers on hosts production neither admits nor refuses.
import { afterEach, describe, expect, it } from "vitest";
import { ADMITTED_PHENOM_HOSTS, ADMITTED_WORKDAY_TARGETS, isSourceAdmitted, phenomHostAdmitted, refusedCareerHost, setAdmittedPhenomHostsForTests, setAdmittedWorkdayTargetsForTests, workdayTargetAdmitted } from "./sourceAdmission";
import { workdayTargetOf } from "./workday";
import { fetchPhenomJobBoard } from "./phenom";
import { fetchWorkdayJobBoard } from "./workday";

const WORKDAY_TOKENS = [
  "expedia.wd108.myworkdayjobs.com/search",
  "genpact.wd108.myworkdayjobs.com/External_Careers",
  "salesforce.wd12.myworkdayjobs.com/External_Career_Site",
  "postman.wd108.myworkdayjobs.com/careers",
  "barclays.wd3.myworkdayjobs.com/External_Career_Site_Barclays",
  "browserstack.wd3.myworkdayjobs.com/External",
  "nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite",
  "crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers",
  "visa.wd5.myworkdayjobs.com/Visa",
  "sec.wd3.myworkdayjobs.com/Samsung_Careers",
];
const PHENOM_HOSTS = ["careers.adobe.com", "careers.cisco.com", "careers.mastercard.com"];

afterEach(() => {
  setAdmittedWorkdayTargetsForTests(null);
  setAdmittedPhenomHostsForTests(null);
});

/** A fetch that counts every call and never answers: if the guard lets one through, the count says so. */
function countingFetch() {
  const calls: string[] = [];
  const impl = ((url: unknown) => {
    calls.push(String(url));
    return Promise.reject(new Error("the guard let a request through"));
  }) as never;
  return { impl, calls };
}

describe("the withdrawn readers are refused, not merely unlisted", () => {
  it("admits no Workday tenant and no Phenom host", () => {
    expect(ADMITTED_WORKDAY_TARGETS).toEqual([]);
    expect(ADMITTED_PHENOM_HOSTS).toEqual([]);
  });

  it("answers false for every withdrawn Workday token, and refuses the host on terms", () => {
    for (const boardToken of WORKDAY_TOKENS) {
      const target = workdayTargetOf(boardToken);
      expect(target, boardToken).not.toBeNull();
      expect(workdayTargetAdmitted(target!), boardToken).toBe(false);
      expect(isSourceAdmitted("workday", `${target!.host}/${target!.site}`), boardToken).toBe(false);
      expect(refusedCareerHost(target!.host)?.kind, boardToken).toBe("terms");
    }
  });

  it("answers false for every withdrawn Phenom host, and refuses it as ambiguous", () => {
    for (const host of PHENOM_HOSTS) {
      expect(phenomHostAdmitted(host), host).toBe(false);
      expect(isSourceAdmitted("phenom", host), host).toBe(false);
      // Ambiguous, not prohibited: Adobe's clause is tied to "the Services and Software", Cisco's is an abuse clause
      // and Mastercard's covers mastercard.us. We refuse all three; only Workday's terms support "forbid it".
      expect(refusedCareerHost(host)?.kind, host).toBe("ambiguous");
    }
  });

  it("covers a Workday tenant nobody has met yet, which is what refusing the class buys", () => {
    expect(refusedCareerHost("somefutureemployer.wd9.myworkdayjobs.com")?.kind).toBe("terms");
    expect(workdayTargetAdmitted({ host: "somefutureemployer.wd9.myworkdayjobs.com", site: "Careers" })).toBe(false);
    // A lookalike label is not covered: the match is on the host and its subdomains, never on a suffix of a label.
    expect(refusedCareerHost("notmyworkdayjobs.com")).toBeNull();
  });

  it("makes zero requests for any withdrawn Workday token", async () => {
    for (const boardToken of WORKDAY_TOKENS) {
      const { impl, calls } = countingFetch();
      const read = await fetchWorkdayJobBoard({ provider: "workday", boardToken }, { fetchImpl: impl, sleep: async () => {} });
      expect(read, boardToken).toEqual({ ok: false, reason: "invalid_input" });
      expect(calls, boardToken).toEqual([]);
    }
  });

  it("makes zero requests for any withdrawn Phenom host", async () => {
    for (const host of PHENOM_HOSTS) {
      const { impl, calls } = countingFetch();
      const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: host }, { fetchImpl: impl });
      expect(read, host).toEqual({ ok: false, reason: "invalid_input" });
      expect(calls, host).toEqual([]);
    }
  });

  it("keeps the reader honest about a host that is admitted but never existed", async () => {
    // The admission seam admits a host production does not. A host on neither list is still denied before any io, so
    // admission is a list and not a default.
    setAdmittedPhenomHostsForTests(["careers.example.org"]);
    const { impl, calls } = countingFetch();
    const read = await fetchPhenomJobBoard({ provider: "phenom", boardToken: "careers.example.net" }, { fetchImpl: impl });
    expect(read).toEqual({ ok: false, reason: "invalid_input" });
    expect(calls).toEqual([]);
  });
});
