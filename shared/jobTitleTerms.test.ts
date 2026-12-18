import { describe, expect, it } from "vitest";
import {
  buildJobTitleTermGroups,
  buildJobTitleTermPlans,
  buildPhraseCollapsedGroups,
  classifyTextSearchKind,
  jobTitleTermPattern,
  normalizeTitleText,
  rankJobTitleWithSynonyms,
} from "./jobTitleTerms";

describe("shared/jobTitleTerms (P0-title-search, D-500)", () => {
  it("folds hyphens and spaces across compound terms", () => {
    const groups = buildJobTitleTermGroups("front-end developer");
    expect(groups).toHaveLength(2);
    expect(groups[0]).toEqual(expect.arrayContaining(["frontend", "front end", "front-end"]));
    expect(groups[1]).toEqual(expect.arrayContaining(["developer", "engineer", "dev"]));

    expect(rankJobTitleWithSynonyms("Frontend Engineer", ["Remote"], "front-end developer")).toBe(3);
    expect(rankJobTitleWithSynonyms("Front-End Developer", ["Remote"], "frontend engineer")).toBe(3);
    expect(rankJobTitleWithSynonyms("Full Stack Engineer", ["Remote"], "fullstack dev")).toBe(3);
  });

  it.each([
    ["frontend developer", "Frontend Engineer"],
    ["sde 2", "Software Engineer II"],
    ["sde 2", "Software Development Engineer 2"],
    ["sr product manager", "Senior Product Manager"],
    ["sr pm", "Senior Product Manager"],
    ["jr qa engineer", "Junior Quality Assurance Developer"],
    ["ml engineer", "Machine Learning Engineer"],
    ["ai researcher", "Artificial Intelligence Researcher"],
    ["ux", "Product Designer"],
    ["ba", "Business Analyst"],
    ["hr mgr", "People Manager"],
  ])("matches reviewed synonyms: %j -> %j", (query, title) => {
    expect(rankJobTitleWithSynonyms(title, ["Remote"], query)).toBeDefined();
  });

  it("ranks whole-phrase matches ahead of all-words-in-order and all-words-anywhere", () => {
    const exact = rankJobTitleWithSynonyms("Frontend Developer", ["Remote"], "frontend developer");
    const contains = rankJobTitleWithSynonyms("Senior Frontend Developer", ["Remote"], "frontend developer");
    const inOrder = rankJobTitleWithSynonyms("Senior Frontend Engineer", ["Remote"], "frontend developer");
    const reversed = rankJobTitleWithSynonyms("Engineer, Web Frontend", ["Remote"], "frontend developer");

    expect(exact).toBe(0);
    expect(contains).toBe(2);
    expect(inOrder).toBe(3);
    expect(reversed).toBe(4);
  });

  it("keeps 'software engineer' (SOFEL) and 'sales' (Salesforce) as job-title while keeping 'Stripe' and 'Zeta' as company-name", () => {
    expect(
      classifyTextSearchKind("software engineer", 0, [{ name: "SOFEL" }]),
    ).toBe("job-title");
    expect(
      classifyTextSearchKind("sales", 0, [{ name: "Salesforce" }]),
    ).toBe("job-title");
    expect(
      classifyTextSearchKind("Stripe", 1, []),
    ).toBe("company-name");
    expect(
      classifyTextSearchKind("zeta", 0, [{ name: "Zeta" }]),
    ).toBe("company-name");
    expect(
      classifyTextSearchKind("razorp", 0, [{ name: "Razorpay" }]),
    ).toBe("company-name");
  });
});

