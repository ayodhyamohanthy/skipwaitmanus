// SEARCH-company-typos (D-498): the pure company-name typo matcher. Names reach it already normalised
// (server/companySearch.ts normalizeCompanyName), so these tests pass lowercase, space-separated names.
import { describe, expect, it } from "vitest";
import { buildCompanyTypoIndex, COMPANY_TYPO_SUGGESTION_LIMIT, companyTypoBudget, typoAlignment, type CompanyTypoEntry } from "./companyTypos";

const entry = (slug: string, ...names: string[]): CompanyTypoEntry<string> => ({ value: slug, names });
const DIRECTORY = [
  entry("infosys", "infosys"),
  entry("google", "google", "alphabet"),
  entry("accenture", "accenture"),
  entry("microsoft", "microsoft"),
  entry("go-neutrinos", "go neutrinos", "neutrinos"),
  entry("paypal", "paypal"),
  entry("meta", "meta"),
];
const lookup = (query: string, entries = DIRECTORY) => buildCompanyTypoIndex(entries).lookup(query);

describe("typoAlignment: optimal string alignment distance, capped at the budget", () => {
  it("counts one substitution, insertion, deletion or swapped pair as a single edit", () => {
    expect(typoAlignment("infosis", "infosys", 2).full).toBe(1); // substitution
    expect(typoAlignment("micosoft", "microsoft", 2).full).toBe(1); // missing letter
    expect(typoAlignment("gooogle", "google", 2).full).toBe(1); // extra letter
    expect(typoAlignment("goolge", "google", 2).full).toBe(1); // swapped neighbours count once
    expect(typoAlignment("goggle", "google", 2).full).toBe(1);
  });

  it("reports a typed prefix with a typo separately from the whole name", () => {
    const result = typoAlignment("acentur", "accenture", 2);
    expect(result.prefix).toBe(1);
    expect(result.full).toBe(2);
  });

  it("never reports more than budget + 1, so unrelated names stop early", () => {
    expect(typoAlignment("zebra", "infosys", 1)).toEqual({ full: 2, prefix: 2 });
    expect(typoAlignment("abcdefgh", "zyxwvuts", 2)).toEqual({ full: 3, prefix: 3 });
  });
});

describe("companyTypoBudget: how many edits a typed length allows", () => {
  it("allows none under 4 characters, 1 for 4 to 6 and 2 for 7 or more", () => {
    expect([1, 2, 3].map(companyTypoBudget)).toEqual([-1, -1, -1]);
    expect([4, 5, 6].map(companyTypoBudget)).toEqual([1, 1, 1]);
    expect([7, 8, 20].map(companyTypoBudget)).toEqual([2, 2, 2]);
  });
});