describe("shared/jobTitleTerms: a term is a word, never letters inside another word (D-500 follow-up)", () => {
  const rank = (title: string, query: string, companyName?: string) => rankJobTitleWithSynonyms(title, [], query, companyName);

  it.each([
    ["pm", "Manager, Sales Development - GCP"],
    ["pm", "Senior Leadership Development Manager"],
    ["pm", "PMO Analyst"],
    ["hr", "Threat Investigator Team Lead"],
    ["hr", "Three Sixty Lead"],
    ["ba", "Backend Engineer, Link"],
    ["ai", "Maintenance Technician"],
    ["ml", "HTML Email Developer"],
    ["ii", "Hawaii Field Lead"],
    ["2", "L2 Support Engineer"],
    ["test", "Latest Offers Manager"],
    ["dev", "Codev Partner"],
    ["ngineer", "Software Engineer"],
  ])("%j does not find %j", (query, title) => {
    expect(rank(title, query)).toBeUndefined();
  });

  it.each([
    ["pm", "Sr. PM, Payments", 2],
    ["pm", "PM", 0],
    ["pm", "Product Manager, Payment Methods, EMEA", 3],
    ["hr", "Senior HR Business Partner", 2],
    ["hr", "Senior People Partner", 3],
    ["ai", "Staff Software Engineer - AI, Developer Experience", 2],
    ["2", "Software Engineer 2", 2],
    ["2", "Software Engineer II, Android", 3],
    ["engineer", "Engineering Manager", 1],
    ["test", "Testing Lead", 1],
    ["dev", "Developer Advocate", 1],
  ] as const)("%j finds %j at rank %i", (query, title, expected) => {
    expect(rank(title, query)).toBe(expected);
  });

  it("reads a place the same way: a word of the place, never letters inside one", () => {
    const place = (query: string, ...locations: string[]) => rankJobTitleWithSynonyms("Accountant", locations, query);
    expect(place("us", "US")).toBe(5);
    expect(place("us", "Austin")).toBeUndefined();
    expect(place("us", "Brussels")).toBeUndefined();
    expect(place("ba", "San Francisco Bay Area")).toBeUndefined();
    expect(place("ny", "NY - New York City")).toBe(5);
    expect(place("ny", "Sunnyvale")).toBeUndefined();
    expect(place("bengaluru", "Bengaluru")).toBe(5);
    expect(place("san fran", "San Francisco")).toBe(5);
    expect(place("york", "New York")).toBe(5);
    expect(place("ork", "New York")).toBeUndefined();
    expect(place("london", "GB-London")).toBe(5);
    expect(place("remote", "Remote - EMEA")).toBe(5);
  });

  it("keeps the plain whole-phrase match for a search in a script without letter case", () => {
    expect(rank("सॉफ्टवेयर इंजीनियर", "इंजीनियर")).toBe(2);
    expect(rank("Software Engineer", "इंजीनियर")).toBeUndefined();
  });

  it("counts a whole word of the company's name for a term the title does not say", () => {
    expect(rank("Frontend Engineer, Link", "stripe frontend engineer", "Stripe")).toBe(3);
    expect(rank("Frontend Engineer, Link", "frontend engineer stripe", "Stripe")).toBe(3);
    expect(rank("Senior Consultant", "korn ferry consultant", "Korn Ferry")).toBe(3);
    expect(rank("Sr. PM, Payments", "stripe product manager", "Stripe")).toBe(3);
    expect(rank("Complaints Analyst III", "coinbase", "Coinbase")).toBe(3);
    // Whole words only; only for the terms the name says; and never through a synonym.
    expect(rank("Complaints Analyst III", "coin analyst", "Coinbase")).toBeUndefined();
    expect(rank("Frontend Engineer, Link", "stripe designer", "Stripe")).toBeUndefined();
    expect(rank("Frontend Engineer, Link", "stripe frontend engineer", "Coinbase")).toBeUndefined();
    expect(rank("Account Executive", "developer", "Engineer Inc")).toBeUndefined();
    // Without a company name nothing changes.
    expect(rank("Frontend Engineer, Link", "stripe frontend engineer")).toBeUndefined();
  });

  it("keeps the typed words beside each group, in both readings of a search", () => {
    const plans = buildJobTitleTermPlans("sr product manager");
    expect(plans.map(plan => plan.map(group => group.typed))).toEqual([[["sr"], ["product"], ["manager"]], [["sr"], ["product", "manager"]]]);
    expect(plans[0]?.map(group => group.alternatives)).toEqual(buildJobTitleTermGroups("sr product manager"));
    expect(plans[1]?.map(group => group.alternatives)).toEqual(buildPhraseCollapsedGroups("sr product manager"));
    expect(buildJobTitleTermPlans("front-end developer").map(plan => plan.map(group => group.typed))).toEqual([[["frontend"], ["developer"]]]);
    expect(buildJobTitleTermPlans("   ")).toEqual([]);
    expect(buildJobTitleTermPlans("इंजीनियर")).toEqual([]);
  });
});