describe("buildCompanyTypoIndex().lookup", () => {
  it("corrects a clear winner and offers no suggestions beside it", () => {
    expect(lookup("infosis")).toEqual({ corrected: "infosys", suggestions: [] });
    expect(lookup("goggle")).toEqual({ corrected: "google", suggestions: [] });
    expect(lookup("micosoft")).toEqual({ corrected: "microsoft", suggestions: [] });
  });

  it("corrects joined and split words", () => {
    expect(lookup("goneutrinos").corrected).toBe("go-neutrinos");
    expect(lookup("pay pal").corrected).toBe("paypal");
  });

  it("corrects a typed prefix with a typo", () => {
    expect(lookup("accentur").corrected).toBe("accenture");
    expect(lookup("acentur").corrected).toBe("accenture");
  });

  it("matches a company's other names, returning the company", () => {
    expect(lookup("alphabtt").corrected).toBe("google");
    expect(lookup("nuetrinos").corrected).toBe("go-neutrinos");
  });

  it("never corrects under 4 characters", () => {
    expect(lookup("mta")).toEqual({ corrected: null, suggestions: [] });
    expect(lookup("gogl")).toEqual({ corrected: null, suggestions: [] }); // 4 characters, 2 edits from "google": over budget
  });

  it("keeps to the budget: 1 edit for 4-6 characters, 2 for 7 or more", () => {
    expect(lookup("infosus").corrected).toBe("infosys"); // 7 characters, 1 edit
    expect(lookup("infsus").corrected).toBeNull(); // 6 characters, 2 edits
    expect(lookup("infozus").corrected).toBe("infosys"); // 7 characters, 2 edits
    expect(lookup("ixfozus").corrected).toBeNull(); // 3 edits
  });

  it("answers nothing for a query nothing is close to", () => {
    expect(lookup("quantumbanana")).toEqual({ corrected: null, suggestions: [] });
  });

  it("offers up to three suggestions, best first, when no one candidate is clearly best", () => {
    const entries = [entry("infor", "infor"), entry("infosys", "infosys"), entry("infosys-bpm", "infosys bpm"), entry("infra", "infra"), entry("inform", "inform")];
    const result = lookup("infox", entries);
    expect(result.corrected).toBeNull();
    expect(result.suggestions.length).toBeLessThanOrEqual(COMPANY_TYPO_SUGGESTION_LIMIT);
    expect(result.suggestions).toEqual(["infor", "infosys", "infosys-bpm"]);
  });

  it("still corrects when the only rivals are longer names starting with the whole name matched", () => {
    const entries = [entry("infosys-bpm", "infosys bpm"), entry("infosys", "infosys")];
    expect(lookup("infosis", entries)).toEqual({ corrected: "infosys", suggestions: [] });
  });

  it("breaks ties by directory order", () => {
    const entries = [entry("b", "acmf"), entry("a", "acmd")];
    expect(lookup("acme", entries)).toEqual({ corrected: null, suggestions: ["b", "a"] });
  });

  it("calls a candidate clear only when it beats the next by at least one edit", () => {
    const entries = [entry("far", "infazis"), entry("near", "infosys")]; // 2 edits and 1 edit
    expect(lookup("infosis", entries).corrected).toBe("near");
  });

  it("answers a 50,000-name directory in under 20 ms", () => {
    const letters = "abcdefghijklmnopqrstuvwxyz";
    let seed = 7;
    const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
    const word = (length: number) => Array.from({ length }, () => letters[next() % 26]).join("");
    const entries = Array.from({ length: 50_000 }, (_, index) => entry(`c${index}`, next() % 3 === 0 ? `${word(4 + (next() % 6))} ${word(3 + (next() % 6))}` : word(4 + (next() % 10))));
    entries.push(entry("infosys", "infosys"));
    const index = buildCompanyTypoIndex(entries);
    const times: number[] = [];
    for (let run = 0; run < 7; run++) {
      const start = performance.now();
      index.lookup(run % 2 === 0 ? "infosis" : "acenturex");
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    expect(times[3]).toBeLessThan(20);
    expect(index.lookup("infosis").corrected).toBe("infosys");
  });
});

describe("the additive contract fields", () => {
  it("accept a corrected name or one to three suggestions, and refuse unknown keys or too many", async () => {
    const { z } = await import("zod");
    const { companyTypoFields, companyTypoSuggestionSchema } = await import("./companyTypos");
    const answer = z.strictObject(companyTypoFields);
    expect(answer.parse({ correctedQuery: "Infosys" })).toEqual({ correctedQuery: "Infosys" });
    expect(answer.parse({})).toEqual({});
    const three = [1, 2, 3].map(n => ({ slug: `c${n}`, name: `C${n}` }));
    expect(answer.parse({ suggestions: three }).suggestions).toHaveLength(3);
    expect(answer.safeParse({ suggestions: [...three, { slug: "c4", name: "C4" }] }).success).toBe(false);
    expect(answer.safeParse({ suggestions: [] }).success).toBe(false);
    expect(companyTypoSuggestionSchema.safeParse({ slug: "a", name: "A", domain: "a.com" }).success).toBe(false);
  });
});