describe("shared/jobTitleTerms: a short role word ranks the role, not the start of another word (issue #3397)", () => {
  const rank = (title: string, query: string) => rankJobTitleWithSynonyms(title, [], query);

  it("reads dev as the role (Developer, Software Engineer, DevOps Engineer), never Development or Device", () => {
    expect(rank("Developer Advocate", "dev")).toBe(1);
    expect(rank("DevOps Engineer", "dev")).toBe(1);
    expect(rank("Software Engineer", "dev")).toBe(3);
    expect(rank("Sales Development Representative", "dev")).toBeUndefined();
    expect(rank("Business Development Representative", "dev")).toBeUndefined();
    expect(rank("Device Safety & Risk Operations Fraud Specialist - Toronto", "dev")).toBeUndefined();
  });

  it("keeps the dev synonym out of sales development roles for developer and engineer", () => {
    expect(rank("Developer Advocate", "developer")).toBe(1);
    expect(rank("Software Engineer", "developer")).toBe(3);
    expect(rank("Sales Development Representative", "developer")).toBeUndefined();
    expect(rank("Business Development Representative", "developer")).toBeUndefined();
    expect(rank("Device Safety & Risk Operations Fraud Specialist - Toronto", "developer")).toBeUndefined();
    expect(rank("Sales Development Representative", "engineer")).toBeUndefined();
  });

  it("reads design as design or designer, never as Designated", () => {
    expect(rank("Design Engineer", "design")).toBe(1);
    expect(rank("Designer", "design")).toBe(1);
    expect(rank("Product Designer", "design")).toBe(2);
    expect(rank("Senior Designated Support Engineer", "design")).toBeUndefined();
    expect(rank("Designated Driver", "design")).toBeUndefined();
  });

  it("keeps product design role titles first: Product Designer and Product Design Manager rank above unrelated titles", () => {
    expect(rank("Product Designer", "product design")).toBe(1);
    expect(rank("Product Design Manager", "product design")).toBe(1);
    expect(rank("Senior Product Designer", "product design")).toBe(2);
    expect(rank("Product Design", "product design")).toBe(0);
    expect(rank("Technical Program Manager, AI for Chip Design", "product design")).toBeUndefined();
    expect(rank("Senior Designated Support Engineer", "product design")).toBeUndefined();
  });
});

describe("shared/jobTitleTerms: the database pattern reads a title the way the ranking does (D-500 follow-up)", () => {
  /** MySQL's ICU class and JavaScript's agree on plain letters and digits, where every title below is written. */
  const asJavaScript = (pattern: string) => new RegExp(pattern.replaceAll("[:alnum:]", "a-zA-Z0-9"), "i");
  const titles = [
    "Frontend Engineer, Payments & Risk", "Front-End Developer", "Senior Front End Engineer", "Sr. PM, Payments", "PMO Analyst",
    "Manager, Sales Development - GCP", "Software Engineer II, Android", "Software Engineer 2", "QA/DevOps Engineer", "Dev Ops Lead",
    "Staff Software Engineer - AI, Developer Experience", "Maintenance Technician", "L2 Support Engineer", "Product Managers Guild",
    "Product Manager", "Threat Investigator Team Lead", "Senior HR Business Partner", "Engineering Manager", "Latest Offers Manager",
    "Full-Stack Software Engineer", "Fullstack Developer", "Backend Engineer, Link", "Developer Advocate", "DevOps Engineer",
    "Sales Development Representative", "Device Safety & Risk Operations Fraud Specialist - Toronto", "Product Designer",
    "Senior Designated Support Engineer",
  ];
  const queries = ["frontend developer", "front end", "pm", "sde 2", "ai", "hr", "ba", "qa engineer", "sr product manager", "dev ops", "2", "test", "full stack dev", "engineer", "dev", "design", "product design"];

  it("matches exactly the titles the ranking keeps, search by search", () => {
    for (const query of queries) {
      const plans = buildJobTitleTermPlans(query);
      for (const title of titles) {
        const stored = plans.some(plan => plan.every(group => group.alternatives.some(alternative => {
          const pattern = jobTitleTermPattern(alternative, "[:alnum:]");
          return pattern !== null && asJavaScript(pattern).test(title);
        })));
        expect([query, title, stored]).toEqual([query, title, rankJobTitleWithSynonyms(title, [], query) !== undefined]);
      }
    }
  });

  it("writes a term as its words in a row, bounded at the start and, for a short or multi-word term, at the end", () => {
    expect(jobTitleTermPattern("pm", "[:alnum:]")).toBe("(?<![[:alnum:]])pm(?![[:alnum:]])");
    expect(jobTitleTermPattern("2", "[:alnum:]")).toBe("(?<![[:alnum:]])2(?![[:alnum:]])");
    // dev is a synonym stem (issue #3397): it is the whole word, never the start of "Development".
    expect(jobTitleTermPattern("dev", "a-z0-9")).toBe("(?<![a-z0-9])d[eèéêë]v(?![a-z0-9])");
    // design is a synonym stem too: whole word only, never "Designated"; its longer synonym designer keeps the word-start form.
    expect(jobTitleTermPattern("design", "a-z0-9")).toBe("(?<![a-z0-9])d[eèéêë]s[iìíîï]g[nñ](?![a-z0-9])");
    expect(jobTitleTermPattern("designer", "a-z0-9")).toBe("(?<![a-z0-9])d[eèéêë]s[iìíîï]g[nñ][eèéêë]r");
    expect(jobTitleTermPattern("sde", "a-z0-9", true)).toBe("(?<![a-z0-9])sd[eèéêë](?![a-z0-9])");
    // A compound may be written solid, spaced or hyphenated, whichever way the alternative spells it.
    const compound = "(?<![a-z0-9])fr[oòóôõöø][nñ]t[^a-z0-9]*[eèéêë][nñ]d";
    for (const spelling of ["frontend", "front end", "front-end", "Front‑End"]) expect(jobTitleTermPattern(spelling, "a-z0-9")).toBe(compound);
    expect(jobTitleTermPattern("business analyst", "a-z0-9")).toBe("(?<![a-z0-9])b[uùúûü]s[iìíîï][nñ][eèéêë]ss[^a-z0-9]+[aàáâãäå][nñ][aàáâãäå]l[yýÿ]st(?![a-z0-9])");
    expect(jobTitleTermPattern(" -- ", "a-z0-9")).toBeNull();
  });

  it("finds an accented title for a search typed without accents", () => {
    const developer = new RegExp(jobTitleTermPattern("developpeur", "a-zA-Z0-9\\u00C0-\\u024F") ?? "(?!)", "i");
    expect(developer.test("Développeur Full Stack")).toBe(true);
    expect(developer.test("Senior Développeuse")).toBe(false);
    expect(new RegExp(jobTitleTermPattern("ingenieur", "a-zA-Z0-9\\u00C0-\\u024F") ?? "(?!)", "i").test("Ingénieur Logiciel")).toBe(true);
    expect(normalizeTitleText("Développeur Full Stack")).toBe("developpeur full stack");
    expect(rankJobTitleWithSynonyms("Développeur Full Stack", [], "developpeur")).toBe(1);
  });
});
